/* Qwen round-10 regression tests by A.R.J. */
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
const MB = 1024 * 1024;

test("retained-output plan evicts oldest saved only, never unsaved", () => {
  const savedOld = { saved: true, blob: { size: 100 * MB } };
  const unsaved = { saved: false, blob: { size: 150 * MB } };
  const savedNew = { saved: true, blob: { size: 40 * MB } };
  const cap = Core.LIMITS.maxRetainedOutputBytes; // 300 MB
  const plan = Core.planOutputRetention([savedOld, unsaved, savedNew], 60 * MB, cap);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.evict, [savedOld]); // oldest saved goes first
  // Unsaved alone filling the cap refuses the new result instead of
  // silently dropping work the user has not downloaded yet.
  const refused = Core.planOutputRetention(
    [{ saved: false, blob: { size: 290 * MB } }], 60 * MB, cap);
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.evict, []);
  // Exactly at the cap still fits.
  assert.equal(Core.planOutputRetention(
    [{ saved: false, blob: { size: 240 * MB } }], 60 * MB, cap).ok, true);
  assert.ok(Core.LIMITS.maxRetainedOutputBytesAndroid < cap);
});

test("addOutput enforces the aggregate cap inside the job queue", async () => {
  const toasts = [];
  const oldSaved = { id: "old", name: "old.zip", saved: true, blob: { size: 250 * MB } };
  const oldJob = { outputs: [oldSaved] };
  const sandbox = {
    Core, console, AbortController,
    state: { jobs: [oldJob], outputs: [oldSaved], queueChain: Promise.resolve(), runningJob: null },
    window: {},
    toast: (m) => toasts.push(m), toggleQueue() {}, renderQueue() {},
    nextId: (() => { let n = 0; return () => "id-" + (++n); })(),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"), sandbox);
  // 250 MB saved + 100 MB new exceeds 300 MB: the saved result is
  // evicted (and removed from its job), the new one is kept.
  sandbox.enqueue("Big job", async (ctx) => {
    ctx.addOutput("new.zip", { size: 100 * MB }, 0, "");
  });
  await sandbox.state.queueChain;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sandbox.state.outputs.map((o) => o.name), ["new.zip"]);
  assert.deepEqual(oldJob.outputs, []);
  assert.match(toasts.join(" "), /oldest saved result/);
  // Now the retained result is unsaved: another 250 MB must be refused
  // honestly, keeping the unsaved result untouched.
  sandbox.enqueue("Too big", async (ctx) => {
    ctx.addOutput("huge.zip", { size: 250 * MB }, 0, "");
  });
  await sandbox.state.queueChain;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sandbox.state.outputs.map((o) => o.name), ["new.zip"]);
  const failed = sandbox.state.jobs[sandbox.state.jobs.length - 1];
  assert.equal(failed.status, "error");
  assert.match(failed.message, /results limit/);
  assert.match(failed.message, /Download or clear/);
});

