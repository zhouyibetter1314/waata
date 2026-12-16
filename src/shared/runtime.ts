import { z } from 'zod';
import { httpUrl } from './validation';

const shortText = z.string().trim().min(1).max(300);
const roles = z.enum([
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'option',
  'heading',
  'tab',
  'menuitem',
  'row',
  'cell',
  'listitem',
  'dialog',
  'alert',
  'status',
]);
export const locator = z.discriminatedUnion('by', [
  z.object({
    by: z.literal('role'),
    role: roles,
    name: shortText,
    has_text: shortText.optional(),
  }),
  z.object({
    by: z.enum(['label', 'text', 'placeholder', 'test_id', 'css']),
    name: shortText,
    has_text: shortText.optional(),
  }),
]);

export const condition = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['title_equals', 'url_equals', 'url_path_starts_with']),
    expected: shortText,
  }),
  z.object({
    kind: z.enum(['exists', 'visible']),
    locator,
    expected: z.boolean(),
  }),
  z.object({ kind: z.literal('text_equals'), locator, expected: shortText }),
  z.object({
    kind: z.literal('count'),
    locator,
    expected: z.number().int().min(0).max(1000),
  }),
]);

const ref = z.string().regex(/^(?:f[0-9]+)?e[0-9]+$/);
const offset = z.number().int().nonnegative().optional();
const point = z.strictObject({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
});

export const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('navigate'), url: httpUrl }),
  z.strictObject({ kind: z.enum(['click', 'dblclick', 'hover']), ref }),
  z.strictObject({ kind: z.literal('fill'), ref, value: z.string().max(4096) }),
  z.strictObject({ kind: z.literal('select_option'), ref, label: shortText }),
  z.strictObject({ kind: z.literal('set_checked'), ref, checked: z.boolean() }),
  z.strictObject({ kind: z.literal('press'), ref, key: shortText }),
  z.strictObject({ kind: z.literal('drag'), ref, to_ref: ref }),
  z.strictObject({
    kind: z.literal('scroll'),
    ref: ref.optional(),
    delta_x: z.number().int().min(-3000).max(3000).optional(),
    delta_y: z.number().int().min(-3000).max(3000),
  }),
  z.strictObject({ kind: z.literal('find'), text: shortText, offset }),
  z.strictObject({ kind: z.literal('expand'), ref, offset }),
  z.strictObject({
    kind: z.literal('wait'),
    ms: z.number().int().min(100).max(5000),
  }),
  z.strictObject({ kind: z.enum(['click_at', 'hover_at']), point }),
  z.strictObject({ kind: z.literal('drag_at'), point, to: point }),
  z.strictObject({ kind: z.literal('observe'), offset }),
  z.strictObject({
    kind: z.enum(['back', 'reload', 'screenshot', 'finish', 'blocked']),
  }),
]);

export const visualActions = ['click_at', 'hover_at', 'drag_at'] as const;

export const decisionSchema = z.strictObject({
  summary: shortText,
  expected_effect: shortText.optional(),
  action: actionSchema,
});

const verdict = z.enum(['passed', 'failed', 'blocked', 'inconclusive']);

export const findingSchema = z.strictObject({
  requirement_id: z.enum(['goal', 'expected_behavior']),
  verdict,
  reason: z.string().trim().min(1).max(2000),
  step_ids: z.array(z.uuid()).max(100),
  evidence_ids: z.array(z.uuid()).max(40),
});

const reviewFinish = z.strictObject({
  kind: z.literal('finish'),
  verdict,
  findings: z.array(findingSchema).min(2).max(2),
  missing_evidence: z.array(shortText).max(16),
});
export const finalReviewSchema = z.strictObject({
  summary: shortText,
  action: reviewFinish,
});

export const reviewActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('read_step'), step_id: z.uuid() }),
  z.strictObject({
    kind: z.literal('read_evidence'),
    evidence_id: z.uuid(),
    offset,
  }),
  z.strictObject({
    kind: z.literal('read_evidence_batch'),
    evidence_ids: z.array(z.uuid()).min(1).max(8),
  }),
  z.strictObject({ kind: z.literal('inspect'), condition }),
  reviewFinish,
]);

export const reviewDecisionSchema = z.strictObject({
  summary: shortText,
  action: reviewActionSchema,
});

export type LocatorSpec = z.infer<typeof locator>;
export type Condition = z.infer<typeof condition>;
export type Action = z.infer<typeof actionSchema>;
export type ReviewAction = z.infer<typeof reviewActionSchema>;
export type ReviewFinding = z.infer<typeof findingSchema>;
export type ExecutionStopReason =
  | 'finished'
  | 'blocked'
  | 'step_limit'
  | 'action_budget'
  | 'model_budget';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Viewport {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
}

/** Browser snapshot in document order. Depth reconstructs group and frame boundaries. */
export interface SnapshotNode {
  role: string;
  depth: number;
  ref?: string;
  name?: string;
  text?: string;
  url?: string;
  box?: Box;
  context?: string;
  state?: Record<string, string | boolean | number>;
}

export interface TargetMarker {
  screenshot_id: string;
  viewport: Viewport;
  box: Box;
  label: string;
}

/** Saved browser state. The screenshot is a separate artifact in the same run. */
export interface RuntimeObservation {
  observation_id: string;
  captured_at: string;
  url: string;
  title: string;
  aria: string;
  snapshot?: SnapshotNode[];
  viewport?: Viewport;
  truncated: boolean;
  screenshot_id?: string;
  screenshot_error?: string;
}

/** Review findings refer to the two original request fields, never rewritten goals. */
export interface RuntimeReview {
  diagnostics?: {
    turns: number;
    max_turns: number;
    summarized: number;
    evidence_read: number;
    supplemental_reads: number;
    checks: number;
    rejected_submissions: number;
  };
  summary: string;
  stop_reason: ExecutionStopReason;
  findings: ReviewFinding[];
  missing_evidence: string[];
}
