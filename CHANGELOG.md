# FileForge Changelog

Official downloads: https://github.com/ARJ-CODEX/fileforge/releases

## [1.0.2] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

## Unreleased

- Added a Rust/WebAssembly CRC-32 core (`rust/`, `rust-core.wasm`) that accelerates ZIP integrity checks on large files, with the JavaScript implementation retained as a bit-identical fallback.

## 1.0.1 — 2026-12-16

- Added a prominent Download section near the top of the README and guide with version 1.0.1, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.


- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.
- File-safety hardening: CSV export keeps plain negative numbers (for
  example -5.25) numeric instead of escaping them into text, while real
  formulas, including behind leading whitespace, stay neutralized. Filename
  sanitization strips Unicode bidi spoofing characters, trailing dots, and
  enforces the 180-character cap even with hostile over-long extensions.
  A `__proto__` CSV header is kept as data. JPEG metadata cleaning drops
  anything appended after the end-of-image marker. ZIP extraction rejects
  trailing data and local/central header mismatches. Images-to-PDF enforces
  the same pre-decode pixel cap as the Images tool. Narrow-screen grids can
  no longer force horizontal overflow.

- Hardening pass: pre-decode 80-megapixel header check, animated
  GIF/WebP/APNG frame-loss warnings, CMYK and ICC conversion warnings kept
  on each result line, metadata cleaning now also drops multi-picture
  APP2 data, JFIF thumbnails, and unknown PNG/WebP chunks (allowlist),
  ZIP local/central header name mismatch rejection, UTF-16 and legacy
  Windows-1252 text decoding with reported encoding, CSV type inference
  no longer rounds unsafe integers, chunked hash reading with progress
  and cancellation, per-entry ZIP extraction errors, storage-failure
  warnings, settings reset no longer discards running jobs, optional
  icon caching in the offline shell (`fileforge-shell-v3`), and the
  Windows package now ships every manifest icon. Heavy-volume stress
  checks added in `tests/stress.mjs`.

- Pro and Support path: clear in-app Pro & Support screen, entitlement and
  feature-flag architecture (`pro.js`), and local license-key activation
  with format/checksum validation, masked-key display, deactivation, and a
  supporter badge. Every existing tool stays free; planned Pro extras
  (saved presets, batch recipes, custom output naming) stay disabled for
  every plan until built and released.
- Sponsor and crypto payment placeholders shown as disabled "coming soon" /
  "not configured yet" options. Pro is not on sale yet: no sponsor link,
  gateway, checkout, or wallet address is configured, and the app cannot
  take a payment. README, GUIDE, and the in-app guide document the local-only
  activation check and its limits honestly.
- Offline shell cache bumped to `fileforge-shell-v2` and now includes
  `pro.js`; Android staging, Windows packaging, and CI checks updated.

## 1.0.0 — Initial release

- Installable Android app (Capacitor shell, signed APK/AAB release flow) and
  Windows app (NSIS installer and portable executable via Electron).
- Batch image conversion, resize, and compression for JPEG, PNG, and WebP
  output with quality, target-size search, size savings, and encoder
  verification so unsupported formats fail honestly.
- PDF merge, split/extract by page ranges, rotate, remove pages, inspect,
  and images-to-PDF, powered by a lazily loaded bundled PDF engine.
- Text conversion: CSV to JSON, JSON to CSV, CSV to Markdown table, CSV
  cleanup, JSON validate/format/minify, Markdown to HTML/plain text, HTML to
  plain text, with formula-injection and HTML-injection defenses.
- ZIP creation with deflate and safe extraction: path-traversal, symlink,
  duplicate, encryption, unsupported-method, and decompression-bomb
  rejection with CRC-32 verification of every extracted file.
- SHA-256, SHA-384, SHA-512, and legacy SHA-1 hashing with expected-checksum
  verification and a downloadable checksum list.
- Image metadata inspection and lossless cleaning for JPEG, PNG, and WebP,
  including GPS presence warnings and post-clean verification.
- Sequential job queue with progress, cancellation, per-file results, size
  savings, and download-all-as-ZIP.
- Offline operation, FORGE black/gold/red identity, distinct forge-rail
  menu, Back/Close/Escape and Android back handling, reduced-motion
  support, complete in-app and repository user guide.
- Explicit non-goals stated in the app: no video/audio conversion, no Office
  conversion, no OCR, no password-protected PDF or ZIP support.
