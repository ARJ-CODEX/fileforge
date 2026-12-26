/* FileForge automated tests by A.R.J. Run: node --test tests/fileforge.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const Pro = require("../pro.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const enc = (text) => new TextEncoder().encode(text);

/* ---------- helpers, sizing, ranges ---------- */

test("formatBytes and savings", () => {
  assert.equal(Core.formatBytes(0), "0 B");
  assert.equal(Core.formatBytes(512), "512 B");
  assert.equal(Core.formatBytes(1536), "1.5 KB");
  assert.equal(Core.formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(Core.savingsPercent(1000, 250), 75);
  assert.equal(Core.savingsPercent(1000, 1200), -20);
  assert.equal(Core.savingsPercent(0, 10), 0);
});

test("filename sanitization blocks traversal and Windows devices", () => {
  assert.equal(Core.sanitizeFilename("../../etc/passwd"), "-..-etc-passwd");
  assert.equal(Core.sanitizeFilename("a/b\\c:d*e?f\"g<h>i|j"), "a-b-c-d-e-f-g-h-i-j");
  assert.equal(Core.sanitizeFilename("CON.txt"), "_CON.txt");
  assert.equal(Core.sanitizeFilename(""), "file");
  assert.equal(Core.sanitizeFilename("..."), "file");
  assert.ok(Core.sanitizeFilename("x".repeat(300) + ".png").length <= 180);
  const taken = new Set();
  assert.equal(Core.uniqueName("a.txt", taken), "a.txt");
  assert.equal(Core.uniqueName("A.TXT", taken), "A (2).TXT");
});

test("batch validation enforces count, size, and empty files", () => {
  assert.equal(Core.validateBatch([{ name: "a", size: 10 }]).ok, true);
  assert.equal(Core.validateBatch([]).ok, false);
  assert.equal(Core.validateBatch([{ name: "a", size: 0 }]).ok, false);
  const many = Array.from({ length: 101 }, (_, i) => ({ name: `f${i}`, size: 1 }));
  assert.match(Core.validateBatch(many).errors.join(" "), /Too many files/);
  const huge = [{ name: "big", size: Core.LIMITS.maxFileBytes + 1 }];
  assert.match(Core.validateBatch(huge).errors.join(" "), /per-file limit/);
});

test("computeResize modes and caps", () => {
  assert.deepEqual(Core.computeResize(4000, 3000, { maxDimension: 2000 }),
    { width: 2000, height: 1500, changed: true });
  assert.deepEqual(Core.computeResize(800, 600, { maxDimension: 2000 }),
    { width: 800, height: 600, changed: false });
  assert.equal(Core.computeResize(1000, 500, { scalePercent: 50 }).width, 500);
  assert.deepEqual(Core.computeResize(1000, 500, { exactWidth: 250 }),
    { width: 250, height: 125, changed: true });
  const capped = Core.computeResize(20000, 20000, { scalePercent: 400 });
  assert.ok(capped.width * capped.height <= Core.LIMITS.maxImagePixels);
  assert.throws(() => Core.computeResize(0, 10, {}), /Invalid image/);
});

test("page ranges parse and reject hostile input", () => {
  assert.deepEqual(Core.parsePageRanges("1-3,5,8-", 10), [[0, 1, 2], [4], [7, 8, 9]]);
  assert.deepEqual(Core.parsePageRanges("", 3), [[0, 1, 2]]);
  assert.deepEqual(Core.parsePageRanges("all", 2), [[0, 1]]);
  assert.throws(() => Core.parsePageRanges("0", 5), /outside/);
  assert.throws(() => Core.parsePageRanges("6", 5), /outside/);
  assert.throws(() => Core.parsePageRanges("3-1", 5), /outside/);
  assert.throws(() => Core.parsePageRanges("1;DROP", 5), /Invalid page range/);
  assert.throws(() => Core.parsePageRanges("1", 0), /no pages/);
});

/* ---------- sniffing ---------- */

test("magic-byte sniffing ignores misleading extensions", () => {
  assert.equal(Core.sniffType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
  assert.equal(Core.sniffType(enc("%PDF-1.7")), "pdf");
  assert.equal(Core.sniffType(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), "zip");
  assert.equal(Core.sniffType(enc("plain text here")), "text");
  assert.equal(Core.sniffType(new Uint8Array([0, 1, 2, 3, 0, 9])), "unknown");
  const riff = new Uint8Array(16);
  riff.set(enc("RIFF"), 0); riff.set(enc("WEBP"), 8);
  assert.equal(Core.sniffType(riff), "webp");
});

/* ---------- CSV / JSON / Markdown ---------- */

test("CSV parsing handles quotes, embedded commas, CRLF, and delimiters", () => {
  const rows = Core.parseCsv('name,note\r\n"Ada, A.","said ""hi""\r\ntwice"\r\nGrace,ok\r\n');
  assert.deepEqual(rows[1], ["Ada, A.", 'said "hi"\r\ntwice']);
  assert.deepEqual(Core.parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(Core.parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  assert.throws(() => Core.parseCsv('a\n"unterminated'), /quoted field/);
});

test("CSV to JSON with type inference and duplicate headers", () => {
  const json = JSON.parse(Core.csvToJson("name,score,active,name\nAda,98,true,x\n", { inferTypes: true }));
  assert.deepEqual(json, [{ name: "Ada", score: 98, active: true, name_2: "x" }]);
  const raw = JSON.parse(Core.csvToJson("a\n001\n", { inferTypes: false }));
  assert.equal(raw[0].a, "001");
});

test("JSON to CSV unions keys and neutralizes formula injection", () => {
  const csv = Core.jsonToCsv(JSON.stringify([{ a: "=2+2", b: 1 }, { a: "ok", c: "@cmd" }]));
  assert.match(csv, /'=2\+2/);
  assert.match(csv, /'@cmd/);
  assert.match(csv, /a,b,c/);
  assert.throws(() => Core.jsonToCsv("[1,2]"), /array of objects/);
  assert.throws(() => Core.jsonToCsv("{bad"), /Invalid JSON/);
});

test("Markdown to HTML escapes raw HTML and scripts", () => {
  const html = Core.markdownToHtml("# Title\n\n<script>alert(1)</script>\n\n- **bold** item\n\n[link](https://example.com) [bad](javascript:alert(1))");
  assert.match(html, /<h1>Title<\/h1>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.doesNotMatch(html, /href="javascript:/);
});

test("HTML to text strips scripts and decodes entities", () => {
  const text = Core.htmlToText("<p>Fish &amp; Chips</p><script>evil()</script><p>Second&nbsp;line</p>");
  assert.equal(text, "Fish & Chips\nSecond line\n");
});

test("hostile markdown/html imports stay linear (no quadratic regex hang)", () => {
  // Regression: the link/script/tag regexes rescanned to end of text on
  // every failed match, so "[a](https://x" x20000 (260 KB) took ~12 s and
  // "[" x40000 took ~2.8 s; at the 20 MB text cap conversion would hang
  // for minutes. Linear scanners must finish far inside this bound.
  const hostile = [
    () => Core.markdownToHtml("[".repeat(200000)),
    () => Core.markdownToHtml("[a](https://x".repeat(20000)),
    () => Core.markdownToHtml("[".repeat(100000) + "](x)"),
    () => Core.htmlToText("<".repeat(200000)),
    () => Core.htmlToText("<script>".repeat(20000)),
    () => Core.htmlToText("<style>".repeat(20000))
  ];
  for (const run of hostile) {
    const started = Date.now();
    run();
    assert.ok(Date.now() - started < 2000, "hostile import must not hang");
  }
  // Semantics preserved: IPv6 and query-bracket URLs still linkify,
  // nested-bracket labels and bad schemes still do not.
  assert.match(Core.markdownToHtml("[x](https://[::1]/p)"), /href="https:\/\/\[::1\]\/p"/);
  assert.match(Core.markdownToHtml("[a](https://e.com/?q[]=1)"), /href="https:\/\/e\.com\/\?q\[\]=1"/);
  assert.doesNotMatch(Core.markdownToHtml("[a [b] c](https://e.com)"), /<a /);
  assert.match(Core.markdownToHtml("[a [b](https://e.com)"), /<a href="https:\/\/e\.com"/);
  assert.equal(Core.htmlToText("a <> b"), "a <> b\n");
  assert.equal(Core.htmlToText("<script>unclosed"), "unclosed\n");
});

test("convertText dispatch and honest unsupported pairs", () => {
  assert.match(Core.convertText("a,b\n1,2", "csv", "markdown"), /\| a \| b \|/);
  assert.equal(Core.convertText('{"a":1}', "json", "json", { minify: true }), '{"a":1}');
  assert.throws(() => Core.convertText("x", "csv", "pdf"), /not supported/);
  assert.throws(() => Core.convertText("x".repeat(Core.LIMITS.maxTextBytes + 1), "text", "markdown"), /limit/);
});

/* ---------- ZIP ---------- */

test("ZIP create, inspect, and extract round trip with deflate", async () => {
  const big = enc("FileForge ".repeat(500));
  const bytes = await Core.buildZip([
    { name: "notes.txt", data: big },
    { name: "small.bin", data: new Uint8Array([1, 2, 3]) },
    { name: "notes.txt", data: enc("duplicate name becomes unique") }
  ], { compress: true });
  assert.equal(Core.sniffType(bytes), "zip");
  const directory = Core.parseZipDirectory(bytes);
  assert.equal(directory.entries.length, 3);
  assert.equal(directory.entries[2].name, "notes (2).txt");
  const extracted = await Core.extractZipEntry(bytes, directory.entries[0]);
  assert.deepEqual(extracted, big);
  assert.ok(bytes.length < big.length, "deflate should shrink repetitive text");
});

test("ZIP stored mode round trip", async () => {
  const data = enc("stored entry content");
  const bytes = await Core.buildZip([{ name: "a.txt", data }], { compress: false });
  const directory = Core.parseZipDirectory(bytes);
  assert.equal(directory.entries[0].method, 0);
  assert.deepEqual(await Core.extractZipEntry(bytes, directory.entries[0]), data);
});

/* Build a hostile ZIP by hand so directory validation can be tested. */
function craftZip(entries) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data || new Uint8Array(0);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, entry.flags || 0, true);
    local.setUint16(8, entry.method || 0, true);
    local.setUint32(14, entry.crc ?? Core.crc32(data), true);
    local.setUint32(18, entry.compressedSize ?? data.length, true);
    local.setUint32(22, entry.uncompressedSize ?? data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, entry.flags || 0, true);
    header.setUint16(10, entry.method || 0, true);
    header.setUint32(16, entry.crc ?? Core.crc32(data), true);
    header.setUint32(20, entry.compressedSize ?? data.length, true);
    header.setUint32(24, entry.uncompressedSize ?? data.length, true);
    header.setUint16(28, name.length, true);
    header.setUint32(38, entry.externalAttrs ?? 0x81a40000, true);
    header.setUint32(42, offset, true);
    central.push(new Uint8Array(header.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return Core.concatBytes([...parts, ...central, new Uint8Array(end.buffer)]);
}

test("ZIP rejects path traversal, absolute, drive, and backslash names", () => {
  for (const name of ["../evil.txt", "a/../../evil.txt", "/etc/passwd", "C:\\evil.txt", "a\\b.txt"]) {
    assert.throws(() => Core.parseZipDirectory(craftZip([{ name, data: enc("x") }])),
      /traversal|absolute|drive|backslash/, name);
  }
});

test("ZIP rejects symlinks, duplicates, encryption, and bad methods", () => {
  assert.throws(() => Core.parseZipDirectory(craftZip([
    { name: "link", data: enc("/etc/passwd"), externalAttrs: 0xa1ff0000 }
  ])), /symbolic link/);
  assert.throws(() => Core.parseZipDirectory(craftZip([
    { name: "a.txt", data: enc("1") }, { name: "a.txt", data: enc("2") }
  ])), /duplicate/);
  // Case-variant names are distinct valid ZIP entries (Qwen round 4).
  assert.equal(Core.parseZipDirectory(craftZip([
    { name: "a.txt", data: enc("1") }, { name: "A.TXT", data: enc("2") }
  ])).entries.length, 2);
  assert.throws(() => Core.parseZipDirectory(craftZip([
    { name: "a.txt", data: enc("1"), flags: 0x0001 }
  ])), /encrypted/);
  assert.throws(() => Core.parseZipDirectory(craftZip([
    { name: "a.txt", data: enc("1"), method: 99 }
  ])), /unsupported compression/);
});

test("ZIP rejects declared zip bombs by absolute size caps", async () => {
  assert.throws(() => Core.parseZipDirectory(craftZip([
    { name: "bomb.bin", data: enc("tiny"), compressedSize: 4, uncompressedSize: 500 * 1024 * 1024 }
  ])), /per-entry limit|decompression bomb/);
  // A lying header within absolute caps is caught at extraction by the
  // actual-inflated-size check, while legitimately compressible data with
  // an extreme ratio (which FileForge itself creates) stays extractable.
  const lying = craftZip([
    { name: "ratio.bin", data: enc("tiny"), compressedSize: 100, uncompressedSize: 50 * 1024 * 1024 }
  ]);
  const lyingDir = Core.parseZipDirectory(lying);
  await assert.rejects(() => Core.extractZipEntry(lying, lyingDir.entries[0]), /corrupt|beyond|CRC/);
  const zeros = await Core.buildZip([{ name: "zeros.bin", data: new Uint8Array(5 * 1024 * 1024) }], {});
  const zerosDir = Core.parseZipDirectory(zeros);
  assert.equal((await Core.extractZipEntry(zeros, zerosDir.entries[0])).length, 5 * 1024 * 1024);
  const many = Array.from({ length: Core.LIMITS.maxZipEntries + 1 },
    (_, i) => ({ name: `f${i}.txt`, data: enc("x") }));
  assert.throws(() => Core.parseZipDirectory(craftZip(many)), /safety limit/);
});

test("ZIP extraction verifies CRC and inflated size", async () => {
  const corrupt = craftZip([{ name: "a.txt", data: enc("hello"), crc: 0xdeadbeef }]);
  const directory = Core.parseZipDirectory(corrupt);
  await assert.rejects(() => Core.extractZipEntry(corrupt, directory.entries[0]), /CRC-32/);
  assert.throws(() => Core.parseZipDirectory(enc("not a zip at all, honestly")), /not a valid ZIP|too small/);
});

/* ---------- metadata fixtures ---------- */

function jpegWithExif() {
  // SOI + APP1 Exif (make=TestCam, orientation=6, GPS IFD pointer) + SOS + scan + EOI
  const tiff = [];
  const push16 = (v) => tiff.push(v & 0xff, (v >> 8) & 0xff);
  const push32 = (v) => tiff.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  tiff.push(0x49, 0x49); push16(42); push32(8);
  // IFD0 at 8: 3 entries
  push16(3);
  // Make (0x010F), ASCII, 8 bytes at offset 8+2+36+4 = 50
  push16(0x010f); push16(2); push32(8); push32(50);
  // Orientation (0x0112), SHORT, 1, value 6 inline
  push16(0x0112); push16(3); push32(1); push16(6); push16(0);
  // GPS IFD pointer (0x8825), LONG, 1, offset 58
  push16(0x8825); push16(4); push32(1); push32(58);
  push32(0); // next IFD
  // offset 50: "TestCam\0"
  tiff.push(...enc("TestCam\0"));
  // offset 58: GPS IFD with 1 entry (GPSLatitudeRef)
  push16(1);
  push16(0x0001); push16(2); push32(2); tiff.push(0x4e, 0, 0, 0);
  push32(0);
  const app1Payload = [...enc("Exif\0\0"), ...tiff];
  const app1Length = app1Payload.length + 2;
  const comment = [...enc("secret comment")];
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff, ...app1Payload,
    0xff, 0xfe, 0x00, comment.length + 2, ...comment,
    0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0x00, // SOS header
    0x12, 0x34, 0x56, // scan bytes
    0xff, 0xd9
  ]);
}

test("JPEG metadata view finds EXIF, orientation, GPS, and comment", () => {
  const meta = Core.parseImageMetadata(jpegWithExif());
  assert.equal(meta.type, "jpeg");
  assert.equal(meta.fields["Camera make"], "TestCam");
  assert.equal(meta.fields.Orientation, "6");
  assert.equal(meta.hasGps, true);
  assert.equal(meta.fields.Comment, "secret comment");
  assert.equal(meta.hasMetadata, true);
});

test("JPEG metadata clean is lossless for pixel scan bytes", () => {
  const original = jpegWithExif();
  const cleaned = Core.stripImageMetadata(original, { keepIcc: true });
  assert.ok(cleaned.data.length < original.length);
  const after = Core.parseImageMetadata(cleaned.data);
  assert.equal(after.hasMetadata, false);
  assert.equal(after.hasGps, false);
  // Scan bytes and EOI survive byte for byte.
  assert.deepEqual(cleaned.data.subarray(cleaned.data.length - 5),
    new Uint8Array([0x12, 0x34, 0x56, 0xff, 0xd9]));
});

function pngChunk(type, data) {
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, data.length, false);
  const typeBytes = enc(type);
  const crc = new DataView(new ArrayBuffer(4));
  crc.setUint32(0, Core.crc32(Core.concatBytes([typeBytes, data])), false);
  return Core.concatBytes([new Uint8Array(length.buffer), typeBytes, data, new Uint8Array(crc.buffer)]);
}
function pngWithText() {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, 2, false); view.setUint32(4, 3, false);
  ihdr[8] = 8; ihdr[9] = 2;
  return Core.concatBytes([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("tEXt", enc("Author\0Private Person")),
    pngChunk("IDAT", new Uint8Array([0x78, 0x9c, 1, 2, 3])),
    pngChunk("IEND", new Uint8Array(0))
  ]);
}

test("PNG metadata view and clean", () => {
  const original = pngWithText();
  const meta = Core.parseImageMetadata(original);
  assert.equal(meta.fields.Author, "Private Person");
  assert.equal(meta.fields["Pixel width"], "2");
  const cleaned = Core.stripImageMetadata(original);
  assert.equal(Core.parseImageMetadata(cleaned.data).hasMetadata, false);
  assert.ok(cleaned.data.length < original.length);
});

test("WebP metadata clean drops EXIF/XMP and clears VP8X flags", () => {
  const chunk = (fourcc, data) => {
    const header = new Uint8Array(8);
    header.set(enc(fourcc), 0);
    new DataView(header.buffer).setUint32(4, data.length, true);
    const pad = data.length % 2 ? new Uint8Array([0]) : new Uint8Array(0);
    return Core.concatBytes([header, data, pad]);
  };
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x08 | 0x04 | 0x20; // EXIF + XMP + ICC flags
  const body = Core.concatBytes([
    chunk("VP8X", vp8x),
    chunk("VP8 ", new Uint8Array([1, 2, 3, 4])),
    chunk("EXIF", enc("II*\0gps-data")),
    chunk("XMP ", enc("<x:xmpmeta/>"))
  ]);
  const header = new Uint8Array(12);
  header.set(enc("RIFF"), 0);
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  header.set(enc("WEBP"), 8);
  const original = Core.concatBytes([header, body]);
  assert.equal(Core.parseImageMetadata(original).hasMetadata, true);
  const cleaned = Core.stripImageMetadata(original, { keepIcc: true });
  assert.equal(Core.parseImageMetadata(cleaned.data).hasMetadata, false);
  // VP8X flags: EXIF/XMP cleared, ICC kept.
  assert.equal(cleaned.data[20] & 0x0c, 0);
  assert.equal(cleaned.data[20] & 0x20, 0x20);
  // RIFF size field matches the new length.
  assert.equal(new DataView(cleaned.data.buffer).getUint32(4, true), cleaned.data.length - 8);
});

test("metadata tools reject unsupported and truncated files", () => {
  assert.throws(() => Core.parseImageMetadata(enc("%PDF-1.7 fake")), /supports JPEG, PNG, and WebP/);
  assert.throws(() => Core.stripImageMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2])),
    /truncated/);
});

/* ---------- static app checks ---------- */

test("app shell: CSP, no inline handlers, installable framing, brand rules", () => {
  const html = read("index.html");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /object-src 'none'/);
  assert.doesNotMatch(html, /\son\w+\s*=/i, "no inline event handlers");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/, "no inline scripts");
  assert.match(html, /Android/);
  assert.match(html, /Windows/);
  assert.match(html, /A\.R\.J/);
  assert.doesNotMatch(html, /ARJO/, "FORGE app must not mix brands");
  for (const view of ["images", "pdf", "text", "zip", "hash", "metadata", "pro", "guide", "install", "settings"]) {
    assert.match(html, new RegExp(`id="view-${view}"`), view);
  }
  assert.match(html, /does <strong>not<\/strong> claim video or audio/);
});

