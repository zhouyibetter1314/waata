import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron, type ElectronApplication } from 'playwright';
import { test, expect } from 'vitest';

test('Langfuse tests an unsaved draft and preserves disabled settings after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'waata-langfuse-'));
  const bootstrap = join(root, 'start.mjs');
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    if (
      req.headers.authorization !==
      'Basic ' + Buffer.from('pk-lf-test:sk-lf-test').toString('base64')
    ) {
      res.writeHead(401).end();
      return;
    }
    res.end(JSON.stringify({ data: [{ name: 'QA' }] }));
  });
  let app: ElectronApplication | undefined;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    const baseUrl = 'http://127.0.0.1:' + address.port;
    await writeFile(
      bootstrap,
      `import {app} from 'electron';
 app.setPath('userData',${JSON.stringify(root)});
 app.setPath('sessionData',${JSON.stringify(root)});
 await import(${JSON.stringify(pathToFileURL(resolve('out/main/index.js')).href)});`,
    );
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    env.WAATA_LANGFUSE_ENABLED = 'true';
    async function launch() {
      app = await _electron.launch({ args: [bootstrap], env });
      const page = await app.firstWindow();
      await page.waitForFunction(() => Boolean(window.waata));
      await page.evaluate(() => {
        window.location.hash = '/settings';
      });
      await page.getByRole('switch').waitFor();
      return page;
    }
    let page = await launch();
    expect(await page.getByRole('switch').isChecked()).toBe(false);
    await page.getByRole('switch').click();
    expect(
      await page.getByLabel('服务地址', { exact: true }).inputValue(),
    ).toBe('http://localhost:3001');
    await page.getByLabel('服务地址', { exact: true }).fill(baseUrl);
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByText('请填写 Langfuse Public Key').waitFor();
    await page.getByLabel('Public Key').fill('pk-lf-test');
    const secret = page.getByLabel('Secret Key');
    await secret.fill('wrong');
    expect(await secret.getAttribute('type')).toBe('password');
    await page.getByRole('button', { name: '显示密钥' }).click();
    expect(await secret.getAttribute('type')).toBe('text');
    await page.getByRole('button', { name: '测试连接' }).click();
    await page.getByText(/项目密钥无效/).waitFor();
    await secret.fill('sk-lf-test');
    expect(await page.getByRole('alert').count()).toBe(0);
    await page.getByRole('button', { name: '测试连接' }).click();
    await page.getByText('连接成功 · QA').waitFor();
    expect(requests).toEqual([
      'GET /api/public/projects',
      'GET /api/public/projects',
    ]);
    const original = await page.evaluate(() => window.waata.getSettings());
    expect(original.ok && original.value.langfuse?.enabled).toBeFalsy();
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByText('设置已保存').waitFor();
    await app!.close();
    page = await launch();
    expect(await page.getByRole('switch').isChecked()).toBe(true);
    expect(await page.getByLabel('Secret Key').getAttribute('type')).toBe(
      'password',
    );
    await page.getByRole('switch').click();
    expect(await page.getByLabel('Secret Key').count()).toBe(0);
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByText('设置已保存').waitFor();
    await app!.close();
    page = await launch();
    expect(await page.getByRole('switch').isChecked()).toBe(false);
    await page.getByRole('switch').click();
    expect(await page.getByLabel('Secret Key').inputValue()).toBe('sk-lf-test');
  } finally {
    await app?.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
