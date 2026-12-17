/* FileForge Rust core tests by A.R.J.
   Run: node --test tests/rust-core.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const RustCore = require("../rust-core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function seededBytes(length, seed) {
  const bytes = new Uint8Array(length);
  let state = seed >>> 0 || 1;
  for (let i = 0; i < length; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    bytes[i] = (state >>> 24) & 0xff;
  }
  return bytes;
}

test("rust crc32 matches known vectors and the JavaScript reference", async () => {
  const wasm = fs.readFileSync(path.join(root, "rust-core.wasm"));
  const impl = await RustCore.instantiateFromBytes(wasm);
  assert.ok(impl, "rust core instantiates");
  assert.equal(impl.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(impl.crc32(new Uint8Array(0)), 0);
  for (const length of [1, 7, 8, 9, 63, 64, 65, 1000, 65535, 65536, 65537,
      1024 * 1024, 5 * 1024 * 1024 + 13]) {
    const bytes = seededBytes(length, length * 31 + 7);
    assert.equal(impl.crc32(bytes), Core.crc32Js(bytes), "length " + length);
  }
});

test("core uses rust above the threshold and falls back on failure", async () => {
  const wasm = fs.readFileSync(path.join(root, "rust-core.wasm"));
  const impl = await RustCore.instantiateFromBytes(wasm);
  const large = seededBytes(200000, 42);
  try {
    assert.equal(Core.setRustCore(impl), true);
    assert.equal(Core.rustCoreActive(), true);
    assert.equal(Core.crc32(large), Core.crc32Js(large));
    assert.equal(Core.crc32(seededBytes(10, 1)), Core.crc32Js(seededBytes(10, 1)));

    assert.equal(Core.setRustCore({ crc32() { throw new Error("boom"); } }), true);
    assert.equal(Core.crc32(large), Core.crc32Js(large), "throwing impl falls back");

    assert.equal(Core.setRustCore({ crc32: () => -1 }), true);
    assert.equal(Core.crc32(large), Core.crc32Js(large), "invalid value falls back");

    assert.equal(Core.setRustCore(null), false);
    assert.equal(Core.rustCoreActive(), false);
    assert.equal(Core.crc32(large), Core.crc32Js(large));
  } finally {
    Core.setRustCore(null);
  }
});

test("zip round-trip with the rust core active", async () => {
  const wasm = fs.readFileSync(path.join(root, "rust-core.wasm"));
  const impl = await RustCore.instantiateFromBytes(wasm);
  const data = seededBytes(300000, 99);
  try {
    Core.setRustCore(impl);
    const zip = await Core.buildZip([{ name: "large.bin", data }]);
    const directory = Core.parseZipDirectory(zip);
    assert.equal(directory.entries.length, 1);
    const extracted = await Core.extractZipEntry(zip, directory.entries[0]);
    assert.deepEqual(extracted, data);
  } finally {
    Core.setRustCore(null);
  }
});

test("rust core assets are wired into shell, cache, and packaging", () => {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  assert.ok(read("index.html").includes('src="rust-core.js"'));
  assert.ok(read("index.html").includes("'wasm-unsafe-eval'"));
  assert.ok(read("sw.js").includes('"rust-core.wasm"'));
  assert.ok(read("desktop/package.json").includes('"../rust-core.wasm"'));
  assert.ok(read("mobile/scripts/stage-web.mjs").includes('"rust-core.wasm"'));
  assert.ok(fs.existsSync(path.join(root, "rust/src/lib.rs")));
  assert.ok(fs.statSync(path.join(root, "rust-core.wasm")).size < 64 * 1024);
});