test("manifest and icons are complete and honest", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "FileForge");
  assert.equal(manifest.display, "standalone");
  const purposes = manifest.icons.map((icon) => icon.purpose);
  assert.ok(purposes.includes("maskable"));
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);
  }
  for (const file of ["icon-192.png", "icon-512.png", "icon-maskable-512.png",
    "apple-touch-icon.png", "favicon.ico", "icon.svg", "desktop/icon.ico",
    "mobile/resources/icon-foreground.png", "mobile/resources/icon-background.png",
    "docs/icon-framing-proof.png"]) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
  }
  const svg = read("icon.svg");
  assert.doesNotMatch(svg, /#fff|white/i, "icon must contain no white");
  assert.match(svg, /layered documents being compressed/);
  assert.match(svg, /#d90429/);
  assert.match(svg, /#d4af37/);
  assert.match(svg, /#0b0b0f/);
});

test("license, guide, and third-party notices", () => {
  assert.match(read("LICENSE"), /A\.R\.J Proprietary License/);
  assert.match(read("LICENSE"), /All rights reserved/);
  assert.doesNotMatch(read("LICENSE"), /MIT License/);
  assert.match(read("GUIDE.md"), /Android/);
  assert.match(read("GUIDE.md"), /Windows/);
  assert.match(read("THIRD_PARTY_NOTICES.md"), /pdf-lib/);
  assert.ok(fs.existsSync(path.join(root, "vendor/pdf-lib.min.js")));
  assert.ok(fs.existsSync(path.join(root, "vendor/pdf-lib.LICENSE.md")));
});

test("Android and Windows packaging configuration", () => {
  const capacitor = JSON.parse(read("mobile/capacitor.config.json"));
  assert.equal(capacitor.appId, "com.arj.fileforge");
  assert.equal(capacitor.server.cleartext, false);
  const mobile = JSON.parse(read("mobile/package.json"));
  const majors = ["@capacitor/android", "@capacitor/app", "@capacitor/core"]
    .map((name) => mobile.dependencies[name]);
  assert.ok(majors.every((version) => version === majors[0]), "Capacitor versions identical");
  assert.equal(new Set(majors).size, 1, "Capacitor versions stay aligned");
  const desktop = JSON.parse(read("desktop/package.json"));
  const targets = desktop.build.win.target.map((target) => target.target);
  assert.deepEqual(targets.sort(), ["nsis", "portable"]);
  const main = read("desktop/main.js");
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /requestSingleInstanceLock/);
  for (const workflow of ["ci.yml", "android.yml", "windows.yml"]) {
    const text = read(`.github/workflows/${workflow}`);
    assert.match(text, /actions\/checkout@v4/, workflow);
    assert.doesNotMatch(text, /\t/, "YAML must not contain tabs");
  }
  assert.match(read(".github/workflows/android.yml"), /assembleDebug/);
  assert.match(read(".github/workflows/windows.yml"), /windows-latest/);
});

test("no network calls or tracking in app code", () => {
  for (const file of ["app.js", "core.js", "pro.js", "guide.js"]) {
    const source = read(file);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon/, file);
    assert.doesNotMatch(source, /https?:\/\//, `${file} must not reference remote URLs`);
  }
  const sw = read("sw.js");
  assert.match(sw, /fileforge-shell-v11/);
  assert.match(sw, /"pro\.js"/);
});

test("hidden attribute always wins over component display (modal regression)", () => {
  const css = read("style.css");
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /body\.reduced-motion/);
});

