import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { toJSONSchema, type ZodType } from 'zod';
import type { ReportCase, PublishedEvent } from '../src/shared/contracts';
import type { RuntimeObservation } from '../src/shared/runtime';
import type { Session } from '../src/main/agent/browser';
import { runEngine } from '../src/main/agent/engine';
import { DesktopError } from '../src/main/errors';

type Input = {
  type: string;
  observation: RuntimeObservation;
  task: { goal: string; expected_behavior: string };
  trajectory: {
    step_id: string;
    after_observation_id: string;
    record_id: string;
  }[];
  evidence_index: { evidence_id: string; kind: string }[];
  tool_result: Record<string, unknown>;
  recent_steps: ReportCase['steps'];
};
type Answer =
  | Record<string, unknown>
  | Error
  | ((input: Input) => Record<string, unknown>);
const finish = { summary: 'Actions complete', action: { kind: 'finish' } };
const fill = {
  summary: 'Fill the observed password field',
  action: {
    kind: 'fill',
    ref: 'e1',
    value: 'qa?&"password',
  },
};
const inspect = {
  summary: 'Check the observed page title',
  action: {
    kind: 'inspect',
    condition: { kind: 'title_equals', expected: 'Logged in' },
  },
};
function verdict(input: Input, result = 'passed', evidenceIds?: string[]) {
  return {
    summary: `Review ${result}`,
    action: {
      kind: 'finish',
      verdict: result,
      findings: ['goal', 'expected_behavior'].map((id) => ({
        requirement_id: id,
        verdict: result,
        reason: `Observed result: ${input.observation.title}`,
        step_ids: [input.trajectory.at(-1)!.step_id],
        evidence_ids: evidenceIds ?? [input.observation.observation_id],
      })),
      missing_evidence: [],
    },
  };
}
function fixture(
  execution: Answer[],
  review: Answer[] = [verdict],
  visionEnabled = false,
) {
  const page = {
    url: 'http://localhost/login',
    title: 'Logged in',
    aria: 'Password textbox',
    snapshot: [{ role: 'textbox', name: 'Password', ref: 'e1', depth: 0 }],
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0 },
    truncated: false,
  };
  const browser: Session = {
    navigate: vi.fn(async () => {}),
    observe: vi.fn(async () => ({ ...page })),
    act: vi.fn(async () => {}),
    check: vi.fn(async () => page.title),
    screenshot: vi.fn(async () => Buffer.from(`PNG:${page.title}`)),
    close: vi.fn(async () => {}),
  };
  const cases: ReportCase[] = [];
  const events: { type: string; payload: PublishedEvent['payload'] }[] = [];
  const artifacts = new Map<string, { kind: string; bytes: Buffer }>();
  const prompts: { input: Input; conversation: number; image?: Buffer }[] = [];
  let conversations = 0;
  const model = {
    visionEnabled,
    createConversation: vi.fn(() => {
      const index = conversations++;
      const script = [...(index === 0 ? execution : review)];
      return {
        async generate<T>(
          _instruction: string,
          text: string,
          schema: ZodType<T>,
          image?: Buffer,
        ): Promise<T> {
          toJSONSchema(schema);
          const input = JSON.parse(text) as Input;
          prompts.push({ input, conversation: index, image });
          const answer = script.shift();
          if (answer instanceof Error) throw answer;
          const value = typeof answer === 'function' ? answer(input) : answer;
          return schema.parse(value);
        },
      };
    }),
  };
  const stop = new AbortController();
  const input: Parameters<typeof runEngine>[0] = {
    request: {
      target_url: page.url,
      goal: 'Login with qa?&"password',
      expected_behavior: 'Logged in',
    },
    model,
    signal: stop.signal,
    session: vi.fn(async () => browser),
    cases,
    emit: (type, payload = {}) => events.push({ type, payload }),
    save: (_scope, kind, bytes) => {
      const id = randomUUID();
      artifacts.set(id, { kind, bytes });
      return id;
    },
    read: (id) => artifacts.get(id)!.bytes,
  };
  return {
    input,
    model,
    browser,
    page,
    cases,
    prompts,
    events,
    artifacts,
    stop,
  };
}

