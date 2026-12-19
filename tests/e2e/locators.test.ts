import { createServer } from 'node:http';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Page } from 'playwright';
import { createExecutor } from '../../src/main/agent/executor';
import { project } from '../../src/main/agent/observation';
import { openBrowser } from '../../src/main/agent/browser';

const name = 'View details for Sauce Labs Backpack';
const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(
    request.url?.startsWith('/item')
      ? '<title>Details</title><h1>Sauce Labs Backpack</h1>'
      : `<title>Products</title>
      <a role="button" aria-label="${name}" href="/item?source=image"><img alt="Sauce Labs Backpack"></a>
      <a role="button" aria-label="${name}" href="/item?source=text">Sauce Labs Backpack</a>
      <button aria-label="Duplicate">Same text</button>
      <button aria-label="Duplicate">Same text</button>`,
  );
});
let origin: string;
let browser: Awaited<ReturnType<typeof openBrowser>>;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No fixture port');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await openBrowser(true, new AbortController().signal);
});
afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

test('selects the exact text entry by ref even when accessible names collide', async () => {
  const session = await browser.session(origin);
  try {
    await session.navigate(origin);
    const view = await session.observe();
    const controls = view.snapshot!.filter((n) => n.name === name);
    expect(controls).toHaveLength(2);
    const locator = { by: 'role' as const, role: 'button' as const, name };
    expect(
      await session.check({ kind: 'count', locator, expected: 2 }, false),
    ).toBe(2);
    expect(
      await session.check(
        {
          kind: 'count',
          locator: { ...locator, has_text: 'Sauce Labs Backpack' },
          expected: 1,
        },
        false,
      ),
    ).toBe(1);
    await expect(
      session.act({ kind: 'click', ref: 'e99999' }),
    ).rejects.toMatchObject({ code: 'STALE_TARGET' });
    expect((await session.observe()).url).toBe(origin + '/');
    await session.act({
      kind: 'click',
      ref: controls.find((n) => n.text === 'Sauce Labs Backpack')!.ref!,
    });
    expect((await session.observe()).url).toBe(origin + '/item?source=text');
  } finally {
    await session.close();
  }
});

async function fixture(
  html: string,
  run: (
    page: Page,
    session: ReturnType<typeof createExecutor>,
  ) => Promise<void>,
) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(1200);
    await page.setContent(html);
    await run(
      page,
      createExecutor(
        page,
        () => {},
        async (url) => {
          await page.goto(url);
        },
      ),
    );
  } finally {
    await browser.close();
  }
}

test('rejects a virtualized row change and replacement before clicking the newly observed row', async () => {
  await fixture(
    `<table><tr><td><a href="#record">Alice</a></td><td><button onclick="document.title=this.closest('tr').innerText">Edit</button></td></tr></table>`,
    async (page, s) => {
      const view = await s.observe();
      const ref = view.snapshot!.find(
        (n) => n.name === 'Edit' && n.role === 'button',
      )!.ref!;
      await page.locator('td a').evaluate((e) => (e.textContent = 'Bob'));
      await expect(s.act({ kind: 'click', ref })).rejects.toMatchObject({
        code: 'STALE_TARGET',
      });
      await s.observe();
      await page
        .locator('button')
        .evaluate((e) => e.replaceWith(e.cloneNode(true)));
      await expect(s.act({ kind: 'click', ref })).rejects.toMatchObject({
        code: 'STALE_TARGET',
      });
      expect(await page.title()).toBe('');
      const current = await s.observe();
      const edit = current.snapshot!.find(
        (n) => n.role === 'button' && n.context?.includes('Bob'),
      )!;
      await s.act({ kind: 'click', ref: edit.ref! });
      expect(await page.title()).toContain('Bob');
    },
  );
});

test('searches outside the truncated view and expands the right product card', async () => {
  await fixture(
    Array.from(
      { length: 160 },
      (_, i) =>
        `<article><h2>Item ${i}</h2><button onclick="document.title='${i}'">Add</button></article>`,
    ).join(''),
    async (page, s) => {
      const view = {
        ...(await s.observe()),
        observation_id: 'current',
        captured_at: 'now',
      };
      expect(project(view).truncated).toBe(true);
      const found = project(view, { kind: 'find', text: 'Item 159' });
      const add = found.snapshot!.find((n) => n.role === 'button')!;
      expect(add.context).toContain('Item 159');
      const card = found.snapshot!.find((n) => n.role === 'article');
      expect(
        project(view, { kind: 'expand', ref: card!.ref! }).snapshot,
      ).toContainEqual(add);
      await s.act({ kind: 'click', ref: add.ref! });
      expect(await page.title()).toBe('159');
    },
  );
});

