# Third-Party Notices

FileForge is proprietary software by A.R.J (see `LICENSE`). The following
third-party component is bundled with the app; its license applies to that
component only.

## pdf-lib 1.17.1

- Used for PDF merge, split, extract, rotate, remove, inspect, and
  images-to-PDF operations. It is loaded lazily, only when the PDF tool runs.
- Bundled at `vendor/pdf-lib.min.js`; its full MIT license text is preserved
  at `vendor/pdf-lib.LICENSE.md` and included in the Android and Windows
  packages.
- License: MIT.

## Platform components (not bundled in this repository)

- Capacitor (Android shell) and Electron with electron-builder (Windows
  shell) are build-time dependencies declared in `mobile/package.json` and
  `desktop/package.json`. Their licenses apply to those frameworks.
