// Records browser-grounded golden traces. Fixture API calls never count as case steps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const { randomBytes } = require('node:crypto');
const { chromium, request, expect } = require('../../apps/web/node_modules/@playwright/test');

const root = path.resolve(__dirname, '../..');
const origin = 'http://127.0.0.1:3000';
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
const output = path.join(root, '.local', 'benchmark-runs', '4gaboards', stamp);
const baseline = {app: '4gaboards', app_version: 'v3.2.16', app_commit: 'b76dcc95fb693ca1cf7bf7ee9380f0c755d2d31c'};
const author = process.env.WAATA_BENCHMARK_AUTHOR || 'yang_meiqi';
const secrets = parseEnv(fs.readFileSync(path.join(root, '.local/4gaboards/.env'), 'utf8'));
const admin = {name: 'waataadmin', password: secrets.BOARDS_ADMIN_PASSWORD, ref: 'boards_admin'};
assert(admin.password, 'Missing local benchmark admin password');
const datedInShanghai = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai', dateStyle: 'short'}).format(new Date());
const uncounted = new Set(['observe', 'verify', 'wait_for']);
const title = text => `[title=${JSON.stringify(text)}]`;
const controls = {
  addProject: '[class*="Projects_headerButtonGroup"] button[class*="Projects_addButton"]',
  addBoard: '[class*="Boards_headerButtonGroup"] button[title="Add Board"]',
  addList: 'button[class*="Board_addListButton"]',
  listName: '[class*="List_headerName"]',
  cardName: '[class*="Card_name"]',
  addCard: 'button[class*="List_addCardButton"]',
  cardModalTitle: '[class*="CardModal_headerTitle__"]',
};

async function call(api, method, route, options = {}) {
  const response = await api.fetch(`/api/${route}`, {method, ...options});
  assert(response.ok(), `${method} ${route} returned HTTP ${response.status()}`);
  return response;
}

async function seedSession() {
  const login = await request.newContext({baseURL: origin});
  let token;
  try {
    const result = await call(login, 'POST', 'access-tokens', {data: {emailOrUsername: admin.name, password: admin.password}});
    token = (await result.json()).item;
  } finally { await login.dispose(); }
  assert(typeof token === 'string', 'Fixture login did not return an access token');
  return request.newContext({baseURL: origin, extraHTTPHeaders: {Authorization: `Bearer ${token}`},
    storageState:{cookies:[{name:'accessToken',value:token,domain:'127.0.0.1',path:'/',expires:-1,httpOnly:true,secure:false,sameSite:'Lax'}],origins:[]}});
}

function fixture(api, id, dir) {
  const projects = new Set();
  const viewers = [];
  const prefix = label => `${id} ${label}`;
  const post = async (route, data, multipart = false) => (await (await call(api, 'POST', route, multipart ? {multipart:data} : {data})).json()).item;
  const index = async () => (await (await call(api, 'GET', 'projects')).json()).items;
  const project = async label => {
    const name = prefix(label);
    assert(!(await index()).some(p => p.name === name), `Fixture collision: ${name}`);
    const item = await post('projects', {name});
    projects.add(item.id);
    return item;
  };
  const make = async (label = 'Lab', boardName = 'Work') => {
    const p = await project(label);
    const board = await post(`projects/${p.id}/boards`, {name: boardName, position: 65536, isGithubConnected: false});
    const list = (name, position = 65536) => post(`boards/${board.id}/lists`, {name, position, isCollapsed: false});
    return {p, board, list, url: `/boards/${board.id}`, projectUrl: `/projects/${p.id}`};
  };
  return {
    prefix, project, make, dir, post,
    card: (list, name, position = 65536, description) => post(`lists/${list.id}/cards`, {name, position, description}),
    async prepareProjectCreation(name) {
      assert(!(await index()).some(p => p.name === name), `Fixture collision: ${name}`);
      return async () => {
        for (const p of await index()) if (p.name === name) projects.add(p.id);
      };
    },
    async viewer(board, canComment) {
      const name = `${id.toLowerCase().replaceAll('-', '')}viewer`;
      const password = randomBytes(18).toString('base64url');
      const user = await post('users', {email: `${name}@benchmark.example`, username:name, password, name:'Benchmark Viewer'});
      viewers.push(user.id);
      await post(`boards/${board.id}/memberships`, {userId:user.id, role:'viewer', canComment});
      return {name, password, ref:canComment ? 'boards_comment_viewer' : 'boards_viewer'};
    },
    async archive(board) {
      const url = (await (await call(api, 'GET', `boards/${board.id}/export?skipAttachments=true`)).json()).item;
      const download = new URL(url, origin);
      assert.equal(download.origin, origin, 'Fixture archive must be same-origin');
      assert(download.pathname.startsWith('/exports/'), 'Unexpected fixture archive path');
      const response = await api.get(download.href);
      assert(response.ok(), `Fixture archive returned HTTP ${response.status()}`);
      const file = path.join(dir, 'fixture-board.tgz');
      fs.writeFileSync(file, await response.body());
      return file;
    },
    async cleanup() {
      for (const projectId of projects) await call(api, 'DELETE', `projects/${projectId}`);
      const remaining = await index();
      assert(remaining.every(p => !projects.has(p.id)), 'A test project survived reset');
      for (const userId of viewers) await call(api, 'DELETE', `users/${userId}`);
      if (viewers.length) {
        const users = (await (await call(api, 'GET', 'users')).json()).items;
        assert(users.every(u => !viewers.includes(u.id)), 'A temporary viewer survived reset');
      }
    },
  };
}