test('uses scoped form, dialog, iframe and open shadow refs', async () => {
  await fixture(
    `<form aria-label="First"><input aria-label="User"></form><form aria-label="Second"><input aria-label="User"></form>
 <button onclick="document.title='wrong'">Save</button><dialog aria-label="Modal"><button onclick="this.parentNode.close();document.title='saved'">Save</button></dialog>
 <iframe srcdoc="<button onclick='this.textContent=123'>Frame</button>"></iframe>
 <div id="root"></div><script>document.getElementById("root").attachShadow({mode:"open"}).innerHTML='<button onclick="this.textContent=456">Shadow</button>'</script>`,
    async (page, s) => {
      const ref = async (name: string, context = '') =>
        (await s.observe()).snapshot!.find(
          (n) => n.name === name && (!context || n.context?.includes(context)),
        )!.ref!;
      await s.act({
        kind: 'fill',
        ref: await ref('User', 'Second'),
        value: 'Bob',
      });
      expect(
        await page
          .locator('input')
          .evaluateAll((els) =>
            els.map((el) => (el as HTMLInputElement).value),
          ),
      ).toEqual(['', 'Bob']);
      await page
        .locator('dialog')
        .evaluate((d) => (d as HTMLDialogElement).showModal());
      await s.act({ kind: 'click', ref: await ref('Save', 'Modal') });
      expect(await page.title()).toBe('saved');
      await s.act({ kind: 'click', ref: await ref('Frame') });
      await s.act({ kind: 'click', ref: await ref('Shadow') });
      expect((await s.observe()).aria).toContain('123');
      expect((await s.observe()).aria).toContain('456');
    },
  );
});

test('supports hover menus, keyboard, selected states and scroll', async () => {
  await fixture(
    `<button onmouseenter="document.querySelector('input').hidden=false">Open</button><input hidden aria-label="Search" onkeydown="document.title=event.key"><input type=checkbox><select><option>A</option><option>B</option></select><div style="height:2000px"></div>`,
    async (page, s) => {
      const ref = async (role: string) =>
        (await s.observe()).snapshot!.find((n) => n.role === role)!.ref!;
      await s.act({ kind: 'hover', ref: await ref('button') });
      await s.act({ kind: 'press', ref: await ref('textbox'), key: 'Enter' });
      expect(await page.title()).toBe('Enter');
      await s.act({
        kind: 'set_checked',
        ref: await ref('checkbox'),
        checked: true,
      });
      await s.act({
        kind: 'select_option',
        ref: await ref('combobox'),
        label: 'B',
      });
      expect(await page.locator('select').inputValue()).toBe('B');
      expect(await page.locator('[type=checkbox]').isChecked()).toBe(true);
      await s.observe();
      await s.act({ kind: 'scroll', delta_y: 600 });
      expect((await s.observe()).viewport?.scrollY).toBeGreaterThan(0);
    },
  );
});