test('executes without a plan in one session and saves exact actions and before/after evidence', async () => {
  const f = fixture([fill, finish]);
  expect(await runEngine(f.input)).toBe('passed');
  expect(f.input.session).toHaveBeenCalledOnce();
  expect(f.browser.navigate).toHaveBeenCalledOnce();
  expect(f.browser.close).toHaveBeenCalledOnce();
  expect(f.model.createConversation).toHaveBeenCalledTimes(2);
  expect(f.prompts.map((prompt) => prompt.input.type)).toEqual([
    'execution.decide',
    'execution.decide',
    'review.decide',
  ]);
  expect(f.events.some((event) => event.type === 'plan.created')).toBe(false);
  expect(f.browser.act).toHaveBeenCalledWith(fill.action);
  const step = f.cases[0].steps.find((step) => step.action?.kind === 'fill')!;
  expect(step).toMatchObject({
    phase: 'execution',
    action: fill.action,
    tool_calls: [{ input: fill.action, success: true }],
  });
  expect(step.before_observation_id).not.toBe(step.after_observation_id);
  expect(f.artifacts.has(step.before_observation_id!)).toBe(true);
  expect(f.artifacts.has(step.after_observation_id!)).toBe(true);
  expect(
    JSON.parse(f.artifacts.get(step.record_id!)!.bytes.toString()),
  ).toMatchObject({ action: fill.action });
  expect(f.cases[0]).toMatchObject({
    expected_behavior: f.input.request.expected_behavior,
    preconditions: [],
    review: {
      stop_reason: 'finished',
      findings: [
        { requirement_id: 'goal' },
        { requirement_id: 'expected_behavior' },
      ],
    },
  });
  expect(f.cases[0].assertions.map((assertion) => assertion.expected)).toEqual([
    f.input.request.goal,
    f.input.request.expected_behavior,
  ]);
  expect(f.prompts[1].input.task).toMatchObject({
    goal: f.input.request.goal,
    expected_behavior: f.input.request.expected_behavior,
  });
});

for (const vision of [false, true]) {
  test(`saves screenshots and gates model image input (${vision})`, async () => {
    const f = fixture([finish], [verdict], vision);
    await runEngine(f.input);
    expect(f.prompts.every((prompt) => !!prompt.image === vision)).toBe(true);
    expect(
      [...f.artifacts.values()].filter(
        (artifact) => artifact.kind === 'screenshot',
      ),
    ).toHaveLength(2);
    expect(
      f.cases[0].steps.filter((step) => step.phase === 'execution'),
    ).toHaveLength(2);
  });
}

test('reviews saved steps, historical observations and screenshots, then checks the live page', async () => {
  const feedback: Record<string, unknown>[] = [];
  const f = fixture(
    [fill, finish],
    [
      (input) => ({
        summary: 'Read the initial step',
        action: { kind: 'read_step', step_id: input.trajectory[0].step_id },
      }),
      (input) => {
        feedback.push(input.tool_result);
        return {
          summary: 'Read the initial page',
          action: {
            kind: 'read_evidence',
            evidence_id: input.trajectory[0].after_observation_id,
          },
        };
      },
      (input) => {
        feedback.push(input.tool_result);
        return {
          summary: 'Read the historical screenshot',
          action: {
            kind: 'read_evidence',
            evidence_id: input.evidence_index.find(
              (entry) => entry.kind === 'screenshot',
            )!.evidence_id,
          },
        };
      },
      (input) => {
        feedback.push(input.tool_result);
        return inspect;
      },
      (input) =>
        verdict(input, 'passed', [String(input.tool_result.evidence_id)]),
    ],
    true,
  );
  await runEngine(f.input);
  expect(feedback[0]).toHaveProperty('step');
  expect(feedback[1]).toHaveProperty('data.aria');
  expect(feedback[2]).toMatchObject({
    image_attached: true,
    kind: 'screenshot',
  });
  expect(f.browser.check).toHaveBeenCalledWith(inspect.action.condition, true);
  expect(f.cases[0].verdict).toBe('passed');
  expect(
    f.cases[0].steps.filter((step) => step.phase === 'review'),
  ).toHaveLength(5);
  const proof = f.cases[0].assertions[0].evidence_ids[0];
  expect(JSON.parse(f.artifacts.get(proof)!.bytes.toString())).toMatchObject({
    actual: 'Logged in',
    matched: true,
  });
});