test("ZIP extraction caps actual inflated bytes when headers lie", async () => {
  // Real deflate payload of 2 MB of zeros, but directory declares 10 bytes.
  let seed = 42;
  const words = Array.from({ length: 64 }, (_, i) => "word" + i);
  const parts = [];
  for (let i = 0; i < 150000; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    parts.push(words[seed % 64]);
  }
  const big = enc(parts.join(" "));
  const honest = await Core.buildZip([{ name: "big.bin", data: big }], { compress: true });
  const directory = Core.parseZipDirectory(honest);
  assert.equal(directory.entries[0].method, 8);
  const entry = { ...directory.entries[0], uncompressedSize: 1000 };
  const lying = new Uint8Array(honest);
  new DataView(lying.buffer).setUint32(22, 1000, true); // local header lies too
  await assert.rejects(() => Core.extractZipEntry(lying, entry), /safety limit|inflated to/);
});

test("ZIP build and extract honour cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => Core.buildZip([{ name: "a.txt", data: enc("x".repeat(1000)) }],
      { compress: true, signal: controller.signal }),
    (error) => error.name === "AbortError");
});

test("bundled PDF engine merges, splits, and rejects garbage in Node", async () => {
  const PDFLib = require("../vendor/pdf-lib.min.js");
  const make = async (pages) => {
    const doc = await PDFLib.PDFDocument.create();
    for (let i = 0; i < pages; i += 1) doc.addPage([300, 400]);
    return doc.save();
  };
  const a = await PDFLib.PDFDocument.load(await make(2));
  const b = await PDFLib.PDFDocument.load(await make(3));
  const merged = await PDFLib.PDFDocument.create();
  for (const source of [a, b]) {
    const copied = await merged.copyPages(source, source.getPageIndices());
    copied.forEach((page) => merged.addPage(page));
  }
  assert.equal(merged.getPageCount(), 5);
  const groups = Core.parsePageRanges("2-4", merged.getPageCount());
  const part = await PDFLib.PDFDocument.create();
  const pages = await part.copyPages(merged, groups[0]);
  pages.forEach((page) => part.addPage(page));
  assert.equal(part.getPageCount(), 3);
  // pdf-lib is lenient with garbage; the app-level guard is the page-count
  // check in loadPdfDocument/checkPdfPages, so assert that contract here.
  let garbagePages = -1;
  try {
    const garbage = await PDFLib.PDFDocument.load(enc("%PDF-1.7 not really a pdf"));
    garbagePages = garbage.getPageCount();
  } catch { garbagePages = 0; }
  assert.equal(garbagePages, 0);
});

