import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  ArtifactView,
  ChatMessage,
  Catalog,
  PublishedEvent,
  RunLog,
  RunDetail,
  RunReport,
} from '../shared/contracts';
import { DesktopError } from './errors';

export class Storage {
  private readonly db: DatabaseSync;
  private readonly evidence: string;

  constructor(root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.evidence = join(root, 'evidence');
    this.db = new DatabaseSync(join(root, 'waata.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, created TEXT NOT NULL, detail TEXT NOT NULL, report TEXT
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        run_id TEXT NOT NULL, sequence INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY (run_id, sequence)
      );
      CREATE TABLE IF NOT EXISTS run_logs (
        run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
        sequence INTEGER, body TEXT NOT NULL, PRIMARY KEY (run_id, sequence)
      );
      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
        sequence INTEGER, body TEXT NOT NULL, PRIMARY KEY (run_id, sequence)
      );
      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY, run_id TEXT REFERENCES runs(id) ON DELETE CASCADE, metadata TEXT NOT NULL
      );
    `);
  }

  transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN');
    try {
      const value = operation();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  preference<T>(key: string): T | undefined {
    const row = this.db
      .prepare('SELECT value FROM preferences WHERE key = ?')
      .get(key);
    return row && JSON.parse(String(row.value));
  }

  setPreference(key: string, value: unknown) {
    this.db
      .prepare(
        'INSERT INTO preferences VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, JSON.stringify(value));
  }

  putRun(run: RunDetail, report?: RunReport) {
    this.db
      .prepare(
        `INSERT INTO runs VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET detail = CASE WHEN json_type(runs.detail, '$.title') = 'text' THEN json_set(excluded.detail, '$.title', json_extract(runs.detail, '$.title')) ELSE excluded.detail END, report = COALESCE(excluded.report, runs.report)`,
      )
      .run(
        run.run_id,
        run.created_at,
        JSON.stringify(run),
        report ? JSON.stringify(report) : null,
      );
  }

  run(id: string): RunDetail {
    const row = this.db.prepare('SELECT detail FROM runs WHERE id = ?').get(id);
    if (!row) throw new DesktopError('RUN_NOT_FOUND', '找不到测试运行', 404);
    return JSON.parse(String(row.detail));
  }

  report(id: string): RunReport {
    this.run(id);
    const row = this.db.prepare('SELECT report FROM runs WHERE id = ?').get(id);
    if (!row?.report)
      throw new DesktopError('REPORT_UNAVAILABLE', '报告尚未生成', 409);
    return JSON.parse(String(row.report));
  }

  list(page: number, size: number, applicationId?: string) {
    const where =
      applicationId === undefined
        ? ''
        : "WHERE json_extract(detail, '$.application_id') = ?";
    const params = applicationId === undefined ? [] : [applicationId];
    const rows = this.db
      .prepare(
        `SELECT detail FROM runs ${where} ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, size, (page - 1) * size);
    return {
      items: rows.map((row) => JSON.parse(String(row.detail)) as RunDetail),
      total: Number(
        this.db
          .prepare(`SELECT count(*) AS total FROM runs ${where}`)
          .get(...params)?.total,
      ),
      page,
      page_size: size,
    };
  }

  unfinished(): RunDetail[] {
    return this.db
      .prepare(
        "SELECT detail FROM runs WHERE json_extract(detail, '$.status') IN ('queued', 'running')",
      )
      .all()
      .map((row) => JSON.parse(String(row.detail)));
  }

  chat(id: string): ChatMessage[] {
    this.run(id);
    return this.db
      .prepare(
        'SELECT body FROM chat_messages WHERE run_id = ? ORDER BY sequence',
      )
      .all(id)
      .map((row) => JSON.parse(String(row.body)));
  }

  /** Commit the exchange together so a failed request can be retried without duplicate user messages. */
  appendChat(id: string, messages: ChatMessage[]) {
    this.transaction(() => {
      this.run(id);
      const row = this.db
        .prepare(
          'SELECT max(sequence) AS last FROM chat_messages WHERE run_id = ?',
        )
        .get(id);
      let sequence = Number(row?.last ?? 0);
      const insert = this.db.prepare(
        'INSERT INTO chat_messages VALUES (?, ?, ?)',
      );
      for (const message of messages)
        insert.run(id, ++sequence, JSON.stringify(message));
    });
  }

  /** Keep the display name independent of execution snapshots that are still being written. */
  renameRun(id: string, title: string) {
    this.run(id);
    this.db
      .prepare(
        "UPDATE runs SET detail = json_set(detail, '$.title', ?) WHERE id = ?",
      )
      .run(title, id);
  }

  siteRuns(id: string): RunDetail[] {
    return this.db
      .prepare(
        "SELECT detail FROM runs WHERE json_extract(detail, '$.application_id') = ?",
      )
      .all(id)
      .map((row) => JSON.parse(String(row.detail)));
  }

  private deleteRunRows(id: string) {
    this.db.prepare('DELETE FROM chat_messages WHERE run_id = ?').run(id);
    this.db.prepare('DELETE FROM run_logs WHERE run_id = ?').run(id);
    this.db.prepare('DELETE FROM events WHERE run_id = ?').run(id);
    this.db.prepare('DELETE FROM evidence WHERE run_id = ?').run(id);
    this.db.prepare('DELETE FROM runs WHERE id = ?').run(id);
  }

  deleteRun(id: string) {
    this.transaction(() => this.deleteRunRows(id));
    rmSync(join(this.evidence, id), { recursive: true, force: true });
  }

  /** Commit catalog and conversation removal together before cleaning their evidence directories. */
  deleteSite(id: string) {
    const catalog = this.preference<Catalog>('catalog');
    if (!catalog?.applications.some((site) => site.id === id))
      throw new DesktopError('SITE_NOT_FOUND', '找不到测试站点', 404);
    const runs = this.siteRuns(id);
    if (runs.some((run) => ['queued', 'running'].includes(run.status)))
      throw new DesktopError(
        'SITE_BUSY',
        '请先结束站点下正在排队或运行的测试',
        409,
      );
    this.transaction(() => {
      for (const run of runs) this.deleteRunRows(run.run_id);
      this.setPreference('catalog', {
        ...catalog,
        applications: catalog.applications.filter((site) => site.id !== id),
        scenarios: catalog.scenarios.filter(
          (scenario) => scenario.application_id !== id,
        ),
      });
    });
    for (const run of runs)
      rmSync(join(this.evidence, run.run_id), { recursive: true, force: true });
  }

  appendLog(entry: Omit<RunLog, 'sequence'>): RunLog {
    const row = this.db
      .prepare(
        'INSERT INTO run_logs SELECT ?, COALESCE(MAX(sequence),0)+1, ? FROM run_logs WHERE run_id=? RETURNING sequence',
      )
      .get(entry.run_id, JSON.stringify(entry), entry.run_id)!;
    return { ...entry, sequence: Number(row.sequence) };
  }
  logs(id: string, after: number): RunLog[] {
    return this.db
      .prepare(
        'SELECT sequence, body FROM run_logs WHERE run_id=? AND sequence>? ORDER BY sequence',
      )
      .all(id, after)
      .map((row) => ({
        ...JSON.parse(String(row.body)),
        sequence: Number(row.sequence),
      }));
  }

  append(event: Omit<PublishedEvent, 'sequence'>): PublishedEvent {
    const row = this.db
      .prepare('SELECT max(sequence) AS last FROM events WHERE run_id = ?')
      .get(event.run_id);
    const saved = { ...event, sequence: Number(row?.last ?? 0) + 1 };
    this.db
      .prepare('INSERT INTO events VALUES (?, ?, ?)')
      .run(saved.run_id, saved.sequence, JSON.stringify(saved));
    return saved;
  }

  events(id: string, after: number): PublishedEvent[] {
    this.run(id);
    return this.db
      .prepare(
        'SELECT body FROM events WHERE run_id = ? AND sequence > ? ORDER BY sequence',
      )
      .all(id, after)
      .map((row) => JSON.parse(String(row.body)));
  }

  saveEvidence(
    scope: Pick<
      ArtifactView,
      'run_id' | 'case_id' | 'step_id' | 'tool_call_id'
    >,
    kind: 'observation' | 'screenshot',
    bytes: Buffer,
  ): ArtifactView {
    const id = randomUUID();
    const entry: ArtifactView = {
      ...scope,
      artifact_id: id,
      captured_at: new Date().toISOString(),
      kind,
      mime_type: kind === 'screenshot' ? 'image/png' : 'application/json',
      size_bytes: bytes.length,
    };
    const directory = join(this.evidence, scope.run_id);
    const path = join(directory, id);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
    try {
      this.db
        .prepare('INSERT INTO evidence VALUES (?, ?, ?)')
        .run(id, scope.run_id, JSON.stringify(entry));
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
    return entry;
  }

  artifacts(id: string): ArtifactView[] {
    return this.db
      .prepare('SELECT metadata FROM evidence WHERE run_id = ? ORDER BY rowid')
      .all(id)
      .map((row) => JSON.parse(String(row.metadata)));
  }

  artifact(id: string) {
    const row = this.db
      .prepare('SELECT run_id, metadata FROM evidence WHERE id = ?')
      .get(id);
    if (!row)
      throw new DesktopError('ARTIFACT_NOT_FOUND', '找不到测试证据', 404);
    const meta: ArtifactView = JSON.parse(String(row.metadata));
    try {
      return {
        mime: meta.mime_type,
        bytes: new Uint8Array(
          readFileSync(join(this.evidence, String(row.run_id), id)),
        ),
      };
    } catch {
      throw new DesktopError('ARTIFACT_UNAVAILABLE', '证据文件无法读取', 410);
    }
  }
}
