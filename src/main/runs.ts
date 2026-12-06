import { randomUUID } from 'node:crypto';
import type {
  CancelRunResponse,
  Catalog,
  CreateRunRequest,
  CreateRunResponse,
  PublishedEvent,
  RunDetail,
  RunError,
  RunReport,
  SettingsInput,
  SiteSettings,
} from '../shared/contracts';
import { requestSchema } from '../shared/validation';
import { openBrowser, redact, safeUrl } from './agent/browser';
import { limits, runEngine } from './agent/engine';
import { openAiModel } from './agent/model';
import { DesktopError } from './errors';
import type { Settings } from './settings';
import type { Storage } from './storage';

interface Job {
  request: CreateRunRequest;
  model: SettingsInput;
  site: SiteSettings;
  clean: (text: string) => string;
  detail: RunDetail;
}

export class Runs {
  private readonly queue: Job[] = [];
  private active?: { job: Job; stop: AbortController };
  private task?: Promise<void>;
  private closing = false;

  constructor(
    private readonly store: Storage,
    private readonly settings: Settings,
    private readonly notify: (event: PublishedEvent) => void,
  ) {
    for (const run of store.unfinished()) {
      let report: RunReport | undefined;
      try {
        report = store.report(run.run_id);
      } catch {
        /* Queued runs have no report. */
      }
      this.finish(
        run,
        'errored',
        { code: 'INTERRUPTED', message: '上一次桌面进程退出，运行已中断' },
        report,
      );
    }
  }

  create(value: unknown): CreateRunResponse {
    if (this.closing)
      throw new DesktopError('APP_CLOSING', '应用正在关闭', 409);
    const request = requestSchema.parse(value);
    const applicationId = request.application_id;
    if (
      applicationId &&
      !this.store
        .preference<Catalog>('catalog')
        ?.applications.some(
          (application) =>
            application.id === applicationId &&
            new URL(application.base_url).origin ===
              new URL(request.target_url).origin,
        )
    ) {
      throw new DesktopError(
        'INVALID_APPLICATION',
        '项目不存在或目标地址与项目站点不同',
      );
    }
    const model = this.settings.snapshot();
    if (!model.baseUrl || !model.model)
      throw new DesktopError('MODEL_NOT_CONFIGURED', '请先在设置中配置模型');
    const site = model.sites.find(
      (site) => site.origin === new URL(request.target_url).origin,
    );
    if (!site?.actions.includes('navigate'))
      throw new DesktopError(
        'TARGET_NOT_ALLOWED',
        '请在设置中授权该站点和导航操作',
        403,
      );
    const credentials = site.credentials.filter(
      (item) => item.group === request.credential_ref,
    );
    if (
      request.credential_ref &&
      (!credentials.length || credentials.some((item) => !item.secret))
    ) {
      throw new DesktopError(
        'CREDENTIAL_UNAVAILABLE',
        '所选凭据组缺失或需要重新输入密钥',
      );
    }
    const clean = redact([
      model.apiKey,
      ...model.sites.flatMap((site) =>
        site.credentials.map((item) => item.secret),
      ),
    ]);
    const detail: RunDetail = {
      run_id: randomUUID(),
      ...(applicationId ? { application_id: applicationId } : {}),
      status: 'queued',
      verdict: null,
      error: null,
      summary: null,
      target_url: clean(safeUrl(request.target_url)),
      goal: clean(request.goal),
      expected_behavior: clean(request.expected_behavior),
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
      progress: { total_cases: null, completed_cases: 0 },
      cancellation_requested: false,
    };
    this.store.putRun(detail);
    this.queue.push({
      request,
      model,
      site: { ...site, credentials },
      clean,
      detail,
    });
    queueMicrotask(() => this.schedule());
    return {
      run_id: detail.run_id,
      created_at: detail.created_at,
      status: 'queued',
    };
  }

  cancel(id: string): CancelRunResponse {
    if (this.active?.job.detail.run_id === id) {
      const { job, stop } = this.active;
      job.detail.cancellation_requested = true;
      this.store.putRun(job.detail);
      stop.abort();
      return { run_id: id, status: 'running', cancellation_requested: true };
    }
    const index = this.queue.findIndex((job) => job.detail.run_id === id);
    if (index !== -1) {
      const job = this.queue[index];
      job.detail.cancellation_requested = true;
      this.finish(job.detail, 'cancelled', null);
      this.queue.splice(index, 1);
      return { run_id: id, status: 'cancelled', cancellation_requested: true };
    }
    this.store.run(id);
    throw new DesktopError('RUN_NOT_CANCELLABLE', '运行已结束', 409);
  }

  delete(id: string) {
    if (['queued', 'running'].includes(this.store.run(id).status)) {
      throw new DesktopError('RUN_NOT_DELETABLE', '只能删除已结束的运行', 409);
    }
    this.store.deleteRun(id);
  }

