/* Qwen round-7 regression tests by A.R.J. */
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

function sliceBetween(startMark, endMark) {
  const start = app.indexOf(startMark);
  const end = app.indexOf(endMark, start);
  assert.ok(start >= 0 && end > start, startMark);
  return app.slice(start, end);
}

/* ---- download-all: aggregate cap before materializing, honest result ---- */
function downloadAllSandbox({ native, shareImpl }) {
  const calls = { toast: [], enqueue: [], write: [], share: [], timers: [] };
  const plugins = {
    Filesystem: {
      writeFile: async (opts) => { calls.write.push(opts); return { uri: "file:///cache/" + opts.path }; },
      deleteFile: async () => {},
      rmdir: async () => {},
      readdir: async () => ({ files: [] }),
    },
    Share: { share: shareImpl || (async (opts) => { calls.share.push(opts); }) },
  };
  const sandbox = {
    Core, console, btoa, Blob,
    state: { outputs: [] },
    toast: (m) => calls.toast.push(m),
    enqueue: (title, worker) => calls.enqueue.push({ title, worker }),
    window: {
      Capacitor: { Plugins: plugins, isNativePlatform: () => native },
      setTimeout: (fn, ms) => { calls.timers.push({ fn, ms }); return calls.timers.length; },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var SHARE_DIR", "function renderQueue()"), sandbox);
  return { sandbox, calls };
}
const unreadableBlob = (size) => ({
  size,
  arrayBuffer: async () => { throw new Error("must not materialize"); },
});

test("download-all refuses over-cap aggregate before reading any result (Android)", () => {
  const { sandbox, calls } = downloadAllSandbox({ native: true });
  sandbox.state.outputs = [
    { name: "a.zip", blob: unreadableBlob(40 * 1024 * 1024) },
    { name: "b.zip", blob: unreadableBlob(40 * 1024 * 1024) },
  ];
  assert.equal(sandbox.downloadAllResults(), false);
  assert.equal(calls.enqueue.length, 0);
  assert.match(calls.toast[0], /80\.0 MB/);
  assert.match(calls.toast[0], /64\.0 MB limit for one results ZIP/);
});

test("download-all refuses over-cap aggregate before reading any result (desktop)", () => {
  const { sandbox, calls } = downloadAllSandbox({ native: false });
  sandbox.state.outputs = Array.from({ length: 4 }, (_, i) => ({
    name: "r" + i + ".bin", blob: unreadableBlob(90 * 1024 * 1024),
  }));
  assert.equal(sandbox.downloadAllResults(), false);
  assert.equal(calls.enqueue.length, 0);
  assert.match(calls.toast[0], /300 MB limit for one results ZIP/);
});

test("download-all reports a cancelled share honestly, not as downloaded", async () => {
  const { sandbox, calls } = downloadAllSandbox({
    native: true,
    shareImpl: async () => { throw new Error("Share canceled"); },
  });
  const data = new Uint8Array([1, 2, 3, 4]);
  sandbox.state.outputs = [{
    name: "a.txt",
    blob: { size: data.length, arrayBuffer: async () => data.buffer.slice(0) },
  }];
  assert.equal(sandbox.downloadAllResults(), true);
  const messages = [];
  await calls.enqueue[0].worker({
    throwIfCancelled() {},
    progress: (_fraction, message) => { if (message) messages.push(message); },
    finish: (message) => { if (message) messages.push(message); },
    signal: undefined,
  });
  assert.deepEqual(messages, ["Results ZIP save cancelled; results were kept."]);
});

/* ---- Windows Copy: clipboard permission scoped to the app page ---- */
test("desktop allows only sanitized clipboard writes from its own page", async () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.js"), "utf8");
  const handlers = {};
  let readyCallback = null;
  const electron = {
    app: {
      requestSingleInstanceLock: () => true,
      on() {},
      whenReady: () => ({ then: (fn) => { readyCallback = fn; } }),
      quit() {},
    },
    BrowserWindow: class { static getAllWindows() { return []; } },
    shell: { openExternal() {} },
    dialog: {},
    session: {
      defaultSession: {
        setPermissionRequestHandler: (fn) => { handlers.request = fn; },
        setPermissionCheckHandler: (fn) => { handlers.check = fn; },
        on() {},
      },
    },
  };
  const sandbox = {
    console, process, setTimeout, clearTimeout, URL,
    __dirname: path.join(root, "desktop"),
    module: { exports: {} },
    require: (name) => name === "electron" ? electron : require(name),
  };
  vm.createContext(sandbox);
  vm.runInContext(main, sandbox);
  // createWindow would need a real BrowserWindow; stop after handlers are set
  // by making loadFile path resolution harmless is unnecessary: handlers are
  // registered before createWindow, and BrowserWindow stub throws there.
  try { readyCallback(); } catch { /* stub window */ }
  const own = require("node:url").pathToFileURL(path.join(root, "index.html")).toString();
  const ask = (permission, url) => new Promise((resolve) =>
    handlers.request({ getURL: () => url }, permission, resolve, { requestingUrl: url }));
  assert.equal(await ask("clipboard-sanitized-write", own), true);
  assert.equal(await ask("clipboard-read", own), false);
  assert.equal(await ask("clipboard-sanitized-write", "https://example.test/"), false);
  assert.equal(await ask("media", own), false);
  assert.equal(handlers.check({ getURL: () => own }, "clipboard-sanitized-write", "file://", { requestingUrl: own }), true);
  assert.equal(handlers.check({ getURL: () => own }, "clipboard-read", "file://", { requestingUrl: own }), false);
});

/* ---- previews: scaled thumbnail, never full-resolution decode ---- */
test("makeThumbnail requests a scaled decode and keeps only the thumbnail", async () => {
  const seen = {};
  const sandbox = {
    Core, console,
    window: {
      createImageBitmap: async (file, options) => {
        seen.file = file; seen.options = options;
        return { width: 128, height: 64, close() { seen.closed = true; } };
      },
    },
    document: {
      createElement: () => {
        const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }) };
        seen.canvas = canvas;
        return canvas;
      },
    },
    canvasToBlob: async () => ({ size: 1234, type: "image/png" }),
    URL: { createObjectURL: (blob) => { seen.urlBlob = blob; return "blob:thumb"; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function makeThumbnail(", "function addFiles("), sandbox);
  const file = {
    name: "huge.jpg", size: 50 * 1024 * 1024,
    slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
  };
  assert.equal(await sandbox.makeThumbnail(file), "blob:thumb");
  assert.equal(seen.options.resizeWidth, 128);
  assert.equal(seen.urlBlob.size, 1234); // thumbnail blob, not the 50 MB original
  assert.equal(seen.closed, true);
});

test("makeThumbnail shows no preview instead of decoding a huge original", async () => {
  // PNG header declaring 10000x8000 (80 MP), no scaled-decode support.
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13);
  png.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, 10000);
  view.setUint32(20, 8000);
  let objectUrls = 0;
  const sandbox = {
    Core, console,
    window: {},
    document: { createElement: () => { throw new Error("must not decode"); } },
    canvasToBlob: async () => null,
    URL: { createObjectURL: () => { objectUrls += 1; return "blob:full"; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function makeThumbnail(", "function addFiles("), sandbox);
  const file = {
    name: "huge.png", size: png.length,
    slice: (a, b) => ({ arrayBuffer: async () => png.buffer.slice(a, b) }),
  };
  assert.equal(await sandbox.makeThumbnail(file), null);
  assert.equal(objectUrls, 0);
});

/* ---- share same-name race: delete timer must not kill the newer copy ---- */
test("two same-name shares use distinct copies; first timer deletes only its own", async () => {
  const { sandbox, calls } = downloadAllSandbox({ native: true });
  const deleted = [];
  sandbox.window.Capacitor.Plugins.Filesystem.deleteFile = async (opts) => { deleted.push(opts.path); };
  const data = new Uint8Array([9, 9, 9]);
  const blob = { size: data.length, arrayBuffer: async () => data.buffer.slice(0) };
  assert.equal(await sandbox.downloadBlob(blob, "result.zip"), "shared");
  assert.equal(await sandbox.downloadBlob(blob, "result.zip"), "shared");
  assert.equal(calls.write.length, 2);
  assert.notEqual(calls.write[0].path, calls.write[1].path);
  assert.match(calls.write[0].path, /\/result\.zip$/);
  assert.match(calls.write[1].path, /\/result\.zip$/);
  assert.equal(calls.timers.length, 2);
  calls.timers[0].fn(); // first copy's grace expires
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(deleted, [calls.write[0].path]);
  calls.timers[1].fn();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(deleted, [calls.write[0].path, calls.write[1].path]);
});

/* ---- keepSmaller: kept original keeps EXIF/GPS, and says so ---- */
function jpegWithGps() {
  const tiff = new Uint8Array(32);
  const tv = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49]); tv.setUint16(2, 42, true); tv.setUint32(4, 8, true);
  tv.setUint16(8, 1, true);                 // IFD0: one entry
  tv.setUint16(10, 0x8825, true);           // GPSInfo pointer
  tv.setUint16(12, 4, true);                // LONG
  tv.setUint32(14, 1, true);
  tv.setUint32(18, 26, true);               // -> GPS IFD at 26
  tv.setUint32(22, 0, true);                // no next IFD
  tv.setUint16(26, 0, true);                // GPS IFD: zero entries
  tv.setUint32(28, 0, true);
  const payload = new Uint8Array(6 + tiff.length);
  payload.set([0x45, 0x78, 0x69, 0x66, 0, 0]); // "Exif\0\0"
  payload.set(tiff, 6);
  const sof = new Uint8Array(19);
  sof.set([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x0a, 0x00, 0x0a, 0x03,
    1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const bytes = new Uint8Array(2 + 4 + payload.length + sof.length);
  bytes.set([0xff, 0xd8, 0xff, 0xe1,
    ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff], 0);
  bytes.set(payload, 6);
  bytes.set(sof, 6 + payload.length);
  return bytes;
}

test("keepSmaller warns that GPS metadata remains in the kept original", async () => {
  const bytes = jpegWithGps();
  assert.equal(Core.parseImageMetadata(bytes).hasGps, true); // fixture sanity
  const file = {
    name: "photo.jpg", size: bytes.length, type: "image/jpeg",
    slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
  };
  const controls = {
    "#images-format": { value: "image/jpeg" },
    "#images-resize-mode": { value: "none" },
    "#images-quality": { value: "90" },
    "#images-background": { value: "#ffffff" },
    "#images-target": { value: "0" },
    "#images-keep-smaller": { checked: true },
  };
  let worker = null;
  const sandbox = {
    Core, console,
    state: { files: { images: [{ file }] } },
    $: (sel) => controls[sel],
    toast() {},
    enqueue: (_title, fn) => { worker = fn; },
    decodeImage: async () => ({ width: 10, height: 10, close() {} }),
    canvasToBlob: async () => ({ size: bytes.length + 500, type: "image/jpeg" }),
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ fillRect() {}, drawImage() {} }),
      }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function convertImageFile(", "/* ---------- PDF"), sandbox);
  sandbox.runImages();
  const outputs = [], messages = [];
  await worker({
    throwIfCancelled() {},
    progress: (_f, m) => { if (m) messages.push(m); },
    addOutput: (name, blob, _orig, note) => outputs.push({ name, blob, note }),
  });
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].blob, file); // original kept
  assert.match(outputs[0].note, /GPS location metadata remains/);
  assert.match(messages.join(" "), /GPS location metadata remains/);
});

/* ---- CSV formula guard: leading space and Unicode whitespace ---- */
test("CSV formulas behind leading whitespace are neutralized, numbers stay numeric", () => {
  const csv = Core.stringifyCsv([[
    " =2+2", "  +2+2", "\t=cmd", "\u000B=2", "\u000C=2",
    "\u00A0=2", "\u2003=2", "\u202F=2", "\u3000=2", "\uFEFF=2",
    " -5", " +123", "-5.25",
  ]]);
  const cells = csv.replace(/^\uFEFF/, "").trimEnd().split(",");
  for (let i = 0; i < 10; i += 1)
    assert.ok(cells[i].startsWith("'"), JSON.stringify(cells[i]));
  assert.equal(cells[10], " -5");
  assert.equal(cells[11], " +123");
  assert.equal(cells[12], "-5.25");
});