test('rejects invented citations and allows a corrected review instead of accepting a false pass', async () => {
  const f = fixture(
    [finish],
    [
      (input) => verdict(input, 'passed', [randomUUID()]),
      (input) => {
        expect(input.tool_result).toHaveProperty(
          'error',
          'INVALID_REVIEW_RESULT',
        );
        return verdict(input);
      },
    ],
  );
  expect(await runEngine(f.input)).toBe('passed');
  expect(
    f.events.some(
      (event) =>
        event.type === 'tool.completed' &&
        event.payload.tool === 'review.validate',
    ),
  ).toBe(true);
});

test('does not accept a pass that cites a mismatching programmatic check', async () => {
  const f = fixture(
    [fill, finish],
    [
      inspect,
      (input) =>
        verdict(input, 'passed', [String(input.tool_result.evidence_id)]),
      (input) => {
        expect(input.tool_result).toHaveProperty(
          'error',
          'INVALID_REVIEW_RESULT',
        );
        const evidence = [...f.artifacts].find(
          ([, entry]) =>
            entry.kind === 'observation' &&
            entry.bytes.toString().includes('"matched":false'),
        )!;
        return verdict(input, 'failed', [evidence[0]]);
      },
    ],
  );
  vi.mocked(f.browser.check).mockResolvedValue('Login form');
  expect(await runEngine(f.input)).toBe('failed');
  expect(
    f.cases[0].steps.find((step) => step.action?.kind === 'fill')!.tool_calls[0]
      .success,
  ).toBe(true);
  expect(
    f.cases[0].assertions.every((assertion) => assertion.passed === false),
  ).toBe(true);
});

test('keeps transient evidence available after the final page has changed', async () => {
  const f = fixture(
    [fill, finish],
    [
      (input) => ({
        summary: 'Read transient observation',
        action: {
          kind: 'read_evidence',
          evidence_id: input.trajectory[1].after_observation_id,
        },
      }),
      (input) => {
        expect(input.tool_result).toMatchObject({
          data: { aria: 'status: Saved successfully' },
        });
        return verdict(input, 'passed', [
          String(input.tool_result.evidence_id),
        ]);
      },
    ],
  );
  vi.mocked(f.browser.observe)
    .mockResolvedValueOnce({ ...f.page, aria: 'Initial page' })
    .mockResolvedValueOnce({ ...f.page, aria: 'status: Saved successfully' });
  expect(await runEngine(f.input)).toBe('passed');
  expect(f.prompts.at(-1)!.input.observation.aria).toBe('Password textbox');
});

test('records a failed action and supplies a fresh observation for recovery', async () => {
  const f = fixture([fill, finish]);
  vi.mocked(f.browser.act).mockRejectedValueOnce(
    new Error('Timeout waiting for field'),
  );
  expect(await runEngine(f.input)).toBe('passed');
  const failed = f.cases[0].steps.find((step) => step.action?.kind === 'fill')!;
  expect(failed.tool_calls[0]).toMatchObject({
    success: false,
    error_code: 'TOOL_TIMEOUT',
  });
  expect(failed.after_observation_id).toBeTruthy();
  expect(f.cases[0].steps[2].before_observation_id).toBe(
    failed.after_observation_id,
  );
});

for (const reason of ['step_limit', 'model_budget'] as const) {
  test(`hands execution exhaustion to review without reporting a pass (${reason})`, async () => {
    const f = fixture(
      reason === 'model_budget'
        ? [new DesktopError('MODEL_BUDGET', 'budget')]
        : [fill],
    );
    f.input.request.options = { max_steps_per_case: 1 };
    expect(await runEngine(f.input)).toBe('inconclusive');
    expect(f.cases[0].review?.stop_reason).toBe(reason);
    expect(f.browser.close).toHaveBeenCalledOnce();
    expect(f.model.createConversation).toHaveBeenNthCalledWith(1, {
      requests: 24,
      bytes: 24 * 128 * 1024,
    });
  });
}

