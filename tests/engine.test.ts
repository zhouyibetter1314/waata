import { expect, test, vi } from 'vitest';
import type { ZodType } from 'zod';
import type { PublishedEvent, ReportCase } from '../src/shared/contracts';
import type { Session } from '../src/main/agent/browser';
import { runEngine } from '../src/main/agent/engine';

test('passes login values through model decisions, actions, events and evidence', async () => {
  const value = 'qa?&"password';
  const url = `http://localhost/login?token=${encodeURIComponent(value)}#form`;
  const observation = { url, title: value, aria: value, truncated: false };
  const browser: Session = {
    navigate: vi.fn(),
    observe: vi.fn(async () => observation),
    act: vi.fn(),
    check: vi.fn(async () => value),
    screenshot: vi.fn(async () => Buffer.from('screenshot')),
    close: vi.fn(),
  };
  const answers: unknown[] = [
    {
      cases: [
        {
          name: value,
          expected: value,
          preconditions: [value],
          checkpoints: [
            {
              when: 'final',
              condition: { kind: 'title_equals', expected: value },
            },
          ],
        },
      ],
    },
    {
      summary: value,
      action: {
        kind: 'fill',
        locator: { by: 'label', name: 'Password' },
        value,
      },
    },
    { summary: value, action: { kind: 'finish' } },
  ];
  const prompts: string[] = [];
  const cases: ReportCase[] = [];
  const events: PublishedEvent['payload'][] = [];
  const evidence: unknown[] = [];
  const verdict = await runEngine({
    request: { target_url: url, goal: value, expected_behavior: value },
    site: {
      origin: 'http://localhost',
      actions: ['navigate', 'fill'],
      screenshots: false,
      websocketPaths: [],
    },
    model: {
      async generate<T>(
        _instruction: string,
        input: string,
        schema: ZodType<T>,
      ) {
        prompts.push(input);
        return schema.parse(answers.shift());
      },
    },
    session: async () => browser,
    signal: new AbortController().signal,
    cases,
    emit: (_type, payload) => {
      if (payload) events.push(payload);
    },
    save: (_scope, _kind, bytes) => {
      evidence.push(JSON.parse(bytes.toString()));
      return `evidence-${evidence.length}`;
    },
  });

  expect(verdict).toBe('passed');
  for (const prompt of prompts) {
    expect(JSON.parse(prompt)).toMatchObject({
      state: { goal: value, expected: value },
      observation,
    });
  }
  expect(browser.act).toHaveBeenCalledWith({
    kind: 'fill',
    locator: { by: 'label', name: 'Password' },
    value,
  });
  expect(cases[0]).toMatchObject({
    name: value,
    expected_behavior: value,
    preconditions: [value],
    assertions: [{ expected: value, actual: value, passed: true }],
  });
  expect(events).toContainEqual({ summary: value });
  expect(evidence).toContainEqual(observation);
  expect(evidence).toContainEqual({
    condition: 'title_equals',
    expected: value,
    actual: value,
    matched: true,
  });
});
