'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const bridge = {};
for (const name of ['state', 'apps', 'importProfile', 'add', 'configure', 'toggle', 'icon', 'remove']) {
  bridge[name] = async (...args) => {
    const response = await ipcRenderer.invoke(name, ...args);
    if (response.error) throw new Error(response.error);
    return response.value;
  };
}
bridge.onStatus = (callback) => ipcRenderer.on('status', (_, data) => callback(data));
bridge.onTraffic = (callback) => ipcRenderer.on('traffic', (_, samples) => callback(samples));
contextBridge.exposeInMainWorld('torch', bridge);