test('enforces the browser action budget and still reviews the saved trajectory', async () => {
  const f = fixture(
    Array.from({ length: 40 }, (_, i) => ({
      ...fill,
      action: { ...fill.action, value: String(i) },
    })),
  );
  f.input.request.options = { max_steps_per_case: 50 };
  expect(await runEngine(f.input)).toBe('blocked');
  expect(f.browser.act).toHaveBeenCalledTimes(34);
  expect(f.cases[0].review?.stop_reason).toBe('action_budget');
});

test('returns inconclusive when the reviewer has no remaining model budget', async () => {
  const f = fixture([finish], [new DesktopError('MODEL_BUDGET', 'budget')]);
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(f.cases[0].review?.missing_evidence).not.toEqual([]);
  expect(
    f.cases[0].assertions.every((assertion) => assertion.passed === null),
  ).toBe(true);
});

test('bounds reviewer tool requests and treats missing evidence as inconclusive', async () => {
  const f = fixture(
    [finish],
    [
      ...Array.from({ length: 6 }, () => ({
        summary: 'Unknown evidence',
        action: { kind: 'read_evidence', evidence_id: randomUUID() },
      })),
      ...Array.from(
        { length: 2 },
        () => (input: Input) => verdict(input, 'passed', []),
      ),
    ],
  );
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(
    f.cases[0].steps.filter((step) => step.phase === 'review'),
  ).toHaveLength(8);
  for (const prompt of f.prompts.slice(-2))
    expect(prompt.input).toMatchObject({
      allowed_actions: ['finish'],
      review_budget: { finalization_required: true },
    });
  expect(f.browser.act).not.toHaveBeenCalled();
});

test('requires both original requirements and evidence for definitive findings', async () => {
  const f = fixture(
    [finish],
    Array.from({ length: 12 }, () => (input: Input) => {
      const answer = verdict(input, 'passed', []);
      answer.action.findings[1].requirement_id = 'goal';
      return answer;
    }),
  );
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(
    f.cases[0].assertions.every((assertion) => assertion.passed === null),
  ).toBe(true);
});

test('exploration uses one conversation without review or business assertions', async () => {
  const f = fixture([fill, finish]);
  f.input.request = {
    target_url: f.page.url,
    goal: 'Explore',
    mode: 'explore',
  };
  expect(await runEngine(f.input)).toBeNull();
  expect(f.model.createConversation).toHaveBeenCalledOnce();
  expect(f.cases[0]).toMatchObject({
    verdict: null,
    assertions: [],
    reason: finish.summary,
  });
  expect(f.cases[0].review).toBeUndefined();
  expect(f.events.some((event) => event.type === 'review.started')).toBe(false);
});

for (const phase of ['execution', 'review']) {
  test(`cancellation interrupts ${phase} and closes the shared session`, async () => {
    const f = fixture(phase === 'execution' ? [fill] : [finish], [inspect]);
    const abort = async () => {
      f.stop.abort();
      throw new Error('Browser closed');
    };
    if (phase === 'execution')
      vi.mocked(f.browser.act).mockImplementation(abort);
    else vi.mocked(f.browser.check).mockImplementation(abort);
    await expect(runEngine(f.input)).rejects.toThrow();
    expect(f.browser.close).toHaveBeenCalledOnce();
    expect(f.cases[0].verdict).toBeNull();
  });
}

test('binds each decision to the current observation without asking the model to copy IDs', async () => {
  const f = fixture([fill, finish]);
  await runEngine(f.input);
  const [startup, first, second] = f.cases[0].steps;
  expect(first.before_observation_id).toBe(startup.after_observation_id);
  expect(second.before_observation_id).toBe(first.after_observation_id);
  expect(first.decision_id).toBeTruthy();
  expect(second.decision_id).toBeTruthy();
  expect(first.decision_id).not.toBe(second.decision_id);
  for (const step of [first, second]) {
    const saved = JSON.parse(
      f.artifacts.get(step.record_id!)!.bytes.toString(),
    );
    expect(saved).toMatchObject({
      decision_id: step.decision_id,
      before_observation_id: step.before_observation_id,
    });
  }
});

