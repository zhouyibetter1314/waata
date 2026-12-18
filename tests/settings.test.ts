import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { Settings } from '../src/main/settings';
import { Storage } from '../src/main/storage';
import { settingsSchema } from '../src/shared/validation';

const roots: string[] = [];
afterEach(() =>
  roots
    .splice(0)
    .forEach((root) => rmSync(root, { recursive: true, force: true })),
);
function storage() {
  const root = mkdtempSync(join(tmpdir(), 'waata-settings-'));
  roots.push(root);
  return new Storage(root);
}

const site = {
  origin: 'http://localhost:3000',
  actions: ['navigate'],
  screenshots: true,
  websocketPaths: ['/ws'],
};

test('migrates the legacy model once and removes site rules and preserves the plain key', () => {
  const store = storage();
  store.setPreference('settings', {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKey: 'plain-key',
    sites: [site],
  });
  const first = new Settings(store).view();
  expect(first.models).toEqual([
    expect.objectContaining({
      name: 'deepseek-flash',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'plain-key',
      thinkingEnabled: true,
      reasoningEffort: 'high',
      visionEnabled: true,
    }),
  ]);
  expect(first.defaultModelId).toBe(first.models[0].id);
  expect(first).not.toHaveProperty('sites');
  expect(new Settings(store).view()).toEqual(first);
  expect(store.preference('settings')).toEqual(first);
});

test('preserves partial legacy configurations and avoids creating an empty legacy model', () => {
  const store = storage();
  store.setPreference('settings', {
    baseUrl: '',
    model: '',
    apiKey: 'key',
    sites: [site],
  });
  expect(new Settings(store).view().models[0]).toMatchObject({
    apiKey: 'key',
    baseUrl: '',
    model: '',
  });
  store.setPreference('settings', { baseUrl: '', model: '', sites: [site] });
  expect(new Settings(store).view()).toEqual({
    models: [],
    defaultModelId: null,
  });
});

test('validates model references and isolates snapshots from saves and caller mutation', () => {
  const store = storage();
  const settings = new Settings(store);
  const model = {
    id: 'a',
    name: 'Draft',
    baseUrl: '',
    model: '',
    thinkingEnabled: true,
    reasoningEffort: 'high' as const,
    visionEnabled: true,
  };
  settings.save({ models: [model], defaultModelId: 'a' });
  const snapshot = settings.snapshot();
  settings.save({
    models: [{ ...model, id: 'b' }],
    defaultModelId: 'b',
  });
  expect(snapshot.models[0].id).toBe('a');
  snapshot.models[0].name = 'mutated';
  expect(new Settings(store).view().models[0]).toMatchObject({
    id: 'b',
    name: 'Draft',
  });
  const current = settings.view();
  for (const candidate of [
    { ...current, sites: [] },
    { ...current, defaultModelId: 'missing' },
    { ...current, models: [...current.models, ...current.models] },
    { ...current, models: [] },
    {
      ...current,
      models: [{ ...current.models[0], reasoningEffort: 'medium' }],
    },
    {
      ...current,
      models: [{ ...current.models[0], baseUrl: 'file:///tmp/model' }],
    },
  ])
    expect(settingsSchema.safeParse(candidate).success).toBe(false);
  settings.save({ models: [], defaultModelId: null });
  expect(new Settings(store).view()).toEqual({
    models: [],
    defaultModelId: null,
  });
});

test('removes sites from existing multi-model storage on startup without changing model IDs or defaults', () => {
  const store = storage();
  store.setPreference('settings', {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKey: 'key',
    sites: [site],
  });
  const migrated = new Settings(store).view();
  store.setPreference('settings', { ...migrated, sites: [] });
  expect(new Settings(store).view()).toEqual(migrated);
  expect(store.preference('settings')).toEqual(migrated);
  expect(store.preference('settings')).not.toHaveProperty('sites');
  expect(new Settings(store).view()).toEqual(migrated);
});

test('persists Langfuse independently of models and validates local addresses only when enabled', () => {
  const store = storage();
  const settings = new Settings(store);
  const config = {
    enabled: true,
    baseUrl: 'http://localhost:3001/',
    publicKey: 'public',
    secretKey: 'secret',
  };
  const save = (langfuse: typeof config) =>
    settings.save({ ...settings.view(), langfuse });
  save(config);
  expect(new Settings(store).snapshot().langfuse).toEqual({
    ...config,
    baseUrl: 'http://localhost:3001',
  });
  for (const baseUrl of [
    'file:///tmp/path',
    'https://example.com',
    'http://localhost@outside.test',
    'http://a:b@localhost',
    'http://localhost?key',
    'http://localhost#x',
    '',
  ]) {
    expect(() => save({ ...config, baseUrl })).toThrow();
  }
  expect(() => save({ ...config, secretKey: ' ' })).toThrow();
  expect(() =>
    save({ ...config, baseUrl: 'https://[::1]:3001' }),
  ).not.toThrow();
  expect(() =>
    save({
      ...config,
      enabled: false,
      baseUrl: '',
      publicKey: '',
      secretKey: '',
    }),
  ).not.toThrow();
});
