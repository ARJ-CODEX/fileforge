/* Qwen round-9 regression tests by A.R.J. */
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
const blobOf = (text) => ({
  size: text.length,
  arrayBuffer: async () => new TextEncoder().encode(text).buffer,
});

function downloadSandbox(windowExtras) {
  const timers = [];
  const sandbox = {
    Core, console, btoa,
    toast() {},
    document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    window: Object.assign({
      setTimeout: (fn, ms) => { timers.push(ms); return timers.length; },
    }, windowExtras),
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(
    sliceBetween("var SHARE_DIR", "function downloadAllResults()"), sandbox);
  return { sandbox, timers };
}

test("desktop save cancel is reported cancelled, never saved", async () => {
  let reply = { outcome: "cancelled" };
  const { sandbox } = downloadSandbox({
    FileForgeDesktop: { saveFile: async () => reply },
  });
  assert.equal(await sandbox.downloadBlob(blobOf("data"), "out.txt"), "cancelled");
  reply = { outcome: "saved" };
  assert.equal(await sandbox.downloadBlob(blobOf("data"), "out.txt"), "saved");
  reply = { outcome: "failed" };
  assert.equal(await sandbox.downloadBlob(blobOf("data"), "out.txt"), "failed");
  // No caller may mark a merely-started browser download as saved:
  // cancelling that save dialog must keep the exit warning alive.
  assert.doesNotMatch(app, /download-started"\)[^\n]*saved = true/);
  assert.match(app, /outcome === "shared" \|\| outcome === "saved"\) output\.saved = true/);
});

test("android share copy survives a slow receiver (ten-minute grace)", async () => {
  const plugins = {
    Filesystem: {
      writeFile: async () => ({ uri: "file:///cache/x" }),
      deleteFile: async () => {},
      rmdir: async () => {},
    },
    Share: { share: async () => {} },
  };
  const { sandbox, timers } = downloadSandbox({
    Capacitor: { Plugins: plugins, isNativePlatform: () => true },
  });
  sandbox.window.Capacitor = { Plugins: plugins, isNativePlatform: () => true };
  assert.equal(await sandbox.downloadBlob(blobOf("data"), "out.txt"), "shared");
  assert.deepEqual(timers, [600000]);
});

test("htmlToText survives U+0130 without leaking script content", () => {
  assert.equal(
    Core.htmlToText("İ".repeat(50) + "<script>evil()</script>TAIL"),
    "İ".repeat(50) + "TAIL\n");
  assert.equal(
    Core.htmlToText("<p>hello</p>İ<SCRIPT>evil()</SCRIPT><p>world</p>"),
    "hello\nİworld\n");
  assert.equal(Core.htmlToText("<p>İSTANBUL</p><style>.x{}</style><p>after</p>"),
    "İSTANBUL\nafter\n");
});

test("copy uses the full text result, not the truncated preview", () => {
  // The preview textarea is capped at 2 MB, but state keeps the whole
  // result and both Copy and Download read from state, never the preview.
  assert.match(app, /state\.textResult = \{\s*\n\s*text: result,/);
  assert.match(app, /navigator\.clipboard\.writeText\(state\.textResult\.text\)/);
  assert.match(app, /new Blob\(\[state\.textResult\.text\]/);
  assert.doesNotMatch(app, /writeText\(\$\("#text-result"\)\.value\)/);
});

function pngHeader(width, height) {
  // Complete chunk walk: signature + IHDR + IEND, so metadata
  // stripping sees a finished PNG rather than a truncated one.
  const png = new Uint8Array(8 + 25 + 12);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13);
  png.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width);
  view.setUint32(20, height);
  png[24] = 8; png[25] = 2; // bit depth, truecolor
  view.setUint32(33, 0);
  png.set([0x49, 0x45, 0x4e, 0x44], 37); // IEND
  return png;
}

test("one bad image does not kill the images-to-PDF batch", async () => {
  const good = pngHeader(100, 50);
  const fileOf = (bytes, name) => ({
    name, size: bytes.length,
    slice: (a, b) => ({
      arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)),
    }),
    arrayBuffer: async () => bytes.buffer.slice(0),
  });
  const bad = fileOf(new TextEncoder().encode("not an image at all"), "bad.png");
  const items = [
    { file: fileOf(good, "one.png") },
    { file: bad },
    { file: fileOf(good, "two.png") },
  ];
  let pages = 0;
  const doc = {
    embedPng: async () => ({ scale: () => ({ width: 100, height: 50 }) }),
    embedJpg: async () => ({ scale: () => ({ width: 100, height: 50 }) }),
    addPage: () => { pages += 1; return { drawImage() {} }; },
    setTitle() {}, setProducer() {},
    save: async () => new Uint8Array([37, 80, 68, 70]),
  };
  const outputs = [];
  let worker = null;
  const sandbox = {
    Core, console,
    state: { files: { pdf: items } },
    $: (sel) => ({ value: sel === "#pdf-mode" ? "images"
      : sel === "#pdf-page-size" ? "fit" : sel === "#pdf-margin" ? "0" : "" }),
    toast() {},
    enqueue: (title, fn) => { worker = fn; },
    loadPdfLib: async () => ({ PDFDocument: { create: async () => doc } }),
    pdfBlob: (bytes) => ({ size: bytes.length }),
    convertImageFile: async () => { throw new Error("must not re-encode"); },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function runPdf()", "/* ---------- text ---------- */"), sandbox);
  sandbox.runPdf();
  assert.ok(worker, "job enqueued");
  await worker({
    signal: { aborted: false },
    throwIfCancelled() {},
    progress() {},
    addOutput: (name, blob, total, note) => outputs.push({ name, note }),
  });
  assert.equal(pages, 2);
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].name, "images.pdf");
  assert.match(outputs[0].note, /Skipped 1 image\(s\): bad\.png/);
});
