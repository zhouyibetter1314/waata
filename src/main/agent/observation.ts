import type { Page } from 'playwright';
import type {
  Box,
  SnapshotNode,
  Viewport,
  RuntimeObservation,
  Action,
} from '../../shared/runtime';

type RawNode = {
  role: string;
  name?: string;
  text?: string;
  ref?: string;
  url?: string;
  box?: Box;
  children?: (RawNode | string)[];
  [key: string]: unknown;
};

export type Observation = Omit<
  RuntimeObservation,
  'observation_id' | 'captured_at'
>;
export type Focus = Extract<Action, { kind: 'find' | 'expand' | 'observe' }>;

export function inViewport(box: Box | undefined, view: Viewport) {
  return (
    !!box &&
    box.width > 0 &&
    box.height > 0 &&
    box.x + box.width > 0 &&
    box.y + box.height > 0 &&
    box.x < view.width &&
    box.y < view.height
  );
}

export function viewport(page: Page) {
  return page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollX,
    scrollY,
  }));
}

const controls = new Set([
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'option',
  'tab',
  'menuitem',
  'switch',
  'searchbox',
  'slider',
  'spinbutton',
  'listbox',
  'treeitem',
]);
const isControl = (node: SnapshotNode) =>
  controls.has(node.role) || node.state?.cursor === 'pointer';

function cellLabel(cell: RawNode): string {
  if (cell.name || cell.text) return cell.name || cell.text || '';
  return (cell.children ?? [])
    .map((child) => (typeof child === 'string' ? child : cellLabel(child)))
    .filter(Boolean)
    .join(' ')
    .slice(0, 120);
}

// Include nearby labels even when a virtualized table reuses its button nodes.
function groupLabel(node: RawNode) {
  const children = node.children ?? [];
  const labels: string[] = [];
  if (node.name) labels.push(node.name);
  if (
    node.role === 'table' ||
    node.role === 'rowgroup' ||
    (children.length > 16 && node.role !== 'row')
  )
    return node.name ?? '';
  for (const item of children) {
    if (typeof item === 'string') labels.push(item);
    else if (item.role === 'cell' || item.role === 'rowheader') {
      const label = cellLabel(item);
      if (label) labels.push(label);
    } else if (
      ['heading', 'img', 'text', 'columnheader'].includes(item.role) ||
      (item.role === 'generic' && !item.children?.length)
    ) {
      const label = item.name || item.text;
      if (label) labels.push(label);
    }
    if (labels.length >= 4) break;
  }
  return labels.join(' · ').slice(0, 240);
}

/** The AI snapshot omits native select/input types, readonly and some false ARIA states. */
async function enrichControls(page: Page, nodes: SnapshotNode[]) {
  const inputs = nodes.filter(
    (n) =>
      n.ref &&
      [
        'textbox',
        'searchbox',
        'combobox',
        'checkbox',
        'radio',
        'switch',
        'spinbutton',
        'listbox',
      ].includes(n.role),
  );
  for (let i = 0; i < inputs.length; i += 16) {
    await Promise.all(
      inputs.slice(i, i + 16).map(async (n) => {
        const extra = await page
          .getByRef(n.ref!)
          .evaluate(
            (el) => {
              const state: Record<string, string | boolean> = {
                tag: el.localName,
              };
              if (el instanceof HTMLInputElement) state.type = el.type;
              if (
                el.matches(
                  'input[readonly],textarea[readonly],[aria-readonly=true]',
                )
              )
                state.readonly = true;
              for (const key of ['expanded', 'checked', 'selected']) {
                const value = el.getAttribute('aria-' + key);
                if (value === 'false') state[key] = false;
              }
              return state;
            },
            undefined,
            { timeout: 500 },
          )
          .catch(() => null);
        if (extra) n.state = { ...n.state, ...extra };
      }),
    );
  }
}

