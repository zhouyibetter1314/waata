import { testLangfuseConnection, shutdownTracing } from './tracing';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  type IpcMainInvokeEvent,
} from 'electron';
import { join } from 'node:path';
import { z } from 'zod';
import type { Reply } from '../shared/contracts';
import type { Catalog } from '../shared/contracts';
import {
  applicationIdSchema,
  catalogSchema,
  conversationTitleSchema,
} from '../shared/validation';
import { DesktopError } from './errors';
import { Chat } from './chat';
import { Runs } from './runs';
import { Settings } from './settings';
import { Storage } from './storage';

const id = z.uuid();
const renderer = join(import.meta.dirname, '../renderer/index.html');

app.setName('waata');
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start);

function start() {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const window = new BrowserWindow({
    title: 'waata',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f4f5f7', symbolColor: '#4c5460', height: 40 },
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : {}),
    backgroundColor: '#f4f5f7',
    width: 1240,
    height: 850,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  app.on('second-instance', () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler(
    (_web, _permission, answer) => answer(false),
  );
  window.webContents.session.setPermissionCheckHandler(() => false);

  const store = new Storage(app.getPath('userData'));
  const settings = new Settings(store);
  const chat = new Chat(store, settings);
  const runs = new Runs(
    store,
    settings,
    (event) => {
      if (!window.isDestroyed()) window.webContents.send('run:event', event);
    },
    (log) => {
      if (!window.isDestroyed()) window.webContents.send('run:log', log);
    },
  );

  function handle<T, A extends unknown[]>(
    channel: string,
    action: (...args: A) => T | Promise<T>,
  ) {
    ipcMain.handle(
      channel,
      async (event: IpcMainInvokeEvent, ...args: A): Promise<Reply<T>> => {
        if (
          window.isDestroyed() ||
          event.sender !== window.webContents ||
          event.senderFrame !== window.webContents.mainFrame
        ) {
          return {
            ok: false,
            status: 403,
            code: 'UNTRUSTED_WINDOW',
            message: '请求来源不受信任',
          };
        }
        try {
          return { ok: true, value: await action(...args) };
        } catch (error) {
          if (error instanceof DesktopError)
            return {
              ok: false,
              status: error.status,
              code: error.code,
              message: error.message,
            };
          if (error instanceof z.ZodError)
            return {
              ok: false,
              status: 400,
              code: 'INVALID_ARGUMENT',
              message: '参数无效，请检查表单内容',
            };
          return {
            ok: false,
            status: 500,
            code: 'LOCAL_ERROR',
            message: '无法完成本地操作',
          };
        }
      },
    );
  }

  handle('chat:get', (value) => store.chat(id.parse(value)));
  handle('chat:send', (value) => chat.send(value));
  handle('run:create', (value) => runs.create(value));
  handle('run:list', (page, size, applicationId) =>
    store.list(
      z.number().int().min(1).max(1_000_000).parse(page),
      z.number().int().min(1).max(100).parse(size),
      applicationIdSchema.optional().parse(applicationId),
    ),
  );
  handle('run:get', (value) => store.run(id.parse(value)));
  handle('run:cancel', (value) => runs.cancel(id.parse(value)));
  handle('run:delete', (value) => {
    const runId = id.parse(value);
    if (chat.isPending(runId))
      throw new DesktopError('CHAT_BUSY', '请等待回答完成后删除会话', 409);
    return runs.delete(runId);
  });
  handle('run:rename', (value, title) =>
    runs.rename(id.parse(value), conversationTitleSchema.parse(title)),
  );
  handle('site:delete', (value) => {
    const siteId = applicationIdSchema.parse(value);
    if (store.siteRuns(siteId).some((run) => chat.isPending(run.run_id)))
      throw new DesktopError('CHAT_BUSY', '请等待站点下的回答完成后删除', 409);
    store.deleteSite(siteId);
  });
  handle('run:report', (value) => store.report(id.parse(value)));
  handle('run:logs', (value, after) =>
    store.logs(id.parse(value), z.number().int().nonnegative().parse(after)),
  );
  handle('run:events', (value, after) =>
    store.events(id.parse(value), z.number().int().nonnegative().parse(after)),
  );
  handle('run:artifact', (value) => store.artifact(id.parse(value)));
  handle('settings:test-langfuse', testLangfuseConnection);
  handle('settings:get', () => settings.view());
  handle('settings:save', (value) => settings.save(value));
  handle('catalog:get', () => store.preference<Catalog>('catalog') ?? null);
  handle('catalog:save', (value) =>
    store.setPreference('catalog', catalogSchema.parse(value)),
  );

  let quitting = false;
  let finished = false;
  app.on('before-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    chat.shutdown();
    void runs
      .shutdown()
      .finally(shutdownTracing)
      .finally(() => {
        finished = true;
        app.quit();
      });
  });
  app.on('window-all-closed', () => app.quit());
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl) void window.loadURL(devUrl);
  else void window.loadFile(renderer);
}
