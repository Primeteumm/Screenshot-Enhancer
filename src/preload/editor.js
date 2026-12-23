const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('editor', {
  lang: ipcRenderer.sendSync('i18n:lang'),
  load: () => ipcRenderer.invoke('editor:load'),
  // Kaydedilmemis degisiklik varken kapatma onay ister.
  setDirty: dirty => ipcRenderer.send('editor:dirty', dirty),
  done: bytes => ipcRenderer.send('editor:done', bytes),
  close: () => ipcRenderer.send('editor:close')
})
