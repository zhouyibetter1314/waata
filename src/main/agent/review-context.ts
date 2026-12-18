import type { RuntimeObservation, SnapshotNode } from '../../shared/runtime';
import type { Trace } from './trace';

export const bytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value));

/** Bound the encoded JSON, including escaping, without splitting a Unicode character. */
export function excerpt(text: string, limit: number) {
  if (bytes(text) <= limit) return text;
  let end = Math.min(text.length, limit);
  while (bytes(text.slice(0, end)) > limit) end = Math.floor(end * 0.9);
  if (end && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return text.slice(0, end);
}

export function modelObservation(
  observation: RuntimeObservation,
  offset = 0,
  limit = 8000,
) {
  const aria = excerpt(observation.aria.slice(offset), limit);
  const next = offset + aria.length;
  return {
    observation_id: observation.observation_id,
    url: observation.url,
    captured_at: observation.captured_at,
    screenshot_id: observation.screenshot_id,
    title: observation.title.slice(0, 500),
    aria,
    offset,
    truncated:
      observation.truncated || offset > 0 || next < observation.aria.length,
    next_offset: next < observation.aria.length ? next : undefined,
  };
}

/** Freeze execution evidence before review tools create their own records. */
export function reviewContext(trace: Trace) {
  const steps = trace.report.steps.filter((s) => s.phase === 'execution');
  const index = [...trace.evidence].map(([evidence_id, entry]) => ({
    evidence_id,
    kind: entry.kind,
    description: excerpt(entry.description, 110),
  }));
  const observation = (id?: string) => {
    const value = id && trace.evidence.get(id)?.value;
    return value && typeof value === 'object' && 'aria' in value
      ? (value as RuntimeObservation)
      : undefined;
  };
  const perStep = Math.floor((64 * 1024 - 2) / Math.max(1, steps.length)) - 1;
  const trajectory = steps.map((step) => {
    const call = step.tool_calls[0];
    const before = observation(step.before_observation_id);
    const after = observation(step.after_observation_id);
    const target = call?.result?.target as SnapshotNode | undefined;
    const changes = call?.result?.changes as
      | { appeared: string[]; disappeared: string[] }
      | undefined;
    const base = {
      step_id: step.step_id,
      record_id: step.record_id,
      action: step.action?.kind,
      success: call?.success,
      error_code: call?.error_code,
      before_observation_id: step.before_observation_id,
      after_observation_id: step.after_observation_id,
      screenshot_id: after?.screenshot_id,
    };
    // Keep identity, action and navigation even when a long page crowds out text.
    for (const size of [512, 256, 128, 64, 32]) {
      let clipped = false;
      const clip = (s?: string) => {
        if (s === undefined) return;
        const value = excerpt(s, size);
        clipped ||= value !== s;
        return value;
      };
      const page = (o?: RuntimeObservation) =>
        o && { url: clip(o.url), title: clip(o.title) };
      const row = {
        ...base,
        before: page(before),
        after: page(after),
        target: clip(target?.name || target?.text || target?.ref),
        summary: clip(step.summary ?? ''),
        error: clip(String(call?.result?.error_message ?? '')),
        truncated: true,
      };
      // Reserve space for the aria key, quotes and the longer false literal.
      const rowLimit = perStep - 16;
      if (bytes(row) > rowLimit) continue;
      const details = {
        ...row,
        appeared: changes?.appeared,
        disappeared: changes?.disappeared,
      };
      const selected = bytes(details) <= rowLimit ? details : row;
      if (!after) return selected;
      const aria = excerpt(
        after.aria,
        Math.max(2, perStep - bytes(selected) - 16),
      );
      return {
        ...selected,
        aria,
        truncated:
          after.truncated || aria !== after.aria || selected === row || clipped,
      };
    }
    return { ...base, truncated: true };
  });
  const provided = new Set<string>();
  for (const row of trajectory)
    if ('after' in row && row.after && row.after_observation_id)
      provided.add(row.after_observation_id);
  return { trajectory, index, provided };
}
