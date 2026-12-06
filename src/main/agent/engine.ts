import { randomUUID } from 'node:crypto';
import type {
  ArtifactView,
  CreateRunRequest,
  PublishedEvent,
  ReportAssertion,
  ReportCase,
  SiteSettings,
  Verdict,
} from '../../shared/contracts';
import { DesktopError } from '../errors';
import { matches, type Observation, type Session } from './browser';
import { decisionSchema, planSchema, type Action, type Plan } from './protocol';
import type { Model } from './model';

export const limits = { steps: 16, actions: 35, cases: 8, seconds: 120 };

type Scope = Pick<ArtifactView, 'case_id' | 'step_id' | 'tool_call_id'>;
type Emit = (
  type: string,
  payload?: PublishedEvent['payload'],
  scope?: Partial<Scope>,
) => void;
type Save = (
  scope: Scope,
  kind: 'observation' | 'screenshot',
  bytes: Buffer,
) => string;
type Checkpoint = Plan['cases'][number]['checkpoints'][number];
type Step = ReportCase['steps'][number];

const navigationActions = new Set([
  'navigate',
  'click',
  'fill',
  'fill_secret',
  'select_option',
]);

export interface EngineInput {
  request: CreateRunRequest;
  site: SiteSettings;
  model: Model;
  session: () => Promise<Session>;
  signal: AbortSignal;
  clean: (value: string) => string;
  emit: Emit;
  save: Save;
  cases: ReportCase[];
}

export function verdictFor(cases: ReportCase[]): Verdict {
  return (
    (['failed', 'blocked', 'inconclusive', 'passed'] as const).find((verdict) =>
      cases.some((result) => result.verdict === verdict),
    ) ?? 'inconclusive'
  );
}

function memory(input: unknown, observation: Observation) {
  const base = JSON.stringify(input);
  const remaining = Math.max(0, 20_000 - Buffer.byteLength(base));
  const aria = Buffer.from(observation.aria)
    .subarray(0, remaining)
    .toString('utf8');
  return JSON.stringify({
    state: input,
    observation: {
      ...observation,
      aria,
      truncated: observation.truncated || aria !== observation.aria,
    },
  });
}

function errorCode(error: unknown) {
  if (error instanceof DesktopError) return error.code;
  const message = error instanceof Error ? error.message : '';
  if (message.includes('strict mode violation')) return 'AMBIGUOUS_LOCATOR';
  if (message.includes('Timeout')) return 'TOOL_TIMEOUT';
  return 'BROWSER_ACTION_FAILED';
}