function recorder(page, id, dir) {
  const trace = [];
  const screenshot = async step => {
    const filename = `step-${String(step).padStart(2,'0')}.png`;
    await page.screenshot({path:path.join(dir,filename), animations:'disabled', mask:[page.locator('input[type=password],input[name=emailOrUsername]')]});
    return `${id}/${filename}`;
  };
  async function act(action, target, params, operate, check, summary, capture = true) {
    if (!uncounted.has(action)) assert(trace.filter(entry => !uncounted.has(entry.action)).length < 35, 'Interaction budget reached');
    await operate();
    await check();
    assert.equal(new URL(page.url()).origin, origin);
    const step = trace.length + 1;
    trace.push({step, action, target, params, observation:{url_path:new URL(page.url()).pathname.replace(/\/\d+(?=\/|$)/g,'/<id>'),
      summary, screenshot_ref:capture ? await screenshot(step) : null}});
  }
  return {
    page, trace,
    goto: (url, check, summary) => act('navigate', url.replace(/\/\d+(?=\/|$)/g,'/<id>'), {}, () => page.goto(origin + url), check, summary),
    reload: (check, summary) => act('reload', 'current_page', {}, () => page.reload(), check, summary),
    click: (target, locator, check, summary) => act('click', target, {}, () => locator.click(), check, summary),
    fill: (target, locator, value, summary, secretRef) => act('fill', target, secretRef ? {secret_ref:secretRef} : {value},
      () => locator.fill(value), () => expect(locator).toHaveValue(value), summary, !secretRef),
    verify: (target, checkpoint, matched, check, summary) => act('verify', target, {checkpoint, matched}, async () => {}, check, summary),
    act,
    async login(user) {
      const username = page.locator('input[name=emailOrUsername]');
      const password = page.locator('input[name=password]');
      await this.goto('/', () => expect(username).toBeVisible(), 'The English login form shows Email or username and Password.');
      await this.fill('Email or username field', username, user.name, 'The account identifier is populated and redacted.', `${user.ref}_login_ref`);
      await this.fill('Password field', password, user.password, 'The password field is populated and masked.', `${user.ref}_pass_ref`);
      await this.click('Log in button', page.locator('button[type=submit]'), async () => {
        await expect(page).not.toHaveURL(/\/login/);
        await expect(username).toHaveCount(0);
      }, 'The login form closes and the signed-in application loads.');
    },
  };
}

const cases = require('./scenarios.cjs')({origin, controls, title, expect, assert, path, fs, execFileSync});

