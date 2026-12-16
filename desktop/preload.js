"use strict";
/* FileForge preload bridge by A.R.J. Exposes platform identity only;
   no filesystem, shell, or Node capability reaches the renderer. */
const { contextBridge } = require("electron");
contextBridge.exposeInMainWorld("FileForgeDesktop", Object.freeze({
  platform: "windows",
  shell: "electron"
}));