test("stress: large CSV and ZIP batches stay correct", async () => {
  const rows = ["id,value"];
  for (let i = 0; i < 20000; i += 1) rows.push(`${i},"value, ${i}"`);
  const parsed = JSON.parse(Core.csvToJson(rows.join("\n"), { inferTypes: true }));
  assert.equal(parsed.length, 20000);
  assert.equal(parsed[19999].value, "value, 19999");
  const entries = Array.from({ length: 200 }, (_, i) => ({
    name: `file-${i}.txt`, data: enc(`contents ${i} `.repeat(20))
  }));
  const bytes = await Core.buildZip(entries, { compress: true });
  const directory = Core.parseZipDirectory(bytes);
  assert.equal(directory.entries.length, 200);
  const last = await Core.extractZipEntry(bytes, directory.entries[199]);
  assert.match(new TextDecoder().decode(last), /contents 199/);
});

/* ---------- Pro entitlements, license keys, payment placeholders ---------- */

// Find a checksum-valid key through the public validator instead of
// hard-coding a usable key in the repository.
function validTestKey() {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  for (const a of alphabet) {
    for (const b of alphabet) {
      const candidate = `FF-PRO-AAAA-AAAA-AAAA-AA${a}${b}`;
      if (Pro.validateLicenseKey(candidate).ok) return candidate;
    }
  }
  throw new Error("no checksum-valid test key found");
}

