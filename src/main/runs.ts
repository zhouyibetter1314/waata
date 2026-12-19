import { configureTracing, startRunTrace } from './tracing';
import { randomUUID } from 'node:crypto';
import type {
  CancelRunResponse,
  Catalog,
  SiteCredential,
  CreateRunRequest,
  CreateRunResponse,
  PublishedEvent,
  RunDetail,
  RunLog,
  RunError,
  RunReport,
  ModelConfig,
  LangfuseConfig,
} from '../shared/contracts';
import { requestSchema } from '../shared/validation';
import { openBrowser } from './agent/browser';
import { runEngine } from './agent/engine';
import { limits, runBudget } from './agent/budget';
import { openAiModel } from './agent/model';
import { DesktopError } from './errors';
import type { Settings } from './settings';
import type { Storage } from './storage';

interface Job {
  langfuse?: LangfuseConfig;
  credentials: SiteCredential[];
  request: CreateRunRequest;
  model: ModelConfig;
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
    private readonly notifyLog?: (log: RunLog) => void,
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

  private log(
    run: RunDetail,
    level: RunLog['level'],
    source: RunLog['source'],
    event: string,
    message: string,
    context: RunLog['context'] = {},
  ) {
    const levels = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'OFF'];
    if (levels.indexOf(level) < levels.indexOf(run.logLevel ?? 'INFO')) return;
    try {
      const entry = this.store.appendLog({
        run_id: run.run_id,
        timestamp: new Date().toISOString(),
        level,
        source,
        event,
        message,
        context,
      });
      this.notifyLog?.(entry);
    } catch {
      // A diagnostic write must never trigger another model or browser operation.
      console.warn('Unable to record run log', run.run_id, event);
    }
  }

  create(value: unknown): CreateRunResponse {
    if (this.closing)
      throw new DesktopError('APP_CLOSING', '应用正在关闭', 409);
    const request = requestSchema.parse(value);
    const applicationId = request.application_id;
    const site = this.store
      .preference<Catalog>('catalog')
      ?.applications.find(
        (application) =>
          application.id === applicationId &&
          new URL(application.base_url).origin ===
            new URL(request.target_url).origin,
      );
    if (!site) {
      throw new DesktopError(
        'INVALID_APPLICATION',
        '测试站点不存在或目标地址与站点不同源',
      );
    }
    const refs =
      request.credential_refs ??
      (request.credential_ref ? [request.credential_ref] : []);
    const credentials = refs.map((ref) => {
      const account = site.credentials?.find((item) => item.ref === ref);
      if (!account)
        throw new DesktopError(
          'CREDENTIAL_NOT_FOUND',
          '所选凭据在当前站点不存在，请重新选择',
        );
      return account;
    });
    const settings = this.settings.snapshot();
    const modelId = request.model_id ?? settings.defaultModelId;
    const model = settings.models.find((entry) => entry.id === modelId);
    if (request.model_id && !model)
      throw new DesktopError(
        'MODEL_NOT_FOUND',
        '所选模型已删除，请重新选择模型',
      );
    if (!model?.baseUrl || !model.model)
      throw new DesktopError('MODEL_NOT_CONFIGURED', '请先在设置中配置模型');
    const detail: RunDetail = {
      logLevel: settings.logLevel ?? 'INFO',
      run_id: randomUUID(),
      ...(request.title ? { title: request.title } : {}),
      ...(applicationId ? { application_id: applicationId } : {}),
      ...(refs.length ? { credential_refs: refs } : {}),
      ...(refs.length === 1 ? { credential_ref: refs[0] } : {}),
      status: 'queued',
      verdict: null,
      error: null,
      summary: null,
      target_url: request.target_url,
      goal: request.goal,
      expected_behavior: request.expected_behavior ?? '',
      mode: request.mode,
      model_id: model.id,
      model_name: model.name,
      thinking:
        request.thinking ??
        (model.thinkingEnabled ? model.reasoningEffort : 'off'),
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
      progress: { total_cases: null, completed_cases: 0 },
      cancellation_requested: false,
    };
    this.store.putRun(detail);
    this.log(detail, 'INFO', 'scheduler', 'run.queued', '测试已入队');
    this.queue.push({
      langfuse: settings.langfuse,
      credentials,
      request,
      model: {
        ...model,
        ...(request.thinking
          ? {
              thinkingEnabled: request.thinking !== 'off',
              reasoningEffort:
                request.thinking === 'off'
                  ? model.reasoningEffort
                  : request.thinking,
            }
          : {}),
      },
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

  rename(id: string, title: string) {
    this.store.renameRun(id, title);
    this.notify(this.event(this.store.run(id), 'run.renamed', { title }));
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
      status === 'succeeded' && detail.mode !== 'explore'
        ? (report?.verdict ?? 'inconclusive')
        : null;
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
      detail.result_summary = report.cases
        .map((item) => item.reason)
        .filter(Boolean)
        .join('\n');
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
      events.push(
        this.event(detail, terminal, {
          status,
          verdict,
          error,
          mode: detail.mode,
        }),
      );
      return events;
    });
    if (report)
      this.log(detail, 'INFO', 'report', 'report.generated', '已生成测试报告', {
        verdict,
      });
    this.log(
      detail,
      error ? 'ERROR' : status === 'cancelled' ? 'WARN' : 'INFO',
      'scheduler',
      events.at(-1)!.type,
      error?.message ?? (status === 'cancelled' ? '测试已取消' : '测试已结束'),
      { code: error?.code, status, verdict },
    );
    events.forEach((event) => this.notify(event));
  }

  private schedule() {
    if (this.closing || this.active) return;
    const job = this.queue.shift();
    if (!job) return;
    const stop = new AbortController();
    this.active = { job, stop };
    this.task = configureTracing(job.langfuse)
      .then(async () => {
        const trace = startRunTrace(
          job.detail,
          job.credentials.map((item) => item.password),
        );
        try {
          await this.execute(job, stop, trace);
        } finally {
          trace?.finish();
        }
      })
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
    { request, model, detail, credentials }: Job,
    stop: AbortController,
    trace: ReturnType<typeof startRunTrace>,
  ) {
    const budget = runBudget(request);
    const deadline = AbortSignal.timeout(budget.seconds * 1000);
    const signal = AbortSignal.any([stop.signal, deadline]);
    detail.status = 'running';
    detail.started_at = new Date().toISOString();
    const report: RunReport = {
      run_id: detail.run_id,
      mode: detail.mode,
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
        timeout_seconds: budget.seconds,
        max_model_requests: budget.requests,
        max_model_text_bytes: budget.bytes,
      },
    };
    const publish: Parameters<typeof runEngine>[0]['emit'] = (
      type,
      payload,
      scope,
    ) => {
      if (type === 'case.started')
        detail.progress.total_cases = Number(payload?.total_cases);
      if (type === 'case.verified' || type === 'case.completed')
        detail.progress.completed_cases++;
      const event = this.store.transaction(() => {
        this.store.putRun(detail, report);
        return this.event(detail, type, payload, scope);
      });
      trace?.event(event);
      if (type === 'run.started')
        this.log(detail, 'INFO', 'scheduler', type, '测试开始运行', {
          steps: report.execution.max_steps_per_case,
          ...(trace && { trace_id: trace.id }),
        });
      if (type === 'tool.completed') {
        const failed = payload?.success === false;
        const validation =
          payload?.tool === 'review.validate'
            ? (payload.result as {
                issues: {
                  code: string;
                  requirement_id?: string;
                  ids: string[];
                }[];
                supplemented: number;
              })
            : undefined;
        const issues = validation?.issues.map(
          ({ code, requirement_id, ids }) => ({ code, requirement_id, ids }),
        );
        this.log(
          detail,
          failed ? 'WARN' : 'INFO',
          String(payload?.tool).startsWith('review.') ||
            payload?.tool === 'browser.inspect'
            ? 'review'
            : 'browser',
          type,
          validation
            ? '审查结论需修正 · ' +
                validation.issues.map((i) => i.code).join('、') +
                ' · 自动补证 ' +
                validation.supplemented +
                ' 份'
            : String(payload?.tool) + (failed ? ' 执行失败' : ' 执行完成'),
          {
            issues,
            supplemented: validation?.supplemented,
            step_id: scope?.step_id,
            duration_ms: payload?.duration_ms,
            error_code: payload?.error_code,
          },
        );
      }
      if (type === 'execution.stopped')
        this.log(
          detail,
          payload?.reason === 'finished' ? 'INFO' : 'WARN',
          'scheduler',
          type,
          '执行阶段结束',
          { reason: payload?.reason },
        );
      if (type === 'review.started' || type === 'review.completed')
        this.log(
          detail,
          'INFO',
          'review',
          type,
          type === 'review.started'
            ? '开始最终审查 · ' +
                payload?.execution_steps +
                ' 个步骤，最多 ' +
                payload?.max_turns +
                ' 轮'
            : '最终审查完成 · ' + payload?.verdict,
          {
            verdict: payload?.verdict,
            diagnostics: payload?.diagnostics,
            findings: payload?.findings,
            max_turns: payload?.max_turns,
            execution_steps: payload?.execution_steps,
          },
        );
      this.notify(event);
    };
    const save: Parameters<typeof runEngine>[0]['save'] = (
      scope,
      kind,
      bytes,
    ) => {
      try {
        if (bytes.length > 8 * 1024 * 1024) throw new Error('oversize');
        return this.store.saveEvidence(
          { ...scope, run_id: detail.run_id },
          kind,
          bytes,
        ).artifact_id;
      } catch {
        throw new DesktopError('ARTIFACT_WRITE_FAILED', '无法保存测试证据');
      }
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
          signal,
          model: openAiModel(
            model,
            signal,
            {
              requests: budget.requests,
              bytes: budget.bytes,
            },
            (event, message, context) => {
              const level =
                event === 'model.request'
                  ? 'DEBUG'
                  : event === 'model.failed'
                    ? 'ERROR'
                    : event === 'model.retry'
                      ? 'WARN'
                      : 'INFO';
              const {
                phase,
                attempt,
                decision_id,
                duration_ms,
                kind,
                failure_stage,
                retry_delay_ms,
              } = context;
              this.log(
                detail,
                level,
                'model',
                event,
                message,
                detail.logLevel === 'DEBUG'
                  ? context
                  : {
                      action: context.action,
                      phase,
                      attempt,
                      decision_id,
                      duration_ms,
                      kind,
                      failure_stage,
                      retry_delay_ms,
                    },
              );
              if (event === 'model.retry' || event === 'model.recovered') {
                publish(event, {
                  message,
                  decision_id,
                  phase,
                  attempt,
                  retry_delay_ms,
                  failure_stage,
                });
              }
            },
            trace,
          ),
          session: () => browser.session(request.target_url, credentials),
          cases: report.cases,
          emit: publish,
          read: (id) => Buffer.from(this.store.artifact(id).bytes),
          save,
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
