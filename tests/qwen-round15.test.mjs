/* Qwen round-15 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const Pro = require("../pro.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
function sliceBetween(startMark, endMark) {
  const start = app.indexOf(startMark);
  const end = app.indexOf(endMark, start);
  assert.ok(start >= 0 && end > start, startMark);
  return app.slice(start, end);
}
const MB = 1024 * 1024;

/* 1: Windows file:// worker inlines the core source */
test("core-source.js is byte-identical to core.js and wired everywhere", () => {
  const coreSource = require("../core-source.js");
  assert.equal(coreSource, read("core.js"),
    "regenerate with node scripts/generate-core-source.mjs after core.js changes");
  assert.match(read("index.html"), /<script src="core-source\.js"><\/script>/);
  assert.match(read("mobile/scripts/stage-web.mjs"), /"core-source\.js"/);
  assert.ok(JSON.parse(read("desktop/package.json")).build.files
    .includes("../core-source.js"));
  assert.match(read("sw.js"), /"core-source\.js"/);
  assert.match(read(".github/workflows/ci.yml"), /node --check core-source\.js/);
});

test("text worker code inlines core and converts without importScripts", () => {
  const sandbox = { console };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function buildTextWorkerCode(", "function runText()"), sandbox);
  const code = sandbox.buildTextWorkerCode(require("../core-source.js"));
  assert.ok(code.includes("FileForgeCore"));
  assert.ok(!code.includes("importScripts"));
  assert.equal(sandbox.buildTextWorkerCode(""), null);
  assert.equal(sandbox.buildTextWorkerCode(null), null);
  // Execute the exact worker code the blob would run on file://.
  const posted = [];
  const workerCtx = { console, TextEncoder, postMessage: (m) => posted.push(m) };
  workerCtx.self = workerCtx;
  vm.createContext(workerCtx);
  vm.runInContext(code, workerCtx);
  workerCtx.onmessage({ data: { source: "a,b\n1,2", from: "csv", to: "json", options: {} } });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].ok, true);
  assert.match(posted[0].result, /"a": "1"/);
});

