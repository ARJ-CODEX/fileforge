# FileForge User Guide

FileForge is an installable app for Android and Windows by A.R.J. It
converts, compresses, archives, hashes, and cleans files entirely on your
device. No account is required and no file is uploaded, tracked, or kept (on Android a result gets a temporary cache copy only for the system share sheet, deleted after sharing). The same guide is available inside the app. Project page:
https://github.com/ARJ-CODEX/fileforge

<!-- download-status:start -->
## Download

**Current version:** 1.0.3 (2026-12-22)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/fileforge/releases) (tag `v1.0.3`)

Version 1.0.3 is a native Android release by A.R.J. Download `FileForge-1.0.3-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout, sponsor link, crypto gateway, or wallet address is configured in this release, and no payment is taken in the app. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Installing

### Android

1. Download the official APK (`FileForge-1.0.3-android.apk`) from the GitHub Releases page linked in the Download section above.
2. Open the file and allow installation from that source when Android asks.
3. Tap **Install**, then open FileForge from the home screen.

FileForge needs no special Android permissions; files are chosen through
the system picker and results are handed over through the system share sheet.
The official GitHub Release APK is signed with the A.R.J Android release key. CI/debug builds are for testing only and are not official releases.

### Windows installer

1. The current 1.0.3 release is Android only; no Windows installer is attached to it. Windows installer and portable builds are produced from `desktop/` (see Build below) and will be attached to a release when published.
2. Run it, choose the install folder, and finish the wizard.
3. Launch FileForge from the Start menu or desktop shortcut. Uninstall from
   Windows Settings like any other app.

Until the installer is code-signed, Windows SmartScreen may warn about an
unknown publisher. If a checksum file is provided with that release, verify the SHA-256 checksum before installing.

### Windows portable

When a Windows portable executable is attached to a release, download it, place it in any folder, and run it. No
installation is required. Delete the file to remove the portable app;
settings remain in the standard per-user app data folder.

Both builds work fully offline after installation.

## Images: convert, resize, compress

Add JPEG, PNG, WebP, or GIF images (tap the drop area or drag files onto
it), choose JPEG, PNG, or WebP output, set quality, and optionally limit
the longest side, scale by percent, set exact dimensions, or aim for a
target file size per image. Target size applies to JPEG and WebP only;
PNG is lossless, so a target size is reported on the result line and
the PNG is kept at full quality instead. Results show the size change for every file
and can be downloaded one by one or together as a ZIP.

- JPEG has no transparency; transparent areas are filled with the
  background color you choose.
- Animated GIF, WebP, or PNG (APNG) images keep only the first frame; the
  result line warns when animation was dropped. CMYK JPEGs are converted
  to RGB and may shift color slightly, and an embedded ICC profile is not
  carried into converted files; both are reported on the result line.
- Re-encoding removes EXIF and GPS metadata and bakes camera orientation
  into the pixels.
- If this device cannot encode the selected format (some devices cannot
  encode WebP), FileForge reports that instead of silently saving a
  different format under a misleading name.
- "Keep the original if conversion would make it larger" applies only when
  format and dimensions are unchanged. A kept original retains its EXIF/GPS
  metadata, and the result line warns when GPS or other metadata remains.

## PDF tools

- **Merge** keeps the order shown in the list; use the arrow buttons to
  reorder before merging.
- **Split / extract** accepts ranges such as `1-3, 5, 8-` and produces one
  PDF per range. An empty page field means all pages.
- **Rotate** and **remove pages** use the same page syntax.
- **Images to PDF** removes EXIF/GPS metadata before embedding
  (losslessly when orientation is normal; re-encoding to bake orientation,
  animation first frame, or CMYK conversion, with warnings on the result)
  and converts WebP/GIF through the image encoder first. Choose A4, US Letter, or fit-each-image
  page size, plus a margin.
- **Inspect** shows page count, file size, title, author, creator,
  producer, and first-page size.

Limits: password-protected PDFs cannot be opened. Changing pages
invalidates digital signatures, and forms, bookmarks, and annotations may
not survive page copying. FileForge does not render PDF pages as images,
extract text, or perform OCR.

## Text, CSV, JSON, and Markdown

Paste text or load a `.csv`, `.json`, `.md`, `.html`, or `.txt` file, choose
a conversion, and convert. Supported conversions: CSV to JSON, JSON to CSV,
CSV to Markdown table, CSV cleanup and delimiter change, JSON validate /
format / minify, Markdown to HTML, Markdown to plain text, HTML to plain
text, and plain text to Markdown.

- CSV delimiter detection handles comma, semicolon, tab, and pipe files,
  including quoted fields with embedded commas and line breaks.
- Exported CSV prefixes cells beginning with `=`, `+`, `-`, or `@` so
  spreadsheet programs do not execute them as formulas.
- Markdown conversion escapes raw HTML, so pasted markup cannot inject code
  into the result. Links are kept only for `http:` and `https:` targets.
- HTML to Markdown is intentionally not offered as a structural conversion;
  use HTML to plain text, which removes markup and scripts.

## ZIP create and safe extract

Create archives from any files; deflate compression is used when it
actually makes an entry smaller, and duplicate names are made unique.
Inspecting an archive lists every entry before extraction, and extracted
files are delivered with flat, sanitized names.

For safety, extraction rejects:

- path traversal (`../`), absolute paths, Windows drive paths, and
  backslash separators;
- symbolic links and other non-regular entries;
- duplicate entry names;
- encrypted entries and unsupported compression methods;
- ZIP64 and multi-disk archives;
- archives that declare, or actually inflate beyond, the safety limits
  (1,000 entries, 100 MB per entry, 300 MB total uncompressed). Absolute
  caps are used instead of an expansion-ratio rule, so legitimately
  compressible files are not rejected.

Every extracted file must pass its CRC-32 checksum (computed by a
Rust/WebAssembly core on large files when available, otherwise in
JavaScript, with identical results) and match its declared
size, or extraction of that entry fails with an explanation.

## Hashing and verification

Compute SHA-256, SHA-384, or SHA-512 for any files, download the checksum
list, or paste an expected checksum to verify a download. SHA-1 is
included only for comparing against old published checksums; do not rely
on it for security decisions.

## Metadata view and clean

Inspect camera make and model, software, dates, orientation, GPS presence,
comments, and text chunks in JPEG, PNG, and WebP files. Cleaning removes
EXIF, GPS, XMP, IPTC, comments, and text chunks directly from the file
container without re-encoding, so picture data stays byte-identical. The
cleaned file is re-inspected before download so you can confirm what
remains.

- Keep the ICC color profile unless you have a reason to remove it; it
  describes color and contains no personal data.
- If a photo depends on the EXIF orientation flag, cleaning may make it
  display rotated. In that case, convert it in the Images tool instead,
  which bakes orientation into the pixels and also removes metadata.

## Queue, progress, and cancelling

Jobs run one at a time so a large batch cannot exhaust phone memory. The
queue shows progress, per-file results, and size savings. Cancel stops the
running job between files and during archive inflation; finished results
stay available until you clear them. Closing the app discards all
in-memory results. Back, Close, Escape, and the Android back button return
to the previous screen without discarding results.

## Limits and data safety

Limits: 100 files per batch, 100 MB per file, 300 MB per batch,
80 megapixels per decoded image, 2,000 PDF pages, 1,000 ZIP entries, and
300 MB total uncompressed ZIP content, 20 MB of text input (64 MB of converted text output), and 300 MB of finished results kept in memory including the text result (128 MB on Android; oldest saved results are removed first, unsaved results are never dropped silently, and a single result may exceed the cap up to the batch limit plus container overhead so a maximum-size archive can still be kept). Large text conversions run in the background and can be cancelled, image downscales decode scaled, and full-size decoding over 50 megapixels is refused on Android with resize guidance. These caps keep the app responsive
and prevent decompression bombs from exhausting memory.

FileForge stores only two display settings and, if you activated one, the
local Pro license state on the device. It does not store file contents,
file names, or conversion history. Your original files are never modified;
every operation produces a new download.

## Pro, license keys, and support

FileForge is free, and every tool that exists today stays free. A paid Pro
tier is planned for future extras such as saved tool presets, batch
recipes, and custom output naming. Those planned features do not exist
yet, so they stay switched off for every plan until they are built and
released.

- **Pro is not on sale yet.** There is nothing to buy in the app today.
- **License-key activation** is available on the Pro & Support screen for
  keys issued by A.R.J, in the form `FF-PRO-XXXX-XXXX-XXXX-XXXX`. The app
  checks the key format and checksum **locally on your device only**,
  stores the activation in local app storage, and never sends the key
  anywhere. A local check cannot prove a purchase; signed license-key
  verification will be enabled before Pro is sold. Activating today records
  your supporter status and shows the supporter badge. Use **Deactivate**
  on the same screen to remove the activation from the device; your tools
  and files are not affected either way.
- **Sponsor and crypto payment** options are planned and shown as disabled
  placeholders. No sponsor link, crypto gateway, checkout, or wallet
  address is configured yet, so no payment can be made. Only trust payment
  details published inside the app and the official project documentation;
  FileForge never asks for payment anywhere else. Never enter a FileForge
  license key on a website or in another app.

## What FileForge does not do

FileForge does not convert video or audio, convert Office documents, open
password-protected PDFs or ZIP files, render PDF pages to images, or
perform OCR. Those tasks need large codec engines or credentials that this
app deliberately does not bundle. Unsupported files are rejected with a
stated reason rather than converted incorrectly.

## Troubleshooting

- **WebP output unavailable** — this device cannot encode WebP; choose
  JPEG or PNG.
- **PDF will not open** — it may be password-protected or damaged.
- **ZIP rejected** — read the safety message; the archive may use ZIP64,
  encryption, an unsupported method, unsafe entry names, or exceed the
  entry-count or size limits.
- **Image too large** — reduce the longest side before converting, or split
  the batch.
- **Result missing on Android** — results are handed to the app you pick
  in the system share sheet (for example a file manager or mail app);
  check that app, and note the temporary share copy is deleted after
  sharing, so save it in the receiving app.
- **SmartScreen warning on Windows** — the build is not code-signed yet;
  verify the SHA-256 checksum before running it if a checksum file was provided with that release.
- **License key rejected** — check the form `FF-PRO-XXXX-XXXX-XXXX-XXXX`;
  the letters I, L, O, and U are never used. A checksum failure usually
  means one character was typed incorrectly. Activation is local only and
  needs no connection.
- **Pro features still off after activation** — the planned Pro extras are
  not built yet, so they stay off for every plan until released. All
  current tools remain free and available.

## Platform notes

- **Android**: no special permissions; system file picker for input,
  system share sheet for results; adaptive launcher icon; fully offline.
- **Windows**: installer adds Start menu and optional desktop shortcuts
  and asks where to save each result; portable build runs without
  installation. Both are 64-bit builds.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## Back button and exiting

Back inside the app returns to the previous screen or closes the open dialog immediately. Settings save immediately when changed. On the main (root) screen, the Android Back button and closing the desktop window ask Stay or Exit before the app closes, with a clear warning when a running or queued operation would be lost.
