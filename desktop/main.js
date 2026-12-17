"use strict";
/* FileForge Windows desktop shell by A.R.J.
   Secure Electron configuration: sandboxed renderer, context isolation,
   no Node access, no remote content, least-privilege preload bridge. */
const { app, BrowserWindow, shell, session, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

let mainWindow = null;
let quitting = false;
const childProcesses = new Set();
const timers = new Set();

function trackChildProcess(child) {
  if (!child || typeof child.kill !== "function") return child;
  childProcesses.add(child);
  child.once("exit", () => childProcesses.delete(child));
  child.once("error", () => childProcesses.delete(child));
  return child;
}
function stopChildProcesses() {
  for (const timer of [...timers]) { clearTimeout(timer); timers.delete(timer); }
  for (const child of [...childProcesses]) {
    try { if (!child.killed) child.kill("SIGTERM"); } catch { /* already exited */ }
  }
  const timer = setTimeout(() => {
    for (const child of [...childProcesses]) {
      try { if (!child.killed) child.kill("SIGKILL"); } catch { /* already exited */ }
    }
    childProcesses.clear();
  }, 1500);
  timer.unref();
}
function appRoot() {
  // Packaged: shared app files sit beside main.js inside the asar.
  // Development: they sit in the parent folder.
  const candidates = [__dirname, path.join(__dirname, "..")];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return __dirname;
}
function isAllowedNavigation(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return false;
    const indexUrl = pathToFileURL(path.join(appRoot(), "index.html")).toString();
    return url === indexUrl || url.startsWith(`${indexUrl}#`);
  } catch { return false; }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    show: false,
    backgroundColor: "#0b0b0f",
    autoHideMenuBar: true,
    title: "FileForge",
    icon: path.join(appRoot(), "icon-512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.on("closed", () => { mainWindow = null; });

  /* Back law (2026-12-17): closing the window asks Stay/Exit in-app first,
     with a warning when unsaved work or a running operation would be lost. */
  {
    const w = mainWindow;
    let allowClose = false, exitPromptOpen = false;
    w.on("close", (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (exitPromptOpen) return;
      exitPromptOpen = true;
      w.webContents.executeJavaScript(
        "window.__arjRequestExit ? window.__arjRequestExit() : true")
        .then((ok) => {
          exitPromptOpen = false;
          if (ok) { allowClose = true; if (!w.isDestroyed()) w.close(); }
        })
        .catch(() => {
          exitPromptOpen = false; allowClose = true;
          if (!w.isDestroyed()) w.close();
        });
    });
    w.webContents.on("will-prevent-unload", (event) => {
      if (allowClose) event.preventDefault();
    });
  }

  mainWindow.loadFile(path.join(appRoot(), "index.html"));
}
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    // FileForge needs no device permissions at all.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.on("will-download", (_event, item) => {
      // Let the user choose where every result is saved.
      item.setSaveDialogOptions({
        title: "Save FileForge result",
        defaultPath: item.getFilename()
      });
    });
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
let quitCleanupDone = false;
app.on("before-quit", (event) => {
  quitting = true;
  if (quitCleanupDone || childProcesses.size === 0) { stopChildProcesses(); return; }
  event.preventDefault();
  stopChildProcesses();
  const timer = setTimeout(() => { quitCleanupDone = true; app.quit(); }, 1600);
  timer.unref();
});
app.on("window-all-closed", () => {
  stopChildProcesses();
  if (process.platform !== "darwin" || quitting) app.quit();
});
process.on("SIGTERM", () => { stopChildProcesses(); app.quit(); });
process.on("SIGINT", () => { stopChildProcesses(); app.quit(); });
module.exports = { isAllowedNavigation, trackChildProcess, stopChildProcesses };