  async shutdown() {
    this.closing = true;
    this.active?.stop.abort();
    for (const job of [...this.queue]) this.cancel(job.detail.run_id);
    await this.task;
  }

  private event(
    run: RunDetail,
    type: string,
    payload: PublishedEvent['payload'] = {},
    scope: Partial<Pick<PublishedEvent, 'case_id' | 'step_id'>> = {},
  ) {
    return this.store.append({
      schema_version: 1,
      event_id: randomUUID(),
      run_id: run.run_id,
      timestamp: new Date().toISOString(),
      type,
      payload,
      case_id: scope.case_id ?? null,
      step_id: scope.step_id ?? null,
    });
  }

  private finish(
    detail: RunDetail,
    status: 'succeeded' | 'errored' | 'cancelled',
    error: RunError | null,
    report?: RunReport,
  ) {
    const verdict =
      status === 'succeeded' ? (report?.verdict ?? 'inconclusive') : null;
    Object.assign(detail, {
      status,
      error,
      verdict,
      finished_at: new Date().toISOString(),
    });
    if (report) {
      Object.assign(report, {
        status,
        error,
        verdict,
        artifacts: this.store.artifacts(detail.run_id),
      });
      const summary = { passed: 0, failed: 0, blocked: 0, inconclusive: 0 };
      for (const item of report.cases)
        if (item.verdict) summary[item.verdict]++;
      detail.summary = summary;
    }
    const events = this.store.transaction(() => {
      this.store.putRun(detail, report);
      const events = report
        ? [this.event(detail, 'report.generated', { artifact_id: null })]
        : [];
      const terminal = {
        succeeded: 'run.completed',
        errored: 'run.failed',
        cancelled: 'run.cancelled',
      }[status];
      events.push(this.event(detail, terminal, { status, verdict, error }));
      return events;
    });
    events.forEach(this.notify);
  }

  private schedule() {
    if (this.closing || this.active) return;
    const job = this.queue.shift();
    if (!job) return;
    const stop = new AbortController();
    this.active = { job, stop };
    this.task = this.execute(job, stop)
      .catch(() => {
        // A storage fault may prevent even a terminal write. Startup recovery reconciles the last committed state.
      })
      .finally(() => {
        this.active = undefined;
        this.task = undefined;
        this.schedule();
      });
  }

  private async execute(
    { request, site, model, detail, clean }: Job,
    stop: AbortController,
  ) {
    const deadline = AbortSignal.timeout(limits.seconds * 1000);
    const signal = AbortSignal.any([stop.signal, deadline]);
    detail.status = 'running';
    detail.started_at = new Date().toISOString();
    const report: RunReport = {
      run_id: detail.run_id,
      status: 'running',
      verdict: null,
      error: null,
      cases: [],
      artifacts: [],
      execution: {
        target_url: detail.target_url,
        max_steps_per_case: request.options?.max_steps_per_case ?? limits.steps,
        max_browser_actions_per_run: limits.actions,
        max_test_cases: limits.cases,
        timeout_seconds: limits.seconds,
      },
    };
    const publish: Parameters<typeof runEngine>[0]['emit'] = (
      type,
      payload,
      scope,
    ) => {
      if (type === 'plan.created')
        detail.progress.total_cases = Number(payload?.total_cases);
      if (type === 'case.verified') detail.progress.completed_cases++;
      const event = this.store.transaction(() => {
        this.store.putRun(detail, report);
        return this.event(detail, type, payload, scope);
      });
      this.notify(event);
    };
    let error: RunError | null = null;
    try {
      publish('run.started');
      const browser = await openBrowser(
        request.options?.headless ?? true,
        signal,
      );
      try {
        report.verdict = await runEngine({
          request,
          site,
          signal,
          clean,
          model: openAiModel(model, signal),
          session: () => browser.session(site, clean),
          cases: report.cases,
          emit: publish,
          save: (scope, kind, bytes) => {
            try {
              if (bytes.length > 8 * 1024 * 1024) throw new Error('oversize');
              return this.store.saveEvidence(
                { ...scope, run_id: detail.run_id },
                kind,
                bytes,
              ).artifact_id;
            } catch {
              throw new DesktopError(
                'ARTIFACT_WRITE_FAILED',
                '无法保存测试证据',
              );
            }
          },
        });
      } finally {
        await browser.close();
      }
    } catch (cause) {
      error =
        cause instanceof DesktopError
          ? { code: cause.code, message: cause.message }
          : {
              code: 'RUN_ERROR',
              message: '浏览器启动、页面读取或本地存储失败',
            };
    }
    if (stop.signal.aborted) this.finish(detail, 'cancelled', null, report);
    else if (deadline.aborted)
      this.finish(
        detail,
        'errored',
        { code: 'RUN_TIMEOUT', message: '运行超过总时限' },
        report,
      );
    else this.finish(detail, error ? 'errored' : 'succeeded', error, report);
  }
}
