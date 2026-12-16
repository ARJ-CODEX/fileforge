# FileForge

**Offline file tools for Android and Windows, by A.R.J.**

Repository: https://github.com/ARJ-CODEX/fileforge

FileForge is an installable app — an Android APK and a Windows installer or
portable executable — that converts, compresses, archives, hashes, and
cleans files entirely on the device. No account, no uploads, no tracking,
and no connection is needed after installation.

<!-- download-status:start -->
## Download

**Current version:** 1.0.0 (development version on `main`)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/fileforge/releases)

No GitHub Release has been published for this app yet, so there is no official installer to download from that page today. The link is kept here so the first official release is easy to find.

| Platform | Availability | Install |
| --- | --- | --- |
| Android | APK build configured; not published as a GitHub Release | When published, download the official APK, open it, and allow installation from that source if Android asks. |
| Windows | NSIS installer and portable builds configured; not published as a GitHub Release | When published, run the installer or portable executable from the official release. |
| Linux | No dedicated Linux package | No Linux installer is currently offered; do not use unofficial packages claiming to be this app. |

### Verify before installing

- Download only from the official GitHub Releases page above.
- When release assets are published, verify the SHA-256 checksum if a checksum file is provided with that release. No checksum is claimed here for an unpublished or older asset.
- Android release signing and Windows code signing require owner signing material. Until a release explicitly states otherwise, treat Android builds as debug-signed or unsigned and Windows builds as unsigned; operating-system warnings may appear.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Install

### Android

1. Download `FileForge-Android.apk` from the release page.
2. Open the file and allow installation from that source when Android asks.
3. Tap **Install**, then open FileForge from the home screen.

Release APKs are signed with the A.R.J release key. Google Play
distribution uses a signed Android App Bundle (AAB). Debug APKs produced by
the build workflow are for testing only.

### Windows installer

1. Download `FileForge-Setup.exe` from the release page.
2. Run it, choose the install folder, and finish the wizard.
3. Launch FileForge from the Start menu or the desktop shortcut.

Until the installer is code-signed, Windows SmartScreen may warn about an
unknown publisher. Verify the published SHA-256 checksum (the Hash tool in
FileForge can do this) before installing.

### Windows portable

Download `FileForge-Portable.exe`, place it in any folder, and run it. No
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
  extracted file passes a CRC-32 check.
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
  300 MB total uncompressed ZIP content.

## Privacy and safety

Files are processed in memory on the device and are never uploaded, stored,
or tracked. Only two display settings and, if activated, the local Pro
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
npm install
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
npm install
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
