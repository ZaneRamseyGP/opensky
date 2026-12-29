const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("live", {
  control: (action, text = "") =>
    ipcRenderer.send("live:control", action, text),
  listen: (fn) => ipcRenderer.on("live:update", (_, state) => fn(state)),
});
