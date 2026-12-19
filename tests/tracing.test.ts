import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  configureTracing,
  testLangfuseConnection,
  shutdownTracing,
  startRunTrace,
  usageDetails,
} from '../src/main/tracing';
import { openAiModel } from '../src/main/agent/model';
import type { RunDetail } from '../src/shared/contracts';

test('keeps provider totals independent of cache and reasoning subsets', () => {
  expect(
    usageDetails({
      prompt_tokens: 10,
      completion_tokens: 4,
      total_tokens: 14,
      prompt_cache_hit_tokens: 6,
      completion_tokens_details: { reasoning_tokens: 1 },
    }),
  ).toEqual({ input: 10, output: 4, total: 14 });
  expect(usageDetails({ input_tokens: 0, output_tokens: 2 })).toEqual({
    input: 0,
    output: 2,
  });
  expect(usageDetails({ total_tokens: -1 })).toBeUndefined();
  expect(usageDetails(undefined)).toBeUndefined();
});

test('exports separate attempts, tool and review under one run without leaking HTTP credentials', async () => {
  const spans: {
    name: string;
    traceId: string;
    attributes: { key: string; value: { stringValue: string } }[];
  }[] = [];
  let calls = 0;
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/public/otel/v1/traces') {
      for (const resource of JSON.parse(data).resourceSpans)
        for (const scope of resource.scopeSpans) spans.push(...scope.spans);
      res.end('{}');
    } else {
      calls++;
      res.end(
        JSON.stringify({
          choices: [{ message: { content: calls === 1 ? '' : '{"ok":true}' } }],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
        }),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    const baseUrl = 'http://127.0.0.1:' + address.port;
    await configureTracing({
      enabled: true,
      baseUrl: baseUrl,
      publicKey: 'pk-lf-test',
      secretKey: 'sk-lf-test',
    });
    const run = {
      run_id: 'run',
      goal: 'test',
      mode: 'verify',
      status: 'succeeded',
      verdict: 'passed',
    } as RunDetail;
    const trace = startRunTrace(run, ['login-secret', 'member-secret'])!;
    const model = openAiModel(
      {
        model: 'mock',
        name: 'mock',
        id: 'mock',
        baseUrl,
        apiKey: 'http-secret',
        visionEnabled: false,
        thinkingEnabled: false,
        reasoningEffort: 'low',
      },
      new AbortController().signal,
      undefined,
      undefined,
      trace,
    );
    const ask = (type: string) =>
      model
        .createConversation()
        .generate(
          'instruction',
          JSON.stringify({ type, text: 'login-secret member-secret' }),
          z.object({ ok: z.boolean() }),
        );
    await ask('execution.decide');
    for (const type of ['tool.called', 'tool.completed', 'review.started'])
      trace.event({
        type,
        step_id: 'step',
        case_id: 'case',
        payload: { tool: 'browser.click', success: true },
      });
    await ask('review.decide');
    trace.finish();
    await shutdownTracing();
    expect(spans.filter((s) => s.name === 'execution.decide')).toHaveLength(2);
    expect(new Set(spans.map((s) => s.traceId))).toEqual(new Set([trace.id]));
    expect(spans.map((s) => s.name)).toEqual(
      expect.arrayContaining([
        'Execution',
        'Review',
        'review.decide',
        'test',
        'browser.click',
      ]),
    );
    const data = JSON.stringify(spans);
    expect(data).toContain('instruction');
    expect(data).toContain('previous response was rejected');
    expect(data).toContain('empty_content');
    expect(data).not.toMatch(
      /login-secret|member-secret|http-secret|sk-lf-test/,
    );
    for (const span of spans.filter((s) => s.name.endsWith('.decide'))) {
      const usage = span.attributes.find(
        (a) => a.key === 'langfuse.observation.usage_details',
      );
      expect(JSON.parse(usage!.value.stringValue)).toEqual({
        input: 12,
        output: 3,
        total: 15,
      });
    }
  } finally {
    await shutdownTracing();
    vi.unstubAllEnvs();
    server.close();
  }
});

test('tracing stays disabled without opt-in and does not change a cancelled run on export failure', async () => {
  const run = {
    run_id: 'cancel',
    goal: 'cancel',
    status: 'cancelled',
    verdict: null,
  } as RunDetail;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(403).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    vi.stubEnv('WAATA_LANGFUSE_ENABLED', 'true');
    await configureTracing();
    expect(startRunTrace(run)).toBeUndefined();
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    await configureTracing({
      enabled: true,
      baseUrl: 'http://127.0.0.1:' + address.port,
      publicKey: 'pk-lf-test',
      secretKey: 'sk-lf-test',
    });
    const trace = startRunTrace(run)!;
    trace.finish();
    await shutdownTracing();
    expect(warn).toHaveBeenCalledWith('Langfuse 上报失败');
    expect(run.status).toBe('cancelled');
    expect(run.verdict).toBeNull();
  } finally {
    await shutdownTracing();
    server.close();
    vi.unstubAllEnvs();
  }
});

test('rejects non-local IPC drafts and distinguishes errors without sending secrets in messages', async () => {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  const config = {
    enabled: true,
    baseUrl: 'http://localhost:3001',
    publicKey: 'public',
    secretKey: 'secret',
  };
  try {
    for (const invalid of [
      { ...config, enabled: false },
      { ...config, baseUrl: 'https://outside.test' },
    ]) {
      await expect(testLangfuseConnection(invalid)).rejects.toMatchObject({
        code: 'LANGFUSE_CONFIG',
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
    fetcher
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response('not json'))
      .mockRejectedValueOnce(Error('secret'));
    for (const code of [
      'LANGFUSE_AUTH',
      'LANGFUSE_RESPONSE',
      'LANGFUSE_UNAVAILABLE',
    ]) {
      await expect(testLangfuseConnection(config)).rejects.toMatchObject({
        code,
      });
    }
    expect(fetcher).toHaveBeenCalledWith(
      config.baseUrl + '/api/public/projects',
      expect.objectContaining({ redirect: 'error' }),
    );
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
    fetcher.mockRejectedValueOnce(Error());
    await expect(testLangfuseConnection(config)).rejects.toMatchObject({
      code: 'LANGFUSE_TIMEOUT',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
