/* Qwen round-4 regression tests by A.R.J. */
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

function jpegWithExif(orientation, gps) {
  // TIFF (little-endian): header, IFD0 [Orientation, GPS pointer], GPS IFD.
  const gpsIfdOffset = 8 + 2 + 2 * 12 + 4;
  const tiff = new Uint8Array(gpsIfdOffset + 2 + 12 + 4);
  const dv = new DataView(tiff.buffer);
  tiff.set(enc("II"), 0); dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
  dv.setUint16(8, 2, true);
  dv.setUint16(10, 0x0112, true); dv.setUint16(12, 3, true);
  dv.setUint32(14, 1, true); dv.setUint16(18, orientation, true);
  dv.setUint16(22, 0x8825, true); dv.setUint16(24, 4, true);
  dv.setUint32(26, 1, true); dv.setUint32(30, gps ? gpsIfdOffset : 0, true);
  dv.setUint32(34, 0, true);
  dv.setUint16(gpsIfdOffset, 1, true);
  dv.setUint16(gpsIfdOffset + 2, 0x0002, true); dv.setUint16(gpsIfdOffset + 4, 5, true);
  dv.setUint32(gpsIfdOffset + 6, 3, true); dv.setUint32(gpsIfdOffset + 10, gpsIfdOffset + 18, true);
  const app1Payload = Core.concatBytes([enc("Exif\0\0"), tiff]);
  const seg = (marker, payload) => {
    const out = new Uint8Array(4 + payload.length);
    out[0] = 0xff; out[1] = marker;
    new DataView(out.buffer).setUint16(2, payload.length + 2, false);
    out.set(payload, 4);
    return out;
  };
  const sof = new Uint8Array([8, 0, 16, 0, 16, 1, 1, 0x11, 0]);
  const sos = new Uint8Array([1, 1, 0, 0, 63, 0]);
  return Core.concatBytes([
    new Uint8Array([0xff, 0xd8]), seg(0xe1, app1Payload), seg(0xc0, sof),
    seg(0xda, sos), new Uint8Array([0x11, 0x22, 0xff, 0xd9])
  ]);
}

test("C1 Images-to-PDF plan: GPS stripped, orientation re-encoded, warnings kept", () => {
  const rotated = Core.imagePdfPlan(jpegWithExif(6, true));
  assert.equal(rotated.action, "reencode");
  assert.equal(rotated.orientation, 6);
  assert.equal(rotated.hasGps, true);
  assert.ok(rotated.warnings.some((w) => /GPS/.test(w)));
  assert.ok(rotated.warnings.some((w) => /orientation 6/.test(w)));

  const upright = Core.imagePdfPlan(jpegWithExif(1, true));
  assert.equal(upright.action, "strip");
  assert.ok(upright.warnings.some((w) => /GPS/.test(w)));
  const after = Core.parseImageMetadata(upright.data);
  assert.equal(after.hasGps, false);
  assert.equal(after.hasMetadata, false);
  assert.ok(!Buffer.from(upright.data).includes("Exif"));

  // App wiring: plan used, warnings surfaced on the output, no raw embed.
  const branch = app.slice(app.indexOf('if (mode === "images")'), app.indexOf("// Single-PDF"));
  assert.match(branch, /Core\.imagePdfPlan/);
  assert.match(branch, /embedJpg\(plan\.data\)/);
  assert.match(branch, /pdfNotes\.join/);
  assert.doesNotMatch(branch, /embed(?:Jpg|Png)\(await file\.arrayBuffer\(\)\)/);
});

test("C4 delimiter detection ignores delimiters inside quoted fields", () => {
  assert.deepEqual(Core.parseCsv('"a,b,c,d";x;y\n"1,2,3,4";5;6'),
    [["a,b,c,d", "x", "y"], ["1,2,3,4", "5", "6"]]);
  assert.deepEqual(Core.parseCsv('"a;b;c",x,y\n"1;2",5,6'),
    [["a;b;c", "x", "y"], ["1;2", "5", "6"]]);
  // Quoted newline in the header does not end detection early.
  assert.deepEqual(Core.parseCsv('"a\nb,c";x\n"1\n2,3";5'),
    [["a\nb,c", "x"], ["1\n2,3", "5"]]);
  assert.deepEqual(Core.parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});

test("H1 images and metadata jobs use their own busy keys", () => {
  assert.match(app, /\}, "images"\);/);
  assert.match(app, /\}, "metadata"\);/);
  const runImages = app.slice(app.indexOf("function runImages"), app.indexOf("/* ---------- PDF"));
  assert.doesNotMatch(runImages, /"metadata"/);
});

test("H2 ZIP case-variant names are valid; exact duplicates still rejected", async () => {
  const zip = await Core.buildZip([
    { name: "A.txt", data: enc("upper") },
    { name: "B.txt", data: enc("lower") }
  ], { compress: false });
  const patched = new Uint8Array(zip);
  for (let i = 0; i < patched.length - 4; i += 1) {
    if (patched[i] === 0x42 && patched[i + 1] === 0x2e) patched[i] = 0x61; // B.txt -> a.txt
  }
  const dir = Core.parseZipDirectory(patched);
  assert.deepEqual(dir.entries.map((e) => e.name), ["A.txt", "a.txt"]);
  assert.equal(new TextDecoder().decode(await Core.extractZipEntry(patched, dir.entries[1])), "lower");

  const dup = new Uint8Array(zip);
  for (let i = 0; i < dup.length - 4; i += 1) {
    if (dup[i] === 0x42 && dup[i + 1] === 0x2e) dup[i] = 0x41; // B.txt -> A.txt
  }
  assert.throws(() => Core.parseZipDirectory(dup), /duplicate entry name/);
});

test("H3/H8 CSV export has UTF-8 BOM and LF-prefixed formulas are neutralized", () => {
  const csv = Core.stringifyCsv([["نام", "شهر"], ["علی", "تهران"]]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.deepEqual(Core.parseCsv(csv), [["نام", "شهر"], ["علی", "تهران"]]);
  const hostile = Core.stringifyCsv([["\n=2+2"], ["\n@cmd"], ["\u00A0=2+2"], ["-5"]]);
  assert.ok(hostile.includes("\"'\n=2+2\""), hostile);
  assert.ok(hostile.includes("\"'\n@cmd\""), hostile);
  assert.ok(hostile.includes("'\u00A0=2+2"), hostile);
  assert.ok(hostile.endsWith("-5\r\n"), hostile);
});
