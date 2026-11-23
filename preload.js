const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  openPdf: () => ipcRenderer.invoke('open-pdf'),
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  openPath: p => ipcRenderer.invoke('open-path', p),
  savePdf: (name, bytes, thumb) => ipcRenderer.invoke('save-pdf', name, bytes, thumb),
  pickFiles: (kind, multi) => ipcRenderer.invoke('pick-files', kind, multi),
  saveFile: (name, bytes, kind, thumb) => ipcRenderer.invoke('save-file', name, bytes, kind, thumb),
  saveFiles: files => ipcRenderer.invoke('save-files', files),
  wordToPdf: (name, bytes) => ipcRenderer.invoke('word-to-pdf', name, bytes),
  htmlToPdf: html => ipcRenderer.invoke('html-to-pdf', html),
  recents: {
    list: () => ipcRenderer.invoke('recents-list'),
    open: p => ipcRenderer.invoke('recents-open', p),
    update: (p, patch) => ipcRenderer.invoke('recents-update', p, patch),
    remove: p => ipcRenderer.invoke('recents-remove', p),
    clear: () => ipcRenderer.invoke('recents-clear'),
    reveal: p => ipcRenderer.invoke('show-in-folder', p),
    onChange: cb => ipcRenderer.on('recents-changed', () => cb()),
  },
  setDirty: v => ipcRenderer.send('set-dirty', v),
  onOpenFile: cb => ipcRenderer.on('open-file', (_e, f) => cb(f)),
  onMenu: cb => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),
  onFullscreen: cb => ipcRenderer.on('fullscreen', (_e, v) => cb(v)),
  ready: () => ipcRenderer.send('renderer-ready'),
});
