# FileForge Lessons Learned

Recorded during the 1.0.0 build for reuse in later FORGE apps.

## Decisions that worked

- **Verify encoder output, never trust the request.** Canvas encoding
  silently substitutes PNG for unsupported types. Checking `blob.type`
  turns a silent mislabeled download into an honest, actionable error.
- **Content sniffing beats extensions.** Every tool checks magic bytes
  before processing, so a renamed executable or a PDF named `.png` is
  rejected with the detected type instead of crashing a decoder.
- **Parse the ZIP central directory, not local headers.** Streaming ZIP
  writers leave sizes zero in local headers; the directory at the end of
  the file is authoritative. Inflated bytes are still capped while
  streaming because directory sizes can lie.
- **Lossless metadata cleaning is container surgery.** Dropping JPEG
  APP1/APP13/COM, PNG text/eXIf/tIME chunks, and WebP EXIF/XMP chunks (with
  VP8X flag clearing and RIFF size fix) keeps pixels byte-identical —
  better than re-encoding, which loses quality. Always re-parse the result
  and warn about the EXIF orientation trap.
- **Lazy-load the one heavy dependency.** pdf-lib is 513 KB; loading it
  only when the PDF tool runs keeps startup and memory low for every other
  tool, and the service worker caches it after first use for offline PDF
  work in the packaged shell.
- **Sequential queue with explicit cancellation.** One job at a time,
  AbortController per job, checks between files and inside stream reads.
  Finished outputs survive cancellation; nothing runs after close.
- **Honest non-goals in the UI.** Stating "no video/audio, no OCR, no
  encrypted PDFs" on the home screen and in the guide prevents the classic
  converter-app failure of claiming formats that produce broken output.

## Bugs and traps found while building

- Pillow's `rounded_rectangle` rejects float coordinates in older versions
  with a misleading "y1 must be greater than or equal to y0" error; cast to
  `int` in icon generation scripts.
- Maskable icon artwork drawn at document scale looks lost inside launcher
  masks; the artwork must fill most of the 80% safe-zone circle while its
  corners stay inside it. Verified with circle/squircle/rounded-square
  proof renders at 300 px and framed renders at 96/64/48/32 px.
- Final FileForge icon concept: three layered document sheets (red, gold,
  black front sheet with a forge flame) squeezed by two inward compression
  arrows — transforming/compressing documents at a glance. Flat 2D, FORGE
  colors only, no white, transparent outside the frame.
- A strict CSP (`style-src 'self'`) forbids inline `style` attributes;
  progress-bar width is set through CSSOM (`element.style.width`), which
  CSP allows, instead of markup.
- ES modules and dynamic `import()` fail from `file://` in Electron, so the
  shared package uses classic scripts and a UMD PDF engine loaded with a
  script tag. The same package then runs unchanged in the Android shell
  (https scheme), the Windows shell (file scheme), and tests (Node).
- `output` element `for` attribute and label association need care for
  accessibility validators; range inputs get explicit labels and outputs.

## Testing notes

- Hostile ZIP fixtures are crafted byte-by-byte in tests (traversal,
  symlink external attributes, duplicates, encryption flag, bomb ratios)
  rather than relying on sample files.
- Metadata fixtures are synthesized (JPEG with EXIF GPS IFD, PNG with tEXt,
  WebP with VP8X flags) so view/clean/verify behavior is deterministic.
- Browser checks run the real app in headless Chromium at desktop and
  phone sizes, drive the tools with generated files, and assert on queue
  outputs, console errors, and horizontal overflow.

## Pro and payment placeholders

- **Entitlement is not availability.** The feature catalogue separates plan
  entitlement from release status: planned Pro features are entitled on the
  Pro plan yet `isFeatureEnabled` keeps them off for everyone until they are
  built. That makes it impossible to sell or unlock a feature that does not
  exist, and guarantees no current free tool can be gated by flipping a flag.
- **Local key checks catch typos, not piracy.** The FF-PRO key checksum
  (Crockford base32, no I/L/O/U) validates format on-device and stored state
  is revalidated on every load, with corrupt/tampered state falling back to
  free. It does not prove purchase; signed-key verification and a real
  payment provider are required before charging, and the UI, README, and
  guide all say so plainly.
- **Never invent payment details.** Sponsor URL, crypto provider, checkout
  URL, and wallets live as null/empty placeholders in one frozen config;
  `paymentOptions()` derives availability from them, so the UI renders
  disabled placeholders until the owner supplies verified values. A guessed
  wallet address would lose user funds.
- **New shell files must be packaged everywhere.** Adding `pro.js` required
  the service-worker shell list plus a cache-version bump, Android staging,
  Windows `files`, and CI syntax checks; tests now assert each list contains
  it so a future module cannot silently ship missing from one platform.

- **Allowlist metadata containers.** Denylists leaked multi-picture APP2
  blocks and unknown PNG/WebP chunks, which can embed extra images or
  arbitrary data. Cleaning now keeps only known picture/color chunks, and
  inspection reports unknown blocks so verification stays honest. The same
  parser-differential thinking applies to ZIP: local and central header
  names must match.
