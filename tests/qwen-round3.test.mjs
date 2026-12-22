/* Qwen round-3 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const enc = (t) => new TextEncoder().encode(t);
function riffChunk(fourcc, data) {
  const out = new Uint8Array(8 + data.length + (data.length % 2));
  out.set(enc(fourcc), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}
function webp(chunks) {
  const body = Core.concatBytes(chunks);
  const header = new Uint8Array(12);
  header.set(enc("RIFF"), 0);
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  header.set(enc("WEBP"), 8);
  return Core.concatBytes([header, body]);
}

test("B3 truncated WebP image chunk is rejected, not verified clean", () => {
  const vp8x = new Uint8Array(10); vp8x[0] = 0x08;
  // VP8L header declares 100 bytes but only 4 are present.
  const truncated = riffChunk("VP8L", new Uint8Array([1, 2, 3, 4]));
  new DataView(truncated.buffer).setUint32(4, 100, true);
  assert.throws(() => Core.stripImageMetadata(webp([riffChunk("VP8X", vp8x), truncated])), /truncated/);
  // VP8X alone (no image chunk) is not a usable image either.
  assert.throws(() => Core.stripImageMetadata(webp([riffChunk("VP8X", vp8x)])), /truncated/);
  // A complete WebP still cleans and keeps its image chunk.
  const good = webp([riffChunk("VP8X", vp8x), riffChunk("VP8L", new Uint8Array([9, 9, 9, 9])),
    riffChunk("EXIF", enc("II*\0gps"))]);
  const cleaned = Core.stripImageMetadata(good).data;
  assert.ok(Buffer.from(cleaned).includes("VP8L"));
  assert.ok(!Buffer.from(cleaned).includes("EXIF"));
});

test("B4 Adobe APP14 (CMYK/YCCK) survives JPEG metadata cleaning", () => {
  const seg = (marker, payload) => {
    const out = new Uint8Array(4 + payload.length);
    out[0] = 0xff; out[1] = marker;
    out[2] = (payload.length + 2) >> 8; out[3] = (payload.length + 2) & 0xff;
    out.set(payload, 4); return out;
  };
  const adobe = seg(0xee, Core.concatBytes([enc("Adobe"), new Uint8Array([0, 100, 0, 0, 0, 0, 2])]));
  const app13 = seg(0xed, enc("Photoshop IRB secret"));
  const sos = Core.concatBytes([new Uint8Array([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]), enc("scan"), new Uint8Array([0xff, 0xd9])]);
  const jpg = Core.concatBytes([new Uint8Array([0xff, 0xd8]), adobe, app13, sos]);
  const cleaned = Buffer.from(Core.stripImageMetadata(jpg).data);
  assert.ok(cleaned.includes("Adobe"), "APP14 transform must be kept");
  assert.ok(!cleaned.includes("Photoshop"), "APP13 metadata must be dropped");
});

test("B1/B5/B8/B12 app wiring: share files, distinct busy keys, per-algorithm checksums, mode confirm", () => {
  assert.match(app, /Share\.share\(\{ title: safe, files: \[written\.uri\] \}\)/);
  assert.doesNotMatch(app, /Share\.share\(\{[^}]*url: written\.uri/);
  assert.match(app, /\}, "zip-extract"\);/);
  assert.match(app, /\}, "metadata"\);/);
  assert.match(app, /checksums-" \+ algorithm\.toLowerCase\(\)/);
  assert.doesNotMatch(app, /checksumLines\.push/);
  assert.match(app, /Switching PDF mode clears/);
  assert.match(app, /Switching ZIP mode clears/);
  assert.match(app, /event\.target\.value = pdfMode/);
  assert.match(app, /event\.target\.value = zipMode/);
});
