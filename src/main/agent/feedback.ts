import type { ReportStep } from '../../shared/contracts';
import type {
  Action,
  RuntimeObservation,
  TargetMarker,
} from '../../shared/runtime';
import { inViewport } from './observation';

function labels(page: RuntimeObservation) {
  return new Set(
    page.snapshot?.map((node) =>
      [
        node.role,
        node.name,
        node.text,
        node.state && JSON.stringify(node.state),
      ]
        .filter(Boolean)
        .join(' '),
    ) ?? page.aria.split('\n'),
  );
}

export function changes(
  before: RuntimeObservation,
  after: RuntimeObservation,
  visual_changed?: boolean,
) {
  const previous = labels(before),
    current = labels(after);
  const diff = (a: Set<string>, b: Set<string>) =>
    [...a]
      .filter((x) => !b.has(x))
      .slice(0, 8)
      .map((x) => x.slice(0, 160));
  const appeared = diff(current, previous);
  const disappeared = diff(previous, current);
  const url_changed = before.url !== after.url;
  const scrolled =
    before.viewport?.scrollX !== after.viewport?.scrollX ||
    before.viewport?.scrollY !== after.viewport?.scrollY;
  const changed =
    visual_changed === true ||
    url_changed ||
    scrolled ||
    before.title !== after.title ||
    appeared.length > 0 ||
    disappeared.length > 0;
  return {
    changed,
    visual_changed,
    url_changed,
    ...(url_changed ? { new_url: after.url } : {}),
    scrolled,
    appeared,
    disappeared,
  };
}

export function describeTarget(action: Action, page: RuntimeObservation) {
  const ref = 'ref' in action ? action.ref : undefined;
  const target = ref ? page.snapshot?.find((n) => n.ref === ref) : undefined;
  const point = 'point' in action ? action.point : undefined;
  const box = point
    ? { x: point.x - 6, y: point.y - 6, width: 12, height: 12 }
    : target?.box;
  const label = point
    ? '(' + point.x + ', ' + point.y + ')'
    : [ref, target?.role, target?.name || target?.text]
        .filter(Boolean)
        .join(' · ');
  const { screenshot_id, viewport } = page;
  const marker: TargetMarker | undefined =
    box && screenshot_id && viewport && inViewport(box, viewport)
      ? { box, screenshot_id, viewport, label }
      : undefined;
  return { label, target, marker };
}

/** Ignore changing observation IDs; compare consecutive attempts with no observable progress. */
export function repeated(steps: ReportStep[]) {
  const last = steps.at(-1);
  if (!last?.action) return 0;
  let count = 0;
  for (const step of [...steps].reverse()) {
    if (JSON.stringify(step.action) !== JSON.stringify(last.action)) break;
    const call = step.tool_calls[0];
    if (!call || (call.result?.changes as { changed?: boolean })?.changed)
      break;
    count++;
  }
  return count;
}