test("free plan keeps every current tool enabled", () => {
  const free = Pro.entitlementsFor("free");
  assert.equal(free.plan, "free");
  for (const feature of Pro.FEATURES.filter((f) => f.tier === "free")) {
    assert.equal(Pro.isFeatureEnabled(free, feature.id), true, feature.id);
  }
  assert.equal(Pro.isFeatureEnabled(free, "supporter-badge"), false);
  // Unknown plans and features never grant anything.
  assert.equal(Pro.entitlementsFor("enterprise").plan, "free");
  assert.equal(Pro.isFeatureEnabled(free, "does-not-exist"), false);
  assert.equal(Pro.isFeatureEnabled(null, "images"), false);
});

test("planned Pro features stay disabled even when entitled", () => {
  const pro = Pro.entitlementsFor("pro");
  assert.equal(Pro.isFeatureEnabled(pro, "supporter-badge"), true);
  for (const feature of Pro.FEATURES.filter((f) => f.status === "planned")) {
    assert.equal(Pro.hasEntitlement(pro, feature.id), true, feature.id);
    assert.equal(Pro.isFeatureEnabled(pro, feature.id), false,
      `${feature.id} is planned and must not be enabled before it exists`);
  }
});

test("license key validation: format, checksum, normalization, masking", () => {
  const key = validTestKey();
  const result = Pro.validateLicenseKey(key);
  assert.equal(result.ok, true);
  assert.equal(result.key, key);
  assert.match(result.masked, /^FF-PRO-••••-••••-••••-[0-9A-Z]{4}$/);
  assert.ok(!result.masked.includes(key.slice(7, 11)), "mask hides key body");
  // Lowercase, spaces, and missing hyphens normalize to the same key.
  assert.equal(Pro.validateLicenseKey(key.toLowerCase()).key, key);
  assert.equal(Pro.validateLicenseKey(key.replace(/-/g, " ")).key, key);
  assert.equal(Pro.validateLicenseKey(key.replace(/-/g, "")).key, key);
  // Rejections carry honest, specific reasons.
  assert.equal(Pro.validateLicenseKey("").code, "empty");
  assert.equal(Pro.validateLicenseKey(null).code, "empty");
  assert.equal(Pro.validateLicenseKey(42).code, "empty");
  assert.equal(Pro.validateLicenseKey("x".repeat(100)).code, "too-long");
  assert.equal(Pro.validateLicenseKey("FF-PRO-AAAA-AAAA-AAAA-AAA").code, "format");
  assert.equal(Pro.validateLicenseKey("XX-PRO-AAAA-AAAA-AAAA-AAAA").code, "format");
  assert.equal(Pro.validateLicenseKey("FF-PRO-IIII-LLLL-OOOO-UUUU").code, "format",
    "confusable letters I, L, O, U are never valid");
  assert.equal(Pro.validateLicenseKey("FF-PRO-AAAA-AAAA-AAAA-AAAA").code, "checksum");
  assert.match(Pro.validateLicenseKey("nope").message, /FF-PRO-XXXX/);
});

