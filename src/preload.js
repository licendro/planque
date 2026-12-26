const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('planque', {
  call: async (method, ...args) => {
    const r = await ipcRenderer.invoke('call', method, ...args);
    if (r.error) throw new Error(r.error);
    return r.value;
  },
  pathOf: file => webUtils.getPathForFile(file),
  onChanged: fn => ipcRenderer.on('changed', () => fn()),
  on: (name, fn) => { if (['statuses', 'crashed', 'open-server'].includes(name)) ipcRenderer.on(name, (_e, v) => fn(v)); },
  onAskClose: fn => ipcRenderer.on('ask-close', (_e, id) => fn(id))
});
