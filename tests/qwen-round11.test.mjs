/* Qwen round-11 regression tests by A.R.J. */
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

/* ---------- image scale percent must apply exactly once ---------- */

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
/* Minimal JPEG: SOI, APP1 Exif with one Orientation entry, SOF0, EOI. */
function jpegHeader(width, height, orientation) {
  const tiff = new Uint8Array(8 + 2 + 12 + 4);
  const tv = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49]); // little-endian
  tv.setUint16(2, 42, true);
  tv.setUint32(4, 8, true); // IFD0 right after the header
  tv.setUint16(8, 1, true); // one entry
  tv.setUint16(10, 0x0112, true); // Orientation
  tv.setUint16(12, 3, true); // SHORT
  tv.setUint32(14, 1, true); // count
  tv.setUint16(18, orientation, true);
  const app1Payload = 6 + tiff.length; // "Exif\0\0" + TIFF
  const bytes = new Uint8Array(2 + 4 + app1Payload + 2 + 17 + 2);
  let o = 0;
  bytes.set([0xff, 0xd8], o); o += 2; // SOI
  bytes.set([0xff, 0xe1], o); o += 2; // APP1
  bytes[o] = (app1Payload + 2) >> 8; bytes[o + 1] = (app1Payload + 2) & 0xff; o += 2;
  bytes.set([0x45, 0x78, 0x69, 0x66, 0, 0], o); o += 6; // Exif\0\0
  bytes.set(tiff, o); o += tiff.length;
  bytes.set([0xff, 0xc0], o); o += 2; // SOF0
  bytes[o] = 0; bytes[o + 1] = 17; o += 2; // segment length
  bytes[o] = 8; o += 1; // precision
  bytes[o] = height >> 8; bytes[o + 1] = height & 0xff; o += 2;
  bytes[o] = width >> 8; bytes[o + 1] = width & 0xff; o += 2;
  bytes[o] = 3; o += 9; // 3 components, 9 bytes
  bytes.set([0xff, 0xd9], o); // EOI
  return bytes;
}
const imageFile = (bytes, name) => ({
  name, size: bytes.length,
  slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
  arrayBuffer: async () => bytes.buffer.slice(0),
});
/* Fake decoder honouring imageOrientation:"from-image" and resizeWidth
   the way createImageBitmap does: oriented size, aspect preserved. */
