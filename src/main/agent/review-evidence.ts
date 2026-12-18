import type { RuntimeObservation } from './protocol';
import {
  bytes,
  excerpt,
  modelObservation,
  reviewContext,
} from './review-context';
import type { Trace } from './trace';

type State = 'indexed' | 'summarized' | 'read' | 'inspected' | 'unavailable';
const batchLimit = 32 * 1024;

/** Only execution artifacts and explicit browser checks are eligible for citation. */
export class ReviewEvidence {
  readonly context;
  readonly states = new Map<string, State>();
  readonly checks = new Map<string, Record<string, unknown>>();
  readonly reads = new Set<string>();
  readonly supplemented = new Set<string>();
  image?: Buffer;
  imageId?: string;

  constructor(
    private trace: Trace,
    vision: boolean,
    private load: (id: string) => Buffer,
  ) {
    this.context = reviewContext(trace);
    for (const { evidence_id: id, kind } of this.context.index)
      this.states.set(
        id,
        kind === 'screenshot' && !vision
          ? 'unavailable'
          : this.context.provided.has(id)
            ? 'summarized'
            : 'indexed',
      );
  }
  get provided() {
    return [...this.states]
      .filter(([, s]) => s !== 'indexed' && s !== 'unavailable')
      .map(([id]) => id);
  }
  current() {
    const { observation, image } = this.trace.current!;
    if (!this.states.has(observation.observation_id))
      this.states.set(observation.observation_id, 'summarized');
    if (!this.image && image && observation.screenshot_id)
      this.states.set(observation.screenshot_id, 'read');
    return modelObservation(observation);
  }
  markRead(id: string) {
    this.reads.add(id);
    if (this.states.get(id) !== 'inspected') this.states.set(id, 'read');
  }
  screenshot(id: string) {
    if (this.states.get(id) !== 'indexed' && this.states.get(id) !== 'read')
      return false;
    try {
      this.image = this.load(id);
      this.imageId = id;
      this.markRead(id);
      return true;
    } catch {
      this.states.set(id, 'unavailable');
      return false;
    }
  }
  batch(ids: string[], offset = 0, automatic = false) {
    const unique = [...new Set(ids)];
    const items: Record<string, unknown>[] = [];
    const delivered: string[] = [];
    const pending: string[] = [];
    const cap =
      Math.floor((batchLimit - 16) / Math.max(1, Math.min(unique.length, 8))) -
      1;
    for (const id of unique) {
      const entry = this.trace.evidence.get(id);
      const state = this.states.get(id);
      if (!entry || !state || state === 'unavailable') {
        items.push({ evidence_id: id, status: 'unavailable' });
        continue;
      }
      if (items.length >= 8) {
        pending.push(id);
        continue;
      }
      if (entry.kind === 'screenshot') {
        if (automatic && !this.image && this.screenshot(id)) {
          delivered.push(id);
          items.push({ evidence_id: id, status: 'attached' });
          continue;
        }
        items.push({ evidence_id: id, status: 'requires_single_read' });
        pending.push(id);
        continue;
      }
      const value = entry.value;
      const page =
        value && typeof value === 'object' && 'aria' in value
          ? (value as RuntimeObservation)
          : undefined;
      const text = page?.aria ?? JSON.stringify(value);
      if (offset > text.length || (offset > 0 && offset === text.length)) {
        items.push({ evidence_id: id, status: 'invalid_offset' });
        continue;
      }
      const part = excerpt(text.slice(offset), cap - 1300);
      const next = offset + part.length;
      const data = page
        ? {
            url: excerpt(page.url, 512),
            title: excerpt(page.title, 256),
            aria: part,
            captured_at: page.captured_at,
            screenshot_id: page.screenshot_id,
          }
        : part;
      const item = {
        evidence_id: id,
        status: 'read',
        data,
        offset,
        truncated: next < text.length || !!page?.truncated,
        next_offset: next < text.length ? next : undefined,
      };
      if (bytes(item) > cap) {
        pending.push(id);
        continue;
      }
      items.push(item);
      delivered.push(id);
      this.markRead(id);
    }
    if (automatic) for (const id of delivered) this.supplemented.add(id);
    return { items, delivered, pending };
  }
}
