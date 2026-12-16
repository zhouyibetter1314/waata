import { randomUUID } from 'node:crypto';
import type {
  CreateRunRequest,
  ReportCase,
  Verdict,
} from '../../shared/contracts';
import { actions as browserActions } from '../../shared/validation';
import { DesktopError } from '../errors';
import type { Session } from './browser';
import { decisionSchema, type ExecutionStopReason } from './protocol';
import type { Model } from './model';
import { runReview } from './review';
import { Trace, type Emit, type Save } from './trace';
import { limits, reviewReserve, reviewTurns } from './budget';
import { decisionContext, instruction } from './context';
import { repeated } from './feedback';
import type { Focus } from './observation';
export { limits } from './budget';

export interface EngineInput {
  request: CreateRunRequest;
  model: Model;
  session: () => Promise<Session>;
  signal: AbortSignal;
  emit: Emit;
  save: Save;
  /** Load a saved screenshot by ID; review first checks the run-local evidence index. */
  read: (id: string) => Buffer;
  cases: ReportCase[];
}

export function verdictFor(cases: ReportCase[]): Verdict {
  return (
    (['failed', 'blocked', 'inconclusive', 'passed'] as const).find((verdict) =>
      cases.some((result) => result.verdict === verdict),
    ) ?? 'inconclusive'
  );
}

/** Run one continuous observe/decide/act trajectory, then review it in the same browser session. */
export async function runEngine(input: EngineInput) {
  const { model, session, request, signal, emit, save, read, cases } = input;
  signal.throwIfAborted();
  const exploring = request.mode === 'explore';
  const result: ReportCase = {
    case_id: randomUUID(),
    name: (request.title ?? request.goal).slice(0, 300),
    expected_behavior: request.expected_behavior ?? '',
    preconditions: [],
    reason: null,
    steps: [],
    assertions: [],
    verdict: null,
  };
  cases.push(result);
  emit(
    'case.started',
    { name: result.name, total_cases: 1 },
    { case_id: result.case_id },
  );
  const browser = await session();
  const trace = new Trace(
    browser,
    result,
    signal,
    model.visionEnabled,
    emit,
    save,
  );
  // 执行阶段只使用显式进度和当前页面，审查单独保留调用预算。
  const conversation = model.createConversation(
    exploring ? undefined : reviewReserve(request),
  );
  let focus: Focus | undefined;
  let actionsUsed = 1;
  let stopReason: ExecutionStopReason = 'step_limit';
  try {
    const startup = trace.step('execution', '打开目标页面并读取初始状态');
    startup.action = { kind: 'navigate', url: request.target_url };
    const start = await trace.tool(
      startup,
      'browser.navigate',
      { ...startup.action },
      async () => {
        // 在这一个会话中导航；后续登录、表单和结果页共享相同的 context。
        await browser.navigate(request.target_url);
        return { result: { action_completed: true } };
      },
      true,
    );
    trace.complete(startup);
    if (!start.success)
      throw new DesktopError(start.error_code!, '无法打开测试页面');

    for (
      let turn = 0;
      turn < (request.options?.max_steps_per_case ?? limits.steps);
      turn++
    ) {
      signal.throwIfAborted();
      const decisionId = randomUUID();
      const observation = trace.current!.observation;
      const context = decisionContext(
        request,
        observation,
        result.steps,
        !!trace.current!.image,
        focus,
      );
      let next;
      try {
        next = await conversation.generate(
          instruction,
          JSON.stringify(context),
          decisionSchema,
          trace.current!.image,
          decisionId,
        );
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof DesktopError) || error.code !== 'MODEL_BUDGET')
          throw error;
        stopReason = 'model_budget';
        result.reason = '执行达到模型预算，转入最终审查';
        break;
      }
      // The serial loop keeps this observation current until Trace captures the action result.
      const step = trace.step('execution', next.summary);
      step.decision_id = decisionId;
      step.action = next.action;
      step.expected_effect = next.expected_effect;
      focus = undefined;
      const action = next.action;
      if (action.kind === 'finish' || action.kind === 'blocked') {
        stopReason = action.kind === 'finish' ? 'finished' : 'blocked';
        result.reason = next.summary;
        await trace.tool(step, 'browser.observe', {}, async () => ({}), true);
        trace.complete(step);
        break;
      }
      if (
        (browserActions as readonly string[]).includes(action.kind) &&
        ++actionsUsed > limits.actions
      ) {
        stopReason = 'action_budget';
        result.reason = '已达到浏览器操作预算';
        trace.complete(step);
        break;
      }
      await trace.tool(
        step,
        `browser.${action.kind}`,
        { ...action },
        async () => {
          const refs = new Set(context.observation.snapshot?.map((n) => n.ref));
          if (
            ('ref' in action && action.ref && !refs.has(action.ref)) ||
            ('to_ref' in action && !refs.has(action.to_ref))
          )
            throw new DesktopError(
              'STALE_TARGET',
              '请从本轮快照中选择有效的元素引用',
            );
          if (!context.allowed_actions.includes(action.kind))
            throw new DesktopError('ACTION_NOT_ALLOWED', '本轮未提供该动作');
          if (
            action.kind === 'find' ||
            action.kind === 'expand' ||
            action.kind === 'observe'
          ) {
            focus = action;
            return {};
          }
          if ((browserActions as readonly string[]).includes(action.kind)) {
            const outcome = await browser.act(action);
            return { result: { action_completed: true, ...outcome } };
          }
          return {};
        },
        true,
      );
      trace.complete(step);
      if (repeated(result.steps) >= 3) {
        stopReason = 'blocked';
        result.reason = '连续三次尝试相同动作，未观察到进展';
        break;
      }
    }
    if (stopReason === 'step_limit') result.reason = '已达到执行步骤上限';
    emit(
      'execution.stopped',
      {
        reason: stopReason,
        summary: result.reason,
        observation_id: trace.current!.observation.observation_id,
      },
      trace.scope(),
    );
    if (!exploring) {
      const maxTurns = reviewTurns(result.steps.length);
      emit(
        'review.started',
        {
          stop_reason: stopReason,
          max_turns: maxTurns,
          execution_steps: result.steps.length,
        },
        trace.scope(),
      );
      await runReview(
        trace,
        request,
        model,
        signal,
        read,
        stopReason,
        maxTurns,
      );
      emit(
        'review.completed',
        {
          verdict: result.verdict,
          summary: result.reason,
          diagnostics: result.review?.diagnostics,
          findings: result.review?.findings.map(
            ({ requirement_id, verdict }) => ({ requirement_id, verdict }),
          ),
        },
        trace.scope(),
      );
    }
    emit(
      exploring ? 'case.completed' : 'case.verified',
      {
        verdict: result.verdict,
        summary: result.reason,
      },
      trace.scope(),
    );
    return exploring ? null : verdictFor(cases);
  } finally {
    await browser.close();
  }
}