/** Capture refs and boxes together. Playwright reports nested frame boxes in local coordinates. */
export async function readSnapshot(page: Page): Promise<Observation> {
  const url = page.url();
  const tree = (await page.ariaSnapshotJSON({
    mode: 'ai',
    boxes: true,
    timeout: 5000,
  })) as RawNode[];
  const snapshot: SnapshotNode[] = [];
  const walk = async (
    items: (RawNode | string)[],
    depth: number,
    context: string,
    dx: number,
    dy: number,
  ) => {
    for (const item of items) {
      if (typeof item === 'string') {
        snapshot.push({ role: 'text', text: item, depth });
        continue;
      }
      const { children, box, role, name, text, ref, url, ...attrs } = item;
      const state = Object.fromEntries(
        Object.entries(attrs).filter(
          (pair): pair is [string, string | boolean | number] =>
            ['string', 'number', 'boolean'].includes(typeof pair[1]),
        ),
      );
      const node: SnapshotNode = {
        role,
        name,
        text,
        ref,
        url,
        depth,
        ...(box ? { box: { ...box, x: box.x + dx, y: box.y + dy } } : {}),
        ...(Object.keys(state).length ? { state } : {}),
        ...(context && ref ? { context } : {}),
      };
      snapshot.push(node);
      if (!children?.length) continue;
      if (isControl(node)) {
        const image = children.find(
          (child) => typeof child !== 'string' && child.role === 'img',
        );
        if (image && typeof image !== 'string')
          node.state = {
            ...node.state,
            image_alt: image.name?.slice(0, 200) ?? '',
          };
      }
      let x = dx,
        y = dy;
      if (role === 'iframe' && ref && box) {
        const frame = await page
          .getByRef(ref)
          .evaluate(
            (el) => ({
              x: el.clientLeft,
              y: el.clientTop,
              accessible: !!(el as HTMLIFrameElement).contentDocument,
            }),
            undefined,
            { timeout: 500 },
          )
          .catch(() => null);
        if (!frame?.accessible) continue;
        x += box.x + frame.x;
        y += box.y + frame.y;
      }
      const label = groupLabel(item);
      const path = label
        ? [context, label].filter(Boolean).join(' / ').slice(-400)
        : context;
      if (label && node.ref && !isControl(node)) node.context = path;
      await walk(children, depth + 1, path, x, y);
    }
  };
  await walk(tree, 0, '', 0, 0);
  await enrichControls(page, snapshot);
  const view = await viewport(page);
  const title = await page.title();
  const lines = snapshot.map((n) =>
    [
      '  '.repeat(Math.min(n.depth, 15)) + n.role,
      n.name,
      n.text,
      n.ref && '[' + n.ref + ']',
      n.state && JSON.stringify(n.state),
    ]
      .filter(Boolean)
      .join(' '),
  );
  return {
    url,
    title,
    viewport: view,
    snapshot,
    aria: lines.join('\n'),
    truncated: false,
  };
}

export function identity(node: SnapshotNode) {
  return JSON.stringify([
    node.role,
    node.name,
    node.text,
    node.url,
    node.context,
    node.state?.checked,
    node.state?.selected,
    node.state?.expanded,
    node.state?.disabled,
    node.state?.readonly,
    node.state?.type,
    node.state?.image_alt,
  ]);
}

/** Never hand out a ref from an old observation, even when a find/expand result spans pages. */
export function project(observation: Observation, focus?: Focus) {
  const { snapshot, viewport: view } = observation;
  const common = {
    url: observation.url,
    title: observation.title.slice(0, 500),
    viewport: view,
  };
  if (!snapshot || !view)
    return {
      ...common,
      aria: observation.aria.slice(0, 8000),
      truncated: observation.truncated,
      snapshot: undefined,
    };
  const query = focus?.kind === 'find' ? focus.text.toLowerCase() : undefined;
  const root =
    focus?.kind === 'expand'
      ? snapshot.findIndex((n) => n.ref === focus.ref)
      : -1;
  const indices: { i: number; score: number }[] = [];
  let dialogDepth = Infinity;
  for (const [i, n] of snapshot.entries()) {
    if (n.depth <= dialogDepth) dialogDepth = Infinity;
    if (n.role === 'dialog' || n.role === 'alertdialog') dialogDepth = n.depth;
    if (focus?.kind === 'expand') {
      if (root < 0) break;
      if (i < root) continue;
      if (i > root && n.depth <= snapshot[root].depth) break;
    }
    if (
      query &&
      ![n.name, n.text, n.context].some((v) => v?.toLowerCase().includes(query))
    )
      continue;
    const score =
      focus && focus.kind !== 'observe'
        ? 0
        : (dialogDepth !== Infinity || n.state?.active || n.role === 'alert'
            ? 100
            : 0) +
          (inViewport(n.box, view) ? 20 : 0) +
          (isControl(n) ? 10 : 0);
    indices.push({ i, score });
  }
  indices.sort((a, b) => b.score - a.score);
  let remaining = 12 * 1024;
  const selected = new Map<number, SnapshotNode>();
  const start = focus?.offset ?? 0;
  if (root >= 0 && start > 0) selected.set(root, snapshot[root]);
  for (let j = start; j < indices.length; j++) {
    const { i } = indices[j];
    const n = snapshot[i];
    const item = {
      ...n,
      name: n.name?.slice(0, 300),
      text: n.text?.slice(0, 400),
      url: n.url?.slice(0, 300),
    };
    const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (remaining < bytes) break;
    remaining -= bytes;
    selected.set(i, item);
  }
  const next = start + selected.size - (start > 0 && root >= 0 ? 1 : 0);
  return {
    ...common,
    snapshot: [...selected.keys()]
      .sort((a, b) => a - b)
      .map((i) => selected.get(i)!),
    truncated: observation.truncated || next < indices.length || start > 0,
    ...(focus ? { focus, match_count: indices.length } : {}),
    ...(next < indices.length ? { next_offset: next } : {}),
  };
}
