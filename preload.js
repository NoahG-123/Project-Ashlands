const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ashlands', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  hideOverlay: () => ipcRenderer.send('hide-overlay'),
});
