const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("studioAPI", {
  openText: (options) => ipcRenderer.invoke("file:open-text", options),
  saveText: (options) => ipcRenderer.invoke("file:save-text", options)
});