test('binds canvas clicks to the captured image, checks bounds and rejects visual drift', async () => {
  await fixture(
    `<canvas onclick="document.title='clicked'"></canvas>`,
    async (page, s) => {
      const action = { kind: 'click_at' as const, point: { x: 100, y: 50 } };
      await s.observe();
      await expect(s.act(action)).rejects.toMatchObject({
        code: 'ACTION_NOT_ALLOWED',
      });
      await s.screenshot();
      await expect(
        s.act({ ...action, point: { x: 9999, y: 50 } }),
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
      await page
        .locator('canvas')
        .evaluate((el) => (el.style.background = 'red'));
      await expect(s.act(action)).rejects.toMatchObject({
        code: 'STALE_TARGET',
      });
      expect(await page.title()).toBe('');
      await s.observe();
      await s.screenshot();
      await s.act(action);
      expect(await page.title()).toBe('clicked');
    },
  );
});

test('waits for asynchronous rendering, supports custom dropdowns and blocks disabled fields', async () => {
  await fixture(
    `<input readonly value="immutable"><button disabled>Unavailable</button>
 <div role="combobox" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');setTimeout(()=>document.querySelector('[role=option]').hidden=false,70)">Choose</div>
 <div hidden role="option" onclick="document.title='chosen'">Tokyo</div>`,
    async (page, s) => {
      const view = await s.observe();
      const field = view.snapshot!.find((n) => n.role === 'textbox')!;
      expect(field.state?.readonly).toBe(true);
      await expect(
        s.act({ kind: 'fill', ref: field.ref!, value: 'wrong' }),
      ).rejects.toMatchObject({ code: 'TARGET_DISABLED' });
      const button = view.snapshot!.find((n) => n.role === 'button')!;
      await expect(
        s.act({ kind: 'click', ref: button.ref! }),
      ).rejects.toMatchObject({ code: 'TARGET_DISABLED' });
      const box = view.snapshot!.find((n) => n.role === 'combobox')!;
      expect(box.state).toMatchObject({ expanded: false, tag: 'div' });
      await s.act({ kind: 'click', ref: box.ref! });
      const option = (await s.observe()).snapshot!.find(
        (n) => n.name === 'Tokyo',
      )!;
      await s.act({ kind: 'click', ref: option.ref! });
      expect(await page.title()).toBe('chosen');
    },
  );
});

test('refuses a covered button and reports the overlay', async () => {
  await fixture(
    `<button onclick="document.title='wrong'">Delete</button><div style="position:fixed;inset:0" role="dialog">Paused</div>`,
    async (page, s) => {
      const ref = (await s.observe()).snapshot!.find(
        (n) => n.role === 'button',
      )!.ref!;
      await expect(s.act({ kind: 'click', ref })).rejects.toMatchObject({
        code: 'TARGET_OBSCURED',
      });
      expect(await page.title()).toBe('');
    },
  );
});

test('drags between observed nodes, then double clicks the destination', async () => {
  await fixture(
    `<button draggable="true" ondragstart="event.dataTransfer.setData('text/plain','dragged')">Start</button>
 <button ondragover="event.preventDefault()" ondrop="event.preventDefault();document.title=event.dataTransfer.getData('text/plain')" ondblclick="document.title+=' twice'">End</button>`,
    async (page, s) => {
      const [from, to] = (await s.observe()).snapshot!.filter(
        (n) => n.role === 'button',
      );
      await s.act({ kind: 'drag', ref: from.ref!, to_ref: to.ref! });
      expect(await page.title()).toBe('dragged');
      const end = (await s.observe()).snapshot!.find((n) => n.name === 'End')!;
      await s.act({ kind: 'dblclick', ref: end.ref! });
      expect(await page.title()).toBe('dragged twice');
    },
  );
});

test('fills saved login values locally without changing the requested action', async () => {
  const chromiumBrowser = await chromium.launch();
  try {
    const page = await chromiumBrowser.newPage();
    await page.setContent(
      '<label>User<input></label><label>Password<input type="password"></label>',
    );
    const credential = {
      ref: 'boards_admin',
      username: 'fixture',
      password: ' pass?&" ',
    };
    const executor = createExecutor(
      page,
      () => {},
      async () => {},
      [credential],
    );
    for (const [name, field] of [
      ['User', 'username'],
      ['Password', 'password'],
    ] as const) {
      const observation = await executor.observe();
      const ref = observation.snapshot!.find(
        (node) => node.name === name,
      )!.ref!;
      const value = '{{credential.' + field + '}}';
      const action = { kind: 'fill' as const, ref, value };
      await executor.act(action);
      expect(await page.getByLabel(name).inputValue()).toBe(credential[field]);
      expect(action.value).toBe(value);
    }
  } finally {
    await chromiumBrowser.close();
  }
});

test('switches between two saved accounts in a single browser session', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form><label>User<input></label><label>Password<input type="password"></label>
      <button>Login</button></form><button hidden>Logout</button>
      <script>
        const form = document.querySelector('form');
        const logout = document.querySelector('button[hidden]');
        form.onsubmit = event => {
          event.preventDefault();
          document.title = form.elements[0].value + ':' + form.elements[1].value;
          form.hidden = true;
          logout.hidden = false;
        };
        logout.onclick = () => { form.reset(); form.hidden = false; logout.hidden = true; };
      </script>`);
    const accounts = [
      { ref: 'admin', username: 'alice', password: 'first' },
      { ref: 'member', username: 'bob', password: 'second' },
    ];
    const executor = createExecutor(
      page,
      () => {},
      async () => {},
      accounts,
    );
    async function find(name: string) {
      const observation = await executor.observe();
      return observation.snapshot!.find((node) => node.name === name)!.ref!;
    }
    for (const [index, account] of accounts.entries()) {
      if (index)
        await executor.act({ kind: 'click', ref: await find('Logout') });
      for (const name of ['User', 'Password']) {
        const field = name === 'User' ? 'username' : 'password';
        await executor.act({
          kind: 'fill',
          ref: await find(name),
          value: `{{credential.${index + 1}.${field}}}`,
        });
      }
      await executor.act({ kind: 'click', ref: await find('Login') });
      expect(await page.title()).toBe(
        account.username + ':' + account.password,
      );
    }
  } finally {
    await browser.close();
  }
});