test("convertTextInWorker uses inlined source on file:// (Windows)", async () => {
  const blobs = [];
  class CapturingBlob extends Blob {
    constructor(parts, options) { super(parts, options); blobs.push(parts.join("")); }
  }
  const workers = [];
  class FakeWorker {
    constructor(url) { this.url = url; workers.push(this); }
    postMessage(data) { this.data = data; }
    terminate() {}
  }
  const sandbox = {
    Core, console, Blob: CapturingBlob, Worker: FakeWorker,
    URL: class extends URL { static createObjectURL() { return "blob:worker"; } },
    window: {
      location: { href: "file:///C:/FileForge/index.html", protocol: "file:" },
      FileForgeCoreSource: require("../core-source.js"),
    },
    state: { textResult: null },
    $: () => ({ textContent: "" }),
    toast() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function textExtension(", "/* ---------- ZIP"), sandbox);
  const pending = sandbox.convertTextInWorker("a,b\n1,2", { from: "csv", to: "json" }, {});
  assert.equal(workers.length, 1);
  assert.ok(blobs[0].includes("FileForgeCore"));
  assert.ok(!blobs[0].includes("importScripts"),
    "file:// worker must not try to load core.js");
  workers[0].onmessage({ data: { ok: true, result: "[]" } });
  assert.equal(await pending, "[]");
});

/* 2: retention cap vs maximum ZIP payload */
test("a single maximum-size result is retained; aggregate cap still holds", () => {
  const cap = Core.LIMITS.maxRetainedOutputBytes; // 300 MB = max ZIP payload
  const maxArchive = Core.LIMITS.maxZipUncompressedBytes + 500 * 1024; // + container
  assert.equal(Core.planOutputRetention([], maxArchive, cap).ok, true);
  assert.equal(Core.planOutputRetention([], cap + 3 * MB, cap).ok, false,
    "beyond batch cap plus overhead still refuses");
  assert.equal(Core.planOutputRetention(
    [{ saved: false, blob: { size: 1 } }], maxArchive, cap).ok, false,
    "unsaved retained work still blocks an over-cap single result");
  const androidCap = Core.LIMITS.maxRetainedOutputBytesAndroid;
  assert.equal(Core.planOutputRetention([], 200 * MB, androidCap).ok, true);
  // Saved results can be evicted to make the single-result allowance apply.
  const saved = { saved: true, blob: { size: 100 * MB } };
  const plan = Core.planOutputRetention([saved], maxArchive, cap);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.evict, [saved]);
});

/* 3: Android share cleanup respects the grace period after restart */
test("startup share cleanup defers in-grace copies, deletes old ones", async () => {
  const young = Date.now().toString(36) + "-1-abc";
  const old = (Date.now() - 700000).toString(36) + "-1-def";
  const deleted = [];
  const timers = [];
  const filesystem = {
    readdir: async ({ path: p }) => {
      if (p === "fileforge-share") return { files: [
        { name: young, type: "directory" },
        { name: old, type: "directory" },
        { name: "legacy.txt", type: "file" },
      ] };
      return { files: [{ name: "result.zip", type: "file" }] };
    },
    deleteFile: async ({ path: p }) => { deleted.push(p); },
    rmdir: async () => {},
  };
  const sandbox = {
    console,
    window: {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { Filesystem: filesystem },
      },
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("var SHARE_DIR", "/* Returns an honest outcome"), sandbox);
  assert.ok(sandbox.shareCopyGraceRemainingMs(young) > 0);
  assert.equal(sandbox.shareCopyGraceRemainingMs(old), 0);
  assert.equal(sandbox.shareCopyGraceRemainingMs("not-a-token"), 0);
  sandbox.cleanupShareCopies();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(deleted.includes("fileforge-share/" + old + "/result.zip"));
  assert.ok(deleted.includes("fileforge-share/legacy.txt"));
  assert.ok(!deleted.some((p) => p.includes(young)),
    "in-grace copy must survive startup cleanup");
  assert.ok(timers.some((t) => t.ms > 0 && t.ms <= 600000),
    "in-grace copy is scheduled for deletion when grace expires");
});

/* 4: Capacitor Back delegates to __arjBack */
test("Capacitor backButton delegates to the shared Back handler", () => {
  let listener = null;
  let backCalls = 0;
  const sandbox = {
    console,
    state: { view: "home" },
    $: () => ({ hidden: true }),
    goBack() { throw new Error("must delegate, not goBack directly"); },
    window: {
      __arjBack() { backCalls += 1; return true; },
      Capacitor: { Plugins: { App: {
        addListener: (name, fn) => { assert.equal(name, "backButton"); listener = fn; },
        exitApp() { throw new Error("must not exit while queue may be open"); },
      } } },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween(
    'if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {',
    "/* ---------- home tool grid"), sandbox);
  listener();
  assert.equal(backCalls, 1);
});

/* 5 + 6: copy fallback, text bytes, text retention accounting */
function textSandbox(state) {
  const els = {
    "#text-result": { value: "", select() { this.selected = true; } },
    "#text-result-meta": { textContent: "" },
    "#text-download": { disabled: true },
    "#text-copy": { disabled: true },
  };
  const toasts = [];
  const sandbox = {
    Core, console, Blob, TextEncoder, state,
    $: (sel) => els[sel],
    toast: (m) => toasts.push(m),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function textExtension(", "/* ---------- ZIP"), sandbox);
  return { sandbox, els, toasts };
}

test("finishText measures UTF-8 bytes and flags truncated previews", () => {
  const { sandbox, els } = textSandbox({ textResult: null, outputs: [], jobs: [] });
  sandbox.finishText("é".repeat(10), { to: "text" }); // 10 chars, 20 bytes
  assert.equal(sandbox.state.textResult.bytes, 20);
  assert.equal(sandbox.state.textResult.truncated, false);
  assert.match(els["#text-result-meta"].textContent, /20 B/);
  const big = "x".repeat(2 * MB + 10);
  sandbox.finishText(big, { to: "text" });
  assert.equal(sandbox.state.textResult.truncated, true);
  assert.equal(sandbox.state.textResult.text.length, big.length);
  // Copy fallback must warn instead of selecting the truncated preview.
  assert.match(app, /state\.textResult\.truncated/);
  assert.match(app, /preview is truncated, so selecting/);
});

test("text result counts against the retained-results cap", () => {
  const unsaved = { saved: false, blob: { size: 299 * MB } };
  const { sandbox, toasts } = textSandbox(
    { textResult: null, outputs: [unsaved], jobs: [{ outputs: [unsaved] }] });
  sandbox.finishText("x".repeat(2 * MB), { to: "text" });
  assert.equal(sandbox.state.textResult, null, "over-cap text result is refused");
  assert.ok(toasts.some((m) => /results limit/.test(m)), toasts.join(" | "));
  assert.deepEqual(sandbox.state.outputs, [unsaved], "unsaved output untouched");
});

test("addOutput counts the retained text result against the cap", async () => {
  const sandbox = {
    Core, console, AbortController,
    state: {
      jobs: [], outputs: [], queueChain: Promise.resolve(), runningJob: null,
      textResult: { text: "x", bytes: 290 * MB, saved: true },
    },
    window: {}, toast() {}, toggleQueue() {}, renderQueue() {},
    nextId: (() => { let n = 0; return () => "id" + (++n); })(),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"), sandbox);
  const job = sandbox.enqueue("Big job", async (ctx) => {
    ctx.addOutput("new.zip", { size: 20 * MB }, 0, "");
  });
  await sandbox.state.queueChain;
  assert.equal(job.status, "error");
  assert.match(job.message, /results limit/);
});

test("convertText output cap is measured in bytes, not characters", () => {
  const core = read("core.js");
  assert.match(core, /new TextEncoder\(\)\.encode\(result\)\.length > LIMITS\.maxTextOutputBytes/);
  assert.equal(Core.convertText("é,ü\n1,2", "csv", "json").includes("é"), true);
});

/* 7: exact resize validation */
test("exact resize over 16384 fails instead of silently clamping", () => {
  assert.throws(() => Core.computeResize(100, 100, { exactWidth: 20000, exactHeight: 100 }),
    /exactWidth must be at most 16384/);
  assert.throws(() => Core.computeResize(100, 100, { exactHeight: 16385 }),
    /exactHeight must be at most 16384/);
  assert.equal(Core.computeResize(100, 10, { exactWidth: 16384 }).width, 16384);
  assert.match(app, /resize\.exactWidth === 0 \|\| \(resize\.exactWidth >= 1 && resize\.exactWidth <= 16384\)/);
  assert.match(app, /resize\.exactHeight === 0 \|\| \(resize\.exactHeight >= 1 && resize\.exactHeight <= 16384\)/);
});

/* 8 + 9: PNG target warning, CMYK past the 1 MB probe */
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
const fileOf = (bytes, name) => ({
  name, size: bytes.length,
  slice: (a, b) => ({ arrayBuffer: async () => bytes.buffer.slice(a, Math.min(b, bytes.length)) }),
  arrayBuffer: async () => bytes.buffer.slice(0),
});
function imageSandbox() {
  const sandbox = {
    Core, console,
    window: {
      createImageBitmap: async () => ({ width: 16, height: 16, close() {} }),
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

test("PNG target size is reported on the result, not silently ignored", async () => {
  const sandbox = imageSandbox();
  const result = await sandbox.convertImageFile(fileOf(pngHeader(16, 16), "photo.png"),
    { format: "image/png", quality: 0.9, background: "#000", resize: {}, targetBytes: 10 * 1024 });
  assert.ok(result.warnings.some((w) => /target size does not apply to PNG/.test(w)),
    result.warnings.join("; "));
});

test("CMYK warning finds a 4-component SOF past 1 MB of APP segments", async () => {
  const segTotal = 2 + 65535; // marker + max-length APP0 segment
  const segments = 17; // 17 * 65537 > 1 MB probe
  const sof = new Uint8Array(4 + 6 + 4 * 3);
  sof.set([0xff, 0xc0, 0, 6 + 4 * 3 + 2, 8, 0, 16, 0, 16, 4], 0);
  const bytes = new Uint8Array(2 + segments * segTotal + sof.length + 2);
  bytes.set([0xff, 0xd8], 0);
  for (let i = 0; i < segments; i += 1) {
    const off = 2 + i * segTotal;
    bytes.set([0xff, 0xe0, 0xff, 0xff], off); // APP0, segment length 65535
  }
  bytes.set(sof, 2 + segments * segTotal);
  bytes.set([0xff, 0xd9], bytes.length - 2);
  assert.equal(Core.jpegUsesCmyk(bytes.subarray(0, MB)), false, "probe alone misses it");
  const sandbox = imageSandbox();
  const result = await sandbox.convertImageFile(fileOf(bytes, "cmyk.jpg"),
    { format: "image/jpeg", quality: 0.9, background: "#000", resize: {}, targetBytes: 0 });
  assert.ok(result.warnings.some((w) => /CMYK/.test(w)), result.warnings.join("; "));
});

/* 10: GPS only from the GPS sub-IFD */
function jpegWithIfd(entries, gpsEntries) {
  // Little-endian TIFF: IFD0 at 8, optional GPS IFD after it.
  const tiff = [];
  const push16 = (v) => tiff.push(v & 0xff, (v >> 8) & 0xff);
  const push32 = (v) => tiff.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  tiff.push(0x49, 0x49, 42, 0); push32(8);
  const gpsOffset = 8 + 2 + (entries.length + (gpsEntries ? 1 : 0)) * 12 + 4;
  push16(entries.length + (gpsEntries ? 1 : 0));
  for (const tag of entries) { push16(tag); push16(3); push32(1); push32(1); }
  if (gpsEntries) { push16(0x8825); push16(4); push32(1); push32(gpsOffset); }
  push32(0);
  if (gpsEntries) {
    push16(gpsEntries.length);
    for (const tag of gpsEntries) { push16(tag); push16(3); push32(1); push32(1); }
    push32(0);
  }
  const payload = [...new TextEncoder().encode("Exif\0\0"), ...tiff];
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe1, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff,
    ...payload, 0xff, 0xd9,
  ]);
}
test("GPS coordinates are only read from the GPS sub-IFD", () => {
  const falsePositive = Core.parseImageMetadata(jpegWithIfd([0x0002, 0x0004], null));
  assert.equal(falsePositive.hasGps, false,
    "tags 0x0002/0x0004 in IFD0 are not GPS coordinates");
  const real = Core.parseImageMetadata(jpegWithIfd([], [0x0002, 0x0004]));
  assert.equal(real.hasGps, true);
  assert.equal(real.fields["GPS coordinates present"], "Yes");
});

/* 11: docs drift */
test("docs describe shipped worker, share, and limit behavior", () => {
  const research = read("docs/RESEARCH.md");
  assert.ok(!research.includes("spawns no workers"));
  assert.ok(!research.includes("exposes platform identity\n  only"));
  assert.match(research, /importScripts/);
  const guide = read("GUIDE.md");
  assert.ok(!guide.includes("size and ratio limits"));
  assert.ok(!guide.includes("check the device Downloads folder"));
  assert.match(guide, /Target size applies to JPEG and WebP only/);
  const guideJs = read("guide.js");
  assert.ok(!guideJs.includes("system download flow"));
  assert.match(guideJs, /system share sheet/);
  // Round 16: GUIDE.md carries the same wording as the in-app guide;
  // the stale "system download flow" sentence survived there because
  // this drift check only covered guide.js.
  assert.ok(!guide.includes("system download flow"));
  assert.match(guide, /results are handed over through the system share sheet/);
  assert.match(read("docs/LESSONS_LEARNED.md"), /Qwen round 15/);
});

/* 12: multi-tab / clock Pro edges */
test("Pro/settings sync across tabs; future-dated state stays rejected", () => {
  // Multi-tab: a storage event reloads Pro/settings instead of this tab
  // overwriting another tab's newer state with its stale copy.
  assert.match(app, /addEventListener\("storage"/);
  assert.match(app, /event\.key === "fileforge-pro-state"/);
  assert.match(app, /event\.key === "fileforge-settings"/);
  // Clock edge deliberately not loosened: a far-future activatedAt is
  // treated as tampered state (existing guard), not clock skew.
  const tampered = JSON.stringify({ version: 1, plan: "pro",
    key: "FF-PRO-AAAA-AAAA-AAAA-AA3R", activatedAt: "2999-01-01T00:00:00.000Z" });
  assert.equal(Pro.parseStoredState(tampered, new Date("2026-12-22T00:00:00Z")).plan, "free");
});

/* 13: exit dialog brand color */
test("exit dialog uses the brand text color, never pure white", () => {
  const css = read("style.css");
  assert.ok(!/#fff\b/.test(css));
  assert.match(css, /\.arj-exit-panel\{[^}]*color:var\(--text\)/);
  assert.match(css, /\.arj-exit-btn-primary\{color:var\(--text\)/);
});