function imageSandbox(orientedW, orientedH, decodeCalls) {
  const sandbox = {
    Core, console,
    window: {
      createImageBitmap: async (file, options) => {
        decodeCalls.push(options);
        const w = options.resizeWidth || orientedW;
        return { width: w, height: Math.round(w * orientedH / orientedW), close() {} };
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
    Image: class { async decode() { throw new Error("must not fall back"); } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function decodeImage(", "function runImages()"), sandbox);
  return sandbox;
}
const convertOpts = (resize) => ({
  format: "image/jpeg", quality: 0.9, background: "#000", resize, targetBytes: 0,
});

test("scale percent applies once, not twice via the scaled decode", async () => {
  for (const [percent, wantW, wantH] of [[50, 4000, 2500], [25, 2000, 1250]]) {
    const decodeCalls = [];
    const sandbox = imageSandbox(8000, 5000, decodeCalls);
    const result = await sandbox.convertImageFile(
      imageFile(pngHeader(8000, 5000), "photo.png"),
      convertOpts({ scalePercent: percent }));
    assert.equal(decodeCalls[0].resizeWidth, wantW); // scaled decode
    // Regression: recomputing from the scaled bitmap gave 25% for a
    // 50% request (2000x1250) and 6.25% for 25%.
    assert.equal(result.width, wantW, percent + "% width");
    assert.equal(result.height, wantH, percent + "% height");
  }
});

test("scale over 100% upscales from the full decode exactly once", async () => {
  const decodeCalls = [];
  const sandbox = imageSandbox(1000, 625, decodeCalls);
  const result = await sandbox.convertImageFile(
    imageFile(pngHeader(1000, 625), "small.png"),
    convertOpts({ scalePercent: 200 }));
  assert.equal(decodeCalls[0].resizeWidth, undefined); // no scaled decode
  assert.equal(result.width, 2000);
  assert.equal(result.height, 1250);
});

test("scale percent plans from oriented dimensions (EXIF orientation 6)", async () => {
  // Stored 4000x3000 with orientation 6 displays as 3000x4000, so 50%
  // must produce 1500x2000 — not a double-shrunk, wrong-aspect result.
  const bytes = jpegHeader(4000, 3000, 6);
  assert.deepEqual(Core.parseImageDimensions(bytes), { width: 4000, height: 3000 });
  assert.equal(Core.parseImageMetadata(bytes).fields.Orientation, "6");
  const decodeCalls = [];
  const sandbox = imageSandbox(3000, 4000, decodeCalls);
  const result = await sandbox.convertImageFile(
    imageFile(bytes, "sideways.jpg"), convertOpts({ scalePercent: 50 }));
  assert.equal(decodeCalls[0].resizeWidth, 1500);
  assert.equal(result.width, 1500);
  assert.equal(result.height, 2000);
});

/* ---------- text load / clear versus the background worker ---------- */

function textSandbox() {
  const els = {
    "#text-conversion": { value: "0" },
    "#text-source": { value: "" },
    "#text-infer": { checked: false },
    "#text-minify": { checked: false },
    "#text-out-delimiter": { value: "," },
    "#text-result": { value: "" },
    "#text-result-meta": { textContent: "" },
    "#text-download": { disabled: true },
    "#text-copy": { disabled: true },
    "#text-run": { textContent: "Convert" },
  };
  const workers = [];
  class FakeWorker {
    constructor(url) { this.url = url; this.terminated = false; workers.push(this); }
    postMessage(data) { this.data = data; }
    terminate() { this.terminated = true; }
  }
  const sandbox = {
    Core: { ...Core, TEXT_CONVERSIONS: [{ from: "csv", to: "json" }] },
    console, Blob, TextDecoder, TextEncoder,
    URL: class extends URL { static createObjectURL() { return "blob:worker"; } },
    Worker: FakeWorker,
    window: { location: { href: "https://localhost/index.html" } },
    state: { textResult: null, settings: { confirmClear: true } },
    $: (sel) => els[sel],
    toast() {},
    confirmAnswer: false,
    confirmMessages: [],
  };
  sandbox.confirmModal = async (message) => {
    sandbox.confirmMessages.push(message);
    return sandbox.confirmAnswer;
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function textExtension(", "/* ---------- ZIP"), sandbox);
  vm.runInContext(sliceBetween("async function clearText(", "/* ---------- wiring"), sandbox);
  return { sandbox, els, workers };
}
const tick = () => new Promise((r) => setImmediate(r));
function startWorkerConversion(sandbox, els) {
  els["#text-source"].value = "a,b\n" + "1,2\n".repeat(100000); // ~400 KB
  sandbox.runText();
  assert.equal(els["#text-run"].textContent, "Cancel conversion");
}
const textFile = (text, name = "new.csv") => {
  const bytes = new TextEncoder().encode(text);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(0) };
};

test("loading a text file confirms overwrite and cancels the worker", async () => {
  const { sandbox, els, workers } = textSandbox();
  startWorkerConversion(sandbox, els);
  els["#text-result"].value = "old result";
  sandbox.state.textResult = { text: "old result" };

  // Declining keeps the input, the result, and the running conversion.
  sandbox.confirmAnswer = false;
  assert.equal(await sandbox.loadTextFile(textFile("x,y\n3,4\n")), false);
  assert.match(sandbox.confirmMessages[0], /replace the current text/);
  assert.match(els["#text-source"].value, /^a,b/);
  assert.equal(workers[0].terminated, false);
  workers[0].onmessage({ data: { ok: true, result: "worker result" } });
  await tick();
  assert.equal(sandbox.state.textResult.text, "worker result"); // landed normally

  // Accepting replaces the input, clears the stale result, cancels the
  // worker, and its late reply cannot overwrite the new state.
  startWorkerConversion(sandbox, els);
  sandbox.confirmAnswer = true;
  assert.equal(await sandbox.loadTextFile(textFile("x,y\n3,4\n")), true);
  assert.equal(els["#text-source"].value, "x,y\n3,4\n");
  assert.equal(els["#text-result"].value, "");
  assert.equal(sandbox.state.textResult, null);
  assert.equal(workers[1].terminated, true);
  assert.equal(els["#text-run"].textContent, "Convert");
  workers[1].onmessage({ data: { ok: true, result: "stale" } });
  await tick();
  assert.equal(sandbox.state.textResult, null);
  assert.equal(els["#text-result"].value, "");
});

test("Clear cancels the worker only after confirmation", async () => {
  const { sandbox, els, workers } = textSandbox();
  startWorkerConversion(sandbox, els);

  // Declining Clear leaves the conversion running and its result lands.
  sandbox.confirmAnswer = false;
  assert.equal(await sandbox.clearText(), false);
  assert.equal(workers[0].terminated, false);
  assert.match(els["#text-source"].value, /^a,b/);
  workers[0].onmessage({ data: { ok: true, result: "kept" } });
  await tick();
  assert.equal(sandbox.state.textResult.text, "kept");

  // Accepting Clear terminates the worker; a late reply must not
  // repopulate the cleared fields.
  startWorkerConversion(sandbox, els);
  sandbox.confirmAnswer = true;
  assert.equal(await sandbox.clearText(), true);
  assert.equal(workers[1].terminated, true);
  assert.equal(els["#text-source"].value, "");
  assert.equal(els["#text-result"].value, "");
  assert.equal(sandbox.state.textResult, null);
  assert.equal(els["#text-run"].textContent, "Convert");
  workers[1].onmessage({ data: { ok: true, result: "stale" } });
  await tick();
  assert.equal(sandbox.state.textResult, null);
  assert.equal(els["#text-result"].value, "");
});
