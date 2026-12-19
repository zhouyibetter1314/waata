import type { infer as Infer } from 'zod';
import type { catalogSchema } from './validation';
import type { Action, ReviewAction, RuntimeReview } from './runtime';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'errored'
  | 'cancelled';
export type Verdict = 'passed' | 'failed' | 'blocked' | 'inconclusive';
export type Catalog = Infer<typeof catalogSchema>;

export type SiteCredential = NonNullable<
  Catalog['applications'][number]['credentials']
>[number];

export interface RunOptions {
  headless?: boolean;
  max_steps_per_case?: number;
}

export type TestMode = 'verify' | 'explore';
export type ThinkingLevel = 'off' | 'low' | 'high' | 'max';

export interface CreateRunRequest {
  title?: string;
  mode?: TestMode;
  thinking?: ThinkingLevel;
  application_id?: string;
  credential_refs?: string[];
  credential_ref?: string | null;
  model_id?: string;
  target_url: string;
  goal: string;
  expected_behavior?: string;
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
  title?: string;
  run_id: string;
  application_id?: string;
  credential_refs?: string[];
  credential_ref?: string;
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
  logLevel?: LogLevel;
  result_summary?: string;
  mode?: TestMode;
  model_id?: string;
  model_name?: string;
  thinking?: ThinkingLevel;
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
  requirement_id?: 'goal' | 'expected_behavior';
  reason?: string;
}

/** Optional trace fields keep reports written before the execution/review split readable. */
export interface ReportStep {
  step_id: string;
  summary: string | null;
  phase?: 'execution' | 'review';
  decision_id?: string;
  expected_effect?: string;
  action?: Action | ReviewAction;
  before_observation_id?: string;
  after_observation_id?: string;
  record_id?: string;
  tool_calls: {
    tool_call_id: string;
    tool: string;
    duration_ms: number | null;
    error_code: string | null;
    evidence_ids: string[];
    success: boolean | null;
    input?: Record<string, unknown>;
    result?: Record<string, unknown>;
  }[];
}

export interface ReportCase {
  case_id: string;
  name: string;
  expected_behavior: string;
  preconditions: string[];
  reason: string | null;
  verdict: Verdict | null;
  assertions: ReportAssertion[];
  steps: ReportStep[];
  review?: RuntimeReview;
}

export interface RunReport {
  mode?: TestMode;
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
    max_model_requests?: number;
    max_model_text_bytes?: number;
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

export interface ModelConfig {
  outputMode?: 'auto' | 'prompt' | 'json_object' | 'json_schema';
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  thinkingEnabled: boolean;
  reasoningEffort: 'low' | 'high' | 'max';
  visionEnabled: boolean;
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'OFF';
export interface RunLog {
  run_id: string;
  sequence: number;
  timestamp: string;
  level: Exclude<LogLevel, 'OFF'>;
  source: 'scheduler' | 'browser' | 'model' | 'review' | 'report';
  event: string;
  message: string;
  context: Record<string, unknown>;
}
export interface LangfuseConfig {
  enabled: boolean;
  baseUrl: string;
  publicKey: string;
  secretKey: string;
}

export interface SettingsInput {
  langfuse?: LangfuseConfig;
  logLevel?: LogLevel;
  models: ModelConfig[];
  defaultModelId: string | null;
}

export type Reply<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; message: string };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  evidence_ids: string[];
  model_id?: string;
  thinking?: ThinkingLevel;
}

export interface ChatRequest {
  run_id: string;
  message: string;
  model_id?: string;
  thinking?: ThinkingLevel;
}

export interface DesktopApi {
  /** Read the persisted discussion attached to a test run. */
  getChat(id: string): Promise<Reply<ChatMessage[]>>;
  /** Answer from saved results after the run ends; never starts another run. */
  sendChat(request: ChatRequest): Promise<Reply<ChatMessage[]>>;
  createRun(request: CreateRunRequest): Promise<Reply<CreateRunResponse>>;
  listRuns(
    page: number,
    size: number,
    applicationId?: string,
  ): Promise<Reply<RunListResponse>>;
  getRun(id: string): Promise<Reply<RunDetail>>;
  cancelRun(id: string): Promise<Reply<CancelRunResponse>>;
  /** Rename the conversation without changing the original testing request. */
  renameRun(id: string, title: string): Promise<Reply<void>>;
  /** Delete a site and all associated records once its runs and Chat requests are idle. */
  deleteSite(id: string): Promise<Reply<void>>;
  deleteRun(id: string): Promise<Reply<void>>;
  report(id: string): Promise<Reply<RunReport>>;
  logs(id: string, after: number): Promise<Reply<RunLog[]>>;
  onLog(callback: (log: RunLog) => void): () => void;
  events(id: string, after: number): Promise<Reply<PublishedEvent[]>>;
  onEvent(callback: (event: PublishedEvent) => void): () => void;
  artifact(id: string): Promise<Reply<{ mime: string; bytes: Uint8Array }>>;
  getCatalog(): Promise<Reply<Catalog | null>>;
  saveCatalog(value: Catalog): Promise<Reply<void>>;
  testLangfuseConnection(
    config: LangfuseConfig,
  ): Promise<Reply<{ projectName: string }>>;
  getSettings(): Promise<Reply<SettingsInput>>;
  saveSettings(settings: SettingsInput): Promise<Reply<SettingsInput>>;
}
