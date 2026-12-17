/* FileForge core logic by A.R.J. Pure, dependency-free, shared by the
   Android and Windows apps and by the automated tests. No network use. */
(function (global) {
  "use strict";

  var LIMITS = Object.freeze({
    maxFilesPerBatch: 100,
    maxFileBytes: 100 * 1024 * 1024,        // 100 MB per input file
    maxBatchBytes: 300 * 1024 * 1024,       // 300 MB per batch
    maxImagePixels: 80 * 1000 * 1000,       // 80 megapixels decoded
    maxImageDimension: 16384,
    maxPdfBytes: 100 * 1024 * 1024,
    maxPdfPages: 2000,
    maxZipEntries: 1000,
    maxZipUncompressedBytes: 300 * 1024 * 1024,
    maxZipEntryBytes: 100 * 1024 * 1024,
    maxTextBytes: 20 * 1024 * 1024,
    maxCsvRows: 200000,
    maxCsvColumns: 1000
  });

  /* ---------- small helpers ---------- */

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
    if (bytes < 1024) return bytes + " B";
    var units = ["KB", "MB", "GB", "TB"];
    var value = bytes / 1024;
    var i = 0;
    while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
    return (value >= 100 ? value.toFixed(0) : value.toFixed(1)) + " " + units[i];
  }

  function savingsPercent(originalBytes, outputBytes) {
    if (!originalBytes || originalBytes <= 0) return 0;
    return Math.round((1 - outputBytes / originalBytes) * 1000) / 10;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function sanitizeFilename(name, fallback) {
    var clean = String(name == null ? "" : name)
      // Strip controls and Unicode bidi/zero-width spoofing characters, so a
      // hostile name cannot visually disguise its real extension.
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "")
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/^\.+/, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/, ""); // Windows silently strips trailing dots/spaces
    if (!clean || clean === "." || clean === "..") clean = fallback || "file";
    if (clean.length > 180) {
      var dot = clean.lastIndexOf(".");
      var ext = dot > 0 ? clean.slice(dot) : "";
      // A hostile over-long "extension" must not defeat the length cap.
      if (ext.length > 32) ext = "";
      clean = (clean.slice(0, 180 - ext.length) + ext).replace(/[. ]+$/, "");
      if (!clean) clean = fallback || "file";
    }
    // Windows reserved device names (checked after truncation too).
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(clean)) clean = "_" + clean;
    return clean.slice(0, 180);
  }

  function baseName(name) {
    var clean = sanitizeFilename(name, "file");
    var dot = clean.lastIndexOf(".");
    return dot > 0 ? clean.slice(0, dot) : clean;
  }

  function extensionOf(name) {
    var clean = String(name || "");
    var dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
  }

  function uniqueName(name, taken) {
    var clean = sanitizeFilename(name, "file");
    if (!taken.has(clean.toLowerCase())) { taken.add(clean.toLowerCase()); return clean; }
    var dot = clean.lastIndexOf(".");
    var stem = dot > 0 ? clean.slice(0, dot) : clean;
    var ext = dot > 0 ? clean.slice(dot) : "";
    if (ext.length > 32) { stem = clean; ext = ""; }
    for (var i = 2; i < 10000; i += 1) {
      var suffix = " (" + i + ")" + ext;
      var candidate = stem.slice(0, Math.max(1, 180 - suffix.length)) + suffix;
      if (!taken.has(candidate.toLowerCase())) { taken.add(candidate.toLowerCase()); return candidate; }
    }
    throw new Error("Too many files with the same name.");
  }

  function toHex(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var out = "";
    for (var i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }

  /* ---------- CRC-32 (IEEE 802.3) ---------- */

  var CRC_TABLE = null;
  /* Optional Rust/WebAssembly accelerator (rust-core.js). Registered by
     the app shell after the module loads; null means JavaScript only.
     The Rust implementation is bit-identical and every failure falls
     back to crc32Js, so results never depend on WebAssembly support. */
  var rustCrc32 = null;
  function setRustCore(impl) {
    rustCrc32 = impl && typeof impl.crc32 === "function" ? impl.crc32 : null;
    return !!rustCrc32;
  }
  function rustCoreActive() { return !!rustCrc32; }
  function crc32(bytes) {
    if (rustCrc32 && bytes && bytes.length >= 65536) {
      try {
        var value = rustCrc32(bytes);
        if (Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
          return value >>> 0;
        }
      } catch (ignore) { /* fall through to the JavaScript reference */ }
    }
    return crc32Js(bytes);
  }
  function crc32Js(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n += 1) {
        var c = n;
        for (var k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC_TABLE[n] = c;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* ---------- content sniffing (magic bytes, never trust extensions) ---------- */

  function sniffType(bytes) {
    if (!bytes || bytes.length < 4) return "unknown";
    var b = bytes;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
    if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
    if (ascii(b, 0, 4) === "GIF8") return "gif";
    if (ascii(b, 0, 4) === "%PDF") return "pdf";
    if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) return "zip";
    if (b[0] === 0x1f && b[1] === 0x8b) return "gzip";
    if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") return "wav";
    if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") return "mp4-family";
    if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "mp3";
    if (isProbablyText(b)) return "text";
    return "unknown";
  }

  function ascii(bytes, start, length) {
    var out = "";
    for (var i = start; i < start + length && i < bytes.length; i += 1) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function isProbablyText(bytes) {
    var sample = Math.min(bytes.length, 4096);
    var controls = 0;
    for (var i = 0; i < sample; i += 1) {
      var c = bytes[i];
      if (c === 0) return false;
      if (c < 0x09 || (c > 0x0d && c < 0x20)) controls += 1;
    }
    return controls / sample < 0.02;
  }

  function gifFrameCount(bytes) {
    // Count image descriptor blocks; good enough to warn about animation.
    var count = 0;
    for (var i = 0; i + 1 < bytes.length; i += 1) {
      if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9) count += 1;
    }
    return Math.max(count, 1);
  }

  /* ---------- image header inspection (pre-decode safety) ---------- */

  function parseImageDimensions(bytes) {
    var type = sniffType(bytes);
    try {
      if (type === "png" && bytes.length >= 24) {
        var pv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { width: pv.getUint32(16, false), height: pv.getUint32(20, false) };
      }
      if (type === "gif" && bytes.length >= 10) {
        return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
      }
      if (type === "webp" && bytes.length >= 30) {
        var fourcc = ascii(bytes, 12, 4);
        if (fourcc === "VP8X") {
          var w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
          var h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
          return { width: w, height: h };
        }
        if (fourcc === "VP8L" && bytes[20] === 0x2f) {
          var bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
          return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
        }
        if (fourcc === "VP8 " && bytes.length >= 30) {
          return { width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
                   height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
        }
      }
      if (type === "jpeg") {
        var offset = 2;
        while (offset + 9 <= bytes.length) {
          if (bytes[offset] !== 0xff) break;
          var marker = bytes[offset + 1];
          if (marker === 0xda || marker === 0xd9) break;
          var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
          if (length < 2 || offset + 2 + length > bytes.length) break;
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { height: (bytes[offset + 5] << 8) | bytes[offset + 6],
                     width: (bytes[offset + 7] << 8) | bytes[offset + 8] };
          }
          offset += 2 + length;
        }
      }
    } catch (ignore) { /* fall through to null; decode-time checks still apply */ }
    return null;
  }

  function isAnimatedImage(bytes) {
    var type = sniffType(bytes);
    if (type === "gif") return gifFrameCount(bytes) > 1;
    if (type === "webp") {
      var cursor = 12;
      while (cursor + 8 <= bytes.length) {
        var fourcc = ascii(bytes, cursor, 4);
        if (fourcc === "ANIM" || fourcc === "ANMF") return true;
        var size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          .getUint32(cursor + 4, true);
        cursor += 8 + size + (size % 2);
      }
      return false;
    }
    if (type === "png") {
      var pos = 8;
      while (pos + 12 <= bytes.length) {
        var chunkType = ascii(bytes, pos + 4, 4);
        if (chunkType === "acTL") return true;
        if (chunkType === "IDAT" || chunkType === "IEND") return false;
        var chunkLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          .getUint32(pos, false);
        pos += 12 + chunkLength;
      }
    }
    return false;
  }

  function jpegUsesCmyk(bytes) {
    if (sniffType(bytes) !== "jpeg") return false;
    var offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      var marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2 || offset + 2 + length > bytes.length) break;
      // Adobe APP14 transform 2 means YCCK/CMYK; canvas conversion can shift color.
      if (marker === 0xee && length >= 14 && ascii(bytes, offset + 4, 5) === "Adobe" &&
          bytes[offset + 2 + length - 1] === 2) return true;
      offset += 2 + length;
    }
    return false;
  }

  /* ---------- text decoding (UTF-8 / UTF-16 / legacy single-byte) ---------- */

  function decodeTextBytes(bytes) {
    var encoding = "UTF-8";
    var text = null;
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      encoding = "UTF-16LE"; text = new TextDecoder("utf-16le").decode(bytes.subarray(2));
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      encoding = "UTF-16BE"; text = new TextDecoder("utf-16be").decode(bytes.subarray(2));
    } else {
      var body = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
        ? bytes.subarray(3) : bytes;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(body);
      } catch (ignore) {
        encoding = "Windows-1252 (legacy)";
        text = new TextDecoder("windows-1252").decode(body);
      }
    }
    if (text.indexOf("\u0000") !== -1) {
      throw new Error("This file contains NUL bytes and does not look like a text file.");
    }
    return { text: text, encoding: encoding };
  }

  /* ---------- batch validation ---------- */

  function validateBatch(files, options) {
    var opts = options || {};
    var maxFiles = opts.maxFiles || LIMITS.maxFilesPerBatch;
    var maxFile = opts.maxFileBytes || LIMITS.maxFileBytes;
    var maxBatch = opts.maxBatchBytes || LIMITS.maxBatchBytes;
    var errors = [];
    if (!files || files.length === 0) errors.push("No files were selected.");
    if (files && files.length > maxFiles) {
      errors.push("Too many files: " + files.length + " selected, the limit is " + maxFiles + " per batch.");
    }
    var total = 0;
    (files || []).forEach(function (file) {
      total += file.size || 0;
      if ((file.size || 0) > maxFile) {
        errors.push(sanitizeFilename(file.name) + " is " + formatBytes(file.size) +
          "; the per-file limit is " + formatBytes(maxFile) + ".");
      }
      if ((file.size || 0) === 0) errors.push(sanitizeFilename(file.name) + " is empty (0 B).");
    });
    if (total > maxBatch) {
      errors.push("The batch is " + formatBytes(total) + "; the limit is " + formatBytes(maxBatch) +
        " so the app stays within phone and desktop memory limits.");
    }
    return { ok: errors.length === 0, errors: errors, totalBytes: total };
  }

  /* ---------- image sizing ---------- */

  function computeResize(srcW, srcH, options) {
    var opts = options || {};
    if (!(srcW > 0 && srcH > 0)) throw new Error("Invalid image dimensions.");
    var w = srcW, h = srcH;
    if (opts.scalePercent && opts.scalePercent !== 100) {
      var scale = Math.min(400, Math.max(1, opts.scalePercent)) / 100;
      w = Math.round(srcW * scale); h = Math.round(srcH * scale);
    } else if (opts.exactWidth || opts.exactHeight) {
      if (opts.exactWidth && opts.exactHeight && !opts.keepAspect) {
        w = opts.exactWidth; h = opts.exactHeight;
      } else if (opts.exactWidth) {
        w = opts.exactWidth; h = Math.round(srcH * (opts.exactWidth / srcW));
      } else {
        h = opts.exactHeight; w = Math.round(srcW * (opts.exactHeight / srcH));
      }
    } else if (opts.maxDimension && Math.max(srcW, srcH) > opts.maxDimension) {
      var ratio = opts.maxDimension / Math.max(srcW, srcH);
      w = Math.round(srcW * ratio); h = Math.round(srcH * ratio);
    }
    w = Math.max(1, Math.min(LIMITS.maxImageDimension, w));
    h = Math.max(1, Math.min(LIMITS.maxImageDimension, h));
    if (w * h > LIMITS.maxImagePixels) {
      var shrink = Math.sqrt(LIMITS.maxImagePixels / (w * h));
      w = Math.max(1, Math.floor(w * shrink));
      h = Math.max(1, Math.floor(h * shrink));
    }
    return { width: w, height: h, changed: w !== srcW || h !== srcH };
  }

  /* ---------- PDF page ranges ---------- */

  function parsePageRanges(input, pageCount) {
    if (!Number.isInteger(pageCount) || pageCount < 1) throw new Error("The PDF has no pages.");
    var text = String(input || "").trim();
    if (!text || /^all$/i.test(text)) {
      return [Array.from({ length: pageCount }, function (_, i) { return i; })];
    }
    var groups = [];
    var parts = text.split(",");
    for (var p = 0; p < parts.length; p += 1) {
      var part = parts[p].trim();
      if (!part) continue;
      var match = part.match(/^(\d+)\s*(?:-\s*(\d*))?$/);
      if (!match) throw new Error("Invalid page range: \"" + part + "\". Use forms such as 1-3, 5, 8-.");
      var start = parseInt(match[1], 10);
      var end = match[2] === undefined ? start : (match[2] === "" ? pageCount : parseInt(match[2], 10));
      if (start < 1 || start > pageCount) throw new Error("Page " + start + " is outside 1-" + pageCount + ".");
      if (end < start || end > pageCount) throw new Error("Range " + part + " is outside 1-" + pageCount + ".");
      if (end - start + 1 > LIMITS.maxPdfPages) throw new Error("That range has too many pages.");
      var group = [];
      for (var page = start; page <= end; page += 1) group.push(page - 1);
      groups.push(group);
    }
    if (groups.length === 0) throw new Error("Enter at least one page or range.");
    return groups;
  }

  /* ---------- CSV / JSON / Markdown / text conversion ---------- */

  function parseCsv(text, delimiter) {
    var delim = delimiter || detectDelimiter(text);
    var rows = [];
    var row = [];
    var field = "";
    var inQuotes = false;
    var i = 0;
    var src = String(text).replace(/^\uFEFF/, "");
    function endField() { row.push(field); field = ""; }
    function endRow() {
      endField();
      if (row.length > LIMITS.maxCsvColumns) throw new Error("CSV has more than " + LIMITS.maxCsvColumns + " columns.");
      rows.push(row); row = [];
      if (rows.length > LIMITS.maxCsvRows + 1) throw new Error("CSV has more than " + LIMITS.maxCsvRows + " data rows."); // +1 for the header row
    }
    while (i < src.length) {
      var ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i += 1; continue;
        }
        field += ch; i += 1; continue;
      }
      if (ch === '"' && field === "") { inQuotes = true; i += 1; continue; }
      if (ch === delim) { endField(); i += 1; continue; }
      if (ch === "\r") { if (src[i + 1] === "\n") i += 1; endRow(); i += 1; continue; }
      if (ch === "\n") { endRow(); i += 1; continue; }
      field += ch; i += 1;
    }
    if (inQuotes) throw new Error("CSV ends inside a quoted field. Check for a missing closing quote.");
    if (field !== "" || row.length > 0) endRow();
    // Drop fully empty trailing rows.
    while (rows.length && rows[rows.length - 1].every(function (c) { return c === ""; })) rows.pop();
    return rows;
  }

  function detectDelimiter(text) {
    var firstLine = String(text).split(/\r?\n/, 1)[0] || "";
    var candidates = [",", ";", "\t", "|"];
    var best = ","; var bestCount = 0;
    candidates.forEach(function (candidate) {
      var count = firstLine.split(candidate).length - 1;
      if (count > bestCount) { bestCount = count; best = candidate; }
    });
    return best;
  }

  function stringifyCsv(rows, delimiter) {
    var delim = delimiter || ",";
    return rows.map(function (row) {
      return row.map(function (cell) {
        var value = cell == null ? "" : String(cell);
        // Neutralize spreadsheet formula injection in exported CSV, but keep
        // plain signed numbers (for example -5.25) as numbers: escaping them
        // silently turned numeric data into text in spreadsheets. A formula
        // hidden behind leading whitespace is still neutralized.
        var plainNumber = /^ *[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(value);
        if (!plainNumber && /^[\t\r ]*[=+\-@\t\r]/.test(value)) value = "'" + value;
        if (value.indexOf(delim) !== -1 || /["\r\n]/.test(value)) {
          return '"' + value.replace(/"/g, '""') + '"';
        }
        return value;
      }).join(delim);
    }).join("\r\n") + "\r\n";
  }

  function csvToJson(text, options) {
    var opts = options || {};
    var rows = parseCsv(text, opts.delimiter);
    if (rows.length === 0) return "[]";
    var headers = rows[0].map(function (h, idx) { return h.trim() || "column_" + (idx + 1); });
    var seen = Object.create(null);
    headers = headers.map(function (h) {
      if (seen[h]) { seen[h] += 1; return h + "_" + seen[h]; }
      seen[h] = 1; return h;
    });
    var records = rows.slice(1).map(function (row) {
      var record = Object.create(null); // a "__proto__" header stays data
      headers.forEach(function (header, idx) {
        var value = idx < row.length ? row[idx] : "";
        record[header] = opts.inferTypes ? inferValue(value) : value;
      });
      return record;
    });
    return JSON.stringify(records, null, 2);
  }

  function inferValue(value) {
    if (value === "") return null;
    if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value)) {
      var num = Number(value);
      // Keep long identifiers exact: unsafe integers stay strings instead of
      // being silently rounded (9007199254740993 must not become ...992).
      if (Number.isFinite(num) && (!Number.isInteger(num) || Number.isSafeInteger(num))) return num;
    }
    if (/^true$/i.test(value)) return true;
    if (/^false$/i.test(value)) return false;
    return value;
  }

  function jsonToCsv(text) {
    var data = parseJsonStrict(text);
    var records = Array.isArray(data) ? data : [data];
    if (records.length === 0) return "";
    records.forEach(function (record) {
      if (!record || typeof record !== "object" || Array.isArray(record)) {
        throw new Error("JSON to CSV needs an array of objects (or one object).");
      }
    });
    var headers = [];
    records.forEach(function (record) {
      Object.keys(record).forEach(function (key) {
        if (headers.indexOf(key) === -1) headers.push(key);
      });
    });
    if (headers.length > LIMITS.maxCsvColumns) throw new Error("JSON has too many distinct keys for CSV.");
    var rows = [headers].concat(records.map(function (record) {
      return headers.map(function (header) {
        var value = record[header];
        if (value == null) return "";
        if (typeof value === "object") return JSON.stringify(value);
        return String(value);
      });
    }));
    return stringifyCsv(rows);
  }

  function parseJsonStrict(text) {
    var src = String(text).replace(/^\uFEFF/, "").trim();
    if (!src) throw new Error("The input is empty.");
    try {
      return JSON.parse(src);
    } catch (error) {
      throw new Error("Invalid JSON: " + error.message);
    }
  }

  function csvToMarkdownTable(text) {
    var rows = parseCsv(text);
    if (rows.length === 0) return "";
    var width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    function cell(value) {
      return String(value == null ? "" : value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
    }
    var lines = [];
    var header = rows[0].slice();
    while (header.length < width) header.push("");
    lines.push("| " + header.map(cell).join(" | ") + " |");
    lines.push("| " + header.map(function () { return "---"; }).join(" | ") + " |");
    rows.slice(1).forEach(function (row) {
      var padded = row.slice();
      while (padded.length < width) padded.push("");
      lines.push("| " + padded.map(cell).join(" | ") + " |");
    });
    return lines.join("\n") + "\n";
  }

  function markdownToHtml(markdown) {
    // Safe subset converter: all source text is escaped first, so raw HTML
    // in the input can never inject markup into the output.
    var lines = String(markdown).replace(/\r\n?/g, "\n").split("\n");
    var html = [];
    var inCode = false;
    var codeBuffer = [];
    var listType = null;
    var paragraph = [];

    function inline(text) {
      var out = escapeHtml(text);
      out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
      out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      out = out.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
      out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
        '<a href="$2" rel="noopener noreferrer">$1</a>');
      return out;
    }
    function flushParagraph() {
      if (paragraph.length) { html.push("<p>" + inline(paragraph.join(" ")) + "</p>"); paragraph = []; }
    }
    function closeList() {
      if (listType) { html.push(listType === "ul" ? "</ul>" : "</ol>"); listType = null; }
    }

    lines.forEach(function (line) {
      if (/^```/.test(line)) {
        if (inCode) {
          html.push("<pre><code>" + escapeHtml(codeBuffer.join("\n")) + "</code></pre>");
          codeBuffer = []; inCode = false;
        } else { flushParagraph(); closeList(); inCode = true; }
        return;
      }
      if (inCode) { codeBuffer.push(line); return; }
      var heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        flushParagraph(); closeList();
        var level = heading[1].length;
        html.push("<h" + level + ">" + inline(heading[2].trim()) + "</h" + level + ">");
        return;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushParagraph(); closeList(); html.push("<hr>"); return; }
      var bullet = line.match(/^\s*[-*+]\s+(.*)$/);
      var numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (bullet || numbered) {
        flushParagraph();
        var wanted = bullet ? "ul" : "ol";
        if (listType !== wanted) { closeList(); html.push("<" + wanted + ">"); listType = wanted; }
        html.push("<li>" + inline((bullet || numbered)[1]) + "</li>");
        return;
      }
      var quote = line.match(/^>\s?(.*)$/);
      if (quote) {
        flushParagraph(); closeList();
        html.push("<blockquote><p>" + inline(quote[1]) + "</p></blockquote>");
        return;
      }
      if (line.trim() === "") { flushParagraph(); closeList(); return; }
      paragraph.push(line.trim());
    });
    if (inCode) html.push("<pre><code>" + escapeHtml(codeBuffer.join("\n")) + "</code></pre>");
    flushParagraph(); closeList();
    return html.join("\n") + "\n";
  }

  function htmlToText(html) {
    var text = String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, "");
    var entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    text = text.replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, function (whole, body) {
      if (body[0] === "#") {
        var code = body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code) : whole;
      }
      return Object.prototype.hasOwnProperty.call(entities, body) ? entities[body] : whole;
    });
    return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  function convertText(input, from, to, options) {
    var opts = options || {};
    var text = String(input == null ? "" : input);
    if (new TextEncoder().encode(text).length > LIMITS.maxTextBytes) {
      throw new Error("Text input exceeds the " + formatBytes(LIMITS.maxTextBytes) + " limit.");
    }
    var pair = from + "->" + to;
    switch (pair) {
      case "csv->json": return csvToJson(text, opts);
      case "json->csv": return jsonToCsv(text);
      case "csv->markdown": return csvToMarkdownTable(text);
      case "markdown->html": return markdownToHtml(text);
      case "html->text": return htmlToText(text);
      case "html->markdown": return htmlToText(text); // plain-text Markdown, stated honestly in the UI
      case "json->json":
        return opts.minify
          ? JSON.stringify(parseJsonStrict(text))
          : JSON.stringify(parseJsonStrict(text), null, 2) + "\n";
      case "text->markdown": return text.endsWith("\n") ? text : text + "\n";
      case "markdown->text": return htmlToText(markdownToHtml(text));
      case "csv->csv": return stringifyCsv(parseCsv(text, opts.delimiter), opts.outDelimiter || ",");
      default:
        throw new Error("Conversion from " + from + " to " + to + " is not supported. " +
          "FileForge does not claim conversions it cannot perform correctly on this device.");
    }
  }

  var TEXT_CONVERSIONS = Object.freeze([
    { from: "csv", to: "json", label: "CSV to JSON" },
    { from: "json", to: "csv", label: "JSON to CSV" },
    { from: "csv", to: "markdown", label: "CSV to Markdown table" },
    { from: "csv", to: "csv", label: "CSV cleanup and delimiter change" },
    { from: "json", to: "json", label: "JSON validate, format, or minify" },
    { from: "markdown", to: "html", label: "Markdown to HTML" },
    { from: "markdown", to: "text", label: "Markdown to plain text" },
    { from: "html", to: "text", label: "HTML to plain text" },
    { from: "text", to: "markdown", label: "Plain text to Markdown" }
  ]);

  /* ---------- ZIP create / inspect / extract (safe by construction) ---------- */

  function validateZipEntryName(name) {
    var raw = String(name == null ? "" : name);
    if (!raw) return "Entry name is empty.";
    if (raw.length > 512) return "Entry name is longer than 512 characters.";
    if (raw.indexOf("\u0000") !== -1) return "Entry name contains a NUL byte.";
    if (/^[a-zA-Z]:/.test(raw)) return "Entry name uses a Windows drive path: " + raw;
    if (raw[0] === "/" || raw[0] === "\\") return "Entry name is an absolute path: " + raw;
    if (raw.indexOf("\\") !== -1) return "Entry name uses backslash separators: " + raw;
    var segments = raw.split("/");
    for (var i = 0; i < segments.length; i += 1) {
      if (segments[i] === "..") return "Entry name escapes the archive folder (path traversal): " + raw;
      if (segments[i] === "." ) return "Entry name contains a dot segment: " + raw;
    }
    if (segments.length > 32) return "Entry path is nested deeper than 32 levels: " + raw;
    return null;
  }

  function dosDateTime(date) {
    var d = date instanceof Date ? date : new Date();
    var year = Math.min(2107, Math.max(1980, d.getFullYear()));
    var dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    return { date: dosDate, time: dosTime };
  }

  async function deflateRaw(bytes, signal) {
    if (typeof CompressionStream === "undefined") return null;
    try {
      var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      var buffer = await readStreamCapped(stream, bytes.length + 1024, signal);
      return new Uint8Array(buffer);
    } catch (error) {
      if (error && error.name === "AbortError") throw error;
      return null; // fall back to stored entries
    }
  }

  async function inflateRaw(bytes, capBytes, signal) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This device does not provide DecompressionStream, so deflated ZIP entries cannot be extracted here.");
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await readStreamCapped(stream, capBytes, signal));
  }

  async function readStreamCapped(stream, capBytes, signal) {
    var reader = stream.getReader();
    var chunks = [];
    var total = 0;
    try {
      for (;;) {
        if (signal && signal.aborted) {
          try { await reader.cancel(); } catch (ignore) { /* already closed */ }
          var aborted = new Error("Cancelled.");
          aborted.name = "AbortError";
          throw aborted;
        }
        var result = await reader.read();
        if (result.done) break;
        total += result.value.length;
        if (total > capBytes) {
          try { await reader.cancel(); } catch (ignore) { /* already closed */ }
          throw new Error("Decompressed data exceeds the safety limit of " + formatBytes(capBytes) +
            ". The archive was rejected as a possible decompression bomb.");
        }
        chunks.push(result.value);
      }
    } finally {
      try { reader.releaseLock(); } catch (ignore) { /* lock already released */ }
    }
    var out = new Uint8Array(total);
    var offset = 0;
    chunks.forEach(function (chunk) { out.set(chunk, offset); offset += chunk.length; });
    return out.buffer;
  }

  async function buildZip(entries, options) {
    var opts = options || {};
    if (!entries || entries.length === 0) throw new Error("Add at least one file to create a ZIP archive.");
    if (entries.length > LIMITS.maxZipEntries) {
      throw new Error("A ZIP archive can contain at most " + LIMITS.maxZipEntries + " entries in FileForge.");
    }
    var taken = new Set();
    var prepared = [];
    var totalBytes = 0;
    for (var i = 0; i < entries.length; i += 1) {
      if (opts.signal && opts.signal.aborted) {
        var cancelled = new Error("Cancelled."); cancelled.name = "AbortError"; throw cancelled;
      }
      var entry = entries[i];
      var data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
      totalBytes += data.length;
      if (data.length > LIMITS.maxZipEntryBytes) throw new Error(entry.name + " exceeds the per-entry ZIP limit.");
      if (totalBytes > LIMITS.maxZipUncompressedBytes) throw new Error("The ZIP contents exceed the total safety limit.");
      var name = uniqueName(sanitizeFilename(entry.name, "file"), taken);
      var problem = validateZipEntryName(name);
      if (problem) throw new Error(problem);
      var method = 0;
      var stored = data;
      if (opts.compress !== false && data.length >= 256) {
        var deflated = await deflateRaw(data, opts.signal);
        if (deflated && deflated.length < data.length) { method = 8; stored = deflated; }
      }
      prepared.push({ name: name, data: data, stored: stored, method: method, crc: crc32(data) });
      if (opts.onProgress) opts.onProgress((i + 1) / entries.length);
    }

    var encoder = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;
    var stamp = dosDateTime(opts.date);
    prepared.forEach(function (entry) {
      var nameBytes = encoder.encode(entry.name);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, entry.method, true);
      local.setUint16(10, stamp.time, true);
      local.setUint16(12, stamp.date, true);
      local.setUint32(14, entry.crc, true);
      local.setUint32(18, entry.stored.length, true);
      local.setUint32(22, entry.data.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), nameBytes, entry.stored);

      var header = new DataView(new ArrayBuffer(46));
      header.setUint32(0, 0x02014b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 20, true);
      header.setUint16(8, 0x0800, true);
      header.setUint16(10, entry.method, true);
      header.setUint16(12, stamp.time, true);
      header.setUint16(14, stamp.date, true);
      header.setUint32(16, entry.crc, true);
      header.setUint32(20, entry.stored.length, true);
      header.setUint32(24, entry.data.length, true);
      header.setUint16(28, nameBytes.length, true);
      header.setUint32(38, 0x81a40000, true); // regular file, 0644
      header.setUint32(42, offset, true);
      central.push(new Uint8Array(header.buffer), nameBytes);
      offset += 30 + nameBytes.length + entry.stored.length;
    });
    var centralSize = central.reduce(function (sum, part) { return sum + part.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, prepared.length, true);
    end.setUint16(10, prepared.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    var all = parts.concat(central, [new Uint8Array(end.buffer)]);
    var size = all.reduce(function (sum, part) { return sum + part.length; }, 0);
    var out = new Uint8Array(size);
    var cursor = 0;
    all.forEach(function (part) { out.set(part, cursor); cursor += part.length; });
    return out;
  }

  function parseZipDirectory(bytes) {
    if (!bytes || bytes.length < 22) throw new Error("This file is too small to be a ZIP archive.");
    if (bytes.length > LIMITS.maxFileBytes) throw new Error("The ZIP archive exceeds the per-file limit.");
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    var scanStart = Math.max(0, bytes.length - 22 - 65536);
    for (var i = bytes.length - 22; i >= scanStart; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error("No ZIP end-of-central-directory record was found. The file is not a valid ZIP archive.");
    var disk = view.getUint16(eocd + 4, true);
    var centralDisk = view.getUint16(eocd + 6, true);
    var countThisDisk = view.getUint16(eocd + 8, true);
    var count = view.getUint16(eocd + 10, true);
    var commentLength = view.getUint16(eocd + 20, true);
    if (eocd + 22 + commentLength !== bytes.length) {
      throw new Error("The ZIP end record does not match the file length; the archive is corrupt or has trailing data.");
    }
    if (countThisDisk !== count) throw new Error("Multi-disk ZIP archives are not supported.");
    var centralSize = view.getUint32(eocd + 12, true);
    var centralOffset = view.getUint32(eocd + 16, true);
    if (disk !== 0 || centralDisk !== 0) throw new Error("Multi-disk ZIP archives are not supported.");
    if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new Error("ZIP64 archives are not supported in FileForge. Repack the archive below the stated limits.");
    }
    if (count > LIMITS.maxZipEntries) {
      throw new Error("The archive declares " + count + " entries; the safety limit is " + LIMITS.maxZipEntries + ".");
    }
    if (centralOffset + centralSize > eocd) throw new Error("The ZIP central directory points outside the file.");

    var decoder = new TextDecoder("utf-8", { fatal: false });
    var entries = [];
    var seen = new Set();
    var totalUncompressed = 0;
    var cursor = centralOffset;
    for (var n = 0; n < count; n += 1) {
      if (cursor + 46 > centralOffset + centralSize || cursor + 46 > bytes.length ||
          view.getUint32(cursor, true) !== 0x02014b50) {
        throw new Error("The ZIP central directory is corrupt at entry " + (n + 1) + ".");
      }
      var flags = view.getUint16(cursor + 8, true);
      var method = view.getUint16(cursor + 10, true);
      var crc = view.getUint32(cursor + 16, true);
      var compressedSize = view.getUint32(cursor + 20, true);
      var uncompressedSize = view.getUint32(cursor + 24, true);
      var nameLength = view.getUint16(cursor + 28, true);
      var extraLength = view.getUint16(cursor + 30, true);
      var commentLength = view.getUint16(cursor + 32, true);
      var externalAttrs = view.getUint32(cursor + 38, true);
      var localOffset = view.getUint32(cursor + 42, true);
      var nameStart = cursor + 46;
      if (nameStart + nameLength + extraLength + commentLength > centralOffset + centralSize) {
        throw new Error("A ZIP central directory entry points outside the directory.");
      }
      var name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
      var isDirectory = name.endsWith("/");
      var unixMode = externalAttrs >>> 16;
      var fileType = unixMode & 0xf000;

      if (flags & 0x0001) throw new Error("Entry \"" + name + "\" is encrypted. FileForge does not extract encrypted ZIP entries.");
      if (method !== 0 && method !== 8) {
        throw new Error("Entry \"" + name + "\" uses unsupported compression method " + method + " (only stored and deflate are supported).");
      }
      if (fileType === 0xa000) throw new Error("Entry \"" + name + "\" is a symbolic link and was rejected for safety.");
      if (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) {
        throw new Error("Entry \"" + name + "\" is not a regular file and was rejected for safety.");
      }
      var problem = validateZipEntryName(isDirectory ? name.slice(0, -1) : name);
      if (problem) throw new Error(problem);
      var key = name.toLowerCase();
      if (seen.has(key)) throw new Error("The archive contains a duplicate entry name: " + name);
      seen.add(key);
      if (!isDirectory) {
        if (uncompressedSize > LIMITS.maxZipEntryBytes) {
          throw new Error("Entry \"" + name + "\" declares " + formatBytes(uncompressedSize) +
            " uncompressed; the per-entry limit is " + formatBytes(LIMITS.maxZipEntryBytes) + ".");
        }
        totalUncompressed += uncompressedSize;
        if (totalUncompressed > LIMITS.maxZipUncompressedBytes) {
          throw new Error("The archive declares more than " + formatBytes(LIMITS.maxZipUncompressedBytes) +
            " uncompressed in total and was rejected as a possible decompression bomb.");
        }
        // No expansion-ratio rejection: legitimately compressible data
        // (logs, sparse files) exceeds any fixed ratio, and the absolute
        // per-entry/total caps plus the actual-inflated-bytes cap during
        // extraction are what bound memory and disk use.
      }
      entries.push({
        name: name, isDirectory: isDirectory, method: method, crc: crc,
        compressedSize: compressedSize, uncompressedSize: uncompressedSize,
        localOffset: localOffset
      });
      cursor = nameStart + nameLength + extraLength + commentLength;
    }
    return { entries: entries, totalUncompressed: totalUncompressed };
  }

  async function extractZipEntry(bytes, entry, options) {
    var opts = options || {};
    if (entry.isDirectory) throw new Error("Directories have no file content to extract.");
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var offset = entry.localOffset;
    if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
      throw new Error("Entry \"" + entry.name + "\" has a corrupt local header.");
    }
    var localFlags = view.getUint16(offset + 6, true);
    var localMethod = view.getUint16(offset + 8, true);
    var localCompressed = view.getUint32(offset + 18, true);
    var localUncompressed = view.getUint32(offset + 22, true);
    if (localFlags & 0x0001) throw new Error("Entry \"" + entry.name + "\" is encrypted in its local header and was rejected.");
    if (localMethod !== entry.method) {
      throw new Error("Entry \"" + entry.name + "\" has a mismatched local compression method and was rejected.");
    }
    // Sizes may be zero in the local header when a data descriptor is used;
    // when present they must agree with the central directory.
    if ((localCompressed && localCompressed !== entry.compressedSize) ||
        (localUncompressed && localUncompressed !== entry.uncompressedSize)) {
      throw new Error("Entry \"" + entry.name + "\" has mismatched local sizes and was rejected.");
    }
    var nameLength = view.getUint16(offset + 26, true);
    var extraLength = view.getUint16(offset + 28, true);
    // The local header must name the same entry as the central directory;
    // a mismatch is a classic parser-differential smuggling trick.
    var localName = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    if (localName !== entry.name) {
      throw new Error("Entry \"" + entry.name + "\" has a mismatched local header name and was rejected.");
    }
    var dataStart = offset + 30 + nameLength + extraLength;
    var dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.length) throw new Error("Entry \"" + entry.name + "\" extends beyond the archive.");
    var compressed = bytes.subarray(dataStart, dataEnd);
    var data;
    if (entry.method === 0) {
      data = new Uint8Array(compressed);
    } else {
      // Cap actual inflated bytes, not only the declared header size.
      data = await inflateRaw(compressed, Math.min(LIMITS.maxZipEntryBytes, entry.uncompressedSize + 1), opts.signal);
    }
    if (data.length !== entry.uncompressedSize) {
      throw new Error("Entry \"" + entry.name + "\" inflated to " + data.length +
        " bytes but declares " + entry.uncompressedSize + ". The archive is corrupt or hostile.");
    }
    if (crc32(data) !== entry.crc) {
      throw new Error("Entry \"" + entry.name + "\" failed its CRC-32 integrity check.");
    }
    return data;
  }

  /* ---------- image metadata: view and lossless clean ---------- */

  function readExifFields(tiff) {
    // Minimal, bounds-checked TIFF/EXIF reader. Returns display fields only.
    var fields = {};
    try {
      if (tiff.length < 8) return fields;
      var little;
      if (tiff[0] === 0x49 && tiff[1] === 0x49) little = true;
      else if (tiff[0] === 0x4d && tiff[1] === 0x4d) little = false;
      else return fields;
      var view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
      var u16 = function (o) { return view.getUint16(o, little); };
      var u32 = function (o) { return view.getUint32(o, little); };
      if (u16(2) !== 42) return fields;
      var typeSizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      var tagNames = {
        0x010f: "Camera make", 0x0110: "Camera model", 0x0112: "Orientation",
        0x0131: "Software", 0x0132: "Date and time", 0x013b: "Artist",
        0x8298: "Copyright", 0x9003: "Date taken", 0xa002: "Pixel width",
        0xa003: "Pixel height", 0xa430: "Camera owner", 0xa431: "Body serial number",
        0xa435: "Lens serial number", 0x8827: "ISO", 0x829a: "Exposure time",
        0x829d: "F-number", 0x920a: "Focal length"
      };
      function readValue(entryOffset, type, count) {
        var size = (typeSizes[type] || 1) * count;
        var valueOffset = size <= 4 ? entryOffset + 8 : u32(entryOffset + 8);
        if (valueOffset + size > tiff.length) return null;
        if (type === 2) {
          var text = "";
          for (var i = 0; i < count; i += 1) {
            var code = tiff[valueOffset + i];
            if (code === 0) break;
            text += String.fromCharCode(code);
          }
          return text.trim();
        }
        if (type === 3 && count >= 1) return u16(valueOffset);
        if (type === 4 && count >= 1) return u32(valueOffset);
        if (type === 5 && count >= 1) {
          var num = u32(valueOffset); var den = u32(valueOffset + 4);
          return den ? Math.round((num / den) * 1000) / 1000 : null;
        }
        if (type === 10 && count >= 1) {
          var snum = view.getInt32(valueOffset, little);
          var sden = view.getInt32(valueOffset + 4, little);
          return sden ? Math.round((snum / sden) * 1000) / 1000 : null;
        }
        return null;
      }
      function readIfd(offset, depth) {
        if (depth > 4 || offset + 2 > tiff.length || offset < 0) return;
        var count = u16(offset);
        if (count > 512) return;
        for (var i = 0; i < count; i += 1) {
          var entry = offset + 2 + i * 12;
          if (entry + 12 > tiff.length) return;
          var tag = u16(entry);
          var type = u16(entry + 2);
          var valueCount = u32(entry + 4);
          if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) {
            var sub = readValue(entry, type, valueCount);
            if (typeof sub === "number") {
              if (tag === 0x8825) fields["GPS data present"] = "Yes";
              readIfd(sub, depth + 1);
            }
            continue;
          }
          if (tagNames[tag]) {
            var value = readValue(entry, type, valueCount);
            if (value !== null && value !== "") fields[tagNames[tag]] = String(value);
          }
          if (tag === 0x0002 || tag === 0x0004) fields["GPS coordinates present"] = "Yes";
        }
      }
      readIfd(u32(4), 0);
    } catch (ignore) {
      // Malformed EXIF must never break viewing the file; fields stay partial.
    }
    return fields;
  }

  function parseImageMetadata(bytes) {
    var type = sniffType(bytes);
    var result = { type: type, fields: {}, blocks: [], hasMetadata: false, hasGps: false };
    if (type === "jpeg") {
      var offset = 2;
      while (offset + 4 <= bytes.length) {
        if (bytes[offset] !== 0xff) break;
        var marker = bytes[offset + 1];
        if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS: pixel data follows
        var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (length < 2 || offset + 2 + length > bytes.length) break;
        var payload = bytes.subarray(offset + 4, offset + 2 + length);
        var label = null;
        if (marker === 0xe1 && ascii(payload, 0, 4) === "Exif") {
          label = "EXIF (APP1)";
          Object.assign(result.fields, readExifFields(payload.subarray(6)));
        } else if (marker === 0xe1 && ascii(payload, 0, 4) === "http") label = "XMP (APP1)";
        else if (marker === 0xed) label = "IPTC / Photoshop (APP13)";
        else if (marker === 0xfe) {
          label = "Comment (COM)";
          result.fields["Comment"] = new TextDecoder().decode(payload).slice(0, 200);
        } else if (marker === 0xe2 && ascii(payload, 0, 11) === "ICC_PROFILE") label = "ICC color profile (APP2)";
        else if (marker === 0xe2) label = "Multi-picture / extension data (APP2)";
        else if (marker === 0xe0 && ascii(payload, 0, 4) === "JFXX") label = "JFIF extension thumbnail (APP0)";
        else if (marker >= 0xe0 && marker <= 0xef) label = "APP" + (marker - 0xe0) + " segment";
        if (label) result.blocks.push({ name: label, bytes: length + 2 });
        offset += 2 + length;
      }
    } else if (type === "png") {
      var pos = 8;
      while (pos + 12 <= bytes.length) {
        var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var chunkLength = view.getUint32(pos, false);
        var chunkType = ascii(bytes, pos + 4, 4);
        if (pos + 12 + chunkLength > bytes.length) break;
        var data = bytes.subarray(pos + 8, pos + 8 + chunkLength);
        if (chunkType === "IHDR" && chunkLength >= 8) {
          result.fields["Pixel width"] = String(view.getUint32(pos + 8, false));
          result.fields["Pixel height"] = String(view.getUint32(pos + 12, false));
        }
        if (chunkType === "eXIf") {
          result.blocks.push({ name: "EXIF (eXIf)", bytes: chunkLength + 12 });
          Object.assign(result.fields, readExifFields(data));
        } else if (chunkType === "tEXt" || chunkType === "iTXt" || chunkType === "zTXt") {
          result.blocks.push({ name: "Text (" + chunkType + ")", bytes: chunkLength + 12 });
          var zero = data.indexOf(0);
          if (zero > 0) {
            var key = new TextDecoder().decode(data.subarray(0, zero)).slice(0, 60);
            if (chunkType === "tEXt") {
              result.fields[key] = new TextDecoder().decode(data.subarray(zero + 1)).slice(0, 200);
            } else {
              result.fields[key] = "(encoded text chunk)";
            }
          }
        } else if (chunkType === "tIME") {
          result.blocks.push({ name: "Modification time (tIME)", bytes: chunkLength + 12 });
        } else if (chunkType === "iCCP") {
          result.blocks.push({ name: "ICC color profile (iCCP)", bytes: chunkLength + 12 });
        } else if (["IHDR","PLTE","IDAT","IEND","tRNS","gAMA","cHRM","sRGB","sBIT",
                    "bKGD","pHYs","hIST","sPLT","acTL","fcTL","fdAT"].indexOf(chunkType) === -1) {
          result.blocks.push({ name: "Unknown chunk (" + chunkType + ")", bytes: chunkLength + 12 });
        }
        pos += 12 + chunkLength;
        if (chunkType === "IEND") break;
      }
    } else if (type === "webp") {
      var cursor = 12;
      while (cursor + 8 <= bytes.length) {
        var fourcc = ascii(bytes, cursor, 4);
        var riffView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var chunkSize = riffView.getUint32(cursor + 4, true);
        if (cursor + 8 + chunkSize > bytes.length) break;
        var chunkData = bytes.subarray(cursor + 8, cursor + 8 + chunkSize);
        if (fourcc === "EXIF") {
          result.blocks.push({ name: "EXIF chunk", bytes: chunkSize + 8 });
          Object.assign(result.fields, readExifFields(chunkData));
        } else if (fourcc === "XMP ") result.blocks.push({ name: "XMP chunk", bytes: chunkSize + 8 });
        else if (fourcc === "ICCP") result.blocks.push({ name: "ICC color profile (ICCP)", bytes: chunkSize + 8 });
        else if (["VP8 ","VP8L","VP8X","ALPH","ANIM","ANMF"].indexOf(fourcc) === -1) {
          result.blocks.push({ name: "Unknown chunk (" + fourcc.trim() + ")", bytes: chunkSize + 8 });
        }
        cursor += 8 + chunkSize + (chunkSize % 2);
      }
    } else {
      throw new Error("Metadata viewing supports JPEG, PNG, and WebP images. This file was detected as: " + type + ".");
    }
    result.hasGps = Boolean(result.fields["GPS data present"] || result.fields["GPS coordinates present"]);
    result.hasMetadata = result.blocks.some(function (block) {
      return !/ICC color profile/.test(block.name);
    });
    return result;
  }

  function stripImageMetadata(bytes, options) {
    // Lossless container surgery: pixel streams are copied byte for byte.
    var opts = options || {};
    var keepIcc = opts.keepIcc !== false;
    var type = sniffType(bytes);
    var removed = [];
    var out;
    if (type === "jpeg") {
      var parts = [bytes.subarray(0, 2)];
      var offset = 2;
      var copiedRest = false;
      while (offset + 4 <= bytes.length) {
        if (bytes[offset] !== 0xff) break;
        var marker = bytes[offset + 1];
        if (marker === 0xd9) {
          parts.push(bytes.subarray(offset, offset + 2));
          copiedRest = true;
          break;
        }
        if (marker === 0xda) {
          // Copy the scan only up to the real end-of-image marker. Anything
          // appended after EOI (a classic hiding place for payloads and
          // metadata) is dropped, never carried into the cleaned file.
          var end = -1;
          for (var scan = offset + 2; scan + 1 < bytes.length; scan += 1) {
            if (bytes[scan] === 0xff && bytes[scan + 1] === 0xd9) { end = scan + 2; break; }
            if (bytes[scan] === 0xff && bytes[scan + 1] === 0x00) scan += 1;
          }
          if (end === -1) throw new Error("This JPEG has no end-of-image marker; metadata cleaning was stopped to avoid corrupting it.");
          parts.push(bytes.subarray(offset, end));
          copiedRest = true;
          break;
        }
        var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (length < 2 || offset + 2 + length > bytes.length) break;
        var segment = bytes.subarray(offset, offset + 2 + length);
        var payload = bytes.subarray(offset + 4, offset + 2 + length);
        var isIcc = marker === 0xe2 && ascii(payload, 0, 11) === "ICC_PROFILE";
        var jfifThumb = marker === 0xe0 && (ascii(payload, 0, 4) === "JFXX" ||
          (ascii(payload, 0, 4) === "JFIF" && payload.length >= 12 && (payload[10] > 0 || payload[11] > 0)));
        // APP2 non-ICC (multi-picture extensions) can embed extra images and
        // metadata, so it is dropped like every other APPn block.
        var drop = marker === 0xe1 || marker === 0xed || marker === 0xfe || jfifThumb ||
          (marker === 0xe2 && !isIcc) ||
          (marker >= 0xe3 && marker <= 0xef) || (isIcc && !keepIcc);
        if (drop) removed.push("JPEG segment 0xFF" + marker.toString(16).toUpperCase());
        else parts.push(segment);
        offset += 2 + length;
      }
      if (!copiedRest) throw new Error("This JPEG appears truncated; metadata cleaning was stopped to avoid corrupting it.");
      out = concatBytes(parts);
    } else if (type === "png") {
      var pngParts = [bytes.subarray(0, 8)];
      var pos = 8;
      var sawEnd = false;
      while (pos + 12 <= bytes.length) {
        var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var chunkLength = view.getUint32(pos, false);
        var chunkType = ascii(bytes, pos + 4, 4);
        if (pos + 12 + chunkLength > bytes.length) break;
        // Allowlist: unknown ancillary chunks can carry arbitrary metadata.
        var keepChunk = ["IHDR","PLTE","IDAT","IEND","tRNS","gAMA","cHRM","sRGB","sBIT",
          "bKGD","pHYs","hIST","sPLT","acTL","fcTL","fdAT"].indexOf(chunkType) !== -1;
        var dropChunk = !keepChunk && !(chunkType === "iCCP" && keepIcc);
        if (dropChunk) removed.push("PNG " + chunkType + " chunk");
        else pngParts.push(bytes.subarray(pos, pos + 12 + chunkLength));
        pos += 12 + chunkLength;
        if (chunkType === "IEND") { sawEnd = true; break; }
      }
      if (!sawEnd) throw new Error("This PNG appears truncated; metadata cleaning was stopped to avoid corrupting it.");
      out = concatBytes(pngParts);
    } else if (type === "webp") {
      var webpParts = [];
      var cursor = 12;
      var vp8xIndex = -1;
      while (cursor + 8 <= bytes.length) {
        var fourcc = ascii(bytes, cursor, 4);
        var riffView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var chunkSize = riffView.getUint32(cursor + 4, true);
        var padded = chunkSize + (chunkSize % 2);
        if (cursor + 8 + padded > bytes.length) break;
        var keepWebp = ["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF"].indexOf(fourcc) !== -1;
        var dropWebp = !keepWebp && !(fourcc === "ICCP" && keepIcc);
        if (dropWebp) removed.push("WebP " + fourcc.trim() + " chunk");
        else {
          if (fourcc === "VP8X") vp8xIndex = webpParts.length;
          webpParts.push(new Uint8Array(bytes.subarray(cursor, cursor + 8 + padded)));
        }
        cursor += 8 + padded;
      }
      if (webpParts.length === 0) throw new Error("This WebP appears truncated; metadata cleaning was stopped.");
      if (vp8xIndex >= 0 && webpParts[vp8xIndex].length > 8) {
        // Clear EXIF (0x08), XMP (0x04) and, if dropped, ICC (0x20) flags.
        var flagsByte = webpParts[vp8xIndex][8];
        flagsByte &= ~(0x08 | 0x04);
        if (!keepIcc) flagsByte &= ~0x20;
        webpParts[vp8xIndex][8] = flagsByte;
      }
      var body = concatBytes(webpParts);
      var header = new Uint8Array(12);
      header.set(bytes.subarray(0, 4), 0);
      new DataView(header.buffer).setUint32(4, 4 + body.length, true);
      header.set(bytes.subarray(8, 12), 8);
      out = concatBytes([header, body]);
    } else {
      throw new Error("Metadata cleaning supports JPEG, PNG, and WebP images. This file was detected as: " + type + ".");
    }
    return { data: out, removed: removed, type: type };
  }

  function concatBytes(parts) {
    var total = parts.reduce(function (sum, part) { return sum + part.length; }, 0);
    var out = new Uint8Array(total);
    var offset = 0;
    parts.forEach(function (part) { out.set(part, offset); offset += part.length; });
    return out;
  }

  var api = {
    LIMITS: LIMITS,
    formatBytes: formatBytes,
    savingsPercent: savingsPercent,
    escapeHtml: escapeHtml,
    sanitizeFilename: sanitizeFilename,
    baseName: baseName,
    extensionOf: extensionOf,
    uniqueName: uniqueName,
    toHex: toHex,
    crc32: crc32,
    crc32Js: crc32Js,
    setRustCore: setRustCore,
    rustCoreActive: rustCoreActive,
    sniffType: sniffType,
    gifFrameCount: gifFrameCount,
    validateBatch: validateBatch,
    computeResize: computeResize,
    parsePageRanges: parsePageRanges,
    parseCsv: parseCsv,
    stringifyCsv: stringifyCsv,
    csvToJson: csvToJson,
    jsonToCsv: jsonToCsv,
    csvToMarkdownTable: csvToMarkdownTable,
    markdownToHtml: markdownToHtml,
    htmlToText: htmlToText,
    convertText: convertText,
    TEXT_CONVERSIONS: TEXT_CONVERSIONS,
    validateZipEntryName: validateZipEntryName,
    buildZip: buildZip,
    parseZipDirectory: parseZipDirectory,
    extractZipEntry: extractZipEntry,
    parseImageDimensions: parseImageDimensions,
    isAnimatedImage: isAnimatedImage,
    jpegUsesCmyk: jpegUsesCmyk,
    decodeTextBytes: decodeTextBytes,
    parseImageMetadata: parseImageMetadata,
    stripImageMetadata: stripImageMetadata,
    concatBytes: concatBytes
  };

  global.FileForgeCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
