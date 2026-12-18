import { afterEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { openAiModel } from '../src/main/agent/model';
import type { ModelConfig } from '../src/shared/contracts';

const config: ModelConfig = {
  id: 'model',
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/',
  model: 'deepseek-v4.1-flash-1017',
  apiKey: 'plain-key',
  thinkingEnabled: true,
  reasoningEffort: 'high',
  visionEnabled: true,
};
const schema = z.object({ value: z.string() });
function response(content = '{"value":"ok"}', extra = {}) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: { content, reasoning_content: 'private thinking' },
          ...extra,
        },
      ],
    }),
  );
}
function mockFetch() {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => response());
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

for (const effort of ['low', 'high', 'max'] as const) {
  test(`sends DeepSeek thinking parameters for ${effort}`, async () => {
    const fetcher = mockFetch();
    await openAiModel(
      { ...config, reasoningEffort: effort },
      new AbortController().signal,
    )
      .createConversation()
      .generate('instruction', 'question', schema);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.deepseek.com/chat/completions',
      expect.objectContaining({
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer plain-key',
        },
      }),
    );
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      model: config.model,
      thinking: { type: 'enabled' },
      reasoning_effort: effort,
      max_tokens: 32768,
    });
  });
}

test('keeps validated history within a conversation and transmits PNG blocks', async () => {
  const fetcher = mockFetch();
  const model = openAiModel(config, new AbortController().signal);
  const conversation = model.createConversation();
  const image = Buffer.from('PNG fixture');
  await conversation.generate('instruction', 'first', schema, image);
  await conversation.generate('instruction', 'second', schema);
  const second = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(second.messages).toEqual([
    expect.objectContaining({ role: 'system' }),
    {
      role: 'user',
      content: [
        { type: 'text', text: 'first' },
        {
          type: 'image_url',
          image_url: {
            url: `data:image/png;base64,${image.toString('base64')}`,
          },
        },
      ],
    },
    { role: 'assistant', content: '{"value":"ok"}' },
    { role: 'user', content: 'second' },
  ]);
  expect(JSON.stringify(second)).not.toContain('private thinking');
  await model.createConversation().generate('instruction', 'isolated', schema);
  expect(
    JSON.parse(String(fetcher.mock.calls[2][1]?.body)).messages,
  ).toHaveLength(2);
});