- **Check dimensions before decode.** A decoded-bitmap cap checked after
  decode is too late for memory and had drifted to 4x the documented
  limit. Parse PNG/GIF/WebP/JPEG headers first and enforce one number
  everywhere: docs, UI, and code.
- **Warnings belong on the result, not the progress line.** Transient
  progress text is overwritten by the next file; per-output notes keep
  animation-loss, CMYK, and ICC warnings attached to the file they affect.
- **Optional assets must not fail offline install.** `cache.addAll` is
  all-or-nothing, so icons cache individually with `allSettled` while the
  code shell stays mandatory.

## Platform limitations to remember

- Android release signing and Windows code signing need owner-held keys;
  CI artifacts without them are test builds, and the guide must say so.
- Capacitor and Electron majors move quickly; keep shell dependency majors
  aligned and re-verify the generated native projects after upgrades.
- WebView encoder support varies by device; feature-detect at runtime
  (output-type verification) instead of assuming from the platform name.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Back law (2026-12-17)

- Root-exit prompt was missing: Android Back / desktop close exited silently. The shipped Android shell is the manual WebView shell in `native-build/build-android-shells.py`, not Capacitor, so Capacitor `backButton` listeners never fire in the APK; the shell now delegates Back to `window.__arjBack()` and the web layer asks Stay/Exit at root, with stronger wording for unsaved data or running operations. Desktop close asks through `window.__arjRequestExit()`.
- Lesson: verify which native shell actually ships before trusting framework back handlers; test root Back, dirty-form Back, and window close on a real device/desktop before release.

## Permanent-test audit 2026-12-17 (group A, Android early)

- Evidence grading is mandatory: mock/unit = E1, real Chromium/dex/APK
  tools = E2, packaged artifact = E3, real phone/hardware = E4. This audit
  reached E2 (real Chromium overflow/CSP/focus/Back checks, real
  aapt2/dexdump on the staged APK); real-phone install/launch/Back/icon
  framing is still E4-untested and must be stated upfront.
- Added `tests/permanent-tests.test.mjs` (10 tests): strict CSP with no
  `unsafe-inline`, no inline style attributes or injected `<style>`
  (dynamic widths via CSSOM only — the GameBoostForge 100%-bar trap),
  root Back Stay/Exit + Escape + single-dialog guard + focus restore,
  maskable icon opaque full-bleed verified from real PNG pixels,
  overflow guards, timer cleanup (no `unref`), service-worker precache
  completeness, corrupt-data/busy guards, hostile core inputs.
- Android shell: added adaptive-icon layers (foreground artwork fitted
  inside the 66/108 safe circle), round icons for every density, and
  `android:roundIcon`; removed the unused INTERNET permission (the app
  makes no network requests; external links open in the browser).
  Dex completeness re-verified: 7 classes including anonymous `$1`-`$4`
  and `ArjBridge` (the HabitForge crash lesson).
- Verified: zip-slip and absolute zip entry names fail closed (`validateZipEntryName`), download names are sanitized. The mobile tool rail intentionally scrolls horizontally (`overflow-x:auto`); document itself never scrolls sideways at 360/412/800px or large font. Maskable already opaque full-bleed.

## Qwen round 15 (2026-12-22)

- **A blob worker cannot load code on `file://`.** `importScripts` of a
  file URL (and `fetch` of one, the rust-core guard already knew) is
  blocked in the Windows shell, so large text conversions were refused
  there while working on Android. The worker now inlines the core
  source from generated `core-source.js`; a test asserts it stays
  byte-identical to `core.js`, and `scripts/generate-core-source.mjs`
  regenerates it. New shell files must be wired into index, staging,
  Windows `files`, service-worker precache (plus cache bump), and CI.
- **A retention cap equal to the maximum payload keeps nothing.** The
  300 MB results cap equalled the maximum ZIP payload, so container
  overhead made a maximum-size archive unkeepable. A single result may
  now exceed the aggregate cap up to the batch cap plus overhead, only
  when nothing unsaved is retained. The text result also counts
  against the cap now, measured in UTF-8 bytes, not characters.
- **Startup cleanup must respect grace periods.** Deleting Android
  share copies at init removed copies still inside their ten-minute
  grace after a quick restart; the timestamped folder name now lets
  cleanup defer deletion until the grace expires.
- **EXIF tag meaning depends on the IFD.** Tags 0x0002/0x0004 are GPS
  coordinates only inside the GPS sub-IFD; reading them in any IFD
  produced false GPS warnings. Likewise a 1 MB header probe misses
  CMYK markers past large APP segments, so segment headers are walked
  by slicing, as dimensions already were.
- **Validate each exact dimension, and say when an option is ignored.**
  One in-range exact dimension let an over-cap other dimension clamp
  silently; PNG target size was silently ignored. Both now fail or
  warn honestly on the result.
