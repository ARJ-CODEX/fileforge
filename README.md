# FileForge

**Offline file tools for Android and Windows, by A.R.J.**

Repository: https://github.com/ARJ-CODEX/fileforge

FileForge is an installable app — an Android APK and a Windows installer or
portable executable — that converts, compresses, archives, hashes, and
cleans files entirely on the device. No account, no uploads, no tracking,
and no connection is needed after installation.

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

## Back button and exiting

Back inside FileForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. Settings save immediately when changed, so there are no unsaved settings to lose; if a running or queued operation would be lost, the prompt says so clearly.

## Install

### Android

1. Download the official APK (`FileForge-1.0.3-android.apk`) from the GitHub Releases page linked in the Download section above.
2. Open the file and allow installation from that source when Android asks.
3. Tap **Install**, then open FileForge from the home screen.

The official GitHub Release APK is signed with the A.R.J Android release key. CI/debug builds are for testing only and are not official releases.

### Windows installer

1. The current 1.0.3 release is Android only; no Windows installer is attached to it. Windows installer and portable builds are produced from `desktop/` (see Build below) and will be attached to a release when published.
2. Run it, choose the install folder, and finish the wizard.
3. Launch FileForge from the Start menu or the desktop shortcut.

Until the installer is code-signed, Windows SmartScreen may warn about an
unknown publisher. If a checksum file is provided with that release, verify the SHA-256 checksum (the Hash tool in FileForge can do this) before installing.

### Windows portable

When a Windows portable executable is attached to a release, download it, place it in any folder, and run it. No
installation is required; delete the file to remove the portable app.

## What it does

- **Images** — batch convert, resize, and compress JPEG/PNG/WebP/GIF input
  to JPEG, PNG, or WebP output (where the device encoder supports it), with
  quality control, target-size search, transparency background choice, and
  per-file size savings. The output type is verified, so an unsupported
  encoder fails with a clear message instead of a mislabeled file.
- **PDF** — merge, split/extract by page ranges (`1-3, 5, 8-`), rotate,
  remove pages, inspect document information, and build PDFs from images.
- **Text and data** — CSV to JSON, JSON to CSV, CSV to Markdown table, CSV
  cleanup and delimiter change, JSON validate/format/minify, Markdown to
  HTML or plain text, HTML to plain text.
- **ZIP** — create archives with deflate compression; inspect and extract
  with protection against path traversal, symbolic links, duplicates,
  encrypted entries, unsupported methods, and decompression bombs. Every
  extracted file passes a CRC-32 check. Large-file CRC-32 checks use a
  Rust/WebAssembly core when available, with a JavaScript fallback.
- **Hash** — SHA-256, SHA-384, SHA-512 (and legacy SHA-1 for old published
  checksums) with expected-checksum verification.
- **Metadata** — inspect EXIF/GPS/XMP/comments in JPEG, PNG, and WebP, then
  remove them losslessly without re-encoding the picture, with a
  verification pass on the cleaned file.
- **Queue** — jobs run one at a time with progress, cancellation, results,
  size savings, and download-all-as-ZIP.

## Honest limits

FileForge does not claim conversions it cannot perform correctly on a phone
or PC without a server:

- No video or audio conversion, and no Office-document conversion.
- No OCR and no PDF page rendering or text extraction.
- Password-protected PDFs and encrypted ZIP entries are rejected.
- Animated images (GIF, WebP, APNG) keep only the first frame when
  converted, with a per-file warning. Text files may be UTF-8, UTF-16, or
  legacy Windows-1252; the detected encoding is reported on load.
- ZIP64 and multi-disk ZIP archives are not supported.
- Safety caps: 100 files per batch, 100 MB per file, 300 MB per batch,
  80 megapixels per decoded image, 2,000 PDF pages, 1,000 ZIP entries,
  300 MB total uncompressed ZIP content, 20 MB text input (64 MB
  converted output), and 300 MB of finished results kept in memory
  (128 MB on Android). Target file size applies to JPEG/WebP only; PNG
  is lossless and reports the ignored target on the result line.

## Privacy and safety

Files are processed in memory on the device and are never uploaded or kept: on Android a result is written to a temporary cache copy only so the system share sheet can hand it over, and that copy is deleted after sharing. Files are never tracked. Only two display settings and, if activated, the local Pro
license state persist locally. Original files are
never modified; every operation produces a new download. Hostile inputs —
misleading extensions, malformed CSV/JSON, script-bearing Markdown,
traversal ZIP entries, decompression bombs — are validated and rejected
with stated reasons.

## Pro and support

FileForge is free, and every tool that exists today stays free — nothing
current is locked behind Pro. A paid **Pro** tier is planned for future
extras (saved tool presets, batch recipes, custom output naming), and the
app already contains the entitlement/feature-flag architecture (`pro.js`)
plus a license-key activation screen. Keys use the form
`FF-PRO-XXXX-XXXX-XXXX-XXXX` and are validated **locally on the device
only** (format and checksum); activation never contacts a server and does
not by itself prove a purchase.

Pro is **not on sale yet**. Sponsor and crypto payment paths are planned
and shown in the app as disabled "coming soon" / "not configured yet"
placeholders: no sponsor link, crypto gateway, checkout, or wallet address
is configured, and FileForge cannot take a payment today. Before Pro is
sold, A.R.J must publish the real sponsor/crypto payment details and enable
signed license-key verification. Never send payment to an address or link
that is not published inside the app and the official project documentation.

## User guide

See [GUIDE.md](GUIDE.md). The same complete guide is built into the app.

## Building from source

The shared app package (HTML/CSS/JavaScript) is implementation detail; the
products are the Android and Windows apps that package it.

### Android (APK / AAB)

Requirements: Node.js 22+, JDK 21, Android Studio with the Android SDK.

```bash
cd mobile
npm ci
npm run add:android        # stage app package, create the Android project
node scripts/apply-android-icons.mjs
npm run apk:debug          # installable test APK
npm run apk:release        # release APK (sign before distributing)
npm run aab:release        # release AAB for Google Play (sign before uploading)
```

Release signing uses the A.R.J keystore, which is never committed to this
repository. The GitHub Actions workflow `.github/workflows/android.yml`
builds the same artifacts in CI.

### Windows (installer / portable)

Requirements: Node.js 22+ on Windows (or a Windows CI runner).

```bash
cd desktop
npm ci
npm run dist:win           # NSIS installer + portable executable, x64
```

Code signing is enabled by providing `CSC_LINK` and `CSC_KEY_PASSWORD`
secrets; without them the artifacts are unsigned. The workflow
`.github/workflows/windows.yml` builds both artifacts in CI.

### Tests

```bash
node --test tests/fileforge.test.mjs
```

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## License

Proprietary A.R.J License — see [LICENSE](LICENSE). Bundled third-party
components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Because the license is proprietary, FileForge is not eligible for the main
F-Droid repository, which requires free/open-source licenses; Android
distribution is the signed APK/AAB from the official release page.

FileForge is a FORGE app by A.R.J.
