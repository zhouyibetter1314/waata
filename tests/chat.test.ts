import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { Chat } from '../src/main/chat';
import { Storage } from '../src/main/storage';
import { Settings } from '../src/main/settings';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'waata-chat-'));
  roots.push(root);
  const store = new Storage(root);
  const settings = new Settings(store);
  settings.save({
    models: [
      {
        id: 'model',
        name: 'Fixture',
        model: 'fixture',
        baseUrl: 'http://localhost/v1',
        thinkingEnabled: true,
        reasoningEffort: 'high',
        visionEnabled: false,
      },
    ],
    defaultModelId: 'model',
  });
  const runId = randomUUID();
  store.putRun({
    run_id: runId,
    target_url: 'http://localhost',
    goal: 'Test',
    expected_behavior: 'Expected',
    status: 'errored',
    verdict: null,
    error: { code: 'INTERRUPTED', message: 'Interrupted' },
    summary: null,
    created_at: new Date().toISOString(),
    started_at: null,
    finished_at: new Date().toISOString(),
    progress: { total_cases: null, completed_cases: 0 },
    cancellation_requested: false,
  });
  return { root, runId, store, settings, chat: new Chat(store, settings) };
}

function response(answer: string) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({ answer, evidence_ids: ['invented'] }),
          },
        },
      ],
    }),
  );
}

test('persists follow-ups across restart without creating runs and includes previous answers', async () => {
  const { root, runId, store, settings, chat } = fixture();
  const inputs: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body);
      expect(body.thinking.type).toBe('disabled');
      inputs.push(JSON.parse(body.messages.at(-1).content));
      return response('解释已有记录');
    }),
  );
  await chat.send({ run_id: runId, message: '为什么中断？', thinking: 'off' });
  const restored = new Storage(root);
  await new Chat(restored, settings).send({
    run_id: runId,
    message: '再解释一下',
    thinking: 'off',
  });
  expect(inputs[1].history).toHaveLength(2);
  expect(restored.chat(runId)).toHaveLength(4);
  expect(restored.chat(runId)[1].evidence_ids).toEqual([]);
  expect(store.list(1, 20).total).toBe(1);
  store.deleteRun(runId);
  expect(() => store.chat(runId)).toThrow('找不到');
});

test('rejects active runs and overlapping chat, and retries a failed message without duplicates', async () => {
  const { runId, store, chat } = fixture();
  const run = store.run(runId);
  store.putRun({ ...run, status: 'running' });
  await expect(
    chat.send({ run_id: runId, message: 'Question' }),
  ).rejects.toMatchObject({ code: 'CHAT_NOT_READY' });
  store.putRun(run);
  let rejectFetch: (error: Error) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectFetch = reject;
        }),
    ),
  );
  const first = chat.send({ run_id: runId, message: 'Question' });
  await expect(
    chat.send({ run_id: runId, message: 'Duplicate' }),
  ).rejects.toMatchObject({ code: 'CHAT_BUSY' });
  rejectFetch(new Error('network'));
  await expect(first).rejects.toMatchObject({ code: 'MODEL_RESPONSE' });
  expect(store.chat(runId)).toEqual([]);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('Answer')),
  );
  expect(await chat.send({ run_id: runId, message: 'Question' })).toHaveLength(
    2,
  );
});