test("large text conversion runs in a worker and can be cancelled", async () => {
  const els = {
    "#text-conversion": { value: "0" },
    "#text-source": { value: "a,b\n" + "1,2\n".repeat(100000) }, // ~400 KB
    "#text-infer": { checked: false },
    "#text-minify": { checked: false },
    "#text-out-delimiter": { value: "," },
    "#text-result": { value: "" },
    "#text-result-meta": { textContent: "" },
    "#text-download": { disabled: true },
    "#text-copy": { disabled: true },
    "#text-run": { textContent: "Convert" },
  };
  let syncCalls = 0;
  const workers = [];
  class FakeWorker {
    constructor(url) { this.url = url; this.terminated = false; workers.push(this); }
    postMessage(data) { this.data = data; }
    terminate() { this.terminated = true; }
  }
  const sandbox = {
    Core: { ...Core, TEXT_CONVERSIONS: [{ from: "csv", to: "json" }],
      convertText: () => { syncCalls += 1; return "sync"; } },
    console, Blob,
    URL: class extends URL { static createObjectURL() { return "blob:worker"; } },
    Worker: FakeWorker,
    window: { location: { href: "https://localhost/index.html" } },
    state: { textResult: null },
    $: (sel) => els[sel],
    toast() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function textExtension(", "/* ---------- ZIP"), sandbox);
  sandbox.runText();
  assert.equal(syncCalls, 0); // main thread never ran the conversion
  assert.equal(workers.length, 1);
  assert.equal(workers[0].data.from, "csv");
  assert.equal(els["#text-run"].textContent, "Cancel conversion");
  // Second click cancels: worker terminated, button restored, and a
  // late reply from the dead worker cannot overwrite the result.
  sandbox.runText();
  assert.equal(workers[0].terminated, true);
  assert.equal(els["#text-run"].textContent, "Convert");
  workers[0].onmessage({ data: { ok: true, result: "late" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(sandbox.state.textResult, null);
  // A fresh run completes through the worker reply.
  sandbox.runText();
  assert.equal(workers.length, 2);
  workers[1].onmessage({ data: { ok: true, result: "[{\"a\":1}]" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(sandbox.state.textResult.text, "[{\"a\":1}]");
  assert.equal(els["#text-run"].textContent, "Convert");
});

function pngHeader(width, height) {
  const png = new Uint8Array(8 + 25 + 12);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  png[24] = 8; png[25] = 2;
  png.set([0x49, 0x45, 0x4e, 0x44], 37);
  return png;
}
const imageFile = (bytes, name = "photo.png") => ({
  name, size: bytes.length,
  slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
  arrayBuffer: async () => bytes.buffer.slice(0),
});
function imageSandbox(windowExtras, decodeCalls) {
  const sandbox = {
    Core, console,
    window: Object.assign({
      createImageBitmap: async (file, options) => {
        decodeCalls.push(options);
        const w = options.resizeWidth || 8000;
        return { width: w, height: Math.round(w * 0.625), close() {} };
      },
      setTimeout,
    }, windowExtras),
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ drawImage() {}, fillRect() {} }),
        toBlob: (cb, type) => cb({ size: 1234, type }),
      }),
    },
    Image: class { async decode() { throw new Error("must not fall back"); } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function decodeImage(", "function runImages()"), sandbox);
  return sandbox;
}

test("downscale decodes scaled via resizeWidth, not full resolution", async () => {
  const decodeCalls = [];
  const sandbox = imageSandbox({}, decodeCalls);
  const result = await sandbox.convertImageFile(
    imageFile(pngHeader(8000, 5000)), // 40 MP source
    { format: "image/jpeg", quality: 0.9, background: "#000",
      resize: { maxDimension: 1000 }, targetBytes: 0 });
  assert.equal(decodeCalls.length, 1);
  assert.equal(decodeCalls[0].resizeWidth, 1000);
  assert.equal(result.width, 1000);
  assert.equal(result.height, 625);
});

test("android refuses a huge full-size decode but allows scaled", async () => {
  const decodeCalls = [];
  const sandbox = imageSandbox(
    { Capacitor: { isNativePlatform: () => true } }, decodeCalls);
  // 10000x6000 = 60 MP: over the Android decode cap at full size.
  await assert.rejects(
    sandbox.convertImageFile(imageFile(pngHeader(10000, 6000)),
      { format: "image/jpeg", quality: 0.9, background: "#000",
        resize: {}, targetBytes: 0 }),
    /not safe on Android/);
  assert.equal(decodeCalls.length, 0); // refused before any decode
  const scaled = await sandbox.convertImageFile(
    imageFile(pngHeader(10000, 6000)),
    { format: "image/jpeg", quality: 0.9, background: "#000",
      resize: { maxDimension: 2000 }, targetBytes: 0 });
  assert.equal(decodeCalls[0].resizeWidth, 2000);
  assert.equal(scaled.width, 2000);
});
