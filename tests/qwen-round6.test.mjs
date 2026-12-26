/* Qwen round-6 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const css = fs.readFileSync(path.join(root, "style.css"), "utf8");

function sliceBetween(startMark, endMark) {
  const start = app.indexOf(startMark);
  const end = app.indexOf(endMark, start);
  assert.ok(start >= 0 && end > start, startMark);
  return app.slice(start, end);
}

/* ---- M1/M2: Android share copy lifecycle + memory cap ---- */
function shareSandbox(shareImpl) {
  const calls = { write: [], share: [], del: [], toast: [], timers: [] };
  const plugins = {
    Filesystem: {
      writeFile: async (opts) => { calls.write.push(opts); return { uri: "file:///cache/" + opts.path }; },
      deleteFile: async (opts) => { calls.del.push(opts); },
      readdir: async () => ({ files: [{ name: "old1.zip" }, { name: "old2.pdf" }] }),
    },
    Share: { share: shareImpl || (async (opts) => { calls.share.push(opts); }) },
  };
  const sandbox = {
    Core, console, btoa,
    toast: (m) => calls.toast.push(m),
    window: {
      Capacitor: { Plugins: plugins, isNativePlatform: () => true },
      setTimeout: (fn, ms) => { calls.timers.push({ fn, ms }); return calls.timers.length; },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var SHARE_DIR", "function renderQueue()"), sandbox);
  return { sandbox, calls };
}
const blobOf = (bytes) => ({ size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });

test("M2: share copy is written to own CACHE subfolder and deleted after grace", async () => {
  const { sandbox, calls } = shareSandbox();
  const data = new Uint8Array(100000).map((_, i) => (i * 37) % 256);
  await sandbox.downloadBlob(blobOf(data), "result.zip");
  assert.equal(calls.write.length, 1);
  assert.match(calls.write[0].path, /^fileforge-share\/[^/]+\/result\.zip$/);
  assert.equal(calls.write[0].directory, "CACHE");
  assert.equal(calls.write[0].recursive, true);
  // Chunked base64 is byte-exact (no full binary-string copy needed).
  assert.deepEqual(Buffer.from(calls.write[0].data, "base64"), Buffer.from(data));
  assert.equal(calls.share[0].files[0], "file:///cache/" + calls.write[0].path);
  // Not deleted immediately (lazy receiver), deleted when grace timer fires.
  assert.equal(calls.del.length, 0);
  assert.equal(calls.timers.length, 1);
  assert.equal(calls.timers[0].ms, 600000);
  calls.timers[0].fn();
  await Promise.resolve();
  assert.equal(JSON.stringify(calls.del), JSON.stringify([{ path: calls.write[0].path, directory: "CACHE" }]));
  assert.deepEqual(calls.toast, []);
});

test("M2: cancel deletes the share copy immediately, without an error toast", async () => {
  const { sandbox, calls } = shareSandbox(async () => { throw new Error("Share canceled"); });
  await sandbox.downloadBlob(blobOf(new Uint8Array([1, 2, 3])), "a.txt");
  await Promise.resolve();
  assert.match(calls.del[0].path, /^fileforge-share\/[^/]+\/a\.txt$/);
  assert.deepEqual(calls.toast, []);
});

test("M2: startup cleanup removes leftover share copies from a killed app", async () => {
  const { sandbox, calls } = shareSandbox();
  sandbox.cleanupShareCopies();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.del.map((d) => d.path).sort(),
    ["fileforge-share/old1.zip", "fileforge-share/old2.pdf"]);
});

test("M1: oversized result is refused with a clear message, nothing written", async () => {
  const { sandbox, calls } = shareSandbox();
  await sandbox.downloadBlob({ size: 65 * 1024 * 1024, arrayBuffer: async () => { throw new Error("must not read"); } }, "big.zip");
  assert.equal(calls.write.length, 0);
  assert.equal(calls.toast.length, 1);
  assert.match(calls.toast[0], /65\.0 MB/);
  assert.match(calls.toast[0], /64\.0 MB Android save limit/);
});

/* ---- L: service worker must not wipe other same-origin caches ---- */
test("SW activate deletes only old fileforge-* caches", async () => {
  const deleted = [];
  const handlers = {};
  const sandbox = {
    console, URL,
    self: {
      location: { origin: "https://example.test" },
      addEventListener: (type, fn) => { handlers[type] = fn; },
      skipWaiting: async () => {}, clients: { claim: async () => {} },
    },
    caches: {
      keys: async () => ["fileforge-shell-v7", "fileforge-shell-v8", "fileforge-shell-v9", "fileforge-shell-v10", "other-app-v1", "workbox-precache"],
      delete: async (key) => { deleted.push(key); return true; },
      open: async () => ({ addAll: async () => {}, add: async () => {} }),
      match: async () => undefined,
    },
    fetch: async () => ({ ok: false }),
  };
  vm.createContext(sandbox);
  vm.runInContext(sw, sandbox);
  let waited;
  handlers.activate({ waitUntil: (p) => { waited = p; } });
  await waited;
  assert.deepEqual(deleted, ["fileforge-shell-v7", "fileforge-shell-v8", "fileforge-shell-v9", "fileforge-shell-v10"]);
});

/* ---- exit dialog: classes, not cssText (style-src 'self') ---- */
test("exit dialog uses CSS classes and Stay resolves false", async () => {
  assert.equal(app.includes("cssText"), false);
  for (const cls of ["arj-exit-backdrop", "arj-exit-panel", "arj-exit-title", "arj-exit-body", "arj-exit-row", "arj-exit-btn", "arj-exit-btn-primary"])
    assert.ok(css.includes("." + cls), cls);
  class El {
    constructor() { this.children = []; this.listeners = {}; this.className = ""; }
    setAttribute() {}
    appendChild(c) { this.children.push(c); return c; }
    addEventListener(t, fn) { this.listeners[t] = fn; }
    focus() {}
    remove() {}
  }
  const sandbox = {
    console,
    state: { jobs: [], view: "home" },
    $: () => ({ hidden: true }),
    closeModal() {}, toggleQueue() {}, goBack() {},
    document: {
      activeElement: null,
      createElement: () => new El(),
      querySelector: () => null,
      contains: () => false,
      body: new El(),
    },
    history: { back() {} },
    window: {},
  };
  vm.createContext(sandbox);
  const start = app.indexOf("/* ---- Back law");
  const code = app.slice(start).replace(/\}\)\(\);\s*$/, "");
  vm.runInContext(code, sandbox);
  const pending = sandbox.window.__arjRequestExit();
  const backdrop = sandbox.document.body.children[0];
  assert.equal(backdrop.className, "arj-exit-backdrop");
  const panel = backdrop.children[0];
  assert.match(panel.className, /arj-exit-panel/);
  const row = panel.children[2];
  assert.equal(row.children[0].className, "arj-exit-btn");
  assert.equal(row.children[1].className, "arj-exit-btn arj-exit-btn-primary");
  row.children[0].listeners.click(); // Stay
  assert.equal(await pending, false);
});

