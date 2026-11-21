const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('augment', {
  command: message => ipcRenderer.send('augment:command', message),
  onEvent: callback => ipcRenderer.on('augment:event', (_event, message) => callback(message)),
});
