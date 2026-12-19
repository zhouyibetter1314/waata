import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { shutdownTracing } from '../src/main/tracing';
import { openBrowser } from '../src/main/agent/browser';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { Runs } from '../src/main/runs';
import { Settings } from '../src/main/settings';
import { Storage } from '../src/main/storage';
import { openAiModel } from '../src/main/agent/model';
import { runEngine } from '../src/main/agent/engine';
import { randomUUID } from 'node:crypto';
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
  application_id: 'site',
  target_url: 'http://localhost/login',
  goal: 'Login',
  expected_behavior: 'Logged in',
};
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'waata-runs-'));
  roots.push(root);
  const store = new Storage(root);
  store.setPreference('catalog', {
    applications: [
      {
        id: 'site',
        name: 'Fixture',
        base_url: 'http://localhost',
        version: '',
      },
    ],
    scenarios: [],
    maxSteps: 16,
  });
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

test('requires a saved site and requires both verification inputs', async () => {
  const { runs, store } = fixture();
  expect(() => runs.create({ ...request, application_id: undefined })).toThrow(
    '不存在',
  );
  expect(() =>
    runs.create({ ...request, expected_behavior: undefined }),
  ).toThrow();
  for (const invalid of [
    { goal: ' ' },
    { expected_behavior: ' ' },
    { mode: 'explore' },
  ])
    expect(() => runs.create({ ...request, ...invalid })).toThrow();
  expect(store.list(1, 10).total).toBe(0);
  const created = runs.create({ ...request, thinking: 'off' });
  await vi.waitFor(() =>
    expect(store.run(created.run_id).status).toBe('succeeded'),
  );
  expect(store.run(created.run_id)).toMatchObject({
    verdict: 'inconclusive',
    thinking: 'off',
  });
  expect(vi.mocked(openAiModel).mock.calls[0][0].thinkingEnabled).toBe(false);
  await runs.shutdown();
});

test('persists single-trajectory progress and supplies saved evidence to review', async () => {
  const { runs, store } = fixture();
  vi.mocked(runEngine).mockImplementationOnce(async (input) => {
    const caseId = randomUUID();
    input.cases.push({
      case_id: caseId,
      name: request.goal,
      expected_behavior: request.expected_behavior,
      preconditions: [],
      reason: 'Reviewed',
      verdict: 'passed',
      steps: [],
      assertions: [],
    });
    input.emit('case.started', { total_cases: 1 }, { case_id: caseId });
    const id = input.save(
      { case_id: caseId, step_id: null, tool_call_id: null },
      'screenshot',
      Buffer.from('PNG'),
    );
    expect(input.read(id)).toEqual(Buffer.from('PNG'));
    input.emit('review.started', {}, { case_id: caseId });
    input.emit('case.verified', { verdict: 'passed' }, { case_id: caseId });
    return 'passed';
  });
  const created = runs.create(request);
  await vi.waitFor(() =>
    expect(store.run(created.run_id).status).toBe('succeeded'),
  );
  expect(store.run(created.run_id)).toMatchObject({
    verdict: 'passed',
    progress: { total_cases: 1, completed_cases: 1 },
  });
  expect(
    store
      .events(created.run_id, 0)
      .some((event) => event.type === 'plan.created'),
  ).toBe(false);
  await runs.shutdown();
});

test('keeps conversation names when an execution snapshot is updated', async () => {
  const { runs, store } = fixture();
  const created = runs.create({ ...request, title: 'Initial conversation' });
  const snapshot = store.run(created.run_id);
  runs.rename(created.run_id, 'Renamed conversation');
  store.putRun(snapshot);
  await vi.waitFor(() =>
    expect(store.run(created.run_id).status).toBe('succeeded'),
  );
  expect(store.run(created.run_id)).toMatchObject({
    title: 'Renamed conversation',
    goal: request.goal,
  });
  expect(store.events(created.run_id, 0)).toContainEqual(
    expect.objectContaining({
      type: 'run.renamed',
      payload: { title: 'Renamed conversation' },
    }),
  );
  await runs.shutdown();
});

test('reopens historical exploration without starting review or assigning a verdict', async () => {
  const { runs, store } = fixture();
  const { run_id } = runs.create(request);
  await vi.waitFor(() => expect(store.run(run_id).status).toBe('succeeded'));
  await runs.shutdown();
  store.putRun(
    {
      ...store.run(run_id),
      mode: 'explore',
      expected_behavior: '',
      verdict: null,
    },
    { ...store.report(run_id), mode: 'explore', verdict: null },
  );
  const reopened = new Storage(roots.at(-1)!);
  const scheduler = new Runs(reopened, new Settings(reopened), () => {});
  expect(reopened.run(run_id)).toMatchObject({
    mode: 'explore',
    verdict: null,
  });
  expect(reopened.report(run_id)).toMatchObject({
    mode: 'explore',
    verdict: null,
  });
  expect(runEngine).toHaveBeenCalledOnce();
  await scheduler.shutdown();
});

