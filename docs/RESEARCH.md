# FileForge Research Notes

Research performed before implementation, with the decisions it produced.
FileForge is an installable Android and Windows app; the shared web package
is only the implementation that both native shells bundle.

## Competitors and the gap

- Upload-based online converters support hundreds of formats because server codec farms do the work, but
  files leave the device, free tiers cap file size, count, or minutes, and
  retention windows apply. That model is rejected for FileForge: privacy
  and offline operation are the product.
- Local-first single-category tools prove on-device processing is viable,
  but each covers one category.
  FileForge combines images, PDF pages, text/data, ZIP, hashing, and
  metadata in one installable app with no account and no uploads.
- Desktop utility suites are powerful but split across programs and
  platforms. FileForge targets the common, safe subset
  in one consistent Android and Windows app.

## Image codecs (honest limits)

- Browsers and WebViews encode PNG always, JPEG almost always, and WebP on
  most engines; `canvas.toBlob` silently falls back to PNG for unsupported
  types (MDN, HTMLCanvasElement.toBlob). Decision: verify `blob.type`
  against the requested format and fail with a clear message instead of
  shipping a mislabeled file. This matters most for WebP on some Safari /
  older WebView engines.
- Decoding uses `createImageBitmap` with `imageOrientation: "from-image"`
  so camera orientation is baked into pixels; fallback is an `Image`
  element. Animated GIF/WebP/APNG decode to the first frame only — detected from
  the container and warned on the result line rather than hidden.
- AVIF/HEIC/TIFF encoding and any video/audio conversion would require
  large WASM codec bundles (for example libwebp/libavif/ffmpeg builds) with
  heavy memory and battery cost on phones. Decision: not bundled, not
  claimed. The guide states this explicitly.
- Decoded-pixel cap (80 MP, checked from the image header before decode)
  prevents a small
  compressed file from exhausting memory when decoded.

## PDF feasibility

- pdf-lib (pure JavaScript, MIT) copies pages between documents, embeds
  JPEG/PNG, rotates, and saves — exactly merge/split/extract/rotate/remove
  and images-to-PDF. It does not render pages or OCR (that needs pdf.js
  plus an OCR engine), and encrypted PDFs throw on load. Decision: bundle
  pdf-lib 1.17.1, load it lazily only for the PDF tool, preserve its MIT
  license, reject encrypted files honestly, and warn that signatures,
  forms, bookmarks, and annotations may not survive page copying.
- Everything is in memory, so PDF size and page caps (100 MB, 2,000 pages)
  are enforced before and during operations.

## ZIP safety

- The Compression Streams API (`CompressionStream`/`DecompressionStream`
  with `deflate-raw`, Baseline since 2023) provides native deflate without
  a bundled library; FileForge writes the ZIP container itself (local
  headers, central directory, CRC-32, UTF-8 flag) and parses the central
  directory from the end-of-central-directory record.
- Threat model follows OWASP archive guidance: Zip Slip path traversal,
  absolute/drive/backslash paths, symlink and special-file entries,
  duplicate names, encrypted entries, unsupported methods, ZIP64 and
  multi-disk archives, and decompression bombs. Defenses: validate every
  entry name and type, cap entry count, per-entry and total uncompressed
  size caps, cap actual inflated bytes while streaming
  (headers can lie), and verify CRC-32 and declared size after inflation.

## Metadata

- JPEG stores EXIF/XMP in APP1, IPTC in APP13, comments in COM; PNG uses
  eXIf/tEXt/zTXt/iTXt/tIME chunks; WebP uses EXIF/XMP RIFF chunks with
  VP8X feature flags. Removing those container blocks is lossless for
  pixels. Decision: implement container surgery per format, keep the ICC
  profile by default, clear VP8X flags, fix the RIFF size, re-parse the
  cleaned file for verification, and warn about the EXIF orientation trap.
- The EXIF reader is a bounds-checked TIFF/IFD parser (both byte orders)
  that reports camera, software, dates, orientation, serials, and GPS
  presence without trusting offsets.

## Text and data

- CSV follows RFC 4180 quoting; delimiter detection covers comma,
  semicolon, tab, and pipe. Exported CSV neutralizes spreadsheet formula
  injection (`=`, `+`, `-`, `@` prefixes). Markdown-to-HTML escapes source
  HTML first and allows only http/https links, so pasted content cannot
  inject markup. JSON parsing is strict with row/column caps.

## Android packaging (Capacitor)

- Capacitor wraps the shared package in a native Android project; the
  installable product is the APK, and Play distribution uses a signed AAB.
  Core, CLI, Android platform, and plugin versions are aligned (major 9).
- No cleartext, no mixed content, no WebView debugging in release config,
  no special permissions: input via the system picker, output via the
  system share sheet (a temporary cache copy, deleted after sharing;
  copies still inside their ten-minute grace period survive a restart).
  Android back button is handled explicitly through the shared
  `window.__arjBack()` handler.
- Adaptive launcher icons: artwork in the safe zone on the glossy black
  brand background, with legacy density mipmaps. Release signing requires
  the owner's keystore, which is never committed; CI builds a debug APK
  plus unsigned release artifacts and documents the signing step.

## Windows packaging (Electron)

- Electron security baseline: `contextIsolation: true`,
  `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, strict
  CSP, navigation and window-open restrictions, single-instance lock, and
  a preload bridge that exposes platform identity plus one narrow save
  operation (main-process dialog, then write, then report saved or
  cancelled). Permission requests are denied except sanitized clipboard
  writes from the app's own page, which the Copy button needs.
- electron-builder produces the NSIS installer (per-user, selectable
  folder, Start menu and desktop shortcuts) and a portable executable,
  both x64 with the multi-size ICO. Unsigned builds trigger SmartScreen;
  the workflow accepts `CSC_LINK`/`CSC_KEY_PASSWORD` secrets for signing
  and the guide tells users to verify the SHA-256 checksum meanwhile.
- Lifecycle: child processes and timers are tracked and terminated on
  quit; the renderer revokes object URLs and aborts the running job on
  page hide. The one worker the app spawns (large text conversions,
  cancellable) is terminated on completion, cancellation, or error; it
  inlines the core source into a blob because `importScripts` and
  `fetch` of `core.js` are blocked on `file://`. No zombie processes or
  orphaned workers by design.

## Performance and bundle

- Zero runtime dependencies except the lazily loaded PDF engine (513 KB),
  which is fetched from the app package only when the PDF tool first runs
  and then cached for offline use. The shell itself is small vanilla
  HTML/CSS/JavaScript with transform/opacity animations and
  `prefers-reduced-motion` support.
- Jobs run sequentially with cancellation between files and during archive
  inflation, keeping peak memory bounded on phones. Finished results,
  including the text result, share one retained-results cap (300 MB,
  128 MB on Android); a single result may exceed it up to the batch cap
  plus container overhead so a maximum-size archive can still be kept.
