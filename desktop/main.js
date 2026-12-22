"use strict";
/* FileForge Windows desktop shell by A.R.J.
   Secure Electron configuration: sandboxed renderer, context isolation,
   no Node access, no remote content, least-privilege preload bridge. */
const { app, BrowserWindow, shell, session, dialog, ipcMain } = require("electron");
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
/* The Copy button uses navigator.clipboard.writeText, which Chromium
   gates behind the clipboard-sanitized-write permission. Denying every
   permission silently broke Copy on Windows. Allow only sanitized
   clipboard writes requested by the app's own bundled page; clipboard
   reads and every other permission stay denied. */
function isPermissionAllowed(permission, requestingUrl) {
  return permission === "clipboard-sanitized-write" &&
    typeof requestingUrl === "string" && isAllowedNavigation(requestingUrl);
}
/* Save bridge: the renderer hands over result bytes, the main process
   shows the save dialog and writes the file, and only then reports
   "saved". A cancelled dialog reports "cancelled", so the page never
   marks a result saved (and never silences its exit warning) for a
   file that was not written. Only the app's own bundled page may call
   it, the name is reduced to a plain basename, and bytes must arrive
   as a typed array. */
async function handleSaveFile(event, payload) {
  const senderUrl = event && event.senderFrame && event.senderFrame.url;
  if (!isAllowedNavigation(senderUrl || "")) return { outcome: "failed" };
  const rawName = payload && typeof payload.name === "string" ? payload.name : "";
  const name = path.basename(rawName.replace(/[\\/]+/g, "/")).trim();
  const bytes = payload && payload.bytes;
  if (!name || name === "." || name === ".." ||
      !(bytes instanceof Uint8Array)) return { outcome: "failed" };
  const choice = await dialog.showSaveDialog(mainWindow, {
    title: "Save FileForge result",
    defaultPath: name
  });
  if (choice.canceled || !choice.filePath) return { outcome: "cancelled" };
  try {
    await fs.promises.writeFile(choice.filePath, Buffer.from(bytes));
    return { outcome: "saved" };
  } catch { return { outcome: "failed" }; }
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
    // No device permissions; only sanitized clipboard writes from the
    // app's own page (the Copy button) are allowed.
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      const url = (details && details.requestingUrl) ||
        (contents && typeof contents.getURL === "function" ? contents.getURL() : "");
      callback(isPermissionAllowed(permission, url));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
      const url = (details && details.requestingUrl) ||
        (contents && typeof contents.getURL === "function" ? contents.getURL() : "");
      return isPermissionAllowed(permission, url);
    });
    ipcMain.handle("fileforge:save-file", handleSaveFile);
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
module.exports = { isAllowedNavigation, isPermissionAllowed, trackChildProcess, stopChildProcesses, handleSaveFile };
