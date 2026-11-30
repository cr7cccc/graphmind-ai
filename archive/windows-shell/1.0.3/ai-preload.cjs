const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('graphmindAI', {
  get: () => ipcRenderer.invoke('gm-ai:get'),
  save: (settings) => ipcRenderer.invoke('gm-ai:save', settings),
  complete: (request) => ipcRenderer.invoke('gm-ai:complete', request),
  cancel: (id) => ipcRenderer.send('gm-ai:cancel', id),
});