test('review cannot issue mutating browser actions', async () => {
  const f = fixture([finish], [fill]);
  await expect(runEngine(f.input)).rejects.toThrow();
  expect(f.browser.act).not.toHaveBeenCalled();
  expect(f.browser.close).toHaveBeenCalledOnce();
});

test('a vision screenshot failure closes the session and never silently switches to text', async () => {
  const f = fixture([finish], [verdict], true);
  vi.mocked(f.browser.screenshot).mockRejectedValue(
    new Error('capture failed'),
  );
  await expect(runEngine(f.input)).rejects.toMatchObject({
    code: 'MODEL_IMAGE',
  });
  expect(f.prompts).toEqual([]);
  expect(f.browser.close).toHaveBeenCalledOnce();
});

test('artifact failures abort instead of reviewing incomplete evidence', async () => {
  const f = fixture([finish]);
  f.input.save = () => {
    throw new DesktopError('ARTIFACT_WRITE_FAILED', 'disk full');
  };
  await expect(runEngine(f.input)).rejects.toMatchObject({
    code: 'ARTIFACT_WRITE_FAILED',
  });
  expect(f.browser.close).toHaveBeenCalledOnce();
});

test('provides browser summaries for historical citations without extra calls', async () => {
  const f = fixture(
    [fill, finish],
    [
      (input) => {
        expect(input.trajectory[0]).toMatchObject({
          action: 'navigate',
          after: { url: 'http://localhost/login' },
          aria: 'Password textbox',
        });
        return verdict(input, 'passed', [
          input.trajectory[0].after_observation_id,
        ]);
      },
    ],
  );
  expect(await runEngine(f.input)).toBe('passed');
  expect(
    f.prompts.filter((p) => p.input.type === 'review.decide'),
  ).toHaveLength(1);
});

test('records an action when its subsequent page observation fails', async () => {
  const f = fixture([fill]);
  vi.mocked(f.browser.observe)
    .mockResolvedValueOnce(f.page)
    .mockRejectedValueOnce(new Error('page closed'));
  await expect(runEngine(f.input)).rejects.toThrow('page closed');
  const action = f.cases[0].steps.find((step) => step.action?.kind === 'fill')!;
  expect(action.tool_calls[0]).toMatchObject({
    input: fill.action,
    success: false,
    error_code: 'BROWSER_ACTION_FAILED',
    result: { action_completed: true },
  });
  expect(action.after_observation_id).toBeUndefined();
  expect(f.browser.close).toHaveBeenCalledOnce();
});

test('keeps the model response intact when runtime rejects a pass after blocked execution', async () => {
  const f = fixture([
    { summary: 'Unsupported capability', action: { kind: 'blocked' } },
  ]);
  expect(await runEngine(f.input)).toBe('blocked');
  expect(f.cases[0].review?.findings[0].verdict).toBe('blocked');
  const response = [...f.cases[0].steps]
    .reverse()
    .find((step) => step.phase === 'review')!.action;
  expect(response).toMatchObject({
    kind: 'finish',
    findings: [{ verdict: 'passed' }, { verdict: 'passed' }],
  });
});

test('rejects invented refs and recovers from the fresh observation', async () => {
  const f = fixture([
    { ...fill, action: { ...fill.action, ref: 'e77' } },
    fill,
    finish,
  ]);
  expect(await runEngine(f.input)).toBe('passed');
  expect(f.browser.act).toHaveBeenCalledExactlyOnceWith(fill.action);
  expect(f.prompts[1].input.recent_steps.at(-1)).toMatchObject({
    error_code: 'STALE_TARGET',
  });
});

test('warns on repeated no-op actions and then stops the loop', async () => {
  const f = fixture([fill, fill, fill, finish]);
  expect(await runEngine(f.input)).toBe('blocked');
  expect(f.prompts[2].input).toHaveProperty('warning');
  expect(f.cases[0].review?.stop_reason).toBe('blocked');
});

test('never dispatches coordinate actions without a current image', async () => {
  const f = fixture([
    {
      summary: 'Guess a point',
      action: { kind: 'click_at', point: { x: 0, y: 0 } },
    },
    finish,
  ]);
  await runEngine(f.input);
  expect(f.browser.act).not.toHaveBeenCalled();
  expect(f.prompts[1].input.recent_steps.at(-1)).toMatchObject({
    error_code: 'ACTION_NOT_ALLOWED',
  });
});

