# FileForge Changelog

Official downloads: https://github.com/ARJ-CODEX/fileforge/releases

## [1.0.5] - 2026-12-27

- Interface cleanup: the redundant author label was removed from the app interface. The © A.R.J line and the GitHub, apps home, and coffee donate icons remain in place.
- Refreshed the app shell cache so the updated pages load cleanly after updating.

## [1.0.4] - 2026-12-26

- Added the A.R.J link icons (GitHub, A.R.J apps home, and the coffee donate icon opening the official donate page) and refreshed the app shell cache.

## [1.0.3] - 2026-12-22

- Qwen round 16 fixes: JSON-to-CSV builds its header union with a Set and enforces the distinct-key cap inside the loop, so a hostile file with 200000 records each carrying a distinct key is refused immediately instead of hanging in a quadratic scan before the cap could fire (normal first-seen column order is unchanged); on Android, a single finished result larger than the 64 MB share/save limit now warns when it is created — a note on the result plus a toast saying it cannot be saved on this device and to split it into smaller results — instead of being kept silently and only refused when saving is attempted (desktop retention is unchanged); the guide's Android section now says results are handed over through the system share sheet, matching the in-app guide, and the documentation drift test covers GUIDE.md as well as guide.js.

- Qwen round 15 fixes: large text conversions now work on Windows — the background worker inlines the core source (generated `core-source.js`, kept byte-identical to `core.js` by tests) instead of `importScripts(core.js)`, which `file://` blocks, so 2-20 MB conversions are no longer refused there; a single finished result may exceed the retained-results cap up to the batch limit plus container overhead, so a maximum-size ZIP archive can be kept instead of always being refused, and the text result now counts against that cap measured in UTF-8 bytes; Android startup cleanup no longer deletes share copies still inside their ten-minute grace period after a restart; the Capacitor Back button delegates to the shared Back handler, so an open queue panel on the home screen closes instead of asking to exit; a blocked Copy no longer selects the truncated preview (which would copy only part of the result) and says to download the full result; exact resize dimensions over 16384 are refused instead of silently clamped, and a target size set for PNG is reported on the result instead of silently ignored; the CMYK warning now finds SOF/Adobe markers past 1 MB of JPEG APP segments; GPS coordinates are only reported from the GPS sub-IFD, ending false GPS warnings from unrelated tags; Pro/settings changes sync across tabs; the exit dialog uses the brand text color instead of pure white; guide and research/lesson notes were brought back in line with the shipped behavior.


- Qwen round 14 fix: job completion messages now use an explicit finish signal instead of treating every 100% progress label as final, so hashing and ZIP creation no longer end as "done — Hashing …" or "done — Compressing entries"; honest refused/cancelled save messages and extraction/inspection summaries are still preserved.

- Qwen round 13 fixes: a job's honest final message (for example a cancelled or refused results-ZIP save, or an extraction/inspection summary) is no longer overwritten on completion with "done — 0 result(s) ready.", which could make unsaved results look safely finished; a background text converter whose Worker constructor itself throws (CSP/origin/WebView limits) now reaches the same synchronous fallback as a worker that fails to start, for modest inputs; Android now also gates the output canvas, so upscaling an under-gate image (scale 400% or a large exact size) past 50 megapixels is refused with guidance instead of allocating an up-to-80-megapixel canvas, while desktop keeps its larger allowance.

- Qwen round 12 fixes: an over-50-megapixel image on Android that only passed the decode gate because the planned output was small can no longer fall back to a full-size decode when scaled decoding fails or is unavailable — it now fails with an honest message instead of risking the out-of-memory crash the gate exists to prevent (under-gate images keep the fallback, and scaled decoding still converts as before); JSON-to-CSV now caps the number of records as well as cells, so millions of empty records are refused instead of exhausting memory; a PDF engine script that loads without initializing no longer poisons every later PDF attempt until reload — the next attempt retries the load.

- Qwen round 11 fixes: image scale-by-percent no longer shrinks twice — the planned output size is now final instead of recomputing the resize from the already-scaled decode (50% had produced 25% of the original, 25% only 6.25%), and the plan is computed from EXIF-oriented dimensions so sideways photos scale to the right size and aspect; loading a text file (or the sample) now asks before replacing the current input and result, cancels any running background conversion so its stale result cannot land on the new input, and clears the old result; Clear in the text tool likewise cancels a running conversion after confirmation so a late result cannot repopulate the cleared fields, while declining either confirmation leaves the conversion running.

