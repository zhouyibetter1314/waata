import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { Runs } from '../src/main/runs';
import { Settings } from '../src/main/settings';
import { Storage } from '../src/main/storage';
import { openAiModel } from '../src/main/agent/model';
import type { ModelConfig } from '../src/shared/contracts';

vi.mock('../src/main/agent/browser', () => ({
  openBrowser: vi.fn(async () => ({ close: vi.fn(), session: vi.fn() })),
}));
vi.mock('../src/main/agent/engine', () => ({
  limits: { seconds: 120 },
  runEngine: vi.fn(async () => 'inconclusive'),
}));
vi.mock('../src/main/agent/model', () => ({ openAiModel: vi.fn() }));
const roots: string[] = [];
afterEach(() => {
  roots
    .splice(0)
    .forEach((root) => rmSync(root, { recursive: true, force: true }));
  vi.clearAllMocks();
});
const model: ModelConfig = {
  id: 'default',
  name: 'Default',
  baseUrl: 'http://localhost/v1',
  model: 'default-model',
  apiKey: 'initial-key',
  thinkingEnabled: true,
  reasoningEffort: 'high',
  visionEnabled: true,
};
const request = {
  target_url: 'http://localhost/login',
  goal: 'Login',
  expected_behavior: 'Logged in',
};
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'waata-runs-'));
  roots.push(root);
  const store = new Storage(root);
  const settings = new Settings(store);
  settings.save({
    models: [model, { ...model, id: 'other', model: 'other-model' }],
    defaultModelId: 'default',
  });
  const runs = new Runs(store, settings, () => {});
  return { store, settings, runs };
}

test('resolves default and explicit model IDs at submission and keeps queued snapshots', async () => {
  const { settings, runs, store } = fixture();
  const first = runs.create(request);
  const second = runs.create({ ...request, model_id: 'other' });
  settings.save({
    models: [],
    defaultModelId: null,
  });
  await vi.waitFor(() =>
    expect(store.run(second.run_id).status).toBe('succeeded'),
  );
  expect(store.run(first.run_id).status).toBe('succeeded');
  expect(vi.mocked(openAiModel).mock.calls.map(([config]) => config)).toEqual([
    model,
    { ...model, id: 'other', model: 'other-model' },
  ]);
  expect(JSON.stringify(store.run(first.run_id))).not.toContain('initial-key');
  expect(JSON.stringify(store.events(first.run_id, 0))).not.toContain(
    'initial-key',
  );
  await runs.shutdown();
});

test('rejects missing selections and incomplete models before enqueue', async () => {
  const { settings, runs, store } = fixture();
  expect(() => runs.create({ ...request, model_id: 'missing' })).toThrow(
    '所选模型已删除',
  );
  settings.save({ ...settings.view(), models: [{ ...model, baseUrl: '' }] });
  expect(() => runs.create(request)).toThrow('配置模型');
  settings.save({ models: [], defaultModelId: null });
  expect(() => runs.create(request)).toThrow('配置模型');
  expect(store.list(1, 10).total).toBe(0);
  await runs.shutdown();
});
