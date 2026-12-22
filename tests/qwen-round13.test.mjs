/* Qwen round-13 regression tests by A.R.J. */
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

/* ---------- 1: a job's final message must survive completion ---------- */

function queueSandbox() {
  let id = 0;
  const sandbox = {
    Core, console, AbortController,
    state: { jobs: [], outputs: [], queueChain: Promise.resolve(), runningJob: null },
    toast() {}, toggleQueue() {}, renderQueue() {},
    nextId: () => "id" + (++id),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"), sandbox);
  return sandbox;
}

test("enqueue keeps the honest final message instead of done/0-results", async () => {
  // The results-ZIP worker explicitly finishes with a refused/cancelled
  // save and adds no output. Completion used to overwrite that with
  // "0 result(s) ready.", so the job looked done and the unsaved
  // results could be cleared away. Drive the real enqueue path.
  const sandbox = queueSandbox();
  const job = sandbox.enqueue("Pack 2 result(s) into a ZIP", async (ctx) => {
    ctx.progress(0.5, "Packing entries");
    ctx.finish("Results ZIP was not saved; results were kept.");
  });
  await sandbox.state.queueChain;
  assert.equal(job.status, "done");
  assert.equal(job.message, "Results ZIP was not saved; results were kept.");
});

test("enqueue keeps extraction/inspection summaries and defaults otherwise", async () => {
  const sandbox = queueSandbox();
  const summary = sandbox.enqueue("Inspect and extract a.zip", async (ctx) => {
    ctx.progress(0.5, "Extracting a.txt");
    ctx.finish("3 file(s) extracted and CRC-verified.");
  }, "zip");
  const plain = sandbox.enqueue("Hash 1 file(s)", async (ctx) => {
    ctx.progress(0.5, "Hashing a.bin");
    ctx.progress(1);
  }, "hash");
  await sandbox.state.queueChain;
  assert.equal(summary.message, "3 file(s) extracted and CRC-verified.");
  // No final message: the interim progress text must not linger.
  assert.equal(plain.message, "0 result(s) ready.");
});

/* ---------- 2: Worker constructor failure reaches the sync fallback ---------- */

function textSandbox(source) {
  const elements = {
    "#text-run": { textContent: "Convert" },
    "#text-conversion": { value: "0" }, // CSV to JSON
    "#text-source": { value: source },
    "#text-infer": { checked: false },
    "#text-minify": { checked: false },
    "#text-out-delimiter": { value: "," },
    "#text-result": { value: "" },
    "#text-result-meta": { textContent: "" },
    "#text-download": { disabled: true },
    "#text-copy": { disabled: true },
  };
  const toasts = [];
  const sandbox = {
    Core, console, Blob, URL,
    state: { textResult: null },
    $: (selector) => elements[selector],
    toast: (message) => toasts.push(message),
    textExtension: () => "json",
    window: { location: { href: "https://example.invalid/" } },
    // CSP/origin-restricted WebViews throw here, not via onerror.
    Worker: class {
      constructor() {
        const error = new Error("Failed to construct 'Worker': blocked by CSP");
        error.name = "SecurityError";
        throw error;
      }
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var textWorker = null;", "/* ---------- ZIP"), sandbox);
  return { sandbox, elements, toasts };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("modest input falls back synchronously when the Worker constructor throws", async () => {
  // 280 KB: over the 256 KB worker threshold, under the 2 MB fallback cap.
  const { sandbox, elements, toasts } = textSandbox("a,b\n" + "1,2\n".repeat(70000));
  sandbox.runText();
  await tick(); await tick();
  assert.ok(sandbox.state.textResult, "fallback produced a result");
  assert.match(elements["#text-result"].value, /"a": "1"/);
  assert.ok(toasts.includes("Conversion complete."));
});

test("oversized input still refuses honestly when no worker can start", async () => {
  const { sandbox, elements, toasts } = textSandbox("a,b\n" + "1,2\n".repeat(600000));
  sandbox.runText();
  await tick(); await tick();
  assert.equal(sandbox.state.textResult, null);
  assert.equal(elements["#text-result"].value, "");
  assert.ok(toasts.some((m) => /background converter could not start/.test(m)), toasts.join(" | "));
});

/* ---------- 4: Android gate covers the output canvas, not only decode ---------- */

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
const imageFile = (bytes, name) => ({
  name, size: bytes.length,
  slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
  arrayBuffer: async () => bytes.buffer.slice(0),
});
function imageSandbox(srcW, srcH, counters, native) {
  const sandbox = {
    Core, console,
    window: {
      Capacitor: native ? { isNativePlatform: () => true } : undefined,
      createImageBitmap: async (file, options) => {
        counters.scaled.push(options);
        const w = options.resizeWidth || srcW;
        return { width: w, height: Math.round(w * srcH / srcW), close() {} };
      },
      setTimeout,
    },
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ drawImage() {}, fillRect() {} }),
        toBlob: (cb, type) => cb({ size: 1234, type }),
      }),
    },
    Image: class {
      async decode() {
        counters.img += 1;
        this.naturalWidth = srcW;
        this.naturalHeight = srcH;
      }
    },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function decodeImage(", "function runImages()"), sandbox);
  return sandbox;
}
const convertOpts = (resize) => ({
  format: "image/jpeg", quality: 0.9, background: "#000", resize, targetBytes: 0,
});

test("Android refuses a 400% upscale whose output canvas exceeds the gate", async () => {
  // 8000x5000 = 40 MP passes the decode gate, but scale 400% plans an
  // 80 MP output canvas (~320 MB RGBA). Refused before any decode.
  const counters = { scaled: [], img: 0 };
  const sandbox = imageSandbox(8000, 5000, counters, true);
  await assert.rejects(
    sandbox.convertImageFile(imageFile(pngHeader(8000, 5000), "photo.png"),
      convertOpts({ scalePercent: 400 })),
    /megapixel output limit that is safe on Android/);
  assert.equal(counters.scaled.length, 0); // refused before decoding
  assert.equal(counters.img, 0);
});

test("Android refuses a large exact size over the output gate", async () => {
  const counters = { scaled: [], img: 0 };
  const sandbox = imageSandbox(8000, 5000, counters, true);
  await assert.rejects(
    sandbox.convertImageFile(imageFile(pngHeader(8000, 5000), "photo.png"),
      convertOpts({ exactWidth: 10000, exactHeight: 6000, keepAspect: false })),
    /megapixel output limit that is safe on Android/);
  assert.equal(counters.scaled.length, 0);
});

test("Android still converts at and under the output gate", async () => {
  const counters = { scaled: [], img: 0 };
  const sandbox = imageSandbox(8000, 5000, counters, true);
  const same = await sandbox.convertImageFile(
    imageFile(pngHeader(8000, 5000), "photo.png"), convertOpts({ scalePercent: 100 }));
  assert.equal(same.width, 8000);
  assert.equal(same.height, 5000); // 40 MP, under the 50 MP gate
  const smaller = await sandbox.convertImageFile(
    imageFile(pngHeader(8000, 5000), "photo.png"), convertOpts({ scalePercent: 50 }));
  assert.equal(smaller.width, 4000);
  assert.equal(smaller.height, 2500);
});

test("desktop keeps the larger 80-megapixel output allowance", async () => {
  const counters = { scaled: [], img: 0 };
  const sandbox = imageSandbox(8000, 5000, counters, false);
  const result = await sandbox.convertImageFile(
    imageFile(pngHeader(8000, 5000), "photo.png"), convertOpts({ scalePercent: 400 }));
  assert.ok(result.width * result.height > Core.LIMITS.maxAndroidDecodePixels);
  assert.ok(result.width * result.height <= Core.LIMITS.maxImagePixels);
});
