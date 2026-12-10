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
  type Message = {
    role: string;
    content:
      | string
      | (
          | { type: 'text'; text: string }
          | { type: 'image_url'; image_url: { url: string } }
        )[];
  };
  const requests: {
    model: string;
    thinking: { type: string };
    reasoning_effort: string;
    messages: Message[];
  }[] = [];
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
    await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
    await page.getByRole('button', { name: '添加模型', exact: true }).click();
    await page.getByLabel('配置名称', { exact: true }).fill('Default');
    const defaultGroup = page.getByRole('group', {
      name: 'Default',
      exact: true,
    });
    await defaultGroup.getByLabel('OpenAI 兼容 API 地址').fill(`${origin}/v1`);
    await defaultGroup
      .getByLabel('模型名称', { exact: true })
      .fill('default-model');
    await page.getByRole('button', { name: '添加模型', exact: true }).click();
    await page
      .getByRole('group', { name: '模型配置 2', exact: true })
      .getByLabel('配置名称', { exact: true })
      .fill('Vision');
    const visionGroup = page.getByRole('group', {
      name: 'Vision',
      exact: true,
    });
    await visionGroup.getByLabel('OpenAI 兼容 API 地址').fill(`${origin}/v1`);
    await visionGroup
      .getByLabel('模型名称', { exact: true })
      .fill('fixture-model');
    await visionGroup.getByLabel('API 密钥', { exact: true }).fill(password);
    await visionGroup
      .getByLabel('思考强度', { exact: true })
      .selectOption('max');
    expect(
      await page.getByRole('button', { name: '添加授权站点' }).count(),
    ).toBe(0);
    expect(await page.getByLabel('站点地址', { exact: true }).count()).toBe(0);
    await page.getByRole('button', { name: '保存设置', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '设置已保存' }).waitFor();
    expect(
      await visionGroup
        .getByLabel('API 密钥', { exact: true })
        .getAttribute('type'),
    ).toBe('text');
    await electron!.close();
    page = await launch();
    const settings = unwrap(
      await page.evaluate(() => window.waata.getSettings()),
    );
    expect(settings.models).toHaveLength(2);
    expect(settings.defaultModelId).toBe(settings.models[0].id);
    expect(settings.models[1]).toMatchObject({
      apiKey: password,
      model: 'fixture-model',
      reasoningEffort: 'max',
      thinkingEnabled: true,
      visionEnabled: true,
    });
    expect(settings).not.toHaveProperty('sites');

    const goal = `Login with username ${username} and password ${password}`;
    await page
      .getByLabel('运行模型', { exact: true })
      .selectOption(settings.models[1].id);
    await page.getByLabel('测试目标', { exact: true }).fill(goal);
    await page.getByLabel('预期结果', { exact: true }).fill(result);
    await page.getByLabel('目标地址', { exact: true }).fill(target);
    await page.getByRole('button', { name: '运行测试', exact: true }).click();
    await page.waitForURL(/#\/runs\/[a-z0-9-]+$/);
    const created = unwrap(
      await page.evaluate(() => window.waata.listRuns(1, 1)),
    ).items[0];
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
    expect(requests.map((request) => request.messages.length)).toEqual([
      2, 2, 4, 6, 8,
    ]);
    for (const request of requests) {
      expect(request).toMatchObject({
        model: 'fixture-model',
        thinking: { type: 'enabled' },
        reasoning_effort: 'max',
      });
      const latest = request.messages.at(-1)!;
      expect(latest.role).toBe('user');
      expect(Array.isArray(latest.content)).toBe(true);
      if (typeof latest.content === 'string')
        throw new Error('Expected multimodal input');
      const text = latest.content.find((block) => block.type === 'text');
      const image = latest.content.find((block) => block.type === 'image_url');
      expect(JSON.parse(text!.text).state.goal).toBe(goal);
      expect(image!.image_url.url).toMatch(/^data:image\/png;base64,/);
      const png = Buffer.from(image!.image_url.url.split(',')[1], 'base64');
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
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
      unwrap(await page.evaluate(() => window.waata.getSettings())).models[1]
        .apiKey,
    ).toBe('');
    await page.evaluate(() => {
      window.location.hash = '/settings';
    });
    await page
      .getByRole('group', { name: 'Default', exact: true })
      .getByRole('button', { name: '删除模型', exact: true })
      .click();
    await page.getByRole('button', { name: '保存设置', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '设置已保存' }).waitFor();
    let remaining = unwrap(
      await page.evaluate(() => window.waata.getSettings()),
    );
    expect(remaining.models).toHaveLength(1);
    expect(remaining.defaultModelId).toBe(settings.models[1].id);
    expect(remaining).not.toHaveProperty('sites');
    await page
      .getByRole('group', { name: 'Vision', exact: true })
      .getByRole('button', { name: '删除模型', exact: true })
      .click();
    await page.getByRole('button', { name: '保存设置', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '设置已保存' }).waitFor();
    await electron!.close();
    page = await launch();
    remaining = unwrap(await page.evaluate(() => window.waata.getSettings()));
    expect(remaining.models).toEqual([]);
    expect(remaining.defaultModelId).toBeNull();
    expect(remaining).not.toHaveProperty('sites');
  } finally {
    await electron?.close();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await rm(root, { recursive: true, force: true });
  }
});
