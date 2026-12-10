import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { expect, test } from 'vitest';
import type { Reply } from '../../src/shared/contracts';

function unwrap<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(reply.message);
  return reply.value;
}

test('persists plain settings and runs a login without a credential mapping or screenshot masks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'waata-plain-input-'));
  const profile = join(root, 'profile');
  const bootstrap = join(root, 'bootstrap.mjs');
  const username = 'qa_user';
  const password = 'dev-pass?&"quote';
  const result = `${username}:${password}`;
  const requests: { messages: { content: string }[] }[] = [];
  const auth: (string | undefined)[] = [];
  let target = '';
  let turn = 0;
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      requests.push(JSON.parse(body));
      auth.push(request.headers.authorization);
      const decisions = [
        {
          summary: `Fill ${username}`,
          action: {
            kind: 'fill',
            locator: { by: 'label', name: 'Username' },
            value: username,
          },
        },
        {
          summary: `Fill ${password}`,
          action: {
            kind: 'fill',
            locator: { by: 'label', name: 'Password' },
            value: password,
          },
        },
        {
          summary: 'Submit login',
          action: {
            kind: 'click',
            locator: { by: 'role', role: 'button', name: 'Login' },
          },
        },
        { summary: `Logged in as ${result}`, action: { kind: 'finish' } },
      ];
      const answer =
        turn++ === 0
          ? {
              cases: [
                {
                  name: `Login ${password}`,
                  preconditions: [`Use ${username} and ${password}`],
                  expected: result,
                  checkpoints: [
                    {
                      when: 'final',
                      condition: {
                        kind: 'text_equals',
                        locator: { by: 'css', name: '#result' },
                        expected: result,
                      },
                    },
                    {
                      when: 'final',
                      condition: { kind: 'url_equals', expected: target },
                    },
                    {
                      when: 'final',
                      condition: {
                        kind: 'url_path_starts_with',
                        expected: '/login',
                      },
                    },
                  ],
                },
              ],
            }
          : decisions[turn - 2];
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) } }],
        }),
      );
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><title>Login fixture</title></head><body>
      <h1>Login fixture</h1>
      <a href="/next?token=${encodeURIComponent(password)}#details">Next</a>
      <form>
        <label>Username <input id="username" required></label>
        <label>Password <input id="password" type="password" required></label>
        <button>Login</button>
      </form>
      <p id="result" role="status"></p>
      <script>document.querySelector('form').onsubmit = (event) => {
        event.preventDefault();
        document.querySelector('#result').textContent = document.querySelector('#username').value + ':' + document.querySelector('#password').value;
      };</script>
    </body></html>`);
  });
  let electron: ElectronApplication | undefined;
  try {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No fixture port');
    const origin = `http://127.0.0.1:${address.port}`;
    target = `${origin}/login?token=${encodeURIComponent(password)}#form`;
    await writeFile(
      bootstrap,
      `import { app } from 'electron';
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('sessionData', ${JSON.stringify(profile)});
await import(${JSON.stringify(pathToFileURL(resolve('out/main/index.js')).href)});
`,
    );
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    async function launch(): Promise<Page> {
      electron = await _electron.launch({ args: [bootstrap], env });
      expect(
        await electron.evaluate(({ app }) => app.getPath('userData')),
      ).toBe(profile);
      const page = await electron.firstWindow();
      await page.waitForFunction(() => Boolean(window.waata));
      return page;
    }
    let page = await launch();
    await page.evaluate(() => {
      window.location.hash = '/settings';
    });
    await page.getByLabel('OpenAI 兼容 API 地址').fill(`${origin}/v1`);
    await page.getByLabel('模型名称', { exact: true }).fill('fixture-model');
    await page.getByLabel('API 密钥', { exact: true }).fill(password);
    await page.getByRole('button', { name: '添加授权站点' }).click();
    await page.getByLabel('站点地址', { exact: true }).fill(origin);
    await page.getByLabel('允许截图', { exact: true }).check();
    await page.getByRole('button', { name: '保存设置', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '设置已保存' }).waitFor();
    expect(
      await page.getByLabel('API 密钥', { exact: true }).getAttribute('type'),
    ).toBe('text');
    await electron!.close();
    page = await launch();
    const settings = unwrap(
      await page.evaluate(() => window.waata.getSettings()),
    );
    expect(settings).toMatchObject({
      apiKey: password,
      model: 'fixture-model',
    });
    expect(settings.sites).toEqual([
      {
        origin,
        actions: ['navigate', 'click', 'fill', 'select_option'],
        screenshots: true,
        websocketPaths: [],
      },
    ]);

    const goal = `Login with username ${username} and password ${password}`;
    const created = unwrap(
      await page.evaluate((request) => window.waata.createRun(request), {
        target_url: target,
        goal,
        expected_behavior: result,
      }),
    );
    await expect
      .poll(
        async () =>
          unwrap(
            await page.evaluate(
              (id) => window.waata.getRun(id),
              created.run_id,
            ),
          ).status,
        { timeout: 20_000 },
      )
      .toBe('succeeded');
    const detail = unwrap(
      await page.evaluate((id) => window.waata.getRun(id), created.run_id),
    );
    expect(detail).toMatchObject({
      target_url: target,
      goal,
      expected_behavior: result,
      verdict: 'passed',
    });
    const report = unwrap(
      await page.evaluate((id) => window.waata.report(id), created.run_id),
    );
    expect(report.execution.target_url).toBe(target);
    expect(report.cases[0]).toMatchObject({
      name: `Login ${password}`,
      preconditions: [`Use ${username} and ${password}`],
      assertions: [
        { expected: result, actual: result, passed: true },
        { expected: target, actual: target, passed: true },
        { expected: '/login', actual: '/login', passed: true },
      ],
    });
    const observations: string[] = [];
    let screenshot: number[] | undefined;
    for (const artifact of report.artifacts) {
      const bytes = unwrap(
        await page.evaluate(async (id) => {
          const reply = await window.waata.artifact(id);
          return reply.ok
            ? { ok: true as const, value: Array.from(reply.value.bytes) }
            : reply;
        }, artifact.artifact_id),
      );
      if (artifact.kind === 'observation')
        observations.push(Buffer.from(bytes).toString());
      else screenshot = bytes;
    }
    expect(observations.map((value) => JSON.parse(value))).toContainEqual(
      expect.objectContaining({ url: target }),
    );
    expect(observations.join('\n')).toContain(
      `/next?token=${encodeURIComponent(password)}#details`,
    );
    expect(observations.map((value) => JSON.parse(value))).toContainEqual(
      expect.objectContaining({ actual: result }),
    );
    expect(screenshot).toBeDefined();
    const image = await electron!.evaluate(({ nativeImage }, bytes) => {
      const png = nativeImage.createFromBuffer(Buffer.from(bytes));
      const bitmap = png.toBitmap();
      let maskedPixels = 0;
      for (let index = 0; index < bitmap.length; index += 4) {
        if (
          bitmap[index] === 255 &&
          bitmap[index + 1] === 0 &&
          bitmap[index + 2] === 255
        )
          maskedPixels++;
      }
      return { empty: png.isEmpty(), maskedPixels };
    }, screenshot!);
    expect(image).toEqual({ empty: false, maskedPixels: 0 });
    expect(requests).toHaveLength(5);
    for (const request of requests) {
      expect(JSON.parse(request.messages[1].content).state.goal).toBe(goal);
    }
    expect(auth).toEqual(Array(5).fill(`Bearer ${password}`));
    const events = unwrap(
      await page.evaluate((id) => window.waata.events(id, 0), created.run_id),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ payload: { summary: `Fill ${password}` } }),
    );

    await page.evaluate(() => {
      window.location.hash = '/settings';
    });
    await page.getByRole('button', { name: '清除密钥' }).click();
    await page.getByRole('button', { name: '保存设置', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '设置已保存' }).waitFor();
    await electron!.close();
    page = await launch();
    expect(
      unwrap(await page.evaluate(() => window.waata.getSettings())).apiKey,
    ).toBe('');
  } finally {
    await electron?.close();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await rm(root, { recursive: true, force: true });
  }
});
