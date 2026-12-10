import { expect, test, vi } from 'vitest';
import { toJSONSchema, type ZodType } from 'zod';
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
    model: {
      visionEnabled: false,
      createConversation() {
        return {
          async generate<T>(
            _instruction: string,
            input: string,
            schema: ZodType<T>,
          ) {
            prompts.push(input);
            return schema.parse(answers.shift());
          },
        };
      },
    },
    session: async () => browser,
    signal: new AbortController().signal,
    cases,
    emit: (_type, payload) => {
      if (payload) events.push(payload);
    },
    save: (_scope, kind, bytes) => {
      evidence.push(
        kind === 'observation' ? JSON.parse(bytes.toString()) : bytes,
      );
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

for (const visionEnabled of [true, false]) {
  test(`isolates planning and execution conversations and gates model screenshots (${visionEnabled})`, async () => {
    const observation = {
      url: 'http://localhost',
      title: 'Fixture',
      aria: 'Fixture',
      truncated: false,
    };
    const browser: Session = {
      navigate: vi.fn(),
      observe: vi.fn(async () => observation),
      act: vi.fn(),
      check: vi.fn(async () => 'Fixture'),
      screenshot: vi.fn(async () => Buffer.from('png')),
      close: vi.fn(),
    };
    const images: (Buffer | undefined)[] = [];
    const turns: number[] = [];
    let conversations = 0;
    const planned = {
      name: 'Fixture',
      expected: 'Fixture',
      preconditions: [],
      checkpoints: [
        {
          when: 'final',
          condition: { kind: 'title_equals', expected: 'Fixture' },
        },
      ],
    };
    const cases: ReportCase[] = [];
    await runEngine({
      request: {
        target_url: observation.url,
        goal: 'Test',
        expected_behavior: 'Fixture',
      },
      model: {
        visionEnabled,
        createConversation() {
          const index = conversations++;
          turns[index] = 0;
          return {
            async generate(_instruction, _input, schema, image) {
              images.push(image);
              turns[index]++;
              return schema.parse(
                index === 0
                  ? { cases: [planned] }
                  : {
                      summary: 'Fixture',
                      action: {
                        kind: turns[index] === 1 ? 'observe' : 'finish',
                      },
                    },
              );
            },
          };
        },
      },
      session: async () => browser,
      signal: new AbortController().signal,
      cases,
      emit: vi.fn(),
      save: () => 'evidence',
    });
    expect(conversations).toBe(2);
    expect(turns).toEqual([1, 2]);
    expect(images).toEqual(
      Array(3).fill(visionEnabled ? Buffer.from('png') : undefined),
    );
    expect(browser.screenshot).toHaveBeenCalledTimes(
      (visionEnabled ? 3 : 0) + 1,
    );
    expect(cases.map((item) => item.verdict)).toEqual(['passed']);
  });
}

test('reports screenshot input failure and closes the discovery context', async () => {
  const browser: Session = {
    navigate: vi.fn(),
    observe: vi.fn(async () => ({
      url: 'http://localhost',
      title: '',
      aria: '',
      truncated: false,
    })),
    act: vi.fn(),
    check: vi.fn(),
    screenshot: vi.fn().mockRejectedValue(new Error('capture failed')),
    close: vi.fn(),
  };
  await expect(
    runEngine({
      request: {
        target_url: 'http://localhost',
        goal: 'Test',
        expected_behavior: 'Result',
      },
      model: { visionEnabled: true, createConversation: vi.fn() },
      session: async () => browser,
      signal: new AbortController().signal,
      cases: [],
      emit: vi.fn(),
      save: () => 'evidence',
    }),
  ).rejects.toMatchObject({ code: 'MODEL_IMAGE' });
  expect(browser.close).toHaveBeenCalledOnce();
});

test('explores without expectations, checks or a business verdict', async () => {
  const browser: Session = {
    navigate: vi.fn(),
    observe: vi.fn(async () => ({
      url: 'http://localhost',
      title: 'Fixture',
      aria: 'Hello',
      truncated: false,
    })),
    act: vi.fn(),
    check: vi.fn(),
    screenshot: vi.fn(async () => Buffer.from('png')),
    close: vi.fn(),
  };
  const answers = [
    { cases: [{ name: 'Explore', preconditions: [] }] },
    { summary: 'Observed Hello', action: { kind: 'finish' } },
  ];
  const cases: ReportCase[] = [];
  const verdict = await runEngine({
    request: {
      mode: 'explore',
      target_url: 'http://localhost',
      goal: 'Explore',
    },
    model: {
      visionEnabled: false,
      createConversation: () => ({
        generate: async (_instruction, _input, schema) => {
          toJSONSchema(schema);
          return schema.parse(answers.shift());
        },
      }),
    },
    session: async () => browser,
    signal: new AbortController().signal,
    cases,
    emit: vi.fn(),
    save: () => 'evidence',
  });
  expect(verdict).toBeNull();
  expect(browser.check).not.toHaveBeenCalled();
  expect(cases[0]).toMatchObject({
    assertions: [],
    verdict: null,
    reason: 'Observed Hello',
  });
});
