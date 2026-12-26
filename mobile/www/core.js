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
    maxPageRangeGroups: 100,
    maxZipEntries: 1000,
    maxZipUncompressedBytes: 300 * 1024 * 1024,
    maxZipEntryBytes: 100 * 1024 * 1024,
    maxTextBytes: 20 * 1024 * 1024,
    maxCsvRows: 200000,
    maxCsvColumns: 1000,
    maxCsvCells: 2000000,
    maxTextOutputBytes: 64 * 1024 * 1024,
    // Finished results are kept as live Blobs until cleared, so retained
    // outputs need an aggregate cap of their own: batch caps alone let
    // repeated batches accumulate gigabytes in the WebView.
    maxRetainedOutputBytes: 300 * 1024 * 1024,
    maxRetainedOutputBytesAndroid: 128 * 1024 * 1024,
    maxAndroidDecodePixels: 50 * 1000 * 1000
  });

  /* Decide whether a new result fits the retained-outputs cap. Oldest
     already-saved results may be evicted to make room; unsaved results
     are never dropped silently, so if they alone fill the cap the new
     result is refused and the caller must say so honestly. */
  function planOutputRetention(outputs, incomingBytes, capBytes) {
    var list = outputs || [];
    var total = 0;
    list.forEach(function (output) { total += (output.blob && output.blob.size) || 0; });
    var evict = [];
    var index = 0;
    while (total + incomingBytes > capBytes && index < list.length) {
      var candidate = list[index];
      index += 1;
      if (!candidate.saved) continue;
      evict.push(candidate);
      total -= (candidate.blob && candidate.blob.size) || 0;
    }
    /* A single result may exceed the aggregate cap up to the batch cap
       plus container overhead (ZIP headers, PDF structure): the desktop
       cap equals the maximum ZIP payload, so without this a maximum-size
       archive could never be kept at all. Only when nothing unsaved is
       retained; the aggregate cap still governs everything else. */
    var singleLimit = LIMITS.maxBatchBytes + 2 * 1024 * 1024;
    return {
      ok: total + incomingBytes <= capBytes ||
        (total === 0 && incomingBytes <= singleLimit),
      evict: evict,
      retainedBytes: total,
      capBytes: capBytes
    };
  }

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
      .replace(/[\u0000-\u001f\u007f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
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
      // A 4-component SOF is CMYK/YCCK even without an Adobe APP14 marker;
      // embedding it raw would produce wrong colors in the PDF.
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].indexOf(marker) !== -1 &&
          length >= 8 && bytes[offset + 9] === 4) return true;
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

  function parseExpectedHash(input) {
    // Accept a bare checksum, "SHA-256: <hex>", or a sha256sum line
    // "<hex>  filename". The longest hex run wins, so hex letters in a
    // label or filename cannot pollute the expected value.
    var runs = String(input || "").toLowerCase().match(/[0-9a-f]+/g) || [];
    var best = "";
    runs.forEach(function (run) { if (run.length > best.length) best = run; });
    return best;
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
      if ((file.size || 0) === 0 && !opts.allowEmpty) errors.push(sanitizeFilename(file.name) + " is empty (0 B).");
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
    ["scalePercent","exactWidth","exactHeight","maxDimension"].forEach(function (k) {
      if (opts[k] !== undefined && opts[k] !== 0 && !(Number.isFinite(opts[k]) && opts[k] > 0))
        throw new Error("Invalid resize value: " + k + " must be a positive number.");
    });
    /* An exact dimension over the cap must fail honestly instead of
       being silently clamped to a different size than the user typed. */
    ["exactWidth", "exactHeight"].forEach(function (k) {
      if (opts[k] && opts[k] > LIMITS.maxImageDimension)
        throw new Error("Invalid resize value: " + k + " must be at most " +
          LIMITS.maxImageDimension + " pixels.");
    });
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
    if (parts.length > LIMITS.maxPageRangeGroups) {
      throw new Error("Too many page ranges: the limit is " + LIMITS.maxPageRangeGroups +
        " groups, so split cannot create thousands of PDFs at once.");
    }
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
    var cellCount = 0;
    var row = [];
    var field = "";
    var inQuotes = false;
    var i = 0;
    var src = String(text).replace(/^\uFEFF/, "");
    function endField() { row.push(field); field = ""; }
    function endRow() {
      endField();
      if (row.length > LIMITS.maxCsvColumns) throw new Error("CSV has more than " + LIMITS.maxCsvColumns + " columns.");
      cellCount += row.length;
      if (cellCount > LIMITS.maxCsvCells) throw new Error("CSV has more than " + LIMITS.maxCsvCells + " cells. Split it into smaller files.");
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
    // Quote-aware: delimiters inside a quoted field (for example commas in
    // a quoted header of a semicolon CSV) must not vote, and a newline
    // inside quotes does not end the first logical row.
    var src = String(text).replace(/^\uFEFF/, "");
    var candidates = [",", ";", "\t", "|"];
    var counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
    var inQuotes = false;
    var fieldStart = true;
    for (var i = 0; i < src.length; i += 1) {
      var ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { i += 1; continue; }
          inQuotes = false;
        }
        continue;
      }
      if (ch === '"' && fieldStart) { inQuotes = true; fieldStart = false; continue; }
      if (ch === "\n" || ch === "\r") break;
      if (candidates.indexOf(ch) !== -1) { counts[ch] += 1; fieldStart = true; continue; }
      fieldStart = false;
    }
    var best = ","; var bestCount = 0;
    candidates.forEach(function (candidate) {
      if (counts[candidate] > bestCount) { bestCount = counts[candidate]; best = candidate; }
    });
    return best;
  }

  function stringifyCsv(rows, delimiter) {
    var delim = delimiter || ",";
    // UTF-8 BOM: without it Excel guesses a legacy code page and non-ASCII
    // text (for example Persian) opens as mojibake. parseCsv strips it.
    return "\uFEFF" + rows.map(function (row) {
      return row.map(function (cell) {
        var value = cell == null ? "" : String(cell);
        // Neutralize spreadsheet formula injection in exported CSV, but keep
        // plain signed numbers (for example -5.25) as numbers: escaping them
        // silently turned numeric data into text in spreadsheets. A formula
        // hidden behind leading whitespace is still neutralized.
        var plainNumber = /^[\s\uFEFF]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(value);
        // \s covers ASCII space/tab/newline plus Unicode spaces some
        // spreadsheet parsers trim before deciding a cell is a formula.
        if (!plainNumber && /^[\s\uFEFF\u200B-\u200D]*[=+\-@]/.test(value)) value = "'" + value;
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
    // Rows wider than the header must not silently lose trailing cells.
    var widest = headers.length;
    rows.forEach(function (r) { if (r.length > widest) widest = r.length; });
    while (headers.length < widest) headers.push("column_" + (headers.length + 1));
    var seen = Object.create(null);
    headers = headers.map(function (h) {
      var name = h, n = 1;
      while (seen[name]) { n += 1; name = h + "_" + n; }
      seen[name] = 1; return name;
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
    /* Row cap as well as the cell cap below: millions of empty records
       have zero headers, so records x headers stays 0 and the cell cap
       never fires while the row array explodes in memory. */
    if (records.length > LIMITS.maxCsvRows)
      throw new Error("JSON has more than " + LIMITS.maxCsvRows + " records. Split it into smaller files.");
    records.forEach(function (record) {
      if (!record || typeof record !== "object" || Array.isArray(record)) {
        throw new Error("JSON to CSV needs an array of objects (or one object).");
      }
    });
    /* Header union in first-seen order, with a Set for membership and
       the column cap enforced inside the loop: an indexOf scan checked
       only after the full union is O(distinct^2), so 200000 records
       each carrying a distinct key would hang long before the cap
       below could refuse them. Throwing as soon as the cap is crossed
       keeps hostile input fast to reject. */
    var headers = [];
    var seenHeaders = new Set();
    for (var r = 0; r < records.length; r += 1) {
      var keys = Object.keys(records[r]);
      for (var k = 0; k < keys.length; k += 1) {
        if (seenHeaders.has(keys[k])) continue;
        if (headers.length >= LIMITS.maxCsvColumns)
          throw new Error("JSON has too many distinct keys for CSV.");
        seenHeaders.add(keys[k]);
        headers.push(keys[k]);
      }
    }
    if (records.length * headers.length > LIMITS.maxCsvCells)
      throw new Error("JSON would produce more than " + LIMITS.maxCsvCells + " CSV cells. Split it into smaller files.");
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
    var width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; }); // loop: apply() RangeErrors near maxCsvRows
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
      return linkify(out);
    }
    // Linear-time equivalent of replacing /\[([^\]]+)\]\((https?:[^)\s]+)\)/g.
    // That regex is quadratic on hostile input (e.g. "[" repeated, or a
    // link opener repeated with no closing paren): each failed match
    // rescans to end of text, so a few hundred KB hangs conversion for
    // seconds and the 20 MB text cap would hang for minutes. Precomputed
    // delimiter positions + binary search keep every attempt O(log n).
    function linkify(text) {
      if (text.indexOf("](") === -1) return text;
      var paren = [], space = [], bracket = [], linkClose = [];
      for (var i = 0; i < text.length; i += 1) {
        var ch = text[i];
        if (ch === ")") paren.push(i);
        else if (ch === "]") {
          bracket.push(i);
          if (text[i + 1] === "(") linkClose.push(i);
        } else if (/\s/.test(ch)) space.push(i);
      }
      function nextAt(arr, from) {
        var lo = 0, hi = arr.length;
        while (lo < hi) {
          var mid = (lo + hi) >> 1;
          if (arr[mid] < from) lo = mid + 1; else hi = mid;
        }
        return lo < arr.length ? arr[lo] : -1;
      }
      var out = "", pos = 0;
      while (pos < text.length) {
        var open = text.indexOf("[", pos);
        if (open === -1) break;
        var close = nextAt(linkClose, open + 1);
        if (close === -1) break;
        var urlStart = close + 2;
        var end = nextAt(paren, urlStart);
        if (end === -1) break;
        var scheme = text.startsWith("https:", urlStart) ? 6
          : (text.startsWith("http:", urlStart) ? 5 : 0);
        var ws = nextAt(space, urlStart);
        var stray = nextAt(bracket, open + 1);
        if (close > open + 1 && stray === close && scheme &&
            end > urlStart + scheme && (ws === -1 || ws > end)) {
          out += text.slice(pos, open) + '<a href="' + text.slice(urlStart, end) +
            '" rel="noopener noreferrer">' + text.slice(open + 1, close) + "</a>";
          pos = end + 1;
        } else {
          out += text.slice(pos, open + 1);
          pos = open + 1;
        }
      }
      return out + text.slice(pos);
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

  // Linear-time equivalent of text.replace(/<tag[\s\S]*?<\/tag>/gi, "").
  // The regex is quadratic when many <tag> opens have no closing tag:
  // every failed match rescans to end of text.
  function stripBlocks(text, tag) {
    // ASCII-only case fold: toLowerCase() can change string length
    // (U+0130 becomes two code units), which shifts every index found
    // in the lowered copy and leaks script/style content into the text.
    var lower = text.replace(/[A-Z]/g, function (c) { return c.toLowerCase(); });
    var open = "<" + tag, close = "</" + tag + ">";
    var out = "", pos = 0;
    for (;;) {
      var start = lower.indexOf(open, pos);
      if (start === -1) break;
      var end = lower.indexOf(close, start + open.length);
      if (end === -1) break;
      out += text.slice(pos, start);
      pos = end + close.length;
    }
    return out + text.slice(pos);
  }
  // Linear-time equivalent of text.replace(/<[^>]+>/g, ""), which is
  // quadratic on input such as "<" repeated with no ">".
  function stripTags(text) {
    var out = "", pos = 0;
    while (pos < text.length) {
      var start = text.indexOf("<", pos);
      if (start === -1) break;
      var end = text.indexOf(">", start + 1);
      if (end === -1) break;
      if (end === start + 1) { // "<>" is not a tag; keep it verbatim
        out += text.slice(pos, start + 1);
        pos = start + 1;
        continue;
      }
      out += text.slice(pos, start);
      pos = end + 1;
    }
    return out + text.slice(pos);
  }

  function htmlToText(html) {
    var text = stripTags(stripBlocks(stripBlocks(String(html), "script"), "style")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, "\n"));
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
    var result;
    switch (pair) {
      case "csv->json": result = csvToJson(text, opts); break;
      case "json->csv": result = jsonToCsv(text); break;
      case "csv->markdown": result = csvToMarkdownTable(text); break;
      case "markdown->html": result = markdownToHtml(text); break;
      case "html->text": result = htmlToText(text); break;
      case "html->markdown": result = htmlToText(text); break; // plain-text Markdown, stated honestly in the UI
      case "json->json":
        result = opts.minify
          ? JSON.stringify(parseJsonStrict(text))
          : JSON.stringify(parseJsonStrict(text), null, 2) + "\n";
        break;
      case "text->markdown": result = text.endsWith("\n") ? text : text + "\n"; break;
      case "markdown->text": result = htmlToText(markdownToHtml(text)); break;
      case "csv->csv": result = stringifyCsv(parseCsv(text, opts.delimiter), opts.outDelimiter || ","); break;
      default:
        throw new Error("Conversion from " + from + " to " + to + " is not supported. " +
          "FileForge does not claim conversions it cannot perform correctly on this device.");
    }
    if (new TextEncoder().encode(result).length > LIMITS.maxTextOutputBytes)
      throw new Error("That conversion would produce over " + formatBytes(LIMITS.maxTextOutputBytes) +
        " of text. Split the input into smaller files.");
    return result;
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
      // ZIP entry names are case-sensitive: "A.txt" and "a.txt" are two
      // distinct valid entries. Only exact duplicates are rejected;
      // extraction output names are uniquified case-insensitively, so a
      // case-insensitive filesystem still cannot be overwritten.
      if (seen.has(name)) throw new Error("The archive contains a duplicate entry name: " + name);
      seen.add(name);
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
      function readIfd(offset, depth, isGpsIfd) {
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
              readIfd(sub, depth + 1, tag === 0x8825);
            }
            continue;
          }
          if (tagNames[tag]) {
            var value = readValue(entry, type, valueCount);
            if (value !== null && value !== "") fields[tagNames[tag]] = String(value);
          }
          /* Tags 0x0002/0x0004 mean GPS latitude/longitude only inside
             the GPS sub-IFD; in other IFDs they are unrelated tags and
             must not produce a false GPS warning. */
          if (isGpsIfd && (tag === 0x0002 || tag === 0x0004))
            fields["GPS coordinates present"] = "Yes";
        }
      }
      readIfd(u32(4), 0);
    } catch (ignore) {
      // Malformed EXIF must never break viewing the file; fields stay partial.
    }
    return fields;
  }

  // Index of the marker that ends an entropy-coded JPEG scan starting at
  // `start`, or -1 if the scan runs to the end of the file. Stuffed 0xFF00
  // bytes and restart markers (0xFFD0-0xFFD7) are scan data, not markers.
  function jpegScanEnd(bytes, start) {
    for (var i = start; i + 1 < bytes.length; i += 1) {
      if (bytes[i] !== 0xff) continue;
      var next = bytes[i + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 1; continue; }
      if (next === 0xff) continue; // fill byte before a marker
      return i;
    }
    return -1;
  }

  function parseImageMetadata(bytes) {
    var type = sniffType(bytes);
    var result = { type: type, fields: {}, blocks: [], hasMetadata: false, hasGps: false };
    if (type === "jpeg") {
      var offset = 2;
      while (offset + 4 <= bytes.length) {
        if (bytes[offset] !== 0xff) break;
        var marker = bytes[offset + 1];
        if (marker === 0xd9) break; // EOI
        if (offset + 4 > bytes.length) break;
        var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (length < 2 || offset + 2 + length > bytes.length) break;
        if (marker === 0xda) {
          // SOS: skip the entropy-coded scan to the next real marker.
          // Progressive JPEGs interleave further segments (and metadata)
          // between scans, so viewing must not stop at the first scan.
          offset = jpegScanEnd(bytes, offset + 2 + length);
          if (offset === -1) break;
          continue;
        }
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
        else if (marker === 0xe0 && ascii(payload, 0, 4) === "JFIF" && payload.length >= 14 &&
                 (payload[12] > 0 || payload[13] > 0)) label = "JFIF thumbnail (APP0)";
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
      while (offset + 2 <= bytes.length) {
        if (bytes[offset] !== 0xff) break;
        var marker = bytes[offset + 1];
        if (marker === 0xd9) {
          parts.push(bytes.subarray(offset, offset + 2));
          copiedRest = true;
          break;
        }
        if (offset + 4 > bytes.length) break;
        var length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (length < 2 || offset + 2 + length > bytes.length) break;
        if (marker === 0xda) {
          // SOS: copy the scan header and entropy data up to the next real
          // marker, then keep walking. Progressive JPEGs place more scans
          // and segments after the first scan; metadata between scans must
          // still be dropped, and anything appended after the final EOI
          // (a classic payload hiding place) is never copied.
          var end = jpegScanEnd(bytes, offset + 2 + length);
          if (end === -1) throw new Error("This JPEG has no end-of-image marker; metadata cleaning was stopped to avoid corrupting it.");
          parts.push(bytes.subarray(offset, end));
          offset = end;
          continue;
        }
        var segment = bytes.subarray(offset, offset + 2 + length);
        var payload = bytes.subarray(offset + 4, offset + 2 + length);
        var isIcc = marker === 0xe2 && ascii(payload, 0, 11) === "ICC_PROFILE";
        var jfifThumb = marker === 0xe0 && (ascii(payload, 0, 4) === "JFXX" ||
          (ascii(payload, 0, 4) === "JFIF" && payload.length >= 14 && (payload[12] > 0 || payload[13] > 0)));
        // APP2 non-ICC (multi-picture extensions) can embed extra images and
        // metadata, so it is dropped like every other APPn block.
        var isAdobe = marker === 0xee && ascii(payload, 0, 5) === "Adobe";
        var drop = marker === 0xe1 || marker === 0xed || marker === 0xfe || jfifThumb ||
          (marker === 0xe2 && !isIcc) ||
          (marker >= 0xe3 && marker <= 0xef && !isAdobe) || (isIcc && !keepIcc);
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
      var sawImageChunk = false;
      while (cursor + 8 <= bytes.length) {
        var fourcc = ascii(bytes, cursor, 4);
        var riffView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        var chunkSize = riffView.getUint32(cursor + 4, true);
        var padded = chunkSize + (chunkSize % 2);
        if (cursor + 8 + padded > bytes.length)
          throw new Error("This WebP appears truncated; metadata cleaning was stopped to avoid corrupting it.");
        if (["VP8 ", "VP8L", "ANMF"].indexOf(fourcc) !== -1) sawImageChunk = true;
        var keepWebp = ["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF"].indexOf(fourcc) !== -1;
        var dropWebp = !keepWebp && !(fourcc === "ICCP" && keepIcc);
        if (dropWebp) removed.push("WebP " + fourcc.trim() + " chunk");
        else {
          if (fourcc === "VP8X") vp8xIndex = webpParts.length;
          webpParts.push(new Uint8Array(bytes.subarray(cursor, cursor + 8 + padded)));
        }
        cursor += 8 + padded;
      }
      if (cursor < bytes.length)
        throw new Error("This WebP appears truncated; metadata cleaning was stopped to avoid corrupting it.");
      if (webpParts.length === 0 || !sawImageChunk)
        throw new Error("This WebP appears truncated; metadata cleaning was stopped to avoid corrupting it.");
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

  function imagePdfPlan(bytes) {
    // Decide how an image may enter a PDF. Embedding JPEG/PNG bytes raw
    // would carry EXIF/GPS metadata into the PDF and ignore the EXIF
    // orientation flag (sideways photos). Lossless metadata stripping is
    // enough when orientation is normal; otherwise the caller re-encodes
    // through the canvas, which bakes orientation and drops metadata.
    var type = sniffType(bytes);
    var warnings = [];
    var orientation = 1;
    var hasGps = false;
    var hasMetadata = false;
    if (type === "jpeg" || type === "png" || type === "webp") {
      var meta = parseImageMetadata(bytes);
      orientation = parseInt(meta.fields.Orientation, 10) || 1;
      hasGps = meta.hasGps;
      hasMetadata = meta.hasMetadata;
    }
    var animated = isAnimatedImage(bytes);
    var cmyk = type === "jpeg" && jpegUsesCmyk(bytes);
    if (hasGps) warnings.push("GPS location metadata was removed before embedding");
    else if (hasMetadata) warnings.push("image metadata was removed before embedding");
    if (orientation !== 1) warnings.push("EXIF orientation " + orientation + " was baked into the pixels");
    if (animated) warnings.push("animated " + type.toUpperCase() + ": only the first frame was kept");
    if (cmyk) warnings.push("CMYK JPEG: colors were converted to RGB and may shift slightly");
    var reencode = type === "webp" || type === "gif" || orientation !== 1 || animated || cmyk;
    return {
      type: type,
      action: reencode ? "reencode" : "strip",
      orientation: orientation,
      hasGps: hasGps,
      warnings: warnings,
      data: reencode ? null : stripImageMetadata(bytes).data
    };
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
    planOutputRetention: planOutputRetention,
    parseExpectedHash: parseExpectedHash,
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
    imagePdfPlan: imagePdfPlan,
    concatBytes: concatBytes
  };

  global.FileForgeCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
