/* Qwen round-14 regression tests by A.R.J. */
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

function queueSandbox() {
  let id = 0;
  const sandbox = {
    Core,
    console,
    AbortController,
    state: { jobs: [], outputs: [], queueChain: Promise.resolve(), runningJob: null },
    toast() {},
    toggleQueue() {},
    renderQueue() {},
    nextId: () => "id" + (++id),
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceBetween("function enqueue(", "/* ---------- images"), sandbox);
  return sandbox;
}

test("100% progress text is interim, not the completed job message", async () => {
  const sandbox = queueSandbox();

  // runHash reports the last file at (i + 1) / items.length === 1 before
  // it has actually hashed that file. That progress label must not become
  // the final "done — Hashing last.txt" message.
  const hash = sandbox.enqueue("Hash 1 file(s)", async (ctx) => {
    ctx.progress(1, "Hashing last.txt");
    ctx.addOutput("checksums.txt", new Blob(["abc  last.txt\n"]), 0);
    ctx.progress(1);
  }, "hash");

  // ZIP creation similarly forwards buildZip's last onProgress(1) as
  // "Compressing entries" before addOutput. It is progress, not a summary.
  const zip = sandbox.enqueue("Create ZIP with 1 file(s)", async (ctx) => {
    ctx.progress(1, "Compressing entries");
    ctx.addOutput("archive.zip", new Blob(["zip"]), 3);
  }, "zip-create");

  await sandbox.state.queueChain;
  assert.equal(hash.status, "done");
  assert.equal(hash.message, "1 result(s) ready.");
  assert.equal(zip.status, "done");
  assert.equal(zip.message, "1 result(s) ready.");
});

test("only explicit finish sets a preserved final message", async () => {
  const sandbox = queueSandbox();
  const refused = sandbox.enqueue("Pack 2 result(s) into a ZIP", async (ctx) => {
    ctx.progress(1, "Compressing entries");
    ctx.finish("Results ZIP was not saved; results were kept.");
  }, "pack");
  const extracted = sandbox.enqueue("Inspect and extract a.zip", async (ctx) => {
    ctx.progress(1, "Extracting last.txt");
    ctx.addOutput("last.txt", new Blob(["x"]), 0);
    ctx.finish("1 file(s) extracted and CRC-verified.");
  }, "zip-extract");
  const inspected = sandbox.enqueue("Inspect PDF", async (ctx) => {
    ctx.progress(1, "Reading document.pdf");
    ctx.finish("Inspection complete: 4 page(s).");
  }, "pdf-info");

  await sandbox.state.queueChain;
  assert.equal(refused.message, "Results ZIP was not saved; results were kept.");
  assert.equal(extracted.message, "1 file(s) extracted and CRC-verified.");
  assert.equal(inspected.message, "Inspection complete: 4 page(s).");
  assert.equal(refused.progress, 1);
  assert.equal(extracted.progress, 1);
  assert.equal(inspected.progress, 1);
});
