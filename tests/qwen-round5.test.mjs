/* Qwen round-5 regression tests by A.R.J. */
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

test("F4: 0-byte file hashes (allowEmpty) but other tools still reject it", () => {
  assert.equal(Core.validateBatch([{ name: "empty.bin", size: 0 }], { allowEmpty: true }).ok, true);
  assert.equal(Core.validateBatch([{ name: "empty.bin", size: 0 }]).ok, false);
  assert.match(app, /allowEmpty: tool === "hash"/);
});

test("F5: expected checksum label/filename hex does not pollute the hash", () => {
  const hex = "a".repeat(64);
  assert.equal(Core.parseExpectedHash(hex), hex);
  assert.equal(Core.parseExpectedHash("SHA-256: " + hex), hex);
  assert.equal(Core.parseExpectedHash(hex + "  deadbeef-cafe.txt"), hex);
  assert.equal(Core.parseExpectedHash("sha512=" + "B".repeat(128) + " face.zip"), "b".repeat(128));
  assert.equal(Core.parseExpectedHash(""), "");
});

function jpegWithSof(components) {
  const sofPayload = new Uint8Array(6 + components * 3);
  sofPayload[0] = 8; // precision
  sofPayload[1] = 0; sofPayload[2] = 16; // height
  sofPayload[3] = 0; sofPayload[4] = 16; // width
  sofPayload[5] = components;
  const seg = new Uint8Array(4 + sofPayload.length);
  seg.set([0xff, 0xc0, 0, sofPayload.length + 2], 0);
  seg.set(sofPayload, 4);
  return Core.concatBytes([new Uint8Array([0xff, 0xd8]), seg, new Uint8Array([0xff, 0xd9])]);
}

test("F6: 4-component JPEG without APP14 is CMYK and re-encoded for PDF", () => {
  const cmyk = jpegWithSof(4);
  assert.equal(Core.jpegUsesCmyk(cmyk), true);
  const plan = Core.imagePdfPlan(cmyk);
  assert.equal(plan.action, "reencode");
  assert.ok(plan.warnings.some((w) => /CMYK/.test(w)));
  assert.equal(Core.jpegUsesCmyk(jpegWithSof(3)), false);
});

test("F7: overlapping confirmModal calls both settle, in order", async () => {
  const start = app.indexOf("var modalResolve = null;");
  const end = app.indexOf("/* ---------- navigation", start);
  assert.ok(start > 0 && end > start);
  const els = {};
  const sandbox = {
    $: (sel) => (els[sel] ||= { textContent: "", hidden: true, focus() {} }),
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end), sandbox);
  const first = sandbox.confirmModal("First?", "Yes");
  const second = sandbox.confirmModal("Second?", "Yes");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(els["#modal-message"].textContent, "First?");
  sandbox.closeModal(true);
  assert.equal(await first, true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(els["#modal-message"].textContent, "Second?");
  sandbox.closeModal(false);
  assert.equal(await second, false);
});

test("F8: page-range groups are capped", () => {
  assert.equal(Core.parsePageRanges("1,2,3", 10).length, 3);
  const many = Array.from({ length: 5000 }, () => "1").join(",");
  assert.throws(() => Core.parsePageRanges(many, 10), /Too many page ranges/);
  const atCap = Array.from({ length: Core.LIMITS.maxPageRangeGroups }, () => "1").join(",");
  assert.equal(Core.parsePageRanges(atCap, 10).length, Core.LIMITS.maxPageRangeGroups);
});
