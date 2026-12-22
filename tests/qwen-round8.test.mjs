/* Qwen round-8 regression tests by A.R.J. */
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
function pngHeader(width, height) {
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return png;
}
const fileOf = (bytes, name = "x.png") => ({
  name, size: bytes.length,
  slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
});

test("thumbnail queue never decodes more than two previews at once", async () => {
  let active = 0, peak = 0;
  const gates = [];
  const sandbox = {
    Core, console,
    window: {
      createImageBitmap: () => new Promise((resolve) => {
        active += 1; peak = Math.max(peak, active);
        gates.push(() => { active -= 1; resolve({ width: 128, height: 64, close() {} }); });
      }),
    },
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) }) },
    canvasToBlob: async () => ({ size: 10 }),
    URL: { createObjectURL: () => "blob:thumb" },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var thumbnailActive", "function addFiles("), sandbox);
  const small = fileOf(pngHeader(100, 100));
  const pending = Array.from({ length: 6 }, () => sandbox.queueThumbnail(small));
  await new Promise((r) => setImmediate(r));
  assert.equal(peak, 2);
  while (gates.length) {
    gates.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(await Promise.all(pending), Array(6).fill("blob:thumb"));
  assert.equal(peak, 2);
});

test("thumbnail pixel gate skips scaled decode for very large images", async () => {
  let decodes = 0;
  const sandbox = {
    Core, console,
    window: { createImageBitmap: async () => { decodes += 1; return { width: 128, height: 64, close() {} }; } },
    document: { createElement: () => { throw new Error("must not draw"); } },
    canvasToBlob: async () => null,
    URL: { createObjectURL: () => "blob:full" },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var thumbnailActive", "function addFiles("), sandbox);
  // 8000x5000 = 40 MP: conversion may proceed, list preview must not decode.
  assert.equal(await sandbox.makeThumbnail(fileOf(pngHeader(8000, 5000))), null);
  assert.equal(decodes, 0);
});

test("text conversion output and CSV cell caps refuse runaway expansion", () => {
  const wide = Array.from({ length: 1000 }, (_, i) => "h" + i).join(",");
  const row = Array.from({ length: 1000 }, () => "x").join(",");
  const csv = wide + "\n" + Array.from({ length: 2001 }, () => row).join("\n");
  assert.throws(() => Core.convertText(csv, "csv", "json"), /cells/);
  const records = Array.from({ length: 2001 }, () =>
    Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ["k" + i, 1])));
  assert.throws(() => Core.jsonToCsv(JSON.stringify(records)), /cells/);
  // Normal conversions still work.
  assert.match(Core.convertText("a,b\n1,2", "csv", "json"), /"a": "1"/);
});

test("runText truncates only the preview, keeping the full result downloadable", () => {
  const big = "x".repeat(3 * 1024 * 1024);
  const els = {
    "#text-conversion": { value: "0" },
    "#text-source": { value: "input" },
    "#text-infer": { checked: false },
    "#text-minify": { checked: false },
    "#text-out-delimiter": { value: "," },
    "#text-result": { value: "" },
    "#text-result-meta": { textContent: "" },
    "#text-download": { disabled: true },
    "#text-copy": { disabled: true },
  };
  const sandbox = {
    Core: { ...Core, TEXT_CONVERSIONS: [{ from: "text", to: "markdown" }],
      convertText: () => big },
    console, Blob,
    state: { textResult: null },
    $: (sel) => els[sel],
    toast() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function textExtension(", "/* ---------- ZIP"), sandbox);
  sandbox.runText();
  assert.ok(els["#text-result"].value.length < big.length);
  assert.match(els["#text-result"].value, /Preview truncated/);
  assert.equal(sandbox.state.textResult.text.length, big.length);
  assert.match(els["#text-result-meta"].textContent, /preview truncated/);
});

test("CI and npm test stage mobile/www before comparing staged copies", () => {
  const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.ok(ci.indexOf("stage-web.mjs") >= 0);
  assert.ok(ci.indexOf("stage-web.mjs") < ci.indexOf("node --test"));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.match(pkg.scripts.test, /^node mobile\/scripts\/stage-web\.mjs && node --test/);
});

test("exit warning counts unsaved results and unsaved text result", () => {
  const sandbox = {
    console,
    state: {
      jobs: [], outputs: [{ saved: true }, { saved: false }, {}],
      textResult: { text: "r", saved: false }, view: "home",
    },
    window: {}, document: { querySelector: () => ({ hidden: true }) },
    $: () => ({ hidden: true }),
    toggleQueue() {}, goBack() {}, closeModal() {},
  };
  vm.createContext(sandbox);
  // Extract only warning() from the Back-law IIFE.
  vm.runInContext(sliceBetween("  function warning() {", "  function flush()"), sandbox);
  const w = sandbox.warning();
  assert.match(w, /2 finished result\(s\) are not confirmed saved/);
  assert.match(w, /text conversion result is not confirmed saved/);
  sandbox.state.outputs.forEach((o) => { o.saved = true; });
  sandbox.state.textResult.saved = true;
  assert.equal(sandbox.warning(), null);
});

test("a render failure inside enqueue does not poison the job queue", async () => {
  let renders = 0;
  const sandbox = {
    Core, console, AbortController,
    state: { jobs: [], outputs: [], queueChain: Promise.resolve(), runningJob: null },
    toast() {}, toggleQueue() {},
    nextId: (() => { let n = 0; return () => "id-" + (++n); })(),
    renderQueue() { renders += 1; if (renders === 3) throw new Error("render boom"); },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"), sandbox);
  const ran = [];
  sandbox.enqueue("First job", async () => { ran.push("first"); });
  sandbox.enqueue("Second job", async () => { ran.push("second"); });
  await sandbox.state.queueChain;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran, ["first", "second"]);
  assert.equal(sandbox.state.jobs[1].status, "done");
});

test("Clear text asks first and keeps text when declined", async () => {
  const els = {
    "#text-source": { value: "important" }, "#text-result": { value: "result" },
    "#text-result-meta": { textContent: "meta" },
    "#text-download": { disabled: false }, "#text-copy": { disabled: false },
  };
  let answer = false, asked = 0;
  const sandbox = {
    console,
    state: { textResult: { text: "result" }, settings: { confirmClear: true } },
    $: (sel) => els[sel],
    confirmModal: async () => { asked += 1; return answer; },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("async function clearText(", "/* ---------- wiring"), sandbox);
  assert.equal(await sandbox.clearText(), false);
  assert.equal(asked, 1);
  assert.equal(els["#text-source"].value, "important");
  answer = true;
  assert.equal(await sandbox.clearText(), true);
  assert.equal(els["#text-source"].value, "");
  assert.equal(sandbox.state.textResult, null);
});

test("sanitizeFilename strips bidi isolates and Arabic letter mark", () => {
  const hostile = "report\u2066\u2067\u2068\u2069\u061c\u180e.pdf";
  assert.equal(Core.sanitizeFilename(hostile), "report.pdf");
  assert.equal(Core.sanitizeFilename("a\u206a\u206f b.txt"), "a b.txt");
});
