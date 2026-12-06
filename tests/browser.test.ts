import { createServer, type RequestListener } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { openBrowser } from '../src/main/agent/browser';

const cleanup: (() => void)[] = [];
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((close) => close()),
);

async function site(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected local TCP address');
  return `http://127.0.0.1:${address.port}`;
}

it('checks each redirect hop and waits for dynamic elements in a fresh context', async () => {
  let outside = 0;
  const other = await site((_request, response) => {
    outside++;
    response.end('outside');
  });
  const origin = await site((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/hop' }).end();
    } else if (request.url === '/hop') {
      response.writeHead(302, { Location: other }).end();
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<title>Fixture</title><script>
        setTimeout(() => document.body.innerHTML = '<button>Continue</button>', 150);
      </script><body></body>`);
    }
  });
  const browser = await openBrowser(true, new AbortController().signal);
  try {
    const session = await browser.session(
      {
        origin,
        actions: ['navigate', 'click'],
        credentials: [],
        masks: [],
        screenshots: false,
        websocketPaths: [],
      },
      (text) => text,
    );
    try {
      await expect(session.navigate(`${origin}/redirect`)).rejects.toThrow();
      expect(outside).toBe(0);
      // A blocked cross-origin navigation may leave an error document. Use a new case context.
    } finally {
      await session.close();
    }
    const fresh = await browser.session(
      {
        origin,
        actions: ['navigate', 'click'],
        credentials: [],
        masks: [],
        screenshots: false,
        websocketPaths: [],
      },
      (text) => text,
    );
    try {
      await fresh.navigate(origin);
      await fresh.act({
        kind: 'click',
        locator: { by: 'role', role: 'button', name: 'Continue' },
      });
      await expect(fresh.screenshot()).rejects.toMatchObject({
        code: 'ACTION_NOT_ALLOWED',
      });
    } finally {
      await fresh.close();
    }
  } finally {
    await browser.close();
  }
}, 15_000);