test("activation state round-trips and tampered state falls back to free", () => {
  const key = validTestKey();
  const now = new Date("2026-12-16T00:00:00.000Z");
  const activated = Pro.activateLicense(key, now);
  assert.equal(activated.ok, true);
  assert.equal(activated.state.plan, "pro");
  assert.equal(activated.state.source, "local-key");
  const restored = Pro.parseStoredState(JSON.stringify(activated.state), now);
  assert.equal(restored.plan, "pro");
  assert.equal(restored.maskedKey, activated.state.maskedKey);
  // Invalid activation never grants Pro.
  const failed = Pro.activateLicense("FF-PRO-AAAA-AAAA-AAAA-AAAA", now);
  assert.equal(failed.ok, false);
  assert.equal(failed.state.plan, "free");
  // Corrupt, tampered, future-dated, or wrong-version state is free.
  for (const raw of ["", "not json", "{}", "null",
    JSON.stringify({ version: 2, plan: "pro", key, activatedAt: now.toISOString() }),
    JSON.stringify({ version: 1, plan: "pro", key: "FF-PRO-AAAA-AAAA-AAAA-AAAA", activatedAt: now.toISOString() }),
    JSON.stringify({ version: 1, plan: "pro", key, activatedAt: "2999-01-01T00:00:00.000Z" }),
    JSON.stringify({ version: 1, plan: "pro", key, activatedAt: "not a date" }),
    JSON.stringify({ version: 1, plan: "free", key, activatedAt: now.toISOString() })]) {
    assert.equal(Pro.parseStoredState(raw, now).plan, "free", raw);
  }
  assert.equal(Pro.parseStoredState(null, now).plan, "free");
  assert.deepEqual(Pro.freeState().plan, "free");
});