async function main() {
  const publish = process.argv.includes('--publish');
  const ids = process.argv.slice(2).filter(s => !s.startsWith('--'));
  const selected = ids.length ? cases.filter(s => ids.includes(s.id)) : cases;
  assert(selected.length && (!ids.length || ids.length === selected.length), 'Invalid case selection');
  assert(!publish || selected.length === 15, 'Publish requires the full 15-case run');
  fs.mkdirSync(output, {recursive:true});
  const env = process.env.WAATA_BROWSER_EXECUTABLE;
  const browser = await chromium.launch({headless: !process.argv.includes('--headed'), executablePath:env || undefined});
  const api = await seedSession();
  const results = [];
  const report = [];
  try {
    for (const spec of selected) {
      const dir = path.join(output, spec.id);
      fs.mkdirSync(dir, {recursive:true});
      const f = fixture(api, spec.id, dir);
      const context = await browser.newContext({locale:'en-US', viewport:{width:1440,height:1000}, acceptDownloads:true});
      const page = await context.newPage();
      page.setDefaultTimeout(6500);
      const r = recorder(page, spec.id, dir);
      let ready, observed, error;
      try {
        ready = await spec.prepare(f);
        await r.login(ready.user || admin);
        observed = await spec.run(r, ready, f);
        assert.equal(observed.verdict, spec.expected_verdict);
      } catch (cause) {
        error = String(cause.message).replaceAll(admin.password, '[redacted]');
        if (ready?.user?.password) error = error.replaceAll(ready.user.password, '[redacted]');
        await page.screenshot({path:path.join(dir,'failure.png'), mask:[page.locator('input[type=password],input[name=emailOrUsername]')]}).catch(() => {});
      } finally {
        await context.close();
        try { await f.cleanup(); }
        catch (cause) { error = `${error || ''} Reset error: ${cause.message}`; }
      }
      if (error) {
        report.push({id:spec.id, error, trace:r.trace});
        console.log(`${spec.id} ERROR ${error.slice(0,650)}`);
        continue;
      }
      const {prepare, run, ...definition} = spec;
      const human_ops = r.trace.filter(s => !uncounted.has(s.action)).length;
      assert(human_ops > 0 && human_ops <= 35, 'Unexpected interaction budget');
      results.push({...definition, human_verification:{author, verified_date:datedInShanghai(), app_version_verified:'v3.2.16 (b76dcc95)',
        browser:`Chromium ${browser.version()} (Playwright)`, observed_verdict:observed.verdict,
        human_ops, e2e_trace:r.trace, observed_actual:observed.summary, reset_verified:true, reviewer:null, reviewed_date:null}});
      report.push({id:spec.id, verdict:observed.verdict, human_ops});
      console.log(`${spec.id} ${observed.verdict} (${human_ops} browser actions; reset verified)`);
    }
  } finally { await api.dispose(); await browser.close(); }
  fs.writeFileSync(path.join(output,'run.json'), JSON.stringify({report, results},null,2)+'\n');
  console.log(`Evidence: ${output}`);
  if (results.length !== selected.length) {process.exitCode = 1; return;}
  if (!publish) return;
  const by = (key, value) => results.filter(item => item[key] === value).length;
  for (const [value, expected] of Object.entries({positive:5,negative:3,boundary:2,permission:2,defect_check:3})) {
    assert.equal(by('test_type',value),expected,`Wrong test type quota for ${value}`);
  }
  for (const [value, expected] of Object.entries({passed:12,failed:2,blocked:1})) {
    assert.equal(by('expected_verdict',value),expected,`Wrong verdict quota for ${value}`);
  }
  const extended = new Set(['hover_or_context_menu','keyboard_interaction','native_dialog','drag_and_drop','file_upload','file_download','visual_or_order','scroll_or_pagination']);
  assert.equal(results.filter(result => result.capabilities.some(cap => extended.has(cap))).length,3);
  for (const name of ['basic','intermediate','advanced']) {
    const tier = results.filter(s => s.difficulty === name);
    assert.equal(tier.length, 5);
    const data = JSON.stringify({schema_version:1,...baseline,tier:name,cases:tier},null,2);
    assert(!/\p{Script=Han}/u.test(data), 'Benchmark text must be English');
    fs.writeFileSync(path.join(__dirname, `${name}.json`), data+'\n');
  }
  for (const result of results) {
    const dst = path.join(root,'.local','benchmark-captures','4gaboards',result.id);
    fs.mkdirSync(dst,{recursive:true});
    for (const step of result.human_verification.e2e_trace) {
      if (!step.observation.screenshot_ref) continue;
      const file = path.basename(step.observation.screenshot_ref);
      fs.copyFileSync(path.join(output,result.id,file),path.join(dst,file));
    }
  }
}

main().catch(error => { console.error(error.message.replaceAll(admin.password,'[redacted]')); process.exitCode = 1; });
