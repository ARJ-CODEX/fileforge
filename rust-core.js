/* FileForge Rust core loader by A.R.J.
   Loads the Rust/WebAssembly CRC-32 module (rust-core.wasm, built from
   rust/src/lib.rs) for large-file integrity checks. Purely an
   accelerator: every failure path resolves to null and core.js keeps
   using its JavaScript implementation, so the app is complete with or
   without WebAssembly. No network use beyond the same-origin module. */
(function (global) {
  "use strict";

  var instance = null;
  var readyPromise = null;

  function wrap(inst) {
    var ex = inst.exports;
    if (!ex || typeof ex.crc32 !== "function" ||
        typeof ex.alloc_u8 !== "function" ||
        typeof ex.dealloc_u8 !== "function" || !ex.memory) {
      return null;
    }
    return {
      crc32: function (bytes) {
        var len = bytes.length;
        if (!len) return 0;
        var ptr = ex.alloc_u8(len);
        if (!ptr) throw new Error("Rust core allocation failed.");
        try {
          new Uint8Array(ex.memory.buffer, ptr, len).set(bytes);
          return ex.crc32(ptr, len) >>> 0;
        } finally {
          ex.dealloc_u8(ptr, len);
        }
      }
    };
  }

  function instantiateFromBytes(bytes) {
    if (typeof WebAssembly === "undefined") return Promise.resolve(null);
    return WebAssembly.instantiate(bytes, {}).then(function (result) {
      instance = wrap(result.instance);
      return instance;
    }).catch(function () { return null; });
  }

  function ready() {
    if (instance) return Promise.resolve(instance);
    if (readyPromise) return readyPromise;
    if (typeof WebAssembly === "undefined" || typeof fetch !== "function" ||
        (typeof location !== "undefined" && location.protocol === "file:")) {
      return Promise.resolve(null);
    }
    readyPromise = fetch("rust-core.wasm")
      .then(function (response) {
        if (!response.ok) throw new Error("Rust core unavailable.");
        return response.arrayBuffer();
      })
      .then(instantiateFromBytes)
      .catch(function () { return null; });
    return readyPromise;
  }

  var api = { ready: ready, instantiateFromBytes: instantiateFromBytes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.FileForgeRustCore = api;
})(typeof window !== "undefined" ? window : globalThis);
