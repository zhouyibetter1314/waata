import {
  chromium,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright';
import type { SiteSettings } from '../../shared/contracts';
import { DesktopError } from '../errors';
import type { Action, Condition, LocatorSpec } from './protocol';

export const TOOL_TIMEOUT = 5_000;

export interface Observation {
  url: string;
  title: string;
  aria: string;
  truncated: boolean;
}

export interface Session {
  navigate(url: string): Promise<void>;
  observe(): Promise<Observation>;
  act(action: Action): Promise<void>;
  check(
    condition: Condition,
    wait: boolean,
  ): Promise<string | number | boolean | null>;
  screenshot(): Promise<Buffer>;
  close(): Promise<void>;
}

export function safeUrl(value: string): string {
  const url = new URL(value);
  return url.origin + url.pathname;
}

export function redact(values: (string | undefined)[]) {
  const tokens = [
    ...new Set(
      values
        .filter((value): value is string => !!value)
        .flatMap((value) => [
          value,
          encodeURIComponent(value),
          JSON.stringify(value).slice(1, -1),
        ]),
    ),
  ].sort((a, b) => b.length - a.length);
  return (text: string) =>
    tokens.reduce(
      (result, token) => result.split(token).join('[redacted]'),
      text,
    );
}

/** A run shares a browser and uses a fresh context for discovery and each case. */
export async function openBrowser(headless: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  const browser = await chromium.launch({ headless, timeout: 15_000 });
  if (signal.aborted) {
    await browser.close();
    signal.throwIfAborted();
  }
  const stop = () => void browser.close().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  return {
    async session(
      site: SiteSettings,
      clean: (value: string) => string,
    ): Promise<Session> {
      signal.throwIfAborted();
      const context = await browser.newContext({
        acceptDownloads: false,
        serviceWorkers: 'block',
      });
      try {
        return await createSession(context, site, clean);
      } catch (error) {
        await context.close();
        throw error;
      }
    },
    async close() {
      signal.removeEventListener('abort', stop);
      await browser.close();
    },
  };
}

async function createSession(
  context: BrowserContext,
  site: SiteSettings,
  clean: (text: string) => string,
): Promise<Session> {
  const allowed = (value: string) => {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      url.origin === site.origin &&
      !url.username &&
      !url.password
    );
  };
  const page = await context.newPage();
  // Chromium pauses every redirect hop at the network boundary.
  const network = await context.newCDPSession(page);
  network.on('Fetch.requestPaused', ({ request, requestId }) => {
    const command = allowed(request.url)
      ? network.send('Fetch.continueRequest', { requestId })
      : network.send('Fetch.failRequest', {
          requestId,
          errorReason: 'BlockedByClient',
        });
    void command.catch(() => {});
  });
  await network.send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
  // Backstop for popups and requests from targets other than the case page.
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (!allowed(request.url())) return route.abort();
    try {
      if (request.frame().page() === page) return route.continue();
    } catch {
      // An initial popup request may precede frame registration.
    }
    return route.abort();
  });
  await context.routeWebSocket('**/*', (ws) => {
    const url = new URL(ws.url());
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    if (allowed(url.href) && site.websocketPaths.includes(url.pathname))
      ws.connectToServer();
    else void ws.close();
  });
  context.on('page', (popup) => {
    if (popup !== page) void popup.close().catch(() => {});
  });
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
  page.setDefaultTimeout(TOOL_TIMEOUT);

  function allowAction(action: SiteSettings['actions'][number]) {
    if (
      !site.actions.includes(action) ||
      (page.url() !== 'about:blank' && !allowed(page.url()))
    ) {
      throw new DesktopError('ACTION_NOT_ALLOWED', '目标策略禁止这次操作');
    }
  }

  const navigate = async (url: string) => {
    allowAction('navigate');
    if (!allowed(url))
      throw new DesktopError('ACTION_NOT_ALLOWED', '目标不在授权范围内');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
  };

  function locator(spec: LocatorSpec): Locator {
    if (spec.by === 'role')
      return page.getByRole(spec.role, { name: spec.name, exact: true });
    switch (spec.by) {
      case 'label':
        return page.getByLabel(spec.name, { exact: true });
      case 'text':
        return page.getByText(spec.name, { exact: true });
      case 'placeholder':
        return page.getByPlaceholder(spec.name, { exact: true });
      case 'test_id':
        return page.getByTestId(spec.name);
      case 'css':
        return page.locator(`css=${spec.name}`);
    }
  }

  return {
    navigate,
    async observe() {
      if (!allowed(page.url()))
        throw new DesktopError('ACTION_NOT_ALLOWED', '页面不在授权范围内');
      const snapshot = await page
        .locator('body')
        .ariaSnapshot({ timeout: TOOL_TIMEOUT });
      const aria = clean(
        snapshot.replace(/(^\s*- \/url:\s*[^?#\r\n]*)[?#][^\r\n]*/gm, '$1'),
      );
      return {
        url: clean(safeUrl(page.url())),
        title: clean(await page.title()),
        aria: aria.slice(0, 20_000),
        truncated: aria.length > 20_000,
      };
    },
    async act(action) {
      switch (action.kind) {
        case 'navigate':
          return navigate(action.url);
        case 'click':
          allowAction('click');
          return locator(action.locator).click();
        case 'fill':
          allowAction('fill');
          return locator(action.locator).fill(action.value);
        case 'fill_secret': {
          allowAction('fill');
          const entry = site.credentials.find(
            (value) => value.ref === action.ref && value.label === action.label,
          );
          if (!entry?.secret)
            throw new DesktopError(
              'CREDENTIAL_UNAVAILABLE',
              '凭据不可用或与目标输入字段不匹配',
            );
          return page
            .getByLabel(entry.label, { exact: true })
            .fill(entry.secret);
        }
        case 'select_option':
          allowAction('select_option');
          await locator(action.locator).selectOption({ label: action.label });
      }
    },
    async check(condition, wait) {
      const read = () => readCondition(page, condition, locator);
      if (!wait) return read();
      const deadline = Date.now() + TOOL_TIMEOUT;
      let actual = await read();
      // Conditions such as element count and URL paths may change after an action.
      while (
        matches(condition, actual) !== true &&
        Date.now() < deadline &&
        !page.isClosed()
      ) {
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            Math.min(100, Math.max(0, deadline - Date.now())),
          ),
        );
        actual = await read();
      }
      return actual;
    },
    async screenshot() {
      if (!site.screenshots || !allowed(page.url()))
        throw new DesktopError('ACTION_NOT_ALLOWED', '当前站点未授权截图');
      // Text locators mask reflected secrets as well as credential fields.
      return page.screenshot({
        timeout: TOOL_TIMEOUT,
        mask: [
          page.locator('input, textarea, [contenteditable]'),
          ...site.masks.map((selector) => page.locator(`css=${selector}`)),
          ...site.credentials.flatMap((entry) =>
            entry.secret
              ? [
                  page.getByText(
                    new RegExp(
                      entry.secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                    ),
                  ),
                ]
              : [],
          ),
        ],
      });
    },
    close: () => context.close(),
  };
}

async function readCondition(
  page: Page,
  condition: Condition,
  locate: (spec: LocatorSpec) => Locator,
) {
  if (condition.kind === 'title_equals') return page.title();
  if (condition.kind === 'url_equals') return safeUrl(page.url());
  if (condition.kind === 'url_path_starts_with')
    return new URL(page.url()).pathname;
  if (!('locator' in condition)) return null;
  const target = locate(condition.locator);
  const count = await target.count();
  if (condition.kind === 'count') return count;
  if (condition.kind === 'exists') return count > 0;
  if (count > 1) return null;
  if (condition.kind === 'visible')
    return count === 1 && (await target.isVisible());
  if (count !== 1) return null;
  const texts = await target.allTextContents();
  return texts.length === 1 ? texts[0].trim() : null;
}

export function matches(
  condition: Condition,
  actual: string | number | boolean | null,
): boolean | null {
  if (actual === null) return null;
  if (condition.kind === 'url_path_starts_with') {
    return typeof actual === 'string' && actual.startsWith(condition.expected);
  }
  return actual === condition.expected;
}