test('deletes a site with its records after active runs finish, keeping other sites', async () => {
  const { runs, store } = fixture();
  const created = runs.create(request);
  expect(() => store.deleteSite('site')).toThrow('运行');
  expect(
    store.preference<{ applications: unknown[] }>('catalog')!.applications,
  ).toHaveLength(1);
  await vi.waitFor(() =>
    expect(store.run(created.run_id).status).toBe('succeeded'),
  );
  const artifact = store.saveEvidence(
    {
      run_id: created.run_id,
      case_id: null,
      step_id: null,
      tool_call_id: null,
    },
    'observation',
    Buffer.from('{}'),
  );
  const db = new DatabaseSync(join(roots.at(-1)!, 'waata.sqlite'));
  db.exec(
    'CREATE TABLE chat_messages (run_id TEXT, sequence INTEGER, body TEXT)',
  );
  db.prepare("INSERT INTO chat_messages VALUES (?, 1, '{}')").run(
    created.run_id,
  );
  store.setPreference('catalog', {
    applications: [
      { id: 'site', name: 'Site', base_url: 'http://localhost', version: '' },
      { id: 'other', name: 'Other', base_url: 'http://localhost', version: '' },
    ],
    scenarios: [{ id: 'scenario', application_id: 'site' }],
    maxSteps: 16,
  });
  store.deleteSite('site');
  expect(db.prepare('SELECT * FROM chat_messages').all()).toEqual([]);
  db.close();
  expect(store.list(1, 10).items).toEqual([]);
  expect(() => store.run(created.run_id)).toThrow('找不到');
  expect(() => store.artifact(artifact.artifact_id)).toThrow('找不到');
  expect(store.preference('catalog')).toMatchObject({
    applications: [{ id: 'other' }],
    scenarios: [],
  });
  await runs.shutdown();
});

test('configures a per-run model budget from the selected step count including review', async () => {
  const { runs, store } = fixture();
  const a = runs.create({ ...request, options: { max_steps_per_case: 10 } });
  const b = runs.create({
    ...request,
    options: { max_steps_per_case: 1 },
  });
  await vi.waitFor(() => expect(store.run(b.run_id).status).toBe('succeeded'));
  expect(store.run(a.run_id).status).toBe('succeeded');
  expect(vi.mocked(openAiModel).mock.calls.map((call) => call[2])).toEqual([
    { requests: 69, bytes: 3 * (320 + 13 * 128) * 1024 },
    { requests: 27, bytes: 3 * (32 + 8 * 128) * 1024 },
  ]);
  await runs.shutdown();
});

test('snapshots log levels, replays ordered entries and removes them with the run', async () => {
  const { runs, store, settings } = fixture();
  const first = runs.create(request);
  settings.save({ ...settings.view(), logLevel: 'OFF' });
  const off = runs.create(request);
  settings.save({ ...settings.view(), logLevel: 'ERROR' });
  await vi.waitFor(() =>
    expect(store.run(off.run_id).status).toBe('succeeded'),
  );
  expect(store.logs(off.run_id, 0)).toEqual([]);
  const logs = store.logs(first.run_id, 0);
  expect(logs.map((row) => row.event)).toEqual([
    'run.queued',
    'run.started',
    'report.generated',
    'run.completed',
  ]);
  expect(store.logs(first.run_id, 1)).toEqual(logs.slice(1));
  expect(new Storage(roots.at(-1)!).logs(first.run_id, 0)).toEqual(logs);
  runs.delete(first.run_id);
  expect(store.logs(first.run_id, 0)).toEqual([]);
  await runs.shutdown();
});

test('resolves credentials only in the selected site and snapshots them on submission', async () => {
  const { runs, store } = fixture();
  const site = {
    id: 'site',
    name: 'Login',
    base_url: request.target_url,
    version: '',
  };
  const credential = {
    ref: 'boards_admin',
    username: 'admin',
    password: ' test password ',
  };
  const other = {
    ...site,
    id: 'other',
    credentials: [{ ...credential, username: 'other' }],
  };
  const input = { ...request, credential_ref: credential.ref };
  store.setPreference('catalog', { applications: [other, site] });
  expect(() => runs.create(input)).toThrow('凭据');
  store.setPreference('catalog', {
    applications: [other, { ...site, credentials: [credential] }],
  });
  vi.mocked(runEngine).mockImplementationOnce(async (input) => {
    await input.session();
    return 'inconclusive';
  });
  const run = runs.create(input);
  store.setPreference('catalog', { applications: [site] });
  await vi.waitFor(() =>
    expect(store.run(run.run_id).status).toBe('succeeded'),
  );
  expect(store.run(run.run_id).credential_ref).toBe(credential.ref);
  expect(JSON.stringify(store.run(run.run_id))).not.toContain(
    credential.password,
  );
  const browser = await vi.mocked(openBrowser).mock.results[0].value;
  expect(browser.session).toHaveBeenCalledWith(request.target_url, [
    credential,
  ]);
  await runs.shutdown();
});

test('routes queued runs using their own Langfuse keys and stops exporting when disabled', async () => {
  const { settings, runs, store } = fixture();
  const received: Record<string, string> = {};
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    for (const resource of JSON.parse(body).resourceSpans)
      for (const scope of resource.scopeSpans)
        for (const span of scope.spans)
          if (!span.parentSpanId)
            received[span.name] = Buffer.from(
              req.headers.authorization!.slice(6),
              'base64',
            ).toString();
    res.setHeader('Content-Type', 'application/json');
    res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    const baseUrl = 'http://127.0.0.1:' + address.port;
    const submit = (title: string, secretKey: string, enabled = true) => {
      settings.save({
        ...settings.view(),
        langfuse: { enabled, baseUrl, publicKey: 'public', secretKey },
      });
      return runs.create({ ...request, title });
    };
    submit('first', 'a');
    submit('second', 'a');
    submit('third', 'b');
    const last = submit('disabled', 'b', false);
    await vi.waitFor(
      () => expect(store.run(last.run_id).status).toBe('succeeded'),
      { timeout: 5000 },
    );
    expect(received).toEqual({
      first: 'public:a',
      second: 'public:a',
      third: 'public:b',
    });
  } finally {
    await runs.shutdown();
    await shutdownTracing();
    server.close();
  }
});
