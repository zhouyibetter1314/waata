import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { DesktopApi, PublishedEvent } from '../shared/contracts';

const bridge: DesktopApi = {
  createRun: (request) => ipcRenderer.invoke('run:create', request),
  listRuns: (page, size, applicationId) =>
    ipcRenderer.invoke('run:list', page, size, applicationId),
  getRun: (id) => ipcRenderer.invoke('run:get', id),
  cancelRun: (id) => ipcRenderer.invoke('run:cancel', id),
  deleteRun: (id) => ipcRenderer.invoke('run:delete', id),
  report: (id) => ipcRenderer.invoke('run:report', id),
  events: (id, after) => ipcRenderer.invoke('run:events', id, after),
  onEvent(callback) {
    const listener = (_event: IpcRendererEvent, value: PublishedEvent) =>
      callback(value);
    ipcRenderer.on('run:event', listener);
    return () => ipcRenderer.removeListener('run:event', listener);
  },
  artifact: (id) => ipcRenderer.invoke('run:artifact', id),
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  saveCatalog: (value) => ipcRenderer.invoke('catalog:save', value),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
};

contextBridge.exposeInMainWorld('waata', bridge);
