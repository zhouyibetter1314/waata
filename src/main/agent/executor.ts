import type { Page } from 'playwright';
import type { Action } from '../../shared/runtime';
import type { SiteCredential } from '../../shared/contracts';
import { loginFields } from './context';
import { DesktopError } from '../errors';
import {
  identity,
  readSnapshot,
  viewport,
  type Observation,
} from './observation';

function stale(message: string, details?: Record<string, unknown>): never {
  throw new DesktopError('STALE_TARGET', message, 400, details);
}

function targetNode(observation: Observation, ref: string) {
  return (
    observation.snapshot?.find((n) => n.ref === ref) ??
    stale('该元素不在当前观察中，请重新选择', { ref })
  );
}

/** Recheck identity against a fresh tree, including the row or card surrounding the control. */
function verify(before: Observation, after: Observation, ref: string) {
  const previous = targetNode(before, ref);
  const current = targetNode(after, ref);
  if (identity(previous) !== identity(current))
    stale('目标内容、状态或所属区域已变化，请重新观察', { previous, current });
  return current;
}

async function settle(page: Page) {
  // Avoid networkidle on applications with long polling. Cap the quiet period on animated pages.
  await page
    .evaluate(
      () =>
        new Promise<void>((resolve) => {
          const done = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(cap);
            resolve();
          };
          let timer = setTimeout(done, 150);
          const cap = setTimeout(done, 750);
          const observer = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(done, 100);
          });
          observer.observe(document, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        }),
    )
    .catch(() => {
      /* The next capture will read the new document after navigation. */
    });
}

type VisualAction = Extract<Action, { point: unknown }>;

async function visual(
  page: Page,
  action: VisualAction,
  observation: Observation,
  image?: Buffer,
) {
  if (!image)
    throw new DesktopError(
      'ACTION_NOT_ALLOWED',
      '没有本轮视觉输入，不能使用坐标',
    );
  const view = await viewport(page);
  if (JSON.stringify(view) !== JSON.stringify(observation.viewport))
    stale('视口已变化');
  const points = 'to' in action ? [action.point, action.to] : [action.point];
  for (const { x, y } of points) {
    if (x < 0 || y < 0 || x >= view.width || y >= view.height)
      throw new DesktopError('INVALID_ARGUMENTS', '坐标超出视口');
  }
  // Reject visual drift rather than replaying a coordinate on a changed screen.
  if (!image.equals(await page.screenshot()))
    stale('页面画面已改变，请重新选取坐标');
  const hits = await page.evaluate(
    (points) =>
      points.map(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        if (
          !el ||
          el.matches('html,body,iframe,:disabled') ||
          el.closest('[inert],[aria-disabled=true]')
        )
          return null;
        return {
          tag: el.tagName,
          name: el.getAttribute('aria-label'),
          text: el.textContent?.trim().slice(0, 100),
        };
      }),
    points,
  );
  if (hits.includes(null))
    throw new DesktopError(
      'TARGET_UNAVAILABLE',
      '坐标没有命中可操作的同源内容',
    );
  const { x, y } = action.point;
  if (action.kind === 'click_at') await page.mouse.click(x, y);
  else {
    await page.mouse.move(x, y);
    if (action.kind === 'drag_at') {
      await page.mouse.down();
      try {
        await page.mouse.move(action.to.x, action.to.y, { steps: 12 });
      } finally {
        await page.mouse.up();
      }
    }
  }
  return { hits };
}

