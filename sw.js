/* FileForge offline shell cache by A.R.J. Caches only the app package;
   user files are never cached, stored, or transmitted. */
"use strict";
var CACHE = "fileforge-shell-v11";
var SHELL = [
  "./",
  "index.html", "arj-home.webp", "arj-donate.webp",
  "style.css",
  "locale-en.js",
  "core.js",
  "core-source.js",
  "rust-core.js",
  "rust-core.wasm",
  "pro.js",
  "guide.js",
  "app.js",
  "manifest.webmanifest"
];
/* Icons are optional: one missing binary must not fail the whole offline
   install (cache.addAll is all-or-nothing). */
var OPTIONAL = [
  "icon.svg",
  "icon-96.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
  "favicon.ico"
];
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(SHELL).then(function () {
        return Promise.allSettled(OPTIONAL.map(function (asset) {
          return cache.add(asset);
        }));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      // Retire only our own old shell caches; other apps/tools on the
      // same origin keep their caches.
      return Promise.all(keys.filter(function (key) {
          return key.indexOf("fileforge-") === 0 && key !== CACHE;
        })
        .map(function (key) { return caches.delete(key); }));
    }).then(function () { return self.clients.claim(); })
  );
});
self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        // Runtime-cache the lazily loaded PDF engine after first use so the
        // PDF tool also works offline.
        if (response.ok && /vendor\/pdf-lib\.min\.js$/.test(url.pathname)) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      }).catch(function () {
        if (request.mode === "navigate") return caches.match("index.html");
        throw new Error("Offline and not cached.");
      });
    })
  );
});
