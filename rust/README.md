# FileForge Rust Core

By A.R.J. Proprietary A.R.J License; see the repository LICENSE file.

A small Rust/WebAssembly accelerator for CRC-32 integrity checks on
large files (ZIP creation and extraction). FileForge accepts files up
to 100 MB and batches up to 300 MB, where the slicing-by-8 Rust
implementation is measurably faster than the JavaScript reference
(about 1.7x on a 50 MB buffer including the copy into WebAssembly
memory, measured 2026-12-16).

The JavaScript implementation in `core.js` remains the reference and
the fallback: results are bit-identical, and the app is complete
without WebAssembly support.

Build with `./build.sh` (requires the `wasm32-unknown-unknown`
target). The output is `../rust-core.wasm`, loaded by
`../rust-core.js`.
