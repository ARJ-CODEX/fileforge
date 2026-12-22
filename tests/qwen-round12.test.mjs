/* Qwen round-12 regression tests by A.R.J. */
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

/* ---------- M1: Android decode gate must not fall back to full size ---------- */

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
/* Native (Android) sandbox where the scaled decoder rejects and the
   Image element would happily decode at full size if reached. */
function nativeSandbox(srcW, srcH, counters, scaledWorks) {
  const sandbox = {
    Core, console,
    window: {
      Capacitor: { isNativePlatform: () => true },
      createImageBitmap: async (file, options) => {
        counters.scaled.push(options);
        if (!scaledWorks) throw new Error("scaled decode unsupported");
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

test("over-gate Android image never falls back to a full-size decode", async () => {
  // 10000x7000 = 70 MP: over the 50 MP Android gate, but the planned
  // 1000px output passes it. If the scaled decode rejects, the old code
  // fell through to <img> and allocated the full 70 MP bitmap anyway.
  const counters = { scaled: [], img: 0 };
  const sandbox = nativeSandbox(10000, 7000, counters, false);
  await assert.rejects(
    sandbox.convertImageFile(
      imageFile(pngHeader(10000, 7000), "huge.png"),
      convertOpts({ maxDimension: 1000 })),
    /could not be decoded scaled/);
  assert.equal(counters.scaled[0].resizeWidth, 1000); // scaled was tried
  assert.equal(counters.img, 0); // full-size fallback never reached
});

test("over-gate Android image still converts when scaled decode works", async () => {
  const counters = { scaled: [], img: 0 };
  const sandbox = nativeSandbox(10000, 7000, counters, true);
  const result = await sandbox.convertImageFile(
    imageFile(pngHeader(10000, 7000), "huge.png"),
    convertOpts({ maxDimension: 1000 }));
  assert.equal(result.width, 1000);
  assert.equal(result.height, 700);
  assert.equal(counters.img, 0);
});

test("under-gate Android image keeps the Image fallback", async () => {
  // 8000x5000 = 40 MP is under the gate, so a rejected scaled decode may
  // still fall back to the full-size Image element as before.
  const counters = { scaled: [], img: 0 };
  const sandbox = nativeSandbox(8000, 5000, counters, false);
  const result = await sandbox.convertImageFile(
    imageFile(pngHeader(8000, 5000), "photo.png"),
    convertOpts({ maxDimension: 1000 }));
  assert.equal(counters.img, 1);
  assert.equal(result.width, 1000);
  assert.equal(result.height, 625);
});

/* ---------- M3: jsonToCsv needs a records cap, not only a cells cap ---------- */

test("jsonToCsv refuses millions of empty records", () => {
  // Empty records have no headers, so records x headers = 0 and the old
  // cell cap never fired while the row array grew without bound.
  const tooMany = "[" + "{},".repeat(Core.LIMITS.maxCsvRows) + "{}]";
  assert.throws(() => Core.jsonToCsv(tooMany), /more than 200000 records/);
});

test("jsonToCsv still converts at and under the records cap", () => {
  const atCap = "[" + "{},".repeat(Core.LIMITS.maxCsvRows - 1) + "{}]";
  assert.ok(Core.jsonToCsv(atCap).startsWith("\uFEFF"));
  assert.equal(Core.jsonToCsv('[{"a":1},{"a":2}]'), "\uFEFFa\r\n1\r\n2\r\n");
});

/* ---------- M4: a pdf-lib load that does not initialize must retry ---------- */

test("loadPdfLib retries after loading without initializing", async () => {
  const scripts = [];
  const sandbox = {
    console,
    window: {},
    document: {
      createElement: () => ({}),
      head: { appendChild: (script) => scripts.push(script) },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    sliceBetween("var pdfLibPromise", "async function loadPdfDocument"), sandbox);

  const first = sandbox.loadPdfLib();
  assert.equal(scripts.length, 1);
  scripts[0].onload(); // script loaded, but window.PDFLib never appeared
  await assert.rejects(first, /did not initialize/);

  // The cached rejection used to poison every later attempt until reload;
  // a second call must start a fresh load instead.
  const second = sandbox.loadPdfLib();
  assert.equal(scripts.length, 2);
  sandbox.window.PDFLib = { marker: true };
  scripts[1].onload();
  assert.equal((await second).marker, true);
});