test('only exposes results of a focused search and carries the expected effect into the next decision', async () => {
  const f = fixture([
    {
      summary: 'Search for the field',
      action: { kind: 'find', text: 'Password' },
    },
    { ...fill, expected_effect: 'Field filled' },
    finish,
  ]);
  await runEngine(f.input);
  expect(f.prompts[1].input.observation).toMatchObject({
    focus: { kind: 'find', text: 'Password' },
    match_count: 1,
  });
  expect(f.prompts[2].input.recent_steps.at(-1)).toMatchObject({
    expected_effect: 'Field filled',
    changes: { changed: false },
  });
  expect(f.browser.act).toHaveBeenCalledExactlyOnceWith(fill.action);
});

test('keeps the current snapshot and three recent steps, compressing older steps', async () => {
  const f = fixture([
    ...Array.from({ length: 5 }, (_, i) => ({
      ...fill,
      action: { ...fill.action, value: String(i) },
    })),
    finish,
  ]);
  await runEngine(f.input);
  expect(f.prompts[5].input.recent_steps).toHaveLength(3);
  expect(f.prompts[5].input).toHaveProperty('progress.length', 3);
  expect(f.prompts[5].input).not.toHaveProperty('recent_steps.0.tool_calls');
});

test('supplies an unread screenshot once and requires a new finding', async () => {
  let id = '';
  const f = fixture(
    [fill, finish],
    [
      (input) => {
        id = input.evidence_index.find(
          (e) => e.kind === 'screenshot',
        )!.evidence_id;
        return verdict(input, 'passed', [id]);
      },
      (input) => {
        expect(input.tool_result).toMatchObject({
          issues: [
            { code: 'UNREAD_EVIDENCE', requirement_id: 'goal', ids: [id] },
            {
              code: 'UNREAD_EVIDENCE',
              requirement_id: 'expected_behavior',
              ids: [id],
            },
          ],
          supplemental_evidence: [{ status: 'attached', evidence_id: id }],
        });
        return verdict(input, 'passed', [id]);
      },
    ],
    true,
  );
  expect(await runEngine(f.input)).toBe('passed');
  expect(f.prompts.at(-1)?.image).toEqual(f.artifacts.get(id)?.bytes);
});

test('paginates long historical evidence and isolates invalid batch IDs', async () => {
  const unknown = randomUUID();
  const f = fixture(
    [finish],
    [
      (input) => ({
        summary: 'Read pages',
        action: {
          kind: 'read_evidence_batch',
          evidence_ids: [input.trajectory[0].after_observation_id, unknown],
        },
      }),
      (input) => {
        const items = input.tool_result.items as { next_offset: number }[];
        expect(items[1]).toMatchObject({ status: 'unavailable' });
        expect(Buffer.byteLength(JSON.stringify(items))).toBeLessThanOrEqual(
          32768,
        );
        expect(items[0].next_offset).toBeGreaterThan(0);
        return {
          summary: 'Continue',
          action: {
            kind: 'read_evidence',
            evidence_id: input.trajectory[0].after_observation_id,
            offset: items[0].next_offset,
          },
        };
      },
      (input) => {
        expect((input.tool_result.data as { aria: string }).aria).toContain(
          'Saved',
        );
        return verdict(input);
      },
    ],
  );
  vi.mocked(f.browser.observe).mockResolvedValueOnce({
    ...f.page,
    aria: '正文'.repeat(5000) + 'Saved',
  });
  expect(await runEngine(f.input)).toBe('passed');
});

test('retains the supported requirement when the other citation stays invalid', async () => {
  const invalid = randomUUID();
  const f = fixture(
    [finish],
    Array.from({ length: 8 }, () => (input: Input) => {
      const response = verdict(input);
      response.action.findings[0].evidence_ids = [invalid];
      return response;
    }),
  );
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(f.cases[0].assertions.map((a) => a.passed)).toEqual([null, true]);
  expect(f.cases[0].assertions[0].reason).toContain(invalid);
});