test('sends text only with thinking disabled and rejects unsupported or oversized images', async () => {
  const fetcher = mockFetch();
  const conversation = openAiModel(
    { ...config, thinkingEnabled: false, visionEnabled: false },
    new AbortController().signal,
  ).createConversation();
  await conversation.generate('instruction', 'text', schema);
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(body.thinking).toEqual({ type: 'disabled' });
  expect(body).not.toHaveProperty('reasoning_effort');
  expect(body.messages[1].content).toBe('text');
  await expect(
    conversation.generate('instruction', 'image', schema, Buffer.from('png')),
  ).rejects.toMatchObject({ code: 'MODEL_IMAGE' });
  await expect(
    openAiModel(config, new AbortController().signal)
      .createConversation()
      .generate(
        'instruction',
        'image',
        schema,
        Buffer.alloc(8 * 1024 * 1024 + 1),
      ),
  ).rejects.toMatchObject({ code: 'MODEL_IMAGE' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('rejects HTTP errors, truncated, invalid and oversized responses without committing failed exchanges', async () => {
  const fetcher = mockFetch();
  const conversation = openAiModel(
    config,
    new AbortController().signal,
  ).createConversation();
  fetcher.mockResolvedValueOnce(new Response('bad', { status: 401 }));
  await expect(
    conversation.generate('i', 'failed http', schema),
  ).rejects.toMatchObject({ code: 'MODEL_HTTP' });
  fetcher.mockResolvedValueOnce(response('{', { finish_reason: 'length' }));
  await expect(
    conversation.generate('i', 'truncated', schema),
  ).rejects.toMatchObject({ code: 'MODEL_TRUNCATED' });
  fetcher.mockResolvedValueOnce(response('{"value":false}'));
  await expect(
    conversation.generate('i', 'invalid schema', schema),
  ).rejects.toMatchObject({ code: 'MODEL_RESPONSE' });
  fetcher.mockResolvedValueOnce(new Response('x'.repeat(2 * 1024 * 1024 + 1)));
  await expect(
    conversation.generate('i', 'oversized', schema),
  ).rejects.toMatchObject({ code: 'MODEL_RESPONSE' });
  fetcher.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
  await expect(
    conversation.generate('i', 'timeout', schema),
  ).rejects.toMatchObject({ code: 'MODEL_RESPONSE' });
  await conversation.generate('i', 'valid', schema);
  expect(
    JSON.parse(String(fetcher.mock.calls[5][1]?.body)).messages,
  ).toHaveLength(2);
});

test('shares request and history budgets across conversations and observes cancellation', async () => {
  const fetcher = mockFetch();
  const signal = new AbortController();
  const model = openAiModel(config, signal.signal);
  let completed = 0;
  for (; completed < 48; completed++) {
    try {
      await model.createConversation().generate('i', 'q', schema);
    } catch (error) {
      expect(error).toMatchObject({ code: 'MODEL_BUDGET' });
      break;
    }
  }
  await expect(
    model.createConversation().generate('i', 'q', schema),
  ).rejects.toMatchObject({ code: 'MODEL_BUDGET' });
  expect(completed).toBeGreaterThan(1);
  expect(fetcher).toHaveBeenCalledTimes(completed);
  const conversation = openAiModel(config, signal.signal).createConversation();
  await conversation.generate('i', 'q'.repeat(70_000), schema);
  await expect(
    conversation.generate('i', 'q'.repeat(70_000), schema),
  ).rejects.toMatchObject({ code: 'MODEL_BUDGET' });
  signal.abort();
  await expect(
    model.createConversation().generate('i', 'q', schema),
  ).rejects.toMatchObject({ name: 'AbortError' });
});

test('reserves shared model budget for a separate final review conversation', async () => {
  const fetcher = mockFetch();
  const model = openAiModel(config, new AbortController().signal);
  const execution = model.createConversation({ requests: 12, bytes: 80000 });
  await expect(
    execution.generate('i', 'q'.repeat(120000), schema),
  ).rejects.toMatchObject({ code: 'MODEL_BUDGET' });
  expect(fetcher).not.toHaveBeenCalled();
  await model
    .createConversation()
    .generate('review', 'q'.repeat(120000), schema);
  expect(fetcher).toHaveBeenCalledOnce();
});

test('corrects malformed model contents once using the same observation, without keeping old screenshots', async () => {
  const fetcher = mockFetch().mockResolvedValueOnce(
    response('<DSML>observe</DSML>'),
  );
  const conversation = openAiModel(
    config,
    new AbortController().signal,
  ).createConversation();
  const input = JSON.stringify({
    type: 'execution.decide',
    observation: { title: 'Current page' },
  });
  for (let i = 0; i < 2; i++)
    await conversation.generate(
      'instruction',
      input,
      schema,
      Buffer.from('png'),
    );
  expect(fetcher).toHaveBeenCalledTimes(3);
  const bodies = fetcher.mock.calls.map(([, init]) =>
    JSON.parse(String(init?.body)),
  );
  expect(bodies[1].messages[0].content).toContain(
    'previous response was rejected',
  );
  expect(bodies[1].messages[1]).toEqual(bodies[0].messages[1]);
  expect(bodies[2].messages).toHaveLength(2);
});

test('selects native output formats and normalizes strict optional fields', async () => {
  const fetcher = mockFetch();
  for (const baseUrl of [
    'https://api.deepseek.com',
    'https://api.openai.com/v1',
    'http://localhost:8080',
  ]) {
    await openAiModel(
      { ...config, baseUrl, model: 'gpt-4.1' },
      new AbortController().signal,
    )
      .createConversation()
      .generate('i', 'q', schema.extend({ extra: z.string().optional() }));
  }
  const formats = fetcher.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)).response_format,
  );
  expect(formats[0]).toEqual({ type: 'json_object' });
  expect(formats[1]).toMatchObject({
    type: 'json_schema',
    json_schema: {
      strict: true,
      schema: { required: ['value', 'extra'], additionalProperties: false },
    },
  });
  expect(formats[2]).toBeUndefined();
});

test('each execution and review decision gets independent attempts', async () => {
  const fetcher = mockFetch();
  const notices = vi.fn();
  const model = openAiModel(
    config,
    new AbortController().signal,
    { requests: 9, bytes: 200000 },
    notices,
  );
  for (const type of [
    'execution.decide',
    'execution.decide',
    'review.decide',
  ]) {
    fetcher
      .mockResolvedValueOnce(new Response('bad envelope'))
      .mockResolvedValueOnce(response('  '));
    await model
      .createConversation()
      .generate('test', JSON.stringify({ type }), schema);
  }
  expect(model.requestsUsed).toBe(9);
  expect(
    notices.mock.calls.filter(([event]) => event === 'model.recovered'),
  ).toHaveLength(3);
  expect(JSON.stringify(notices.mock.calls)).not.toContain('bad envelope');
}, 15000);

test('cancellation interrupts rate limit backoff', async () => {
  const controller = new AbortController();
  const fetcher = mockFetch().mockResolvedValueOnce(
    new Response('', { status: 429, headers: { 'retry-after': '60' } }),
  );
  const model = openAiModel(config, controller.signal, undefined, (event) => {
    if (event === 'model.retry') controller.abort();
  });
  await expect(
    model
      .createConversation()
      .generate('test', '{"type":"execution.decide"}', schema),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledOnce();
});

test('4GB-I01 recovers from transient transport and invalid JSON on the same card', async () => {
  const { decisionSchema } = await import('../src/shared/runtime');
  const input = JSON.stringify({
    type: 'execution.decide',
    task: {
      goal: "Set the Handover description to 'Confirm pickup at the north desk.'.",
    },
    observation: { snapshot: [{ ref: 'e12', name: 'Add description' }] },
  });
  const fetcher = mockFetch()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(response('{"summary":"private-value"'))
    .mockResolvedValueOnce(
      response(
        '{"summary":"Edit Handover","action":{"kind":"click","ref":"e12"}}',
      ),
    );
  const notice = vi.fn();
  const model = openAiModel(
    config,
    new AbortController().signal,
    undefined,
    notice,
  );
  const decision = await model
    .createConversation()
    .generate('test', input, decisionSchema);
  expect(decision.action).toEqual({ kind: 'click', ref: 'e12' });
  expect(
    fetcher.mock.calls.map(
      ([, init]) => JSON.parse(String(init?.body)).messages[1].content,
    ),
  ).toEqual([input, input, input]);
  expect(JSON.stringify(notice.mock.calls)).not.toContain('private-value');
  expect(
    notice.mock.calls
      .filter(([type]) => type === 'model.retry')
      .map(([, , context]) => context.kind),
  ).toEqual(['http', 'invalid_json']);
}, 10000);

test('strict runtime mode accepts nullable optional fields and emits nested anyOf', async () => {
  const { decisionSchema } = await import('../src/shared/runtime');
  const fetcher = mockFetch().mockResolvedValueOnce(
    response(
      '{"summary":"Observe","action":{"kind":"observe","offset":null},"expected_effect":null}',
    ),
  );
  const model = openAiModel(
    { ...config, outputMode: 'json_schema' },
    new AbortController().signal,
  );
  const decision = await model
    .createConversation()
    .generate('test', '{"type":"execution.decide"}', decisionSchema);
  expect(decision).toEqual({ summary: 'Observe', action: { kind: 'observe' } });
  const payload = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(
    payload.response_format.json_schema.schema.properties.action.anyOf.length,
  ).toBeGreaterThan(1);
});

test.each([
  new TypeError('network'),
  new DOMException('timeout', 'TimeoutError'),
])('retries transient model errors: %s', async (error) => {
  const fetcher = mockFetch().mockRejectedValueOnce(error);
  await openAiModel(config, new AbortController().signal)
    .createConversation()
    .generate('test', '{"type":"execution.decide"}', schema);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