/** Execute cases from fresh browser contexts and retain evidence as each check is made. */
export async function runEngine(input: EngineInput) {
  const { model, session, request, site, signal, clean, emit, save, cases } =
    input;
  const scope = (
    caseId: string | null,
    stepId: string | null,
    callId: string | null,
  ): Scope => ({
    case_id: caseId,
    step_id: stepId,
    tool_call_id: callId,
  });
  const evidence = (where: Scope, value: unknown) =>
    save(where, 'observation', Buffer.from(JSON.stringify(value)));
  let actionsUsed = 0;
  async function begin(browser: Session) {
    if (++actionsUsed > limits.actions)
      throw new DesktopError('ACTION_BUDGET', '已达到浏览器操作预算');
    await browser.navigate(request.target_url);
  }
  const discovery = await session();
  let first: Observation;
  try {
    await begin(discovery);
    first = await discovery.observe();
    evidence(scope(null, null, null), first);
  } finally {
    await discovery.close();
  }
  const goal = clean(request.goal);
  const expected = clean(request.expected_behavior);
  const plan = await model.generate(
    'Plan web functional test cases from the first screen and user request. Do not invent UI facts. Use during checkpoints for transient evidence and final checkpoints for outcomes. Only plan cases needed to cover the request.',
    memory({ goal, expected }, first),
    planSchema,
  );
  emit('plan.created', { total_cases: plan.cases.length });

  for (const planned of plan.cases) {
    signal.throwIfAborted();
    const result: ReportCase = {
      case_id: randomUUID(),
      name: clean(planned.name),
      expected_behavior: clean(planned.expected),
      preconditions: planned.preconditions.map(clean),
      reason: null,
      steps: [],
      assertions: [],
      verdict: null,
    };
    cases.push(result);
    emit(
      'case.started',
      { name: result.name },
      scope(result.case_id, null, null),
    );
    const browser = await session();
    const recent: { action: string; error: string | null; summary: string }[] =
      [];
    const checks = planned.checkpoints.map(
      (checkpoint, index) =>
        ({
          assertion_id: `check-${index + 1}`,
          expected:
            typeof checkpoint.condition.expected === 'string'
              ? clean(checkpoint.condition.expected)
              : checkpoint.condition.expected,
          actual: null,
          passed: null,
          evidence_ids: [],
        }) satisfies ReportAssertion,
    ) as ReportAssertion[];
    result.assertions = checks;

    function newStep(summary: string): Step {
      const step: Step = { step_id: randomUUID(), summary, tool_calls: [] };
      result.steps.push(step);
      emit(
        'agent.step.started',
        { summary },
        scope(result.case_id, step.step_id, null),
      );
      return step;
    }

    async function tool(
      step: Step,
      name: string,
      execute: (where: Scope) => Promise<string[]>,
      detail: Record<string, unknown> = {},
    ) {
      const callId = randomUUID();
      const where = scope(result.case_id, step.step_id, callId);
      emit('tool.called', { tool_call_id: callId, tool: name }, where);
      const start = Date.now();
      let ids: string[] = [];
      let error: string | null = null;
      try {
        ids = await execute(where);
      } catch (cause) {
        signal.throwIfAborted();
        if (
          cause instanceof DesktopError &&
          cause.code === 'ARTIFACT_WRITE_FAILED'
        )
          throw cause;
        error = errorCode(cause);
      }
      const summary = {
        tool_call_id: callId,
        tool: name,
        duration_ms: Date.now() - start,
        success: error === null,
        error_code: error,
        evidence_ids: ids,
      };
      step.tool_calls.push(summary);
      emit('tool.completed', { ...summary, detail }, where);
      return error;
    }

    async function check(
      step: Step,
      checkpoint: Checkpoint,
      index: number,
      wait: boolean,
    ) {
      const current = checks[index];
      if (checkpoint.when === 'during' && current.passed === true) return;
      await tool(
        step,
        'browser.inspect',
        async (where) => {
          const actual = await browser.check(checkpoint.condition, wait);
          const matched = matches(checkpoint.condition, actual);
          const proof = evidence(where, {
            condition: checkpoint.condition.kind,
            expected: current.expected,
            actual: typeof actual === 'string' ? clean(actual) : actual,
            matched,
          });
          current.actual = typeof actual === 'string' ? clean(actual) : actual;
          current.passed = matched;
          current.evidence_ids = [proof];
          return [proof];
        },
        {
          phase: checkpoint.when === 'during' ? 'check' : 'result',
          condition: checkpoint.condition.kind,
        },
      );
    }

    try {
      const startup = newStep('打开测试页面并读取初始状态');
      const startError = await tool(startup, 'browser.navigate', async () => {
        await begin(browser);
        return [];
      });
      if (startError) throw new DesktopError(startError, '无法打开测试页面');
      let observation = await browser.observe();
      evidence(scope(result.case_id, startup.step_id, null), observation);
      for (const [index, checkpoint] of planned.checkpoints.entries()) {
        if (checkpoint.when === 'during')
          await check(startup, checkpoint, index, false);
      }
      let stopReason: 'finished' | 'blocked' | 'step_limit' = 'step_limit';
      for (
        let turn = 0;
        turn < (request.options?.max_steps_per_case ?? limits.steps);
        turn++
      ) {
        signal.throwIfAborted();
        const next = await model.generate(
          'Choose one allowed browser action using the latest observation. Use exact labels/roles. Explain the observed reason in one short sentence. Inspect a checkpoint by zero-based index. Say blocked if the test requires a capability unavailable here. Finish only when the requested actions are complete.',
          memory(
            {
              goal,
              expected,
              case: planned,
              allowed: [
                ...site.actions,
                'observe',
                'inspect',
                'finish',
                'blocked',
                ...(site.screenshots ? ['screenshot'] : []),
              ],
              credentials: site.credentials
                .filter((item) => Boolean(item.secret))
                .map(({ ref, label }) => ({ ref, label })),
              checks: checks.map(({ passed, actual, evidence_ids }) => ({
                passed,
                actual,
                evidence_ids,
              })),
              recent,
            },
            observation,
          ),
          decisionSchema,
        );
        const { action } = next;
        const step = newStep(clean(next.summary));
        if (action.kind === 'finish' || action.kind === 'blocked') {
          stopReason = action.kind === 'finish' ? 'finished' : 'blocked';
          if (stopReason === 'blocked')
            result.reason = '目前的页面操作能力不足以完成该用例';
          break;
        }
        let error: string | null = null;
        if (action.kind === 'inspect') {
          const checkpoint = planned.checkpoints[action.index];
          if (checkpoint) await check(step, checkpoint, action.index, true);
          else error = 'INVALID_ARGUMENTS';
        } else {
          if (
            navigationActions.has(action.kind) &&
            ++actionsUsed > limits.actions
          ) {
            stopReason = 'blocked';
            result.reason = '已达到浏览器操作预算';
            break;
          }
          const toolName = action.kind === 'fill_secret' ? 'fill' : action.kind;
          error = await tool(step, `browser.${toolName}`, async (where) => {
            if (action.kind === 'screenshot')
              return [save(where, 'screenshot', await browser.screenshot())];
            if (navigationActions.has(action.kind)) {
              const cleaned: Action =
                action.kind === 'fill'
                  ? { ...action, value: clean(action.value) }
                  : action;
              await browser.act(cleaned);
            }
            observation = await browser.observe();
            return [evidence(where, observation)];
          });
          if (error && action.kind !== 'screenshot') {
            const refreshed = await browser.observe().catch(() => null);
            if (refreshed) observation = refreshed;
          }
        }
        recent.push({
          action: action.kind,
          error,
          summary: clean(next.summary),
        });
        if (recent.length > 4) recent.shift();
        for (const [index, checkpoint] of planned.checkpoints.entries()) {
          if (checkpoint.when === 'during')
            await check(step, checkpoint, index, false);
        }
      }
      if (stopReason === 'step_limit') result.reason = '已达到用例步骤上限';
      const final = newStep('核对用例的检查点');
      for (const [index, checkpoint] of planned.checkpoints.entries()) {
        if (checkpoint.when === 'final')
          await check(final, checkpoint, index, stopReason === 'finished');
        // An unobserved transient event is insufficient evidence of a mismatch.
        if (checkpoint.when === 'during' && checks[index].passed === false)
          checks[index].passed = null;
      }
      if (site.screenshots) {
        await tool(final, 'browser.screenshot', async (where) => [
          save(where, 'screenshot', await browser.screenshot()),
        ]);
      }
      result.verdict =
        stopReason === 'blocked'
          ? 'blocked'
          : stopReason === 'step_limit'
            ? 'inconclusive'
            : checks.some((item) => item.passed === false)
              ? 'failed'
              : checks.every((item) => item.passed === true)
                ? 'passed'
                : 'inconclusive';
      emit(
        'case.verified',
        { verdict: result.verdict },
        scope(result.case_id, null, null),
      );
    } finally {
      await browser.close();
    }
  }
  return verdictFor(cases);
}