/* ---- extra files in single-file operations are announced, not silent ---- */
test("text drop of multiple files warns that extras are ignored", () => {
  const toasts = [], loaded = [];
  const sandbox = {
    Core, console, URL,
    state: { files: {} }, nextId: () => 1, renderFileList() {},
    toast: (m) => toasts.push(m),
    loadTextFile: (f) => loaded.push(f.name),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function addFiles(", "function removeFile("), sandbox);
  sandbox.addFiles("text", [{ name: "a.csv" }, { name: "b.csv" }, { name: "c.csv" }]);
  assert.deepEqual(loaded, ["a.csv"]);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /2 extra file\(s\) were ignored/);
});

test("single-PDF mode and ZIP extract warn about ignored extra files", () => {
  const toasts = [], jobs = [];
  const values = { "#pdf-mode": "info", "#pdf-pages": "", "#zip-mode": "extract", "#zip-name": "x", "#zip-compress": false };
  const sandbox = {
    Core, console,
    $: (sel) => ({ value: values[sel], checked: values[sel] }),
    state: { files: {
      pdf: [{ file: { name: "one.pdf", size: 10 } }, { file: { name: "two.pdf", size: 10 } }],
      zip: [{ file: { name: "one.zip", size: 10 } }, { file: { name: "two.zip", size: 10 } }],
    } },
    toast: (m) => toasts.push(m),
    enqueue: (title) => jobs.push(title),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function runPdf()", "function textExtension("), sandbox);
  vm.runInContext(sliceBetween("function runZip()", "function runHash()"), sandbox);
  sandbox.runPdf();
  sandbox.runZip();
  assert.equal(jobs.length, 2);
  assert.match(toasts[0], /only one\.pdf will be processed; 1 extra file\(s\) are ignored/);
  assert.match(toasts[1], /only one\.zip will be opened; 1 extra file\(s\) are ignored/);
  // Merge mode uses every file: no ignore warning.
  toasts.length = 0; values["#pdf-mode"] = "merge";
  sandbox.runPdf();
  assert.deepEqual(toasts, []);
});
