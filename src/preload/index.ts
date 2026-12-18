import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { DesktopApi, PublishedEvent, RunLog } from '../shared/contracts';

const bridge: DesktopApi = {
  getChat: (id) => ipcRenderer.invoke('chat:get', id),
  sendChat: (request) => ipcRenderer.invoke('chat:send', request),
  createRun: (request) => ipcRenderer.invoke('run:create', request),
  listRuns: (page, size, applicationId) =>
    ipcRenderer.invoke('run:list', page, size, applicationId),
  getRun: (id) => ipcRenderer.invoke('run:get', id),
  cancelRun: (id) => ipcRenderer.invoke('run:cancel', id),
  renameRun: (id, title) => ipcRenderer.invoke('run:rename', id, title),
  deleteSite: (id) => ipcRenderer.invoke('site:delete', id),
  deleteRun: (id) => ipcRenderer.invoke('run:delete', id),
  report: (id) => ipcRenderer.invoke('run:report', id),
  events: (id, after) => ipcRenderer.invoke('run:events', id, after),
  logs: (id, after) => ipcRenderer.invoke('run:logs', id, after),
  onLog(callback) {
    const listener = (_event: IpcRendererEvent, value: RunLog) =>
      callback(value);
    ipcRenderer.on('run:log', listener);
    return () => ipcRenderer.removeListener('run:log', listener);
  },
  onEvent(callback) {
    const listener = (_event: IpcRendererEvent, value: PublishedEvent) =>
      callback(value);
    ipcRenderer.on('run:event', listener);
    return () => ipcRenderer.removeListener('run:event', listener);
  },
  artifact: (id) => ipcRenderer.invoke('run:artifact', id),
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  saveCatalog: (value) => ipcRenderer.invoke('catalog:save', value),
  testLangfuseConnection: (config) =>
    ipcRenderer.invoke('settings:test-langfuse', config),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
};

contextBridge.exposeInMainWorld('waata', bridge);
