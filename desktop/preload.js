"use strict";
/* FileForge preload bridge by A.R.J. Exposes platform identity and one
   narrow save operation: result bytes go to the main process, which
   shows the save dialog, writes the file, and reports whether it was
   saved or cancelled. No filesystem path, shell, or Node capability
   reaches the renderer. */
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("FileForgeDesktop", Object.freeze({
  platform: "windows",
  shell: "electron",
  saveFile: (name, bytes) =>
    ipcRenderer.invoke("fileforge:save-file", { name: String(name), bytes })
}));
