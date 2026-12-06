import { expect, it } from 'vitest';
import { runEngine } from '../src/main/agent/engine';
import type { Session } from '../src/main/agent/browser';
import type { ReportCase } from '../src/shared/contracts';

it('keeps verified checkpoint evidence across context compaction and reports a final mismatch', async () => {
  const cases: ReportCase[] = [];
  const inputs: string[] = [];
  let caseSessions = 0;
  let calls = 0;
  let artifacts = 0;
  const status = {
    kind: 'visible',
    locator: { by: 'text', name: 'Saved' },
    expected: true,
  };
  const end = { kind: 'title_equals', expected: 'Completed' };
  const verdict = await runEngine({
    request: {
      target_url: 'http://localhost:3000',
      goal: 'Save and proceed',
      expected_behavior: 'Completed',
    },
    site: {
      origin: 'http://localhost:3000',
      actions: ['navigate'],
      credentials: [],
      screenshots: false,
      masks: [],
      websocketPaths: [],
    },
    signal: new AbortController().signal,
    clean: (value) => value,
    cases,
    emit: () => {},
    save: () => `fixture-${++artifacts}`,
    session: async (): Promise<Session> => {
      caseSessions++;
      return {
        navigate: async () => {},
        observe: async () => ({
          url: 'http://localhost:3000',
          title: 'Test fixture',
          aria: 'large observation '.repeat(2000),
          truncated: false,
        }),
        act: async () => {},
        check: async (condition) =>
          condition.kind === 'visible' ? true : 'Different page',
        screenshot: async () => Buffer.alloc(0),
        close: async () => {},
      };
    },
    model: {
      async generate(_instruction, input, schema) {
        inputs.push(input);
        if (calls++ === 0)
          return schema.parse({
            cases: [
              {
                name: 'Save and proceed',
                preconditions: [],
                expected: 'Completed',
                checkpoints: [
                  { when: 'during', condition: status },
                  { when: 'final', condition: end },
                ],
              },
            ],
          });
        return schema.parse({
          summary: 'Review the current page',
          action: { kind: calls < 10 ? 'observe' : 'finish' },
        });
      },
    },
  });

  expect(caseSessions).toBe(2);
  expect(verdict).toBe('failed');
  const latest = JSON.parse(inputs.at(-1)!);
  expect(latest.state.goal).toBe('Save and proceed');
  expect(latest.state.recent).toHaveLength(4);
  expect(latest.observation.truncated).toBe(true);
  expect(latest.state.checks[0]).toMatchObject({
    passed: true,
    evidence_ids: cases[0].assertions[0].evidence_ids,
  });
  expect(cases[0].assertions[1]).toMatchObject({
    expected: 'Completed',
    actual: 'Different page',
    passed: false,
  });
});