/** Execute one action only. Never replay an input after an uncertain Playwright failure. */
export function createExecutor(
  page: Page,
  allowAction: () => void,
  navigate: (url: string) => Promise<void>,
  credentials: SiteCredential[] = [],
) {
  const logins = new Map<string, string>();
  credentials.forEach((account, index) => {
    const fields = loginFields(index, credentials.length);
    logins.set(fields.username, account.username);
    logins.set(fields.password, account.password);
  });
  let revision = 0;
  page.on('framenavigated', () => {
    revision++;
  });
  let saved:
    | { observation: Observation; revision: number; image?: Buffer }
    | undefined;
  return {
    async observe() {
      allowAction();
      for (let attempt = 0; attempt < 3; attempt++) {
        const start = revision;
        const observation = await readSnapshot(page).catch((error) => {
          if (
            start === revision &&
            !String(error).includes('Execution context was destroyed')
          )
            throw error;
        });
        allowAction();
        if (
          observation &&
          start === revision &&
          page.url() === observation.url
        ) {
          saved = { observation, revision };
          return observation;
        }
      }
      return stale('页面持续跳转，无法取得稳定观察');
    },
    async screenshot() {
      allowAction();
      const image = await page.screenshot({ timeout: 5000 });
      if (saved && saved.revision === revision) saved.image = image;
      return image;
    },
    async act(action: Action) {
      allowAction();
      const checkPage = () => {
        if (
          !saved ||
          saved.revision !== revision ||
          saved.observation.url !== page.url()
        )
          stale('页面已跳转，请重新观察');
      };
      checkPage();
      const { observation, image } = saved!;
      let outcome: Record<string, unknown> = {};

      if ('ref' in action && action.ref) {
        const fresh = await readSnapshot(page);
        checkPage();
        const node = verify(observation, fresh, action.ref);
        if (action.kind === 'drag') verify(observation, fresh, action.to_ref);
        if (node.state?.readonly && action.kind === 'fill')
          throw new DesktopError('TARGET_DISABLED', '该字段是只读的');
        if (node.state?.disabled && action.kind !== 'expand')
          throw new DesktopError('TARGET_DISABLED', '控件当前不可用');
      }
      if ('point' in action)
        outcome = await visual(page, action, observation, image);
      else if (action.kind === 'navigate') await navigate(action.url);
      else if (action.kind === 'back')
        await page.goBack({ waitUntil: 'domcontentloaded' });
      else if (action.kind === 'reload')
        await page.reload({ waitUntil: 'domcontentloaded' });
      else if (action.kind === 'wait') await page.waitForTimeout(action.ms);
      else if (action.kind === 'scroll') {
        if (action.ref)
          await page
            .getByRef(action.ref)
            .evaluate(
              (el, { x, y }) =>
                el.scrollBy({ left: x, top: y, behavior: 'instant' }),
              { x: action.delta_x ?? 0, y: action.delta_y },
            );
        else
          await page.evaluate(
            ({ x, y }) =>
              window.scrollBy({ left: x, top: y, behavior: 'instant' }),
            { x: action.delta_x ?? 0, y: action.delta_y },
          );
      } else if ('ref' in action) {
        const target = page.getByRef(action.ref);
        if ((await target.count()) !== 1) stale('该引用已经失效');
        checkPage();
        try {
          if (
            ['click', 'dblclick', 'set_checked', 'hover'].includes(action.kind)
          ) {
            // Auto-wait may scroll or outlast a re-render, so check identity again before sending input.
            await target.hover({ trial: true });
            const ready = await readSnapshot(page);
            checkPage();
            verify(observation, ready, action.ref);
          }
          switch (action.kind) {
            case 'click':
              await target.click();
              break;
            case 'dblclick':
              await target.dblclick();
              break;
            case 'hover':
              await target.hover();
              break;
            case 'fill': {
              const resolved = logins.get(action.value);
              if (resolved === undefined) {
                if (
                  /^\{\{credential(?:\.\d+)?\.(?:username|password)\}\}$/.test(
                    action.value,
                  )
                )
                  throw new DesktopError(
                    'CREDENTIAL_NOT_FOUND',
                    '请使用当前可用的凭据占位符',
                  );
                await target.fill(action.value);
                break;
              }
              // Playwright errors may include the literal fill value.
              await target.fill(resolved).catch(() => {
                throw new DesktopError(
                  'CREDENTIAL_FILL_FAILED',
                  '无法填写登录凭据，请检查登录表单',
                );
              });
              break;
            }
            case 'set_checked':
              await target.setChecked(action.checked);
              break;
            case 'select_option':
              await target.selectOption({ label: action.label });
              break;
            case 'press':
              await target.press(action.key);
              break;
            case 'drag':
              await target.dragTo(page.getByRef(action.to_ref));
              break;
          }
        } catch (error) {
          if (error instanceof DesktopError) throw error;
          const message = String(error);
          if (message.includes('intercepts pointer events'))
            throw new DesktopError(
              'TARGET_OBSCURED',
              '目标被遮挡，请检查弹窗或浮层',
              400,
              {
                interceptor: message
                  .split('\n')
                  .find((line) => line.includes('intercepts pointer events'))
                  ?.trim()
                  .slice(0, 300),
              },
            );
          if ((await target.count().catch(() => 0)) === 0)
            stale('操作期间元素已被替换，请先核实上一步是否生效');
          throw error;
        }
      }
      await settle(page);
      return outcome;
    },
  };
}
