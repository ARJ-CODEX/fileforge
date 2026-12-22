/* FileForge in-app guide content by A.R.J. Rendered with text nodes only. */
(function (global) {
  "use strict";
  global.FileForgeGuide = [
    { title: "Back button and exiting", paragraphs: ["Back inside the app returns to the previous screen or closes the open dialog immediately. Settings save immediately when changed. On the main (root) screen, the Android Back button and closing the desktop window ask Stay or Exit before the app closes, with a clear warning when a running or queued operation would be lost."] },
    { title: "Download", paragraphs: ["Current version: 1.0.3 (2026-12-22)", "Official downloads: GitHub Releases: github.com/ARJ-CODEX/fileforge/releases (tag v1.0.3)", "Version 1.0.3 is a native Android release by A.R.J. Download FileForge-1.0.3-android.apk from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.", "Verify before installing", "Download only from the official GitHub Releases page above. Verify the SHA-256 checksum of every downloaded asset against SHA256SUMS published with this release before installing; checksum verification does not replace code signing. No Pro checkout, sponsor link, crypto gateway, or wallet address is configured in this release, and no payment is taken in the app. The free version is complete. See CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."] },
    {
      title: "What FileForge is",
      paragraphs: [
        "FileForge is an installable app for Android and Windows. It converts, compresses, archives, hashes, and cleans files entirely on your device. No account is required and no file is uploaded, tracked, or kept by the app; on Android a result gets a temporary cache copy only for the system share sheet, and it is deleted after sharing.",
        "On Android, install the signed APK (or install from the store listing when available). On Windows, use the installer for a Start menu app or the portable executable when you cannot or do not want to install software."
      ]
    },
    {
      title: "Images: convert, resize, compress",
      paragraphs: [
        "Add JPEG, PNG, WebP, or GIF images, choose JPEG, PNG, or WebP output, set quality, and optionally limit the longest side, scale by percent, set exact dimensions, or aim for a target file size (JPEG and WebP only; PNG is lossless, so a target size is reported on the result and the PNG is kept at full quality). Results show the size change for every file and can be downloaded one by one or together as a ZIP.",
        "JPEG has no transparency, so transparent areas are filled with the background color you choose. Animated GIF, WebP, or PNG (APNG) images keep only the first frame, and the result line warns when animation was dropped. CMYK JPEGs convert to RGB with a possible slight color shift, and embedded ICC profiles are not carried into converted files; both are reported per file. Re-encoding removes EXIF and GPS metadata; if the original is kept because conversion would be larger, its metadata remains and the result line warns about it. If this device cannot encode the selected format, FileForge reports that instead of silently saving a different format with a misleading name."
      ]
    },
    {
      title: "PDF tools",
      paragraphs: [
        "Merge keeps the order shown in the list; use the arrow buttons to reorder. Split and extract accept ranges such as 1-3, 5, 8- and produce one PDF per range. Rotate and remove use the same page syntax. Images to PDF removes EXIF/GPS metadata before embedding, re-encoding when orientation must be baked in, and converts WebP/GIF through the image encoder first; warnings are reported on the result.",
        "Password-protected PDFs cannot be opened. Changing pages invalidates digital signatures, and forms, bookmarks, and annotations may not survive page copying. FileForge does not render PDF pages as images, extract text, or perform OCR."
      ]
    },
    {
      title: "Text, CSV, JSON, and Markdown",
      paragraphs: [
        "Convert CSV to JSON, JSON to CSV, CSV to a Markdown table, Markdown to HTML or plain text, HTML to plain text, and validate, format, or minify JSON. CSV delimiter detection handles comma, semicolon, tab, and pipe files, including quoted fields with embedded commas and line breaks.",
        "Exported CSV prefixes cells that begin with =, +, -, or @ so spreadsheet programs do not execute them as formulas. Markdown conversion escapes raw HTML, so pasted markup cannot inject code into the result."
      ]
    },
    {
      title: "ZIP create and safe extract",
      paragraphs: [
        "Create archives from any files; deflate compression is used when it actually makes an entry smaller. Inspecting an archive lists every entry before anything is extracted.",
        "For safety, extraction rejects path traversal, absolute and drive paths, backslash separators, symbolic links, duplicate names, encrypted entries, unsupported compression methods, ZIP64 and multi-disk archives, and archives that declare or actually inflate beyond the safety limits. Each extracted file must pass its CRC-32 checksum, computed by a Rust/WebAssembly core on large files when available and otherwise in JavaScript, with identical results."
      ]
    },
    {
      title: "Hashing and verification",
      paragraphs: [
        "Compute SHA-256, SHA-384, or SHA-512 for any files, copy a checksum, or paste an expected checksum to verify a download. SHA-1 is included only for comparing against old published checksums; do not rely on it for security decisions."
      ]
    },
    {
      title: "Metadata view and clean",
      paragraphs: [
        "Inspect camera, software, date, orientation, GPS presence, comments, and text chunks in JPEG, PNG, and WebP files. Cleaning removes metadata blocks directly from the file container without re-encoding, so the picture data is unchanged. The cleaned file is re-inspected before download so you can confirm what remains.",
        "Keep the ICC color profile unless you have a reason to remove it; it describes color and contains no personal data. If a photo depends on the EXIF orientation flag, cleaning may make it display rotated. In that case, convert it in the Images tool, which bakes orientation into the pixels and also removes metadata."
      ]
    },
    {
      title: "Queue, progress, and cancelling",
      paragraphs: [
        "Jobs run one at a time so a large batch cannot exhaust phone memory. The queue shows progress, per-file results, and size savings. Cancel stops the running job between files and during archive inflation; finished results stay available until you clear them. Closing the app discards all in-memory results."
      ]
    },
    {
      title: "Pro, license keys, and support",
      paragraphs: [
        "FileForge is free, and every tool that exists today stays free. A paid Pro tier is planned for future extras such as saved tool presets, batch recipes, and custom output naming. Those planned features do not exist yet, so they stay switched off for every plan until they are built and released. Pro is not on sale yet, so there is nothing to buy in the app today.",
        "If A.R.J issued you a license key, activate it on the Pro and Support screen. Keys use the form FF-PRO-XXXX-XXXX-XXXX-XXXX. The app checks the key format and checksum locally on your device only, stores the activation in local app storage, and never sends the key anywhere. A local check cannot prove a purchase; signed license-key verification will be enabled before Pro is sold. Activating today records your supporter status and shows the supporter badge, and Deactivate removes it from the device without affecting your tools or files.",
        "Sponsor and crypto payment options are planned and shown as disabled placeholders. No sponsor link, crypto gateway, checkout, or wallet address is configured yet, so no payment can be made. Only trust payment details published inside this app and the official project documentation, and never enter a FileForge license key on a website or in another app."
      ]
    },
    {
      title: "Limits and data safety",
      paragraphs: [
        "Limits: 100 files per batch, 100 MB per file, 300 MB per batch, 80 megapixels per decoded image, 2,000 PDF pages, 1,000 ZIP entries, and 300 MB total uncompressed ZIP content, 20 MB of text input (64 MB of converted output), and 300 MB of finished results kept in memory including the text result (128 MB on Android; oldest saved results are removed first, unsaved results are never dropped silently, and a single result may exceed the cap up to the batch limit plus container overhead). Large text conversions run in the background and can be cancelled, image downscales decode scaled, and full-size decoding over 50 megapixels is refused on Android with resize guidance. These caps keep the app responsive and prevent decompression bombs from exhausting memory.",
        "FileForge stores only two display settings and, if you activated one, the local Pro license state on the device. It does not store file contents, file names, or conversion history. Your original files are never modified; every operation produces a new download."
      ]
    },
    {
      title: "What FileForge does not do",
      paragraphs: [
        "FileForge does not convert video or audio, convert Office documents, open password-protected PDFs or ZIP files, render PDF pages to images, or perform OCR. Those tasks need large codec engines or credentials that this app deliberately does not bundle. Unsupported files are rejected with a stated reason rather than converted incorrectly."
      ]
    },
    {
      title: "Troubleshooting",
      paragraphs: [
        "WebP output unavailable: some devices cannot encode WebP; choose JPEG or PNG. PDF will not open: it may be password-protected or damaged. ZIP rejected: read the safety message; the archive may use ZIP64, encryption, an unsupported method, or unsafe entry names. Image too large: reduce the longest side before converting. Result missing on Android: results go to the app you pick in the system share sheet; check that app and save the file there, because the temporary share copy is deleted after sharing. License key rejected: check the form FF-PRO-XXXX-XXXX-XXXX-XXXX; the letters I, L, O, and U are never used, and a checksum failure usually means one character was typed incorrectly."
      ]
    },
    {
      title: "Platform notes",
      paragraphs: [
        "Android: the APK needs no special permissions; files are chosen through the system picker and results are handed over through the system share sheet. Windows: the installer adds Start menu and optional desktop shortcuts; the portable build runs without installation. Both builds work fully offline after installation."
      ]
    },
    { title: "Bug reports and contributor credit", paragraphs: ["A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the chosen display name and GitHub profile may be listed in CONTRIBUTORS.md and linked from the README or guide.", "Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.", "Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See CONTRIBUTING.md for the reporting and opt-in process."] }
  ];
})(typeof window !== "undefined" ? window : globalThis);
