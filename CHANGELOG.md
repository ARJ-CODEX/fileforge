# FileForge Changelog

## Unreleased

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
