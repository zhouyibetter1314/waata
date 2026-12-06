import type { infer as Infer } from 'zod';
import type { catalogSchema } from './validation';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'errored'
  | 'cancelled';
export type Verdict = 'passed' | 'failed' | 'blocked' | 'inconclusive';
export type Catalog = Infer<typeof catalogSchema>;

export interface RunOptions {
  headless?: boolean;
  max_steps_per_case?: number;
}

export interface CreateRunRequest {
  application_id?: string;
  target_url: string;
  goal: string;
  expected_behavior: string;
  credential_ref?: string | null;
  options?: RunOptions;
}

export interface CreateRunResponse {
  run_id: string;
  created_at: string;
  status: 'queued';
}

export interface RunError {
  code: string;
  message: string;
}

export interface RunSummary {
  run_id: string;
  application_id?: string;
  status: RunStatus;
  verdict: Verdict | null;
  target_url: string;
  goal: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface RunProgress {
  total_cases: number | null;
  completed_cases: number;
}

export interface RunDetail extends RunSummary {
  expected_behavior: string;
  cancellation_requested: boolean;
  progress: RunProgress;
  error: RunError | null;
  summary: Record<Verdict, number> | null;
}

export interface RunListResponse {
  items: RunSummary[];
  page: number;
  page_size: number;
  total: number;
}

export interface CancelRunResponse {
  cancellation_requested: true;
  run_id: string;
  status: 'running' | 'cancelled';
}

export interface ArtifactView {
  artifact_id: string;
  run_id: string;
  case_id: string | null;
  step_id: string | null;
  tool_call_id: string | null;
  kind: 'observation' | 'screenshot';
  mime_type: string;
  captured_at: string;
  size_bytes: number;
}

export interface ReportAssertion {
  assertion_id: string;
  expected: string | number | boolean | null;
  actual: string | number | boolean | null;
  passed: boolean | null;
  evidence_ids: string[];
}

export interface ReportCase {
  case_id: string;
  name: string;
  expected_behavior: string;
  preconditions: string[];
  reason: string | null;
  verdict: Verdict | null;
  assertions: ReportAssertion[];
  steps: {
    step_id: string;
    summary: string | null;
    tool_calls: {
      tool_call_id: string;
      tool: string;
      duration_ms: number | null;
      error_code: string | null;
      evidence_ids: string[];
      success: boolean | null;
    }[];
  }[];
}

export interface RunReport {
  run_id: string;
  status: RunStatus;
  verdict: Verdict | null;
  error: RunError | null;
  execution: {
    max_browser_actions_per_run: number;
    max_steps_per_case: number;
    max_test_cases: number;
    target_url: string;
    timeout_seconds: number;
  };
  cases: ReportCase[];
  artifacts: ArtifactView[];
}

export interface PublishedEvent {
  schema_version: 1;
  event_id: string;
  run_id: string;
  sequence: number;
  type: string;
  timestamp: string;
  case_id: string | null;
  step_id: string | null;
  payload: Record<string, unknown>;
}

export interface SiteSettings {
  origin: string;
  actions: ('navigate' | 'click' | 'fill' | 'select_option')[];
  screenshots: boolean;
  masks: string[];
  websocketPaths: string[];
  credentials: { ref: string; group: string; label: string; secret?: string }[];
}

export interface SettingsInput {
  baseUrl: string;
  model: string;
  apiKey?: string;
  sites: SiteSettings[];
}

export interface DesktopSettings extends SettingsInput {
  keyStorage: 'encrypted' | 'session';
  hasApiKey: boolean;
}

export type Reply<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; message: string };

export interface DesktopApi {
  createRun(request: CreateRunRequest): Promise<Reply<CreateRunResponse>>;
  listRuns(
    page: number,
    size: number,
    applicationId?: string,
  ): Promise<Reply<RunListResponse>>;
  getRun(id: string): Promise<Reply<RunDetail>>;
  cancelRun(id: string): Promise<Reply<CancelRunResponse>>;
  deleteRun(id: string): Promise<Reply<void>>;
  report(id: string): Promise<Reply<RunReport>>;
  events(id: string, after: number): Promise<Reply<PublishedEvent[]>>;
  onEvent(callback: (event: PublishedEvent) => void): () => void;
  artifact(id: string): Promise<Reply<{ mime: string; bytes: Uint8Array }>>;
  getCatalog(): Promise<Reply<Catalog | null>>;
  saveCatalog(value: Catalog): Promise<Reply<void>>;
  getSettings(): Promise<Reply<DesktopSettings>>;
  saveSettings(settings: SettingsInput): Promise<Reply<DesktopSettings>>;
}