test.each([
  ['same card', '1', 'Confirm pickup at the north desk.', 'passed'],
  ['lost description', '1', '', 'failed'],
  ['different card', '2', 'Confirm pickup at the north desk.', 'inconclusive'],
])(
  '4GB-I01 provides identity and stored text after reopening: %s',
  async (_, id, text, expected) => {
    const click = { summary: 'Click', action: { kind: 'click', ref: 'e1' } };
    const description = 'Confirm pickup at the north desk.';
    const f = fixture(
      [fill, click, click, click, finish],
      [
        (input) => {
          const rows = input.trajectory as (Input['trajectory'][number] & {
            after: { url: string };
            aria: string;
          })[];
          expect(rows[2].aria).toContain(description);
          expect(rows[3].after.url).toContain('/boards/');
          const reopened = rows[4];
          const result =
            rows[2].after.url !== reopened.after.url
              ? 'inconclusive'
              : reopened.aria.includes(description)
                ? 'passed'
                : 'failed';
          return verdict(input, result, [
            rows[2].after_observation_id,
            rows[3].after_observation_id,
            reopened.after_observation_id,
          ]);
        },
      ],
    );
    f.input.request.goal = 'Save the Handover description';
    f.input.request.expected_behavior = description;
    const page = (path: string, aria: string) => ({
      ...f.page,
      url: 'http://localhost/' + path,
      aria,
    });
    for (const state of [
      page('cards/1', 'Handover'),
      page('cards/1', 'editor ' + description),
      page('cards/1', 'paragraph ' + description),
      page('boards/1', 'Inbox Handover'),
      page('cards/' + id, 'paragraph ' + text),
      page('cards/' + id, 'paragraph ' + text),
    ])
      vi.mocked(f.browser.observe).mockResolvedValueOnce(state);
    expect(await runEngine(f.input)).toBe(expected);
  },
);

test('keeps long execution trajectories bounded and reserves 24 review turns', async () => {
  const f = fixture(
    Array.from({ length: 50 }, (_, i) => ({
      summary: 'Search ' + i,
      action: { kind: 'find', text: String(i) },
    })),
    [
      (input) => {
        expect(input.trajectory).toHaveLength(51);
        expect(
          Buffer.byteLength(JSON.stringify(input.trajectory)),
        ).toBeLessThanOrEqual(65536);
        expect(input).toMatchObject({ review_budget: { max_turns: 24 } });
        return verdict(input, 'inconclusive');
      },
    ],
  );
  f.input.request.options = { max_steps_per_case: 50 };
  let n = 0;
  vi.mocked(f.browser.observe).mockImplementation(async () => ({
    ...f.page,
    title: String(n++),
    aria: '页面'.repeat(6000),
  }));
  expect(await runEngine(f.input)).toBe('inconclusive');
});

test('cannot pass a save requirement with a fill record alone', async () => {
  const f = fixture(
    [fill, finish],
    [
      (input) => verdict(input, 'passed', [input.trajectory[1].record_id]),
      (input) => {
        expect(input.tool_result).toMatchObject({
          issues: [
            { code: 'UNREAD_EVIDENCE' },
            { code: 'INSUFFICIENT_EVIDENCE' },
            { code: 'UNREAD_EVIDENCE' },
            { code: 'INSUFFICIENT_EVIDENCE' },
          ],
        });
        return verdict(input, 'inconclusive', []);
      },
    ],
  );
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(f.cases[0].review?.diagnostics).toMatchObject({
    supplemental_reads: 1,
    rejected_submissions: 1,
  });
});

test('a disabled image cannot be auto-approved or loaded', async () => {
  const f = fixture(
    [finish],
    [
      (input) =>
        verdict(input, 'passed', [
          input.evidence_index.find((e) => e.kind === 'screenshot')!
            .evidence_id,
        ]),
      (input) => {
        expect(input.tool_result).toMatchObject({ supplemented: 0 });
        return verdict(input, 'inconclusive', []);
      },
    ],
  );
  f.input.read = vi.fn(() => {
    throw new Error('unexpected read');
  });
  expect(await runEngine(f.input)).toBe('inconclusive');
  expect(f.input.read).not.toHaveBeenCalled();
});