test("Pro checkout honestly unconfigured; support via donate page", () => {
  const options = Pro.paymentOptions();
  assert.equal(options.proSalesOpen, false);
  assert.equal(options.sponsor.available, false);
  assert.equal(options.sponsor.url, null);
  assert.equal(options.crypto.available, false);
  assert.equal(options.crypto.provider, null);
  assert.equal(options.crypto.checkoutUrl, null);
  assert.equal(options.crypto.walletCount, 0);
  assert.equal(Pro.PAYMENT_CONFIG.sponsorUrl, null);
  assert.deepEqual([...Pro.PAYMENT_CONFIG.cryptoGateway.wallets], []);
  // No invented wallet addresses or checkout URLs anywhere in app code/docs.
  for (const file of ["pro.js", "app.js", "index.html", "README.md", "GUIDE.md", "guide.js"]) {
    const source = read(file);
    assert.doesNotMatch(source, /\b0x[0-9a-fA-F]{40}\b/, `${file}: no EVM wallet`);
    assert.doesNotMatch(source, /\b(bc1|tb1)[0-9a-z]{20,}\b/, `${file}: no Bitcoin wallet`);
    assert.doesNotMatch(source, /https?:\/\/[^\s"']*(checkout|sponsor)|buy\.stripe|paypal\.me|ko-fi\.com|buymeacoffee\.com/i,
      `${file}: no invented checkout`);
  }
  // No disabled placeholder buttons; support copy points at the donate icon.
  const html = read("index.html");
  assert.doesNotMatch(html, /coming soon|not configured yet/i);
  assert.match(html, /coffee \(donate\) icon/);
  assert.match(html, /official donate page/);
  assert.match(html, /not on sale yet/);
  assert.match(html, /locally on this device only/);
  assert.match(html, /data-nav="pro"/);
  assert.match(html, /id="pro-activate-form"/);
  assert.doesNotMatch(html, /ARJO/, "FORGE app must not mix brands");
});

test("Pro module is packaged for Android, Windows, offline shell, and CI", () => {
  assert.match(read("index.html"), /<script src="pro\.js"><\/script>/);
  assert.match(read("mobile/scripts/stage-web.mjs"), /"pro\.js"/);
  assert.match(read("desktop/package.json"), /"\.\.\/pro\.js"/);
  assert.match(read(".github/workflows/ci.yml"), /node --check pro\.js/);
  assert.match(read("sw.js"), /"pro\.js"/);
  for (const file of ["README.md", "GUIDE.md", "guide.js", "CHANGELOG.md"]) {
    assert.match(read(file), /Pro/, file);
    assert.match(read(file), /not on sale yet|not configured yet|coming soon/i, file);
  }
  assert.match(read("README.md"), /FF-PRO-XXXX-XXXX-XXXX-XXXX/);
  assert.match(read("GUIDE.md"), /Deactivate/);
});

/* ---------- hardening regressions (MiniMax hypothesis verification) ---------- */

test("header dimensions parsed pre-decode for PNG/GIF/WebP/JPEG", () => {
  assert.deepEqual(Core.parseImageDimensions(pngWithText()), { width: 2, height: 3 });
  const gif = new Uint8Array([...enc("GIF89a"), 0x40, 0x01, 0xc8, 0x00, 0, 0, 0]);
  assert.deepEqual(Core.parseImageDimensions(gif), { width: 320, height: 200 });
  const vp8x = new Uint8Array(30);
  vp8x.set(enc("RIFF"), 0); vp8x.set(enc("WEBP"), 8); vp8x.set(enc("VP8X"), 12);
  vp8x[24] = 0xff; vp8x[25] = 0x03; // width-1 = 1023
  vp8x[27] = 0xff; vp8x[28] = 0x01; // height-1 = 511
  assert.deepEqual(Core.parseImageDimensions(vp8x), { width: 1024, height: 512 });
  const jpeg = new Uint8Array([0xff,0xd8, 0xff,0xc0, 0,17, 8, 0x04,0x38, 0x07,0x80, 3, 1,0x22,0, 2,0x11,1, 3,0x11,1, 0xff,0xd9]);
  assert.deepEqual(Core.parseImageDimensions(jpeg), { width: 1920, height: 1080 });
});

test("animated WebP and APNG are detected for frame-loss warnings", () => {
  const chunk = (fourcc, data) => {
    const header = new Uint8Array(8); header.set(enc(fourcc), 0);
    new DataView(header.buffer).setUint32(4, data.length, true);
    return Core.concatBytes([header, data, data.length % 2 ? new Uint8Array([0]) : new Uint8Array(0)]);
  };
  const body = Core.concatBytes([chunk("VP8X", new Uint8Array(10)), chunk("ANIM", new Uint8Array(6))]);
  const header = new Uint8Array(12); header.set(enc("RIFF"), 0);
  new DataView(header.buffer).setUint32(4, 4 + body.length, true); header.set(enc("WEBP"), 8);
  assert.equal(Core.isAnimatedImage(Core.concatBytes([header, body])), true);
  const apng = Core.concatBytes([
    new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    pngChunk("IHDR", new Uint8Array(13)), pngChunk("acTL", new Uint8Array(8)),
    pngChunk("IDAT", new Uint8Array([1])), pngChunk("IEND", new Uint8Array(0))]);
  assert.equal(Core.isAnimatedImage(apng), true);
  assert.equal(Core.isAnimatedImage(pngWithText()), false);
});

test("metadata clean drops MPF APP2, unknown PNG and WebP chunks", () => {
  const mpf = [...enc("MP Extension\0secret")];
  const jpeg = new Uint8Array([0xff,0xd8, 0xff,0xe2, 0, mpf.length+2, ...mpf,
    0xff,0xda, 0,8, 1,1,0,0,0x3f,0, 0x12, 0xff,0xd9]);
  assert.equal(Core.parseImageMetadata(jpeg).hasMetadata, true);
  const cleanedJpeg = Core.stripImageMetadata(jpeg);
  assert.equal(Core.parseImageMetadata(cleanedJpeg.data).hasMetadata, false);
  assert.ok(!new TextDecoder().decode(cleanedJpeg.data).includes("secret"));

  const png = Core.concatBytes([
    new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    pngChunk("IHDR", new Uint8Array(13)),
    pngChunk("prVt", enc("hidden-location-data")),
    pngChunk("IDAT", new Uint8Array([1,2,3])), pngChunk("IEND", new Uint8Array(0))]);
  assert.equal(Core.parseImageMetadata(png).hasMetadata, true);
  const cleanedPng = Core.stripImageMetadata(png);
  assert.equal(Core.parseImageMetadata(cleanedPng.data).hasMetadata, false);
  assert.ok(!new TextDecoder().decode(cleanedPng.data).includes("hidden-location"));
});

test("text decoding handles UTF-16, BOM, legacy bytes, rejects binary", () => {
  const utf16 = new Uint8Array([0xff,0xfe, 104,0, 105,0]);
  assert.deepEqual(Core.decodeTextBytes(utf16), { text: "hi", encoding: "UTF-16LE" });
  assert.equal(Core.decodeTextBytes(new Uint8Array([0xef,0xbb,0xbf,104,105])).text, "hi");
  const legacy = Core.decodeTextBytes(new Uint8Array([0x63,0x61,0x66,0xe9]));
  assert.equal(legacy.text, "café");
  assert.match(legacy.encoding, /1252/);
  assert.throws(() => Core.decodeTextBytes(new Uint8Array([65,0,66])), /NUL/);
});

test("CSV type inference never rounds unsafe integers", () => {
  const out = JSON.parse(Core.csvToJson("id,score\n9007199254740993,42", { inferTypes: true }));
  assert.equal(out[0].id, "9007199254740993");
  assert.equal(out[0].score, 42);
});

test("ZIP local/central name mismatch is rejected", async () => {
  const bytes = await Core.buildZip([{ name: "good.txt", data: enc("hello world hello") }], { compress: false });
  const tampered = new Uint8Array(bytes);
  tampered[30] = 0x58; // local header name first byte: good.txt -> Xood.txt
  const directory = Core.parseZipDirectory(tampered);
  await assert.rejects(() => Core.extractZipEntry(tampered, directory.entries[0]), /mismatched local/);
});

test("service worker caches icons optionally, desktop ships manifest icons", () => {
  const sw = read("sw.js");
  assert.match(sw, /allSettled/);
  assert.match(sw, /OPTIONAL/);
  const desktop = JSON.parse(read("desktop/package.json"));
  const manifest = JSON.parse(read("manifest.webmanifest"));
  for (const icon of manifest.icons) {
    if (icon.src.endsWith(".png")) {
      assert.ok(desktop.build.files.includes("../" + icon.src), icon.src + " in Windows package");
    }
  }
});

test("CSV export keeps plain negative numbers numeric, escapes real formulas", () => {
  const csv = Core.stringifyCsv([["-5", "-5.25", "-.5", "-1e3", "+5", " -5",
    "-2+2", "=2+2", " =2+2", "@cmd", "-", "- 5", "\t=2"]]);
  assert.equal(csv, "\uFEFF-5,-5.25,-.5,-1e3,+5, -5,'-2+2,'=2+2,' =2+2,'@cmd,'-,'- 5,'\t=2\r\n");
  const roundTrip = Core.parseCsv(Core.jsonToCsv(JSON.stringify([{ balance: -42.5, note: "-42.5 owed" }])));
  assert.deepEqual(roundTrip[1], ["-42.5", "'-42.5 owed"]);
});

test("filename safety: length cap, bidi spoofing, trailing dots, unique names", () => {
  assert.ok(Core.sanitizeFilename("x." + "y".repeat(300)).length <= 180);
  assert.equal(Core.sanitizeFilename("a\u202egnp.exe"), "agnp.exe");
  assert.equal(Core.sanitizeFilename("report.pdf...   "), "report.pdf");
  const taken = new Set(["a".repeat(176) + ".png"]);
  assert.ok(Core.uniqueName("a".repeat(176) + ".png", taken).length <= 180);
});

test("CSV to JSON keeps a __proto__ header as data", () => {
  const out = JSON.parse(Core.csvToJson("__proto__,a\npolluted,1"));
  assert.equal(out[0]["__proto__"], "polluted");
  assert.equal({}.polluted, undefined);
});

test("metadata clean drops payload appended after JPEG end-of-image", () => {
  const jpg = new Uint8Array([0xff, 0xd8,
    0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0,
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0,
    0x11, 0xff, 0x00, 0x22, 0xff, 0xd9,
    0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  const cleaned = Core.stripImageMetadata(jpg).data;
  assert.deepEqual([...cleaned.slice(-2)], [0xff, 0xd9]);
  assert.ok(!cleaned.includes(0x50), "appended ZIP payload must be dropped");
});

test("ZIP rejects trailing data and local/central method mismatch", async () => {
  const bytes = await Core.buildZip([{ name: "good.txt", data: enc("hello world hello") }], { compress: false });
  const trailing = new Uint8Array(bytes.length + 3);
  trailing.set(bytes); trailing.set([1, 2, 3], bytes.length);
  assert.throws(() => Core.parseZipDirectory(trailing), /trailing data|does not match/);
  const tampered = new Uint8Array(bytes);
  tampered[8] = 8; // local method deflate, central stays stored
  const directory = Core.parseZipDirectory(tampered);
  await assert.rejects(() => Core.extractZipEntry(tampered, directory.entries[0]), /mismatched local compression/);
});

test("narrow-screen grids cannot force horizontal overflow", () => {
  const css = read("style.css");
  assert.match(css, /minmax\(min\(240px, 100%\), 1fr\)/);
  assert.match(css, /minmax\(min\(260px, 100%\), 1fr\)/);
});

/* ---------- MiniMax DO-NOT-SEND verification regressions ---------- */

test("locale-en.js is staged, packaged for Windows, and precached", () => {
  assert.match(read("index.html"), /<script src="locale-en\.js"><\/script>/);
  assert.match(read("mobile/scripts/stage-web.mjs"), /"locale-en\.js"/);
  assert.ok(JSON.parse(read("desktop/package.json")).build.files.includes("../locale-en.js"));
  assert.match(read("sw.js"), /"locale-en\.js"/);
});

test("staged mobile/www copies are byte-identical to root (incl. wasm)", () => {
  for (const file of ["index.html", "style.css", "locale-en.js", "core.js",
    "rust-core.js", "rust-core.wasm", "pro.js", "guide.js", "app.js", "sw.js",
    "manifest.webmanifest", "vendor/pdf-lib.min.js"]) {
    const rootBytes = fs.readFileSync(path.join(root, file));
    const wwwBytes = fs.readFileSync(path.join(root, "mobile/www", file));
    assert.ok(rootBytes.equals(wwwBytes), file + " staged copy must match root");
  }
});

test("progressive JPEG: metadata between scans dropped, appended payload dropped", () => {
  const seg = (marker, payload) => [0xff, marker, 0, payload.length + 2, ...payload];
  const sos = seg(0xda, [1, 1, 0, 0, 0x3f, 0]);
  const jpg = new Uint8Array([
    0xff, 0xd8,
    ...seg(0xe1, [...enc("Exif\0\0SECRET1")]),
    ...sos, 0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33, // scan 1 + restart
    ...seg(0xfe, [...enc("SECRET2")]),                  // comment between scans
    ...seg(0xe1, [...enc("Exif\0\0SECRET3")]),
    ...sos, 0x44, 0xff, 0x00, 0x55,                     // scan 2
    0xff, 0xd9,
    ...enc("APPENDED-PAYLOAD"),
  ]);
  const cleaned = Core.stripImageMetadata(jpg).data;
  const text = Buffer.from(cleaned).toString("latin1");
  assert.ok(!text.includes("SECRET"), "inter-scan metadata must be dropped");
  assert.ok(!text.includes("APPENDED"), "appended payload must be dropped");
  assert.deepEqual([...cleaned.slice(-2)], [0xff, 0xd9]);
  assert.ok(cleaned.includes(0x44) && cleaned.includes(0x33), "both scans kept");
  const meta = Core.parseImageMetadata(jpg);
  assert.ok(meta.blocks.some((b) => b.name === "Comment (COM)"),
    "metadata view must see segments after the first scan");
});

test("JFIF APP0 without thumbnail is kept, with thumbnail is dropped", () => {
  const jfif = (tx, ty) => [0xff, 0xe0, 0, 16, ...enc("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, tx, ty];
  const sosTail = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x11, 0xff, 0xd9];
  const noThumb = new Uint8Array([0xff, 0xd8, ...jfif(0, 0), ...sosTail]);
  assert.ok(Buffer.from(Core.stripImageMetadata(noThumb).data).includes("JFIF"),
    "density bytes must not be mistaken for a thumbnail");
  // Thumbnail pixel bytes sit inside APP0, so its length covers them:
  const thumbSeg = [0xff, 0xe0, 0, 16 + 12, ...enc("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 2, 2,
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const withThumb = new Uint8Array([0xff, 0xd8, ...thumbSeg, ...sosTail]);
  assert.ok(!Buffer.from(Core.stripImageMetadata(withThumb).data).includes("JFIF"),
    "JFIF thumbnail segment must be dropped");
  assert.ok(Core.parseImageMetadata(withThumb).blocks
    .some((b) => b.name === "JFIF thumbnail (APP0)"));
});

test("Back navigation does not push history; no dead discard dialog", () => {
  const app = read("app.js");
  assert.match(app, /showView\("home", false\)/);
  assert.match(app, /replaceState\(\{ view: "home" \}/);
  assert.doesNotMatch(app, /showDiscard/);
});

test("Qwen round2 regressions", () => {
  const big = "a,b\n" + "1,2\n".repeat(150000);
  assert.ok(Core.csvToMarkdownTable(big).startsWith("| a | b |"));
  const coll = JSON.parse(Core.csvToJson("a,a,a_2\n1,2,3"));
  assert.deepEqual(Object.values(coll[0]), ["1", "2", "3"]);
  assert.equal(Object.keys(coll[0]).length, 3);
  const wide = JSON.parse(Core.csvToJson("a\n1,2,3"));
  assert.deepEqual(Object.values(wide[0]), ["1", "2", "3"]);
  assert.throws(() => Core.computeResize(100, 100, { exactWidth: -5 }), /Invalid resize/);
  assert.throws(() => Core.computeResize(100, 100, { scalePercent: NaN }), /Invalid resize/);
  assert.equal(Core.convertText("a;b\n1;2", "csv", "csv", { outDelimiter: "|" }), "\uFEFFa|b\r\n1|2\r\n");
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /plugins\.Filesystem\.writeFile/);
  assert.match(app, /already queued or running/);
  assert.match(app, /60000/);
  assert.match(app, /SOF can sit past 1 MB/);
});
