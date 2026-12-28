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
  let reviewTurn = 0;
  let malformedSent = false;
  const reviewEvidence: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      requests.push(JSON.parse(body));
      auth.push(request.headers.authorization);
      const latest = requests.at(-1)!.messages.at(-1)!.content;
      const text =
        typeof latest === 'string'
          ? latest
          : latest.find((block) => block.type === 'text')!.text;
      const input = JSON.parse(text);
      if (input.task?.goal === 'Verify login form' && !malformedSent) {
        malformedSent = true;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="observe">',
                },
              },
            ],
          }),
        );
        return;
      }
      if (input.task?.goal === 'Bad protocol') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [{ message: { content: '{"action":"invalid"}' } }],
          }),
        );
        return;
      }
      const ref = (name: string) =>
        input.observation?.snapshot?.find(
          (node: { name?: string }) => node.name === name,
        )?.ref;
      const decisions = [
        {
          summary: `Fill ${username} on the login page at ${target} after checking that the username and password fields are visible and ready for input.`,
          action: {
            kind: 'fill',
            ref: ref('Username'),
            value: username,
          },
        },
        {
          summary: `Fill ${password}`,
          action: {
            kind: 'fill',
            ref: ref('Password'),
            value: password,
          },
        },
        {
          summary: 'Submit login',
          action: {
            kind: 'click',
            ref: ref('Login'),
          },
        },
        { summary: `Logged in as ${result}`, action: { kind: 'finish' } },
      ];
      let answer: unknown;
      if (input.type === 'review.decide') {
        if (input.tool_result?.evidence_id)
          reviewEvidence.push(input.tool_result.evidence_id);
        const conditions = [
          {
            kind: 'text_equals',
            locator: { by: 'css', name: '#result' },
            expected: result,
          },
          { kind: 'url_equals', expected: target },
          { kind: 'url_path_starts_with', expected: '/login' },
        ];
        const formOnly = input.requirements[0].text === 'Verify login form';
        const condition = formOnly ? undefined : conditions[reviewTurn++];
        answer = condition
          ? {
              summary: 'Inspect the observed login result',
              action: { kind: 'inspect', condition },
            }
          : {
              summary: 'Login verified against the original requirements',
              action: {
                kind: 'finish',
                verdict: 'passed',
                findings: ['goal', 'expected_behavior'].map((id) => ({
                  requirement_id: id,
                  verdict: 'passed',
                  reason: formOnly ? 'Login form is visible' : result,
                  step_ids: [input.trajectory.at(-1).step_id],
                  evidence_ids: formOnly
                    ? input.provided_evidence_ids
                    : reviewEvidence,
                })),
                missing_evidence: [],
              },
            };
      } else {
        answer =
          input.task.goal === 'Verify login form'
            ? { summary: 'Observed the login form', action: { kind: 'finish' } }
            : decisions[turn++];
      }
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
    const executablePath = process.env.WAATA_PACKAGED_EXECUTABLE;
    if (executablePath) {
      env.PLAYWRIGHT_BROWSERS_PATH = join(root, 'empty-browser-cache');
    }
    async function launch(): Promise<Page> {
      electron = await _electron.launch({
        executablePath,
        args: executablePath ? [`--user-data-dir=${profile}`] : [bootstrap],
        env,
      });
      expect(await electron.evaluate(({ app }) => app.isPackaged)).toBe(
        Boolean(executablePath),
      );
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
    await page.getByLabel('系统日志级别').selectOption('DEBUG');
    await visionGroup.getByLabel('结构化输出').selectOption('json_object');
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

    await page.getByRole('link', { name: '添加测试站点', exact: true }).click();
    await page.getByLabel('测试站点名称').fill('Login fixture');
    await page.getByLabel('应用地址').fill(target);
    expect(await page.getByLabel('应用地址').inputValue()).toBe(target);
    await page.getByLabel('应用地址').press('Enter');
    await page
      .getByRole('button', { name: '为 Login fixture 新建测试', exact: true })
      .click();
    const savedCatalog = unwrap(
      await page.evaluate(() => window.waata.getCatalog()),
    );
    expect(savedCatalog!.applications[0].base_url).toBe(target);
    await page.getByLabel('测试目标', { exact: true }).fill('Pending draft');
    await page
      .getByRole('button', { name: '为 Login fixture 新建测试', exact: true })
      .click();
    expect(
      await page.getByLabel('测试目标', { exact: true }).inputValue(),
    ).toBe('');
    const siteSessions = page.getByRole('navigation', {
      name: 'Login fixture 的测试',
      exact: true,
    });
    await siteSessions.getByRole('link', { name: /Pending draft/ }).click();
    expect(
      await page.getByLabel('测试目标', { exact: true }).inputValue(),
    ).toBe('Pending draft');
    expect(await siteSessions.locator('.sidebar-item-active').count()).toBe(1);
    await siteSessions
      .getByRole('link', { name: /Pending draft/ })
      .click({ button: 'right' });
    if (process.env.WAATA_SCREENSHOT_PATH) {
      await page
        .getByRole('menu', { name: '站点与测试菜单', exact: true })
        .waitFor();
      await page.screenshot({
        path: process.env.WAATA_SCREENSHOT_PATH.replace(/\.png$/, '-menu.png'),
      });
    }
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const renameDialog = page.getByRole('dialog', {
      name: '重命名测试',
      exact: true,
    });
    await renameDialog
      .getByLabel('名称', { exact: true })
      .fill('Login session');
    await renameDialog
      .getByRole('button', { name: '保存名称', exact: true })
      .click();
    await renameDialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => {
      const key = 'waata-session-drafts';
      const drafts = JSON.parse(localStorage.getItem(key)!);
      for (const draft of drafts) {
        draft.mode = 'explore';
        delete draft.expected_behavior;
      }
      localStorage.setItem(key, JSON.stringify(drafts));
    });

    await page.reload();
    await page.getByLabel('测试目标', { exact: true }).waitFor();
    expect(
      await page.getByLabel('测试目标', { exact: true }).inputValue(),
    ).toBe('Pending draft');
    const layout = await page.evaluate(() => ({
      inputBottom: document
        .querySelector('.session-compose-dock')!
        .getBoundingClientRect().bottom,
      inputTop: document
        .querySelector('.session-compose-dock')!
        .getBoundingClientRect().top,
      height: window.innerHeight,
    }));
    expect(await page.getByRole('group', { name: '测试模式' }).count()).toBe(0);
    expect(layout.inputTop).toBeGreaterThan(layout.height / 3);
    expect(layout.inputBottom).toBeLessThanOrEqual(layout.height);
    expect(layout.inputBottom).toBeGreaterThan(layout.height - 40);
    if (process.env.WAATA_SCREENSHOT_PATH)
      await page.screenshot({ path: process.env.WAATA_SCREENSHOT_PATH });
    expect(
      await siteSessions.getByRole('link', { name: /Login session/ }).count(),
    ).toBe(1);
    const goal = `Login with username ${username} and password ${password}`;
    await page.getByRole('button', { name: '模型与思考强度' }).click();
    const panel = page.locator('#run-model');
    const list = panel.getByRole('radiogroup', { name: '可用模型' });
    await list.getByRole('radio', { name: 'Vision' }).click();
    const strength = panel.getByRole('radiogroup', { name: '思考强度' });
    expect(
      await strength.getByRole('radio', { name: '最高' }).isChecked(),
    ).toBe(true);
    await strength.getByRole('radio', { name: '低' }).click();
    expect(await page.locator('.trigger-level').innerText()).toBe('低');
    await strength.getByRole('radio', { name: '低' }).press('ArrowRight');
    expect(
      await strength
        .getByRole('radio', { name: '高', exact: true })
        .isChecked(),
    ).toBe(true);
    await strength.getByRole('radio', { name: '最高' }).click();
    if (process.env.WAATA_SCREENSHOT_PATH)
      await page.screenshot({
        path: process.env.WAATA_SCREENSHOT_PATH + '.model.png',
      });
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    expect(await page.locator('.trigger-level').innerText()).toBe('最高');
    await page.getByLabel('测试目标', { exact: true }).fill(goal);
    await page.getByLabel('预期结果', { exact: true }).fill(result);
    await expect
      .poll(() => page.locator('.session-target-info').textContent())
      .toContain(target);
    await page.getByRole('button', { name: '运行测试', exact: true }).click();
    await page.waitForURL(/#\/runs\/[a-z0-9-]+(?:\?project=.+)?$/);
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
      name: 'Login session',
      review: { diagnostics: { turns: 4, checks: 3, rejected_submissions: 0 } },
      preconditions: [],
      assertions: [
        {
          requirement_id: 'goal',
          expected: goal,
          actual: result,
          passed: true,
        },
        {
          requirement_id: 'expected_behavior',
          expected: result,
          actual: result,
          passed: true,
        },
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
    expect(requests).toHaveLength(8);
    expect(requests.map((request) => request.messages.length)).toEqual([
      2, 2, 2, 2, 2, 2, 2, 2,
    ]);
    for (const request of requests) {
      expect(request).toMatchObject({
        response_format: { type: 'json_object' },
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
      const payload = JSON.parse(text!.text);
      if (payload.type === 'execution.decide') {
        expect(payload).not.toHaveProperty('decision_id');
        expect(payload.observation).not.toHaveProperty('observation_id');
        expect(request.messages[0].content).not.toMatch(
          /decision_id|based_on_observation_id/,
        );
      }
      expect(
        payload.type === 'execution.decide'
          ? payload.task.goal
          : payload.requirements[0].text,
      ).toBe(goal);
      expect(image!.image_url.url).toMatch(/^data:image\/png;base64,/);
      const png = Buffer.from(image!.image_url.url.split(',')[1], 'base64');
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
    }
    expect(auth).toEqual(Array(8).fill(`Bearer ${password}`));
    const events = unwrap(
      await page.evaluate((id) => window.waata.events(id, 0), created.run_id),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        payload: expect.objectContaining({ summary: `Fill ${password}` }),
      }),
    );
    expect(events.some((e) => e.type.startsWith('model.'))).toBe(false);
    await page.locator('.timeline-report > summary').waitFor();
    expect(await page.getByRole('heading', { name: 'Chat' }).count()).toBe(0);
    const conversationLeft = () =>
      page
        .locator('.user-message')
        .evaluate((card) => card.getBoundingClientRect().left);
    const collapsedLeft = await conversationLeft();
    const reportToggle = page.locator('.timeline-report > summary');
    await reportToggle.click();
    await page
      .locator('.review-stats')
      .filter({ hasText: '现场检查 3 次' })
      .waitFor();
    expect(await conversationLeft()).toBe(collapsedLeft);
    await reportToggle.click();
    const logs = unwrap(
      await page.evaluate((id) => window.waata.logs(id, 0), created.run_id),
    );
    expect(
      logs.some(
        (row) => row.level === 'DEBUG' && row.event === 'model.request',
      ),
    ).toBe(true);
    expect(JSON.stringify(logs)).not.toContain(username);
    expect(JSON.stringify(logs)).not.toContain(
      JSON.stringify(password).slice(1, -1),
    );
    await page.locator('.run-logs > summary').click();
    await page.getByLabel('筛选日志来源').selectOption('model');
    await page.getByLabel('搜索日志').fill('model.request');
    await page.locator('.log-list summary').first().click();
    await page.locator('.log-list pre').first().waitFor();
    expect(await conversationLeft()).toBe(collapsedLeft);
    await page.locator('.run-logs > summary').click();
    await page.getByText('执行过程', { exact: true }).click();
    expect(await conversationLeft()).toBe(collapsedLeft);
    const stepEntry = page
      .locator('.trace-entry')
      .filter({ hasText: '查看动作前页面' })
      .first();
    await stepEntry.locator(':scope > summary').click();
    await stepEntry.getByRole('button', { name: '查看动作前页面' }).click();
    const stepDialog = page.getByRole('dialog', {
      name: '测试证据',
      exact: true,
    });
    await stepDialog
      .getByRole('button', { name: '查看该观察截图', exact: true })
      .click();
    await stepDialog.getByRole('img', { name: '本次操作的页面截图' }).waitFor();
    await stepDialog.getByRole('button', { name: '关闭', exact: true }).click();
    const targetEntry = page
      .locator('.trace-entry')
      .filter({ hasText: '查看目标位置' })
      .first();
    await targetEntry.locator(':scope > summary').click();
    await targetEntry.getByRole('button', { name: '查看目标位置' }).click();
    const marker = stepDialog.locator('.evidence-marker');
    await marker.waitFor();
    expect((await marker.boundingBox())!.width).toBeGreaterThan(0);
    await stepDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await siteSessions
      .getByRole('link', { name: /Login session/ })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await page
      .getByRole('dialog', { name: '重命名测试', exact: true })
      .getByLabel('名称', { exact: true })
      .fill('Verified login');
    await page.getByRole('button', { name: '保存名称', exact: true }).click();
    await page
      .getByRole('heading', { name: 'Verified login', exact: true })
      .waitFor();
    expect(
      unwrap(
        await page.evaluate((id) => window.waata.getRun(id), created.run_id),
      ).goal,
    ).toBe(goal);
    await siteSessions
      .getByRole('link', { name: /新建测试.*草稿/ })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await page
      .getByRole('dialog', { name: '删除测试', exact: true })
      .getByRole('button', { name: '确认删除', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: '删除测试', exact: true })
      .waitFor({ state: 'hidden' });
    expect(
      await siteSessions.getByRole('link', { name: /新建测试.*草稿/ }).count(),
    ).toBe(0);

    expect(
      await page.evaluate(
        () => 'sendChat' in window.waata || 'getChat' in window.waata,
      ),
    ).toBe(false);

    expect(
      unwrap(await page.evaluate(() => window.waata.listRuns(1, 10))).total,
    ).toBe(1);
    await electron!.close();
    page = await launch();
    await page.evaluate((id) => {
      window.location.hash = `/runs/${id}`;
    }, created.run_id);
    await page.locator('.timeline-report > summary').waitFor();
    expect(await page.getByLabel('测试结果对话').count()).toBe(0);
    await page
      .getByRole('link', { name: 'Login fixture', exact: true })
      .click();
    const tools = page.getByRole('navigation', { name: '工作台工具' });
    expect(await tools.getByRole('link').allTextContents()).toEqual(['设置']);
    await page.getByRole('link', { name: '场景库', exact: true }).click();
    await page.getByRole('heading', { name: '测试站点与场景库' }).waitFor();
    await page
      .getByRole('link', { name: 'Login fixture', exact: true })
      .click();
    await page.getByRole('button', { name: '管理凭据' }).click();
    await page.getByLabel('凭据名称').fill('boards_admin');
    await page.getByLabel('用户名', { exact: true }).fill('fixture-user');
    await page.getByLabel('密码', { exact: true }).fill('fixture-password');
    await page.getByRole('button', { name: '保存凭据' }).click();
    const accounts = page.getByRole('dialog', { name: '管理登录凭据' });
    await accounts.getByText('fixture-user').waitFor();
    await accounts.getByRole('button', { name: '关闭' }).click();
    await page.reload();
    await page.getByRole('button', { name: '管理凭据' }).click();
    await accounts.getByRole('button', { name: '编辑' }).click();
    expect(
      await accounts.getByLabel('密码', { exact: true }).inputValue(),
    ).toBe('fixture-password');
    await accounts.getByLabel('用户名').fill('updated-user');
    await accounts.getByRole('button', { name: '保存凭据' }).click();
    await accounts.getByText('updated-user').waitFor();
    await accounts.getByRole('button', { name: '添加凭据' }).click();
    await accounts.getByLabel('凭据名称').fill('boards_member');
    await accounts.getByLabel('用户名').fill('member');
    await accounts.getByLabel('密码', { exact: true }).fill('another-password');
    await accounts.getByRole('button', { name: '保存凭据' }).click();
    await accounts.getByText('boards_member').waitFor();
    await accounts.getByRole('button', { name: '关闭' }).click();
    await page
      .getByRole('button', { name: '为 Login fixture 新建测试', exact: true })
      .click();
    const picker = page.getByRole('button', { name: '登录凭据' });
    await picker.waitFor();
    expect(await page.getByRole('button', { name: '管理凭据' }).count()).toBe(
      0,
    );
    await picker.click();
    await page.getByRole('checkbox', { name: /boards_admin/ }).check();
    await page.getByRole('checkbox', { name: /boards_member/ }).check();
    await page.keyboard.press('Escape');
    await page.getByLabel('最大步数').fill('21');
    await page.getByRole('switch').uncheck();
    await page.reload();
    await expect
      .poll(() => picker.textContent())
      .toContain('boards_admin | boards_member');
    expect(await page.getByLabel('最大步数').inputValue()).toBe('21');
    expect(await page.getByRole('switch').isChecked()).toBe(false);
    await page.getByRole('switch').check();
    await page.getByRole('button', { name: '模型与思考强度' }).click();
    await page.getByRole('radio', { name: 'Vision' }).click();
    await page.getByRole('radio', { name: '关闭', exact: true }).click();
    await page.keyboard.press('Escape');
    await page
      .getByLabel('测试目标', { exact: true })
      .fill('Verify login form');
    await page.getByRole('button', { name: '运行测试', exact: true }).click();
    await page.getByText('请输入预期结果').waitFor();
    await page
      .locator('[name="expected_behavior"]')
      .fill('Login form is visible');
    const startIndex = requests.length;
    await page.getByRole('button', { name: '运行测试', exact: true }).click();
    await page.locator('.timeline-report > summary').waitFor();
    const second = unwrap(
      await page.evaluate(() => window.waata.listRuns(1, 1)),
    ).items[0];
    expect(second.credential_refs).toEqual(['boards_admin', 'boards_member']);
    expect(JSON.stringify(requests[startIndex])).toContain(
      '{{credential.2.password}}',
    );
    expect(JSON.stringify(requests[startIndex])).toContain(
      '{{credential.1.password}}',
    );
    expect(JSON.stringify(requests[startIndex])).not.toContain(
      'fixture-password',
    );
    expect(second.run_id).not.toBe(created.run_id);
    const secondReport = unwrap(
      await page.evaluate((id) => window.waata.report(id), second.run_id),
    );
    expect(secondReport).toMatchObject({
      verdict: 'passed',
      status: 'succeeded',
    });
    expect(secondReport.cases[0].assertions).toHaveLength(2);
    const firstIds = new Set(report.artifacts.map((a) => a.artifact_id));
    expect(secondReport.artifacts.length).toBeGreaterThan(0);
    expect(
      secondReport.artifacts.some((a) => firstIds.has(a.artifact_id)),
    ).toBe(false);
    const secondEvents = unwrap(
      await page.evaluate((id) => window.waata.events(id, 0), second.run_id),
    );
    expect(malformedSent).toBe(true);
    const retryLogs = unwrap(
      await page.evaluate((id) => window.waata.logs(id, 0), second.run_id),
    );
    expect(
      retryLogs.filter((row) => row.event === 'model.retry'),
    ).toMatchObject([
      { level: 'WARN', context: { failure_stage: 'content_json', attempt: 1 } },
    ]);
    expect(JSON.stringify(retryLogs)).not.toContain('DSML');
    expect(
      secondEvents
        .filter((e) => e.type.startsWith('model.'))
        .map((e) => e.type),
    ).toEqual(['model.retry', 'model.recovered']);
    expect(requests[startIndex]!.messages.at(-1)).toEqual(
      requests[startIndex + 1]!.messages.at(-1),
    );
    expect(
      secondEvents
        .filter((e) => e.type === 'tool.called')
        .map((e) => e.payload.tool),
    ).toEqual(['browser.navigate', 'browser.observe']);
    expect(secondEvents.filter((e) => e.type === 'case.verified')).toHaveLength(
      1,
    );
    const secondLink = page
      .getByRole('navigation', { name: 'Login fixture 的测试', exact: true })
      .getByRole('link', { name: /Verify login form/ });
    await secondLink.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await page
      .getByRole('dialog', { name: '删除测试', exact: true })
      .getByRole('button', { name: '取消', exact: true })
      .click();
    expect(
      (await page.evaluate((id) => window.waata.getRun(id), second.run_id)).ok,
    ).toBe(true);
    await secondLink.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await page
      .getByRole('dialog', { name: '删除测试', exact: true })
      .getByRole('button', { name: '确认删除', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: '删除测试', exact: true })
      .waitFor({ state: 'hidden' });
    expect(
      (await page.evaluate((id) => window.waata.getRun(id), second.run_id)).ok,
    ).toBe(false);
    const failed = unwrap(
      await page.evaluate(
        ({ applicationId, target, modelId }) =>
          window.waata.createRun({
            application_id: applicationId,
            model_id: modelId,
            target_url: target,
            goal: 'Bad protocol',
            expected_behavior: 'Never accepted',
          }),
        {
          applicationId: created.application_id!,
          target,
          modelId: settings.models[1].id,
        },
      ),
    );
    await expect
      .poll(
        async () =>
          unwrap(
            await page.evaluate((id) => window.waata.getRun(id), failed.run_id),
          ).status,
        { timeout: 10000 },
      )
      .toBe('errored');
    expect(
      unwrap(
        await page.evaluate((id) => window.waata.getRun(id), failed.run_id),
      ).error?.code,
    ).toBe('MODEL_RESPONSE');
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
    const siteLink = page
      .locator('.sidebar-site-row')
      .getByRole('link', { name: 'Login fixture', exact: true });
    await siteLink.focus();
    await siteLink.press('Shift+F10');
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await page
      .getByRole('dialog', { name: '重命名测试站点', exact: true })
      .getByLabel('名称', { exact: true })
      .fill('Renamed fixture');
    await page.getByRole('button', { name: '保存名称', exact: true }).click();
    await page
      .getByRole('dialog', { name: '重命名测试站点', exact: true })
      .waitFor({ state: 'hidden' });
    await page.reload();
    const renamedSite = page
      .locator('.sidebar-site-row')
      .getByRole('link', { name: 'Renamed fixture', exact: true });
    await renamedSite.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await page
      .getByRole('dialog', { name: '删除测试站点', exact: true })
      .getByRole('button', { name: '确认删除', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: '删除测试站点', exact: true })
      .waitFor({ state: 'hidden' });
    expect(
      unwrap(await page.evaluate(() => window.waata.listRuns(1, 20))).total,
    ).toBe(0);
    expect(
      unwrap(await page.evaluate(() => window.waata.getCatalog()))!
        .applications,
    ).toEqual([]);
    expect(
      (await page.evaluate((id) => window.waata.getRun(id), created.run_id)).ok,
    ).toBe(false);
  } finally {
    await electron?.close();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await rm(root, { recursive: true, force: true });
  }
});
