const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('protutechBrowser', {
  getUblockStats: () => ipcRenderer.invoke('ublock-get-stats'),
  toggleUblock: () => ipcRenderer.invoke('ublock-toggle'),
  onUblockStats: (cb) => {
    const handler = (_, stats) => cb(stats);
    ipcRenderer.on('ublock-stats', handler);
    return () => ipcRenderer.removeListener('ublock-stats', handler);
  },
  onNavigate: (cb) => {
    const handler = (_, url) => cb(url);
    ipcRenderer.on('browser-navigate', handler);
    return () => ipcRenderer.removeListener('browser-navigate', handler);
  },
});
