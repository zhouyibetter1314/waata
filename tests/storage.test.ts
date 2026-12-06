import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Storage } from '../src/main/storage';
import { Settings } from '../src/main/settings';
import { Runs } from '../src/main/runs';
import type { RunDetail } from '../src/shared/contracts';

const profiles: string[] = [];
function profile() {
  const path = mkdtempSync(join(tmpdir(), 'waata-test-'));
  profiles.push(path);
  return path;
}

afterEach(() =>
  profiles
    .splice(0)
    .forEach((path) => rmSync(path, { recursive: true, force: true })),
);

const sessionOnly = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'basic_text',
  encryptString: () => {
    throw new Error('Must not use basic_text');
  },
  decryptString: () => {
    throw new Error('Must not use basic_text');
  },
};

describe('local application state', () => {
  it('holds secrets in memory when the keyring has no encryption and omits them from settings replies', () => {
    const path = profile();
    const store = new Storage(path);
    const settings = new Settings(store, sessionOnly);
    const view = settings.save({
      baseUrl: 'http://localhost:8978/v1',
      model: 'fixture-model',
      apiKey: 'test-only-model-key',
      sites: [
        {
          origin: 'http://localhost:3000/example',
          actions: ['navigate'],
          screenshots: false,
          masks: [],
          websocketPaths: [],
          credentials: [
            {
              group: 'fixture',
              ref: 'login',
              label: 'Password',
              secret: 'test-only-password',
            },
          ],
        },
      ],
    });
    expect(view).toMatchObject({
      hasApiKey: true,
      keyStorage: 'session',
      sites: [{ origin: 'http://localhost:3000' }],
    });
    expect(JSON.stringify(view)).not.toContain('test-only');
    expect(JSON.stringify(store.preference('settings'))).not.toContain(
      'test-only',
    );
    expect(settings.snapshot().sites[0].credentials[0].secret).toBe(
      'test-only-password',
    );
    expect(new Settings(new Storage(path), sessionOnly).view().hasApiKey).toBe(
      false,
    );
  });

  it('restores interrupted runs as technical errors and preserves existing evidence', () => {
    const path = profile();
    const id = 'interrupted-fixture';
    const store = new Storage(path);
    const run: RunDetail = {
      run_id: id,
      target_url: 'http://localhost:3000/',
      goal: 'Check page title',
      expected_behavior: 'Home',
      created_at: new Date().toISOString(),
      started_at: new Date().toISOString(),
      finished_at: null,
      status: 'running',
      error: null,
      verdict: null,
      progress: { completed_cases: 0, total_cases: 1 },
      cancellation_requested: false,
      summary: null,
    };
    store.putRun(run, {
      run_id: id,
      status: 'running',
      verdict: null,
      error: null,
      cases: [],
      artifacts: [],
      execution: {
        max_browser_actions_per_run: 35,
        max_steps_per_case: 16,
        max_test_cases: 8,
        target_url: run.target_url,
        timeout_seconds: 120,
      },
    });
    const artifact = store.saveEvidence(
      { run_id: id, case_id: null, step_id: null, tool_call_id: null },
      'observation',
      Buffer.from('{}'),
    );
    const reopened = new Storage(path);
    const runs = new Runs(
      reopened,
      new Settings(reopened, sessionOnly),
      () => {},
    );
    expect(reopened.run(id)).toMatchObject({
      status: 'errored',
      verdict: null,
      error: { code: 'INTERRUPTED' },
    });
    expect(reopened.report(id).artifacts).toEqual([artifact]);
    expect(reopened.events(id, 0).map((event) => event.type)).toEqual([
      'report.generated',
      'run.failed',
    ]);
    runs.delete(id);
    expect(() => reopened.artifact(artifact.artifact_id)).toThrow();
  });

  it('cancels a queued run with a terminal event before launching a browser', () => {
    const store = new Storage(profile());
    const settings = new Settings(store, sessionOnly);
    settings.save({
      baseUrl: 'http://localhost:8978/v1',
      model: 'fixture-model',
      sites: [
        {
          origin: 'http://localhost:3000',
          actions: ['navigate'],
          credentials: [],
          screenshots: false,
          masks: [],
          websocketPaths: [],
        },
      ],
    });
    const runs = new Runs(store, settings, () => {});
    const id = runs.create({
      target_url: 'http://localhost:3000/',
      goal: 'Check page title',
      expected_behavior: 'Home',
    }).run_id;
    expect(runs.cancel(id).status).toBe('cancelled');
    expect(store.events(id, 0).map((event) => event.type)).toEqual([
      'run.cancelled',
    ]);
  });
});
