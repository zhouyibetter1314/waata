import { randomUUID } from 'node:crypto';
import type {
  ArtifactView,
  PublishedEvent,
  ReportCase,
  ReportStep,
} from '../../shared/contracts';
import type { Action, RuntimeObservation } from './protocol';
import type { Session } from './browser';
import { changes, describeTarget } from './feedback';
import { DesktopError } from '../errors';

export type Scope = Pick<ArtifactView, 'case_id' | 'step_id' | 'tool_call_id'>;
export type Emit = (
  type: string,
  payload?: PublishedEvent['payload'],
  scope?: Partial<Scope>,
) => void;
export type Save = (
  scope: Scope,
  kind: 'observation' | 'screenshot',
  bytes: Buffer,
) => string;

type ToolOutput = {
  result?: Record<string, unknown>;
  evidence_ids?: string[];
  error_code?: string;
};

function errorCode(error: unknown) {
  if (error instanceof DesktopError) return error.code;
  const message = error instanceof Error ? error.message : '';
  if (message.includes('strict mode violation')) return 'AMBIGUOUS_LOCATOR';
  if (message.includes('Timeout')) return 'TOOL_TIMEOUT';
  return 'BROWSER_ACTION_FAILED';
}

/** Owns one run's trace index; screenshot bytes are loaded from storage only on demand. */
export class Trace {
  readonly evidence = new Map<
    string,
    { kind: 'observation' | 'screenshot'; description: string; value?: unknown }
  >();
  current?: { observation: RuntimeObservation; image?: Buffer };

  constructor(
    readonly browser: Session,
    readonly report: ReportCase,
    private readonly signal: AbortSignal,
    private readonly vision: boolean,
    private readonly emit: Emit,
    private readonly save: Save,
  ) {}

  scope(step?: ReportStep, callId: string | null = null): Scope {
    return {
      case_id: this.report.case_id,
      step_id: step?.step_id ?? null,
      tool_call_id: callId,
    };
  }

  step(phase: 'execution' | 'review', summary: string): ReportStep {
    const step: ReportStep = {
      step_id: randomUUID(),
      phase,
      summary,
      before_observation_id: this.current?.observation.observation_id,
      tool_calls: [],
    };
    this.report.steps.push(step);
    this.emit('agent.step.started', { summary, phase }, this.scope(step));
    return step;
  }

  persist(where: Scope, value: unknown, description: string): string {
    const id = this.save(
      where,
      'observation',
      Buffer.from(JSON.stringify(value)),
    );
    this.evidence.set(id, { kind: 'observation', description, value });
    return id;
  }

  /** Capture after every action, including failed actions, before another decision is made. */
  async capture(where: Scope) {
    this.signal.throwIfAborted();
    const page = await this.browser.observe();
    let image: Buffer | undefined;
    let screenshotError: string | undefined;
    try {
      image = await this.browser.screenshot();
    } catch (error) {
      this.signal.throwIfAborted();
      if (this.vision)
        throw new DesktopError(
          'MODEL_IMAGE',
          '无法读取页面截图，请检查页面或关闭图像理解',
        );
      screenshotError = errorCode(error);
    }
    const screenshotId = image
      ? this.save(where, 'screenshot', image)
      : undefined;
    if (screenshotId)
      this.evidence.set(screenshotId, {
        kind: 'screenshot',
        description: `页面截图：${page.url}`,
      });
    const value = {
      ...page,
      captured_at: new Date().toISOString(),
      ...(screenshotId ? { screenshot_id: screenshotId } : {}),
      ...(screenshotError ? { screenshot_error: screenshotError } : {}),
    };
    const id = this.persist(
      where,
      value,
      `页面观察：${page.title} ${page.url}`,
    );
    const observation: RuntimeObservation = { ...value, observation_id: id };
    this.evidence.get(id)!.value = observation;
    this.current = { observation, ...(this.vision ? { image } : {}) };
    return [id, ...(screenshotId ? [screenshotId] : [])];
  }

  async tool(
    step: ReportStep,
    name: string,
    input: Record<string, unknown>,
    execute: (where: Scope) => Promise<ToolOutput>,
    observeAfter = false,
  ) {
    this.signal.throwIfAborted();
    const callId = randomUUID();
    const where = this.scope(step, callId);
    this.emit(
      'tool.called',
      { tool_call_id: callId, tool: name, input },
      where,
    );
    const start = Date.now();
    const before = this.current?.observation;
    const previousImage = this.current?.image;
    const selection =
      before && step.phase === 'execution' && step.action
        ? describeTarget(step.action as Action, before)
        : undefined;
    let output: ToolOutput = {};
    let error: string | null = null;
    let fatal: unknown;
    try {
      output = await execute(where);
    } catch (cause) {
      if (
        this.signal.aborted ||
        (cause instanceof DesktopError &&
          ['ARTIFACT_WRITE_FAILED', 'MODEL_IMAGE'].includes(cause.code))
      )
        fatal = cause;
      error = errorCode(cause);
      output.result = {
        error_message: cause instanceof Error ? cause.message : String(cause),
        ...(cause instanceof DesktopError && cause.details
          ? { error_details: cause.details }
          : {}),
      };
    }
    error ??= output.error_code ?? null;
    const ids = output.evidence_ids ?? [];
    if (observeAfter && !fatal) {
      try {
        ids.push(...(await this.capture(where)));
        if (before && step.phase === 'execution') {
          output.result = {
            ...output.result,
            target: selection?.target,
            marker: selection?.marker,
            changes: changes(
              before,
              this.current!.observation,
              previousImage && this.current?.image
                ? !previousImage.equals(this.current.image)
                : undefined,
            ),
          };
        }
      } catch (cause) {
        fatal = cause;
        error = errorCode(cause);
      }
    }
    if (this.signal.aborted) {
      fatal = this.signal.reason;
      error = 'RUN_ABORTED';
    }
    if (!fatal)
      step.after_observation_id = this.current?.observation.observation_id;
    const result = {
      tool_call_id: callId,
      tool: name,
      input,
      result: output.result ?? {},
      duration_ms: Date.now() - start,
      success: error === null,
      error_code: error,
      evidence_ids: ids,
    };
    step.tool_calls.push(result);
    this.emit(
      'tool.completed',
      {
        ...result,
        detail: {
          phase:
            step.phase === 'review'
              ? 'result'
              : step.action?.kind === 'navigate' && !step.before_observation_id
                ? 'start'
                : undefined,
          ...(name === 'browser.inspect'
            ? {
                condition: (input.condition as { kind: string }).kind,
                matched: output.result?.matched,
              }
            : {}),
          ...(selection?.label ? { target: selection.label } : {}),
          expected_effect: step.expected_effect,
          ...(step.action?.kind === 'navigate'
            ? { destination: step.action.url }
            : {}),
          screenshot_id: this.current?.observation.screenshot_id,
        },
      },
      where,
    );
    if (fatal) throw fatal;
    return result;
  }

  complete(step: ReportStep) {
    step.after_observation_id ??= this.current?.observation.observation_id;
    step.record_id = this.persist(
      this.scope(step),
      {
        type:
          step.phase === 'review'
            ? 'review.step_recorded'
            : 'execution.step_recorded',
        ...step,
      },
      `${step.phase} 步骤：${step.summary}`,
    );
    this.emit(
      'agent.step.completed',
      {
        ...step,
        evidence_ids: [step.record_id],
      },
      this.scope(step),
    );
  }
}
