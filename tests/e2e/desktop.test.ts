import { createServer, type RequestListener } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron } from 'playwright';
import { expect, it } from 'vitest';
import type { PublishedEvent, Reply } from '../../src/shared/contracts';

async function serve(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected a TCP server');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => server.close(),
  };
}

function unwrap<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(`${reply.code}: ${reply.message}`);
  return reply.value;
}

it('runs a model-driven browser test through IPC and retains transient proof after restart', async () => {
  let visited = 0;
  const site = await serve((request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/done') {
      visited++;
      response.end('<title>Done</title><h1>Completed</h1>');
    } else {
      response.end(`<title>Start</title>
        <button onclick="document.querySelector('p').hidden = false">Submit</button>
        <p hidden role="status">Saved</p><a href="/done">Continue</a>`);
    }
  });
  let planningInput = '';
  let decisions = 0;
  let waitingForCancellation = false;
  const model = await serve(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const [system, input] = JSON.parse(body).messages;
    const role = (role: string, name: string) => ({ by: 'role', role, name });
    let result;
    if (system.content.startsWith('Plan')) {
      if (input.content.includes('Wait for cancellation')) {
        waitingForCancellation = true;
        return;
      }
      planningInput = input.content;
      result = {
        cases: [
          {
            name: 'Save and continue',
            preconditions: [],
            expected: 'Saved and completed',
            checkpoints: [
              {
                when: 'during',
                condition: {
                  kind: 'visible',
                  locator: role('status', 'Saved'),
                  expected: true,
                },
              },
              {
                when: 'final',
                condition: {
                  kind: 'visible',
                  locator: role('heading', 'Completed'),
                  expected: true,
                },
              },
            ],
          },
        ],
      };
      // A status region's text is content rather than its accessible name.
      result.cases[0].checkpoints[0].condition.locator = {
        by: 'text',
        name: 'Saved',
        role: '',
      };
    } else {
      const actions = [
        { kind: 'click', locator: role('button', 'Submit') },
        { kind: 'click', locator: role('link', 'Continue') },
        { kind: 'finish' },
      ];
      result = {
        summary: 'Proceed with the observed controls',
        action: actions[decisions++] ?? actions[2],
      };
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(result) } }],
      }),
    );
  });
  const profile = await mkdtemp(join(tmpdir(), 'waata-e2e-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () =>
    _electron.launch({ env, args: ['.', `--user-data-dir=${profile}`] });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await page.getByRole('heading', { name: '发起浏览器测试' }).waitFor();
    if (process.platform !== 'darwin') {
      expect(
        await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null),
      ).toBe(true);
      expect(
        await page.evaluate(() => {
          const overlay = Reflect.get(navigator, 'windowControlsOverlay');
          return overlay.visible && overlay.getTitlebarAreaRect().height > 0;
        }),
      ).toBe(true);
    }
    await page.getByRole('link', { name: /环境与设置/ }).click();
    await page.getByLabel('OpenAI 兼容 API 地址').fill(model.url);
    await page.getByLabel('模型名称').fill('fixture-model');
    await page.getByRole('button', { name: '添加授权站点' }).click();
    await page.getByLabel('站点地址').fill(site.url);
    await page.getByLabel('允许截图').check();
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByText('设置已保存').waitFor();
    await page.evaluate(() => {
      const seen: PublishedEvent[] = [];
      window.waata.onEvent((event) => seen.push(event));
      Object.defineProperty(window, 'seenEvents', { value: seen });
    });
    await page.getByRole('link', { name: '添加项目' }).click();
    await page.getByLabel('项目名称').fill('Form demo');
    await page.getByLabel('应用地址').fill(site.url);
    await page.getByRole('button', { name: '保存项目' }).click();
    await page.getByRole('heading', { name: '发起浏览器测试' }).waitFor();
    const projectId = new URLSearchParams(
      new URL(page.url()).hash.split('?')[1],
    ).get('project')!;
    expect(projectId).toBeTruthy();
    expect(await page.locator('[name=target_url]').inputValue()).toBe(site.url);
    await page.locator('[name=goal]').fill('Save then continue');
    await page.locator('[name=expected_behavior]').fill('Saved and completed');
    await page.getByRole('button', { name: '运行测试' }).click();
    await page.waitForURL(/#\/runs\/[0-9a-f-]{36}\?project=/u);
    const run = {
      run_id: new URL(page.url()).hash.split('?')[0].split('/').at(-1)!,
    };
    await expect
      .poll(
        async () =>
          unwrap(
            await page.evaluate((id) => window.waata.getRun(id), run.run_id),
          ).finished_at,
        { timeout: 20_000 },
      )
      .not.toBeNull();
    const report = unwrap(
      await page.evaluate((id) => window.waata.report(id), run.run_id),
    );
    expect(report, JSON.stringify(report.error ?? report.cases)).toMatchObject({
      verdict: 'passed',
      status: 'succeeded',
    });
    expect(planningInput).toContain('Submit');
    expect(visited).toBe(1);
    const proofId = report.cases[0].assertions[0].evidence_ids[0];
    const proof = unwrap(
      await page.evaluate((id) => window.waata.artifact(id), proofId),
    );
    expect(JSON.parse(Buffer.from(proof.bytes).toString())).toMatchObject({
      actual: true,
      matched: true,
    });
    expect(report.artifacts.some((item) => item.kind === 'screenshot')).toBe(
      true,
    );
    expect(
      await page.evaluate(() =>
        Reflect.get(window, 'seenEvents').some(
          (event: PublishedEvent) => event.type === 'tool.called',
        ),
      ),
    ).toBe(true);
    await page.getByRole('heading', { name: 'Save then continue' }).waitFor();
    const trace = page.locator('details.execution-trace');
    const traceSummary = trace.locator(':scope > summary');
    expect(await trace.getAttribute('open')).toBeNull();
    await traceSummary.click();
    const clickStep = trace
      .locator('.trace-entry')
      .filter({ hasText: '点击控件' })
      .first();
    expect(await clickStep.getAttribute('open')).toBeNull();
    await clickStep.locator(':scope > summary').click();
    await clickStep.getByText('操作页面上的控件。').waitFor();
    await clickStep.getByRole('button', { name: /查看证据/ }).waitFor();
    await traceSummary.click();
    expect(await trace.getAttribute('open')).toBeNull();
    await page.getByText('查看测试报告').click();
    await page.getByRole('img', { name: /截图/ }).first().waitFor();

    await app.close();
    const reopened = await launch();
    try {
      const page = await reopened.firstWindow();
      await page.getByRole('heading', { name: '发起浏览器测试' }).waitFor();
      const events = unwrap(
        await page.evaluate((id) => window.waata.events(id, 0), run.run_id),
      );
      expect(events.at(-1)?.type).toBe('run.completed');
      expect(events.map((event) => event.sequence)).toEqual(
        events.map((_, index) => index + 1),
      );
      await page.getByRole('link', { name: 'Form demo' }).click();
      const history = page.getByRole('navigation', { name: '最近的测试' });
      await history.getByRole('link', { name: /Save then continue/ }).click();
      await page.getByRole('heading', { name: 'Save then continue' }).waitFor();
      await page.getByText('查看测试报告').waitFor();
      const create = (goal: string) =>
        page.evaluate(
          ({ goal, url }) =>
            window.waata.createRun({
              target_url: url,
              goal,
              expected_behavior: 'Completed',
            }),
          { goal, url: site.url },
        );
      const active = unwrap(await create('Wait for cancellation')).run_id;
      await expect.poll(() => waitingForCancellation).toBe(true);
      const queued = unwrap(await create('Cancel the queued run')).run_id;
      expect(
        unwrap(await page.evaluate((id) => window.waata.getRun(id), queued))
          .status,
      ).toBe('queued');
      expect(
        unwrap(await page.evaluate((id) => window.waata.cancelRun(id), queued))
          .status,
      ).toBe('cancelled');
      unwrap(await page.evaluate((id) => window.waata.cancelRun(id), active));
      await expect
        .poll(
          async () =>
            unwrap(await page.evaluate((id) => window.waata.getRun(id), active))
              .status,
        )
        .toBe('cancelled');
      expect(
        unwrap(await page.evaluate((id) => window.waata.report(id), active)),
      ).toMatchObject({
        status: 'cancelled',
        verdict: null,
      });
      const projectHistory = unwrap(
        await page.evaluate(
          (id) => window.waata.listRuns(1, 20, id),
          projectId,
        ),
      );
      expect(projectHistory.items.map((item) => item.run_id)).toEqual([
        run.run_id,
      ]);
      expect(projectHistory.total).toBe(1);
      const allHistory = unwrap(
        await page.evaluate(() => window.waata.listRuns(1, 20)),
      );
      expect(allHistory.items.map((item) => item.run_id)).toEqual([
        queued,
        active,
        run.run_id,
      ]);
      const differentOrigin = await page.evaluate(
        ({ id, url }) =>
          window.waata.createRun({
            application_id: id,
            target_url: url,
            goal: 'Check the form',
            expected_behavior: 'Form is visible',
          }),
        { id: projectId, url: model.url },
      );
      expect(differentOrigin).toMatchObject({
        ok: false,
        code: 'INVALID_APPLICATION',
      });

      await reopened.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.setContentSize(560, 700),
      );
      await page.reload();
      await page.getByRole('button', { name: '展开侧栏' }).click();
      const projectLink = page.getByRole('link', {
        name: 'Form demo',
        exact: true,
      });
      await projectLink.waitFor();
      await page.getByRole('button', { name: '收起侧栏' }).click();
      await page
        .getByRole('navigation', { name: '项目' })
        .waitFor({ state: 'hidden' });
    } finally {
      await reopened.close();
    }
  } finally {
    await app.close().catch(() => {});
    site.close();
    model.close();
    await rm(profile, { recursive: true, force: true });
  }
});
