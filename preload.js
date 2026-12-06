'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yuttoDesktop', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  startServer: () => ipcRenderer.invoke('server:start'),
  stopServer: () => ipcRenderer.invoke('server:stop'),
  getStatus: () => ipcRenderer.invoke('server:status'),
  call: (method, params) => ipcRenderer.invoke('rpc:call', method, params),
  openPath: (target) => ipcRenderer.invoke('shell:openPath', target),
  getLocalVersion: () => ipcRenderer.invoke('version:local'),
  checkUpdate: () => ipcRenderer.invoke('version:check'),
  updateYutto: (version) => ipcRenderer.invoke('version:update', version),
  rollbackYutto: () => ipcRenderer.invoke('version:rollback'),
  quit: () => ipcRenderer.invoke('app:quit'),
  onStatus: (callback) => ipcRenderer.on('server:status', (_event, value) => callback(value)),
  onLog: (callback) => ipcRenderer.on('server:log', (_event, value) => callback(value)),
  onTaskEvent: (callback) => ipcRenderer.on('task:event', (_event, value) => callback(value))
});