- Qwen round 10 fixes: finished results kept in memory now have an aggregate cap (300 MB, 128 MB on Android) — oldest saved results are removed first with a notice and a result that still does not fit is refused honestly instead of accumulating gigabytes until Clear; large text conversions run in a background worker with a Cancel button so a 20 MB CSV no longer freezes the app, with an honest split-the-file message when no worker can start; image downscales now decode scaled via resizeWidth instead of allocating the full-resolution bitmap first, and full-size decoding over 50 megapixels is refused on Android with resize guidance.

- Qwen round 9 fixes: desktop saving goes through a main-process save dialog that writes the file and only then reports saved, so cancelling the dialog no longer marks a result saved or silences the exit warning (a merely-started browser download is likewise not counted as saved); Android share copies now live ten minutes after a successful share so a slow receiver still uploading the attachment is not cut off; HTML-to-text no longer breaks on characters whose lowercase form changes length (such as U+0130), which could leak script content into the result; one unreadable image no longer kills a whole images-to-PDF batch — it is skipped and reported on the result while the rest are added.

- Qwen round 8 fixes: image list previews decode at most two at a time and very large images (over 32 megapixels) get no preview instead of risking a full-resolution decode; text conversion caps CSV cells and total output size, and large results show a truncated preview while the full result stays downloadable; CI and `npm test` stage `mobile/www` before tests compare staged copies, so a clean checkout passes; the exit warning counts finished results and text results that were not downloaded or shared yet; a rendering failure can no longer poison the job queue; Clear in the text tool asks before discarding input and result; filename sanitization also strips bidi isolate and Arabic letter mark characters.

- Qwen round 7 fixes: Download-all checks the aggregate size against the ZIP/Android share cap before materializing any result and reports shared/download-started/cancelled honestly instead of always claiming downloaded; Windows Copy works again (sanitized clipboard writes are allowed only from the app's own page, reads and other permissions stay denied); image list previews are scaled 128px thumbnails instead of full-resolution decodes; each Android share copy lives in its own subfolder so a same-name share's delete timer cannot remove a newer copy; keeping the original image warns when GPS/EXIF metadata remains; CSV formula neutralization covers Unicode leading whitespace.

- Qwen round 6 fixes: Android share copies are deleted after sharing (immediately on cancel, after a grace period on success, leftovers cleaned on startup) and privacy wording now says so; Android saves over 64 MB are refused with a clear message instead of risking an out-of-memory crash, and base64 encoding no longer holds a full extra copy; the service worker retires only FileForge's own old caches; the Stay/Exit dialog uses stylesheet classes instead of inline styles; single-file operations (text load, single-PDF modes, ZIP extract) now warn when extra files are ignored.

- Qwen round 5 fixes: 0-byte files can be hashed, expected-checksum paste ignores label/filename hex, 4-component CMYK JPEGs without APP14 are re-encoded for PDF, overlapping confirm dialogs queue instead of orphaning a promise, and page-range groups are capped so split cannot create thousands of PDFs.

- Qwen round 4 fixes: Images to PDF strips EXIF/GPS and bakes orientation (warnings reported on the result), quote-aware CSV delimiter detection, images/metadata busy keys corrected, ZIP case-variant entry names accepted, CSV export carries a UTF-8 BOM for Excel and LF-prefixed formulas are neutralized.
- Qwen round 3 fixes: Android share sends the file itself, truncated WebP rejected instead of falsely verified, Adobe APP14 CMYK transform preserved, ZIP/metadata busy keys separated, per-algorithm checksum files, PDF/ZIP mode switch confirms before clearing files.
- Qwen round 2 fixes: Android native save/share, CI unsigned labeling + SHA256SUMS, large-CSV Markdown, JPEG SOF scan past 1 MB, CSV header/wide-row preservation, resize validation, CSV output delimiter choice, busy guard, longer download URL lifetime, Install page honesty.

- Added a Rust/WebAssembly CRC-32 core (`rust/`, `rust-core.wasm`) that accelerates ZIP integrity checks on large files, with the JavaScript implementation retained as a bit-identical fallback.

## [1.0.2] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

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
