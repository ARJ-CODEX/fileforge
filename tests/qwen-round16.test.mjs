/* Qwen round-16 regression tests by A.R.J. */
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
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
function sliceBetween(startMark, endMark) {
  const start = app.indexOf(startMark);
  const end = app.indexOf(endMark, start);
  assert.ok(start >= 0 && end > start, startMark);
  return app.slice(start, end);
}
const MB = 1024 * 1024;

/* F1: jsonToCsv header union must be linear with the cap inside the loop */
test("jsonToCsv preserves first-seen header union order", () => {
  const csv = Core.jsonToCsv(JSON.stringify([
    { b: 1, a: 2 }, { c: 3, a: 4, d: 5 }, { b: 6, e: 7 },
  ]));
  assert.equal(csv, "\uFEFFb,a,c,d,e\r\n1,2,,,\r\n,4,3,5,\r\n6,,,,7\r\n");
  // Duplicate-heavy input stays correct and a "__proto__" key is data.
  const many = JSON.stringify(Array.from({ length: 5000 },
    (_, i) => ({ a: i, b: i })));
  assert.ok(Core.jsonToCsv(many).startsWith("\uFEFFa,b\r\n0,0\r\n"));
  assert.ok(Core.jsonToCsv('[{"__proto__":1,"a":2}]')
    .startsWith("\uFEFF__proto__,a\r\n1,2\r\n"));
});

test("jsonToCsv enforces the distinct-key cap at the boundary", () => {
  const atCap = {};
  for (let i = 0; i < Core.LIMITS.maxCsvColumns; i += 1) atCap["k" + i] = i;
  assert.ok(Core.jsonToCsv(JSON.stringify([atCap])).startsWith("\uFEFFk0,k1,"));
  const overCap = { ...atCap, oneTooMany: 1 };
  assert.throws(() => Core.jsonToCsv(JSON.stringify([overCap])),
    /too many distinct keys/);
  // The cap counts the union across records, not keys per record.
  const spread = Array.from({ length: Core.LIMITS.maxCsvColumns + 1 },
    (_, i) => ({ ["s" + i]: i }));
  assert.throws(() => Core.jsonToCsv(JSON.stringify(spread)),
    /too many distinct keys/);
});

test("jsonToCsv rejects 200k records with distinct keys fast", () => {
  const hostile = "[" + Array.from({ length: 200000 },
    (_, i) => `{"k${i}":1}`).join(",") + "]";
  const started = Date.now();
  assert.throws(() => Core.jsonToCsv(hostile), /too many distinct keys/);
  const elapsed = Date.now() - started;
  // The old indexOf union was O(distinct^2) and checked the cap only
  // after the full scan: this input hung for minutes. Set membership
  // plus throwing inside the loop rejects after ~1001 distinct keys,
  // so only JSON parsing of the input remains.
  assert.ok(elapsed < 5000, `hostile jsonToCsv took ${elapsed} ms`);
});

/* F2: Android results over the share cap warn when created/kept */
function queueSandbox(native) {
  let id = 0;
  const toasts = [];
  const sandbox = {
    Core, console, AbortController, toasts,
    MAX_NATIVE_SHARE_BYTES: 64 * MB,
    window: native
      ? { Capacitor: { isNativePlatform: () => true } }
      : {},
    state: { jobs: [], outputs: [], queueChain: Promise.resolve(),
      runningJob: null, textResult: null },
    toast: (message) => toasts.push(message),
    toggleQueue() {}, renderQueue() {},
    nextId: () => "id" + (++id),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"),
    sandbox);
  return sandbox;
}

test("oversize Android result warns by note and toast at retention", async () => {
  const sandbox = queueSandbox(true);
  const job = sandbox.enqueue("Make big.zip", async (ctx) => {
    ctx.addOutput("big.zip", { size: 65 * MB }, 0, "kept as-is");
  }, "big");
  await sandbox.state.queueChain;
  assert.equal(job.status, "done");
  assert.equal(sandbox.state.outputs.length, 1,
    "the result is still kept; the warning replaces the silent dead end");
  const big = sandbox.state.outputs[0];
  assert.match(big.note, /kept as-is; Over the .* Android save limit/);
  assert.match(big.note, /cannot be saved on this device/);
  assert.match(big.note, /Split it into smaller results/);
  assert.equal(sandbox.toasts.length, 1);
  assert.match(sandbox.toasts[0], /"big\.zip" is .* Android save limit/);
  // Exactly at the cap still saves on Android: no note, no toast.
  const atCap = queueSandbox(true);
  atCap.enqueue("Make exact.zip", async (ctx) => {
    ctx.addOutput("exact.zip", { size: 64 * MB }, 0);
  }, "exact");
  await atCap.state.queueChain;
  assert.equal(atCap.state.outputs[0].note, "");
  assert.deepEqual(atCap.toasts, []);
});

test("desktop retention of oversize results is unchanged and unwarned", async () => {
  const sandbox = queueSandbox(false);
  const job = sandbox.enqueue("Make big.zip", async (ctx) => {
    ctx.addOutput("big.zip", { size: 200 * MB }, 0);
  }, "big");
  await sandbox.state.queueChain;
  assert.equal(job.status, "done");
  assert.equal(sandbox.state.outputs.length, 1);
  assert.equal(sandbox.state.outputs[0].note, "");
  assert.deepEqual(sandbox.toasts, []);
  assert.equal(Core.planOutputRetention([], 200 * MB,
    Core.LIMITS.maxRetainedOutputBytes).ok, true);
});

/* F3: GUIDE.md share-sheet wording matches the in-app guide */
test("GUIDE.md and guide.js both describe the system share sheet", () => {
  for (const file of ["GUIDE.md", "guide.js"]) {
    const text = read(file);
    assert.ok(!text.includes("system download flow"), file);
    assert.match(text, /system share sheet/, file);
  }
  assert.match(read("GUIDE.md"),
    /results are handed over through the system share sheet/);
});
