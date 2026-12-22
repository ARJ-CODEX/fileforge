/* FileForge application logic by A.R.J.
   Offline only: this file makes no network requests except registering the
   service worker for the installed shell. Files never leave the device. */
(function () {
  "use strict";
  var Core = window.FileForgeCore;
  var Pro = window.FileForgePro;
  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.from((root || document).querySelectorAll(selector)); };

  var TOOLS = [
    { id: "images", glyph: "▣", title: "Images", text: "Batch convert, resize, and compress JPEG, PNG, and WebP with size savings." },
    { id: "pdf", glyph: "▤", title: "PDF", text: "Merge, split, extract, rotate, and remove pages; turn images into a PDF." },
    { id: "text", glyph: "¶", title: "Text and data", text: "CSV, JSON, Markdown, HTML, and plain text conversion with safe parsing." },
    { id: "zip", glyph: "▦", title: "ZIP", text: "Create archives and extract with path-traversal and zip-bomb protection." },
    { id: "hash", glyph: "#", title: "Hash", text: "SHA-256, SHA-384, and SHA-512 checksums with verification." },
    { id: "metadata", glyph: "◎", title: "Metadata", text: "Inspect and losslessly remove EXIF, GPS, XMP, and comments from images." }
  ];

  var state = {
    view: "home",
    files: { images: [], pdf: [], zip: [], hash: [], metadata: [] },
    jobs: [],
    outputs: [],
    queueChain: Promise.resolve(),
    runningJob: null,
    textResult: null,
    settings: { reducedMotion: false, confirmClear: true },
    pro: null,
    entitlements: null
  };
  var idCounter = 0;
  function nextId() { idCounter += 1; return "id-" + idCounter; }

  /* ---------- Pro plan, entitlements, and local license state ----------
     Activation is validated locally only (format and checksum in pro.js);
     no key or payment data ever leaves the device. Sponsor and crypto
     checkout are unconfigured placeholders, so nothing here can charge. */
  function loadPro() {
    var raw = null;
    try { raw = window.localStorage.getItem("fileforge-pro-state"); }
    catch (ignore) { /* storage may be unavailable; free plan applies */ }
    state.pro = Pro.parseStoredState(raw);
    state.entitlements = Pro.entitlementsFor(state.pro.plan);
    renderPro();
  }
  function savePro() {
    try {
      if (state.pro.plan === "pro") {
        window.localStorage.setItem("fileforge-pro-state", JSON.stringify(state.pro));
      } else {
        window.localStorage.removeItem("fileforge-pro-state");
      }
      return true;
    } catch (ignore) {
      toast("Warning: local storage is unavailable or full, so the Pro state " +
        "will not persist after the app closes.");
      return false;
    }
  }
  function renderProFeatures() {
    var rows = $("#pro-feature-rows");
    if (!rows || rows.childElementCount) return;
    Pro.FEATURES.forEach(function (feature) {
      var tr = document.createElement("tr");
      var name = document.createElement("td");
      name.textContent = feature.label;
      var plan = document.createElement("td");
      plan.textContent = feature.tier === "pro" ? "Pro" : "Free";
      var status = document.createElement("td");
      status.textContent = feature.status === "available" ? "Available now" : "Planned, not built yet";
      tr.append(name, plan, status);
      rows.appendChild(tr);
    });
  }
  function renderPro() {
    if (!state.pro) return;
    var isPro = state.pro.plan === "pro" &&
      Pro.isFeatureEnabled(state.entitlements, "supporter-badge");
    var pill = $("#pro-plan-pill");
    pill.textContent = isPro ? "Pro plan (activated locally)" : "Free plan";
    pill.classList.toggle("is-pro", isPro);
    $("#pro-status-text").textContent = isPro
      ? "Pro is activated on this device. All current tools were already free; " +
        "planned Pro extras stay off until they are built and released."
      : "You are on the free plan. All current tools are available.";
    $("#pro-key-line").hidden = !isPro;
    if (isPro) {
      $("#pro-masked-key").textContent = state.pro.maskedKey;
      $("#pro-activated-at").textContent =
        new Date(state.pro.activatedAt).toLocaleDateString("en-US");
    }
    $("#pro-deactivate").hidden = !isPro;
    $("#supporter-badge").hidden = !isPro;
    renderProFeatures();
  }
  function setProMessage(message, isError) {
    var el = $("#pro-activate-message");
    el.textContent = message;
    el.className = isError ? "warn-text" : "ok-text";
  }
  function wirePro() {
    $("#pro-activate-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("#pro-key-input");
      var result = Pro.activateLicense(input.value);
      if (!result.ok) {
        setProMessage(result.message, true);
        input.focus();
        input.select();
        return;
      }
      state.pro = result.state;
      state.entitlements = Pro.entitlementsFor(state.pro.plan);
      savePro();
      renderPro();
      input.value = "";
      setProMessage("Pro activated on this device. The key was checked locally " +
        "and was not sent anywhere.", false);
      toast("Pro activated on this device.");
    });
    $("#pro-deactivate").addEventListener("click", async function () {
      var confirmed = await confirmModal(
        "Deactivate Pro on this device? Your tools and files are not affected, " +
        "and you can activate the same key again later.",
        "Deactivate");
      if (!confirmed) return;
      state.pro = Pro.freeState();
      state.entitlements = Pro.entitlementsFor("free");
      savePro();
      renderPro();
      setProMessage("Pro deactivated on this device. You are on the free plan.", false);
      toast("Pro deactivated on this device.");
    });
  }

  /* ---------- settings (persisted display preferences) ---------- */
  function loadSettings() {
    try {
      var raw = window.localStorage.getItem("fileforge-settings");
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          state.settings.reducedMotion = parsed.reducedMotion === true;
          state.settings.confirmClear = parsed.confirmClear !== false;
        }
      }
    } catch (ignore) { /* storage may be unavailable; defaults apply */ }
    applySettings();
  }
  function saveSettings() {
    try { window.localStorage.setItem("fileforge-settings", JSON.stringify(state.settings)); }
    catch (ignore) {
      toast("Warning: local storage is unavailable or full, so settings will not persist.");
    }
  }
  function applySettings() {
    document.body.classList.toggle("reduced-motion", state.settings.reducedMotion);
    $("#setting-reduced-motion").checked = state.settings.reducedMotion;
    $("#setting-confirm-clear").checked = state.settings.confirmClear;
  }

  /* ---------- toast and modal ---------- */
  var toastTimer = null;
  function toast(message) {
    var el = $("#toast");
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.hidden = true; toastTimer = null; }, 4200);
  }
  var modalResolve = null;
  var modalChain = Promise.resolve();
  function confirmModal(message, confirmLabel) {
    // Serialize: a second call must not overwrite modalResolve and orphan
    // the first caller's promise forever.
    var result = modalChain.then(function () {
      return new Promise(function (resolve) {
        modalResolve = resolve;
        $("#modal-message").textContent = message;
        $("#modal-confirm").textContent = confirmLabel || "Confirm";
        $("#modal-backdrop").hidden = false;
        $("#modal-confirm").focus();
      });
    });
    modalChain = result.then(function () {}, function () {});
    return result;
  }
  function closeModal(result) {
    $("#modal-backdrop").hidden = true;
    if (modalResolve) { var resolve = modalResolve; modalResolve = null; resolve(result); }
  }

  /* ---------- navigation: Back, Close, Escape, history, Android back ---------- */
  function showView(name, push) {
    var target = $("#view-" + name);
    if (!target) name = "home";
    $$(".view").forEach(function (view) {
      var active = view.id === "view-" + name;
      view.hidden = !active;
      view.classList.toggle("is-active", active);
    });
    $$(".rail-btn").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.dataset.nav === name);
    });
    state.view = name;
    if (push !== false && window.history && window.history.pushState) {
      try { window.history.pushState({ view: name }, "", "#" + name); } catch (ignore) { /* file URLs */ }
    }
    $("#main").focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: state.settings.reducedMotion ? "auto" : "smooth" });
  }
  function goBack() {
    if (!$("#modal-backdrop").hidden) { closeModal(false); return; }
    if (!$("#queue-panel").hidden && state.view === "home") { toggleQueue(false); return; }
    if (state.view !== "home") {
      // Back must not push a new history entry, or the browser Back button
      // would bounce straight back into the view just left (history trap).
      showView("home", false);
      try { window.history.replaceState({ view: "home" }, "", "#home"); } catch (ignore) { /* file URLs */ }
    }
  }
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") { event.preventDefault(); goBack(); }
  });
  window.addEventListener("popstate", function (event) {
    var view = event.state && event.state.view
      ? event.state.view
      : (window.location.hash || "#home").slice(1);
    showView(view, false);
  });
  document.addEventListener("click", function (event) {
    var nav = event.target.closest("[data-nav]");
    if (nav) showView(nav.dataset.nav);
  });
  $("#brand-home").addEventListener("click", function () { showView("home"); });
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    try {
      window.Capacitor.Plugins.App.addListener("backButton", function () {
        /* Delegate to the shared Back handler so an open queue panel or
           dialog on the home screen closes first instead of asking to
           exit; __arjBack owns modal, queue, view, and root-exit order. */
        if (window.__arjBack) { window.__arjBack(); return; }
        if (state.view === "home" && $("#modal-backdrop").hidden) {
          if (window.__arjRequestExit) window.__arjRequestExit(); else window.Capacitor.Plugins.App.exitApp();
        } else { goBack(); }
      });
    } catch (ignore) { /* Android back falls back to the in-app Back buttons */ }
  }

  /* ---------- home tool grid and guide ---------- */
  function renderHome() {
    var grid = $("#tool-grid");
    TOOLS.forEach(function (tool) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "tool-card";
      card.dataset.nav = tool.id;
      var glyph = document.createElement("span");
      glyph.className = "tool-glyph"; glyph.setAttribute("aria-hidden", "true"); glyph.textContent = tool.glyph;
      var title = document.createElement("strong"); title.textContent = tool.title;
      var text = document.createElement("span"); text.textContent = tool.text;
      card.append(glyph, title, text);
      grid.appendChild(card);
    });
  }
  function renderGuide() {
    var body = $("#guide-body");
    (window.FileForgeGuide || []).forEach(function (section) {
      var heading = document.createElement("h3");
      heading.textContent = section.title;
      body.appendChild(heading);
      section.paragraphs.forEach(function (paragraph) {
        var p = document.createElement("p");
        p.textContent = paragraph;
        body.appendChild(p);
      });
    });
  }
  function renderLimits() {
    var limits = Core.LIMITS;
    var items = [
      "Files per batch: " + limits.maxFilesPerBatch,
      "Per file: " + Core.formatBytes(limits.maxFileBytes),
      "Per batch: " + Core.formatBytes(limits.maxBatchBytes),
      "Decoded image: " + (limits.maxImagePixels / 1000000) + " megapixels",
      "PDF pages: " + limits.maxPdfPages,
      "ZIP entries: " + limits.maxZipEntries + ", total uncompressed " + Core.formatBytes(limits.maxZipUncompressedBytes),
      "Text input: " + Core.formatBytes(limits.maxTextBytes)
    ];
    var list = $("#limits-list");
    items.forEach(function (item) {
      var li = document.createElement("li");
      li.textContent = item;
      list.appendChild(li);
    });
  }

  /* ---------- file intake ---------- */
  /* List previews are 52px thumbnails. Pointing an <img> at the original
     file makes the browser decode the full-resolution image (up to the
     80-megapixel cap) for every listed file, which can exhaust memory on
     a phone. Ask for a scaled decode and keep only a small thumbnail;
     if scaled decoding is unavailable, preview only modest images and
     show no preview rather than decoding a huge original. */
  var thumbnailActive = 0;
  var thumbnailWaiters = [];
  function queueThumbnail(file) {
    return new Promise(function (resolve) {
      var start = function () {
        thumbnailActive += 1;
        makeThumbnail(file).then(resolve, function () { resolve(null); }).then(function () {
          thumbnailActive -= 1;
          var next = thumbnailWaiters.shift();
          if (next) next();
        });
      };
      if (thumbnailActive < 2) start(); else thumbnailWaiters.push(start);
    });
  }
  async function makeThumbnail(file) {
    try {
      var dims = null;
      try {
        var probe = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
        dims = Core.parseImageDimensions(probe);
      } catch (ignore) { /* dimensions are advisory here */ }
      // Even a scaled decode may allocate the full bitmap internally on
      // some engines, so very large images get no list preview at all.
      if (dims && dims.width * dims.height > 32 * 1000 * 1000) return null;
      if (window.createImageBitmap) {
        var bitmap = null;
        try {
          bitmap = await window.createImageBitmap(file,
            { imageOrientation: "from-image", resizeWidth: 128, resizeQuality: "medium" });
        } catch (ignore) { bitmap = null; }
        if (bitmap) {
          try {
            var scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
            var canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            var thumb = await canvasToBlob(canvas, "image/png");
            canvas.width = 0; canvas.height = 0;
            return thumb ? URL.createObjectURL(thumb) : null;
          } finally {
            if (bitmap.close) bitmap.close();
          }
        }
      }
      if (dims && dims.width * dims.height <= 16 * 1000 * 1000)
        return URL.createObjectURL(file);
      return null;
    } catch (ignore) {
      return null;
    }
  }
  function addFiles(tool, fileList) {
    var incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;
    if (tool === "text") {
      if (incoming.length > 1)
        toast("Only the first file was loaded; " + (incoming.length - 1) + " extra file(s) were ignored.");
      loadTextFile(incoming[0]);
      return;
    }
    var combined = state.files[tool].map(function (item) { return item.file; }).concat(incoming);
    var check = Core.validateBatch(combined, { allowEmpty: tool === "hash" }); // hashing a 0-byte file is valid
    if (!check.ok) { toast(check.errors[0]); return; }
    incoming.forEach(function (file) {
      var item = { id: nextId(), file: file, previewUrl: null };
      state.files[tool].push(item);
      if (tool === "images" || tool === "metadata") {
        queueThumbnail(file).then(function (url) {
          if (!url) return;
          if (state.files[tool].indexOf(item) >= 0) {
            item.previewUrl = url;
            renderFileList(tool);
          } else {
            URL.revokeObjectURL(url); // removed while thumbnail was decoding
          }
        });
      }
    });
    renderFileList(tool);
    toast(incoming.length + (incoming.length === 1 ? " file" : " files") + " added.");
  }
  function removeFile(tool, id) {
    var index = state.files[tool].findIndex(function (item) { return item.id === id; });
    if (index >= 0) {
      var removed = state.files[tool].splice(index, 1)[0];
      if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    }
    renderFileList(tool);
  }
  function clearFiles(tool) {
    state.files[tool].forEach(function (item) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    state.files[tool] = [];
    renderFileList(tool);
  }
  function renderFileList(tool) {
    var list = $("#" + tool + "-files");
    if (!list) return;
    list.textContent = "";
    state.files[tool].forEach(function (item, index) {
      var li = document.createElement("li");
      li.className = "file-item";
      if (item.previewUrl) {
        var img = document.createElement("img");
        img.src = item.previewUrl;
        img.alt = "";
        li.appendChild(img);
      }
      var meta = document.createElement("div");
      meta.className = "file-meta";
      var name = document.createElement("strong");
      name.textContent = Core.sanitizeFilename(item.file.name);
      var detail = document.createElement("small");
      detail.textContent = Core.formatBytes(item.file.size) + " · " + (item.file.type || "unknown type");
      meta.append(name, detail);
      li.appendChild(meta);
      if (tool === "pdf") {
        [["↑", -1, "Move up"], ["↓", 1, "Move down"]].forEach(function (spec) {
          var move = document.createElement("button");
          move.type = "button"; move.className = "icon-btn"; move.textContent = spec[0];
          move.setAttribute("aria-label", spec[2] + ": " + item.file.name);
          move.disabled = spec[1] < 0 ? index === 0 : index === state.files[tool].length - 1;
          move.addEventListener("click", function () {
            var other = index + spec[1];
            var tmp = state.files[tool][index];
            state.files[tool][index] = state.files[tool][other];
            state.files[tool][other] = tmp;
            renderFileList(tool);
          });
          li.appendChild(move);
        });
      }
      var remove = document.createElement("button");
      remove.type = "button"; remove.className = "icon-btn"; remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + item.file.name);
      remove.addEventListener("click", function () { removeFile(tool, item.id); });
      li.appendChild(remove);
      list.appendChild(li);
    });
  }
  function wireDropzones() {
    $$("[data-dropzone]").forEach(function (zone) {
      var tool = zone.dataset.dropzone;
      var input = zone.querySelector("input[type=file]");
      zone.addEventListener("click", function (event) {
        if (event.target !== input) input.click();
      });
      zone.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); input.click(); }
      });
      input.addEventListener("change", function () {
        addFiles(tool, input.files);
        input.value = "";
      });
      ["dragenter", "dragover"].forEach(function (type) {
        zone.addEventListener(type, function (event) {
          event.preventDefault(); zone.classList.add("is-dragging");
        });
      });
      ["dragleave", "drop"].forEach(function (type) {
        zone.addEventListener(type, function (event) {
          event.preventDefault(); zone.classList.remove("is-dragging");
        });
      });
      zone.addEventListener("drop", function (event) {
        if (event.dataTransfer) addFiles(tool, event.dataTransfer.files);
      });
    });
    ["images", "pdf", "zip", "hash", "metadata"].forEach(function (tool) {
      $("#" + tool + "-clear").addEventListener("click", function () { clearFiles(tool); });
    });
  }

  /* ---------- queue and outputs ---------- */
  function toggleQueue(open) {
    var panel = $("#queue-panel");
    panel.hidden = open === undefined ? !panel.hidden : !open;
    $("#queue-toggle").setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) panel.scrollIntoView({ behavior: state.settings.reducedMotion ? "auto" : "smooth", block: "nearest" });
  }
  /* Android share copies live in our own CACHE subfolder and are deleted
     after sharing (immediately on cancel/failure, after a grace period on
     success so a lazy receiver can still read the file; leftovers from a
     killed app are cleaned on startup). The base64 bridge holds the bytes
     plus a ~1.33x base64 string, so oversized outputs are refused with a
     clear message instead of crashing the WebView out of memory. */
  var SHARE_DIR = "fileforge-share";
  var MAX_NATIVE_SHARE_BYTES = 64 * 1024 * 1024;
  var SHARE_GRACE_MS = 600000;
  var shareCounter = 0;
  /* Share folder names start with the creation time in base 36. Startup
     cleanup must not delete a copy still inside its grace period: if
     the app was killed and restarted quickly, a slow receiver may still
     be reading it. A timestamp slightly in the future (clock skew) is
     also treated as in-grace; unparseable legacy names are cleaned. */
  function shareCopyGraceRemainingMs(name, now) {
    var stamp = parseInt(String(name || "").split("-")[0], 36);
    if (!Number.isFinite(stamp) || stamp <= 0) return 0;
    var age = (typeof now === "number" ? now : Date.now()) - stamp;
    if (age < -SHARE_GRACE_MS || age >= SHARE_GRACE_MS) return 0;
    return SHARE_GRACE_MS - Math.max(0, age);
  }
  function deleteShareCopy(plugins, path, delayMs) {
    var attempt = function (retries) {
      plugins.Filesystem.deleteFile({ path: path, directory: "CACHE" })
        .then(function () {
          // Each share lives in its own subfolder; remove it once empty so
          // a same-name share made seconds later is never touched by this
          // copy's delete timer.
          var parent = path.slice(0, path.lastIndexOf("/"));
          if (parent !== SHARE_DIR && plugins.Filesystem.rmdir)
            return plugins.Filesystem.rmdir({ path: parent, directory: "CACHE", recursive: false })
              .catch(function () { /* already gone */ });
        })
        .catch(function () { if (retries > 0) window.setTimeout(function () { attempt(retries - 1); }, 5000); });
    };
    if (delayMs > 0) window.setTimeout(function () { attempt(2); }, delayMs);
    else attempt(2);
  }
  function cleanupShareCopies() {
    var plugins = window.Capacitor && window.Capacitor.Plugins;
    var native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (!native || !plugins || !plugins.Filesystem || !plugins.Filesystem.readdir) return;
    plugins.Filesystem.readdir({ path: SHARE_DIR, directory: "CACHE" }).then(function (result) {
      (result.files || []).forEach(function (entry) {
        var name = typeof entry === "string" ? entry : entry.name;
        if (!name) return;
        if (entry && entry.type === "directory") {
          var sub = SHARE_DIR + "/" + name;
          var graceRemaining = shareCopyGraceRemainingMs(name);
          plugins.Filesystem.readdir({ path: sub, directory: "CACHE" }).then(function (inner) {
            (inner.files || []).forEach(function (child) {
              var childName = typeof child === "string" ? child : child.name;
              // In-grace copies are deleted when the grace expires, not now.
              if (childName) deleteShareCopy(plugins, sub + "/" + childName, graceRemaining);
            });
          }).catch(function () { /* empty or already cleaned */ });
        } else {
          deleteShareCopy(plugins, SHARE_DIR + "/" + name, 0); // legacy flat copy
        }
      });
    }).catch(function () { /* no share folder yet: nothing to clean */ });
  }
  /* Returns an honest outcome: "saved" (desktop bridge wrote the file),
     "shared", "download-started" (browser download whose save-dialog
     outcome is not visible to the page), "cancelled", "refused",
     "unavailable", or "failed". Only "saved"/"shared" confirm the user
     has the file; callers must not mark a merely-started download as
     saved, or cancelling the save dialog would silence the exit
     warning for a result that was never written anywhere. */
  async function downloadBlob(blob, name) {
    var safe = Core.sanitizeFilename(name, "fileforge-output");
    var plugins = window.Capacitor && window.Capacitor.Plugins;
    var native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (native && plugins && plugins.Filesystem && plugins.Share) {
      if (blob.size > MAX_NATIVE_SHARE_BYTES) {
        toast("That result is " + Core.formatBytes(blob.size) + ", over the " +
          Core.formatBytes(MAX_NATIVE_SHARE_BYTES) +
          " Android save limit. Split it into smaller results and save each part.");
        return "refused";
      }
      shareCounter += 1;
      var token = Date.now().toString(36) + "-" + shareCounter + "-" +
        Math.floor(Math.random() * 0xffffffff).toString(36);
      var sharePath = SHARE_DIR + "/" + token + "/" + safe;
      try {
        var bytes = new Uint8Array(await blob.arrayBuffer()), base64 = "";
        // Chunk size is a multiple of 3 so per-chunk btoa needs no padding
        // fix-up, and no full-size binary string copy is ever held.
        for (var i = 0; i < bytes.length; i += 32766) {
          var chunk = bytes.subarray(i, Math.min(i + 32766, bytes.length));
          var binary = "";
          for (var j = 0; j < chunk.length; j += 8192)
            binary += String.fromCharCode.apply(null, chunk.subarray(j, j + 8192));
          base64 += btoa(binary);
        }
        var written = await plugins.Filesystem.writeFile(
          { path: sharePath, data: base64, directory: "CACHE", recursive: true });
        try {
          await plugins.Share.share({ title: safe, files: [written.uri] });
          // Ten-minute grace: slow receivers (e.g. a mail app still
          // uploading the attachment) read the CACHE copy after the
          // share sheet closes; deleting after 60 s could corrupt
          // that upload. Startup cleanup removes anything left over.
          deleteShareCopy(plugins, sharePath, SHARE_GRACE_MS);
          return "shared";
        } catch (shareError) {
          deleteShareCopy(plugins, sharePath, 0);
          throw shareError;
        }
      } catch (e) {
        if (e && /cancel/i.test(e.message || "")) return "cancelled";
        toast("Could not save that file on this device.");
        return "failed";
      }
    }
    if (native) { toast("Saving is unavailable in this Android build."); return "unavailable"; }
    var desktop = window.FileForgeDesktop;
    if (desktop && typeof desktop.saveFile === "function") {
      try {
        var reply = await desktop.saveFile(safe, new Uint8Array(await blob.arrayBuffer()));
        if (reply && reply.outcome === "saved") return "saved";
        if (reply && reply.outcome === "cancelled") return "cancelled";
        toast("Could not save that file on this device.");
        return "failed";
      } catch (e) {
        toast("Could not save that file on this device.");
        return "failed";
      }
    }
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url; link.download = safe;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return "download-started";
  }
  function downloadAllResults() {
    var outputs = state.outputs.slice();
    if (outputs.length === 0) return false;
    /* Aggregate caps are checked from blob sizes BEFORE any result is
       materialized into memory: packing first and refusing afterwards
       could exhaust memory, and on Android a ZIP over the share limit
       was built only to be refused while the job claimed success. */
    var total = 0, largest = 0;
    outputs.forEach(function (output) {
      total += output.blob.size;
      if (output.blob.size > largest) largest = output.blob.size;
    });
    var native = window.Capacitor && window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform();
    var cap = native ? MAX_NATIVE_SHARE_BYTES : Core.LIMITS.maxZipUncompressedBytes;
    if (outputs.length > Core.LIMITS.maxZipEntries || largest > Core.LIMITS.maxZipEntryBytes || total > cap) {
      toast("Those results total " + Core.formatBytes(total) + " in " + outputs.length +
        " file(s), over the " + Core.formatBytes(cap) +
        " limit for one results ZIP. Download results individually or clear some first.");
      return false;
    }
    enqueue("Pack " + outputs.length + " result(s) into a ZIP", async function (ctx) {
      var entries = [];
      for (var i = 0; i < outputs.length; i += 1) {
        ctx.throwIfCancelled();
        entries.push({
          name: outputs[i].name,
          data: new Uint8Array(await outputs[i].blob.arrayBuffer())
        });
        ctx.progress((i + 1) / outputs.length);
      }
      var bytes = await Core.buildZip(entries, { compress: true, signal: ctx.signal });
      var outcome = await downloadBlob(new Blob([bytes], { type: "application/zip" }), "fileforge-results.zip");
      if (outcome === "shared" || outcome === "saved")
        outputs.forEach(function (output) { output.saved = true; });
      ctx.finish(outcome === "shared" ? "Results ZIP shared."
        : outcome === "saved" ? "Results ZIP saved."
        : outcome === "download-started" ? "Results ZIP download started."
        : outcome === "cancelled" ? "Results ZIP save cancelled; results were kept."
        : "Results ZIP was not saved; results were kept.");
    });
    return true;
  }
  function renderQueue() {
    $("#queue-count").textContent = String(state.jobs.filter(function (job) {
      return job.status === "queued" || job.status === "running";
    }).length);
    var list = $("#job-list");
    list.textContent = "";
    state.jobs.slice().reverse().forEach(function (job) {
      var li = document.createElement("li");
      li.className = "job-item";
      var main = document.createElement("div");
      main.className = "job-main";
      var title = document.createElement("strong");
      title.textContent = job.title;
      var status = document.createElement("div");
      status.className = "job-status " + job.status;
      status.textContent = job.status + (job.message ? " — " + job.message : "");
      main.append(title, status);
      job.outputs.forEach(function (output) {
        var line = document.createElement("div");
        var label = document.createElement("span");
        label.textContent = output.name + " · " + Core.formatBytes(output.blob.size);
        line.appendChild(label);
        if (output.note) {
          var note = document.createElement("span");
          note.className = "warn-text";
          note.textContent = " · " + output.note;
          line.appendChild(note);
        }
        if (output.originalBytes) {
          var savings = document.createElement("span");
          savings.className = "savings";
          var pct = Core.savingsPercent(output.originalBytes, output.blob.size);
          savings.textContent = pct >= 0
            ? " · " + pct + "% smaller than " + Core.formatBytes(output.originalBytes)
            : " · " + Math.abs(pct) + "% larger than " + Core.formatBytes(output.originalBytes);
          line.appendChild(savings);
        }
        var download = document.createElement("button");
        download.type = "button"; download.className = "icon-btn"; download.textContent = "Download";
        download.addEventListener("click", async function () {
          var outcome = await downloadBlob(output.blob, output.name);
          if (outcome === "shared" || outcome === "saved") output.saved = true;
        });
        line.appendChild(document.createTextNode(" "));
        line.appendChild(download);
        main.appendChild(line);
      });
      li.appendChild(main);
      if (job.status === "running" || job.status === "queued") {
        var cancel = document.createElement("button");
        cancel.type = "button"; cancel.className = "secondary-btn"; cancel.textContent = "Cancel";
        cancel.addEventListener("click", function () {
          job.cancelled = true;
          if (job.controller) job.controller.abort();
          job.message = "Cancelling…";
          renderQueue();
        });
        li.appendChild(cancel);
      }
      list.appendChild(li);
    });
    $("#queue-download-all").disabled = state.outputs.length === 0;
    var running = state.jobs.find(function (job) { return job.status === "running"; });
    $("#queue-status").textContent = running
      ? "Working: " + running.title + (running.message ? " — " + running.message : "")
      : (state.jobs.length ? "All jobs finished. Results stay here until cleared." : "No jobs yet.");
    $("#queue-progress").style.width = (running ? Math.round((running.progress || 0) * 100) : (state.jobs.length ? 100 : 0)) + "%";
  }
  function enqueue(title, worker, busyKey) {
    busyKey = busyKey || title.split(":")[0].split(" ")[0];
    if (busyKey && state.jobs.some(function (j) { return j.busyKey === busyKey && (j.status === "queued" || j.status === "running"); })) {
      toast("That operation is already queued or running."); toggleQueue(true); return null;
    }
    var job = { busyKey: busyKey || null,
      id: nextId(), title: title, status: "queued", message: "", progress: 0,
      outputs: [], cancelled: false, controller: null
    };
    state.jobs.push(job);
    toggleQueue(true);
    try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ }
    state.queueChain = state.queueChain.then(async function () {
      if (job.cancelled) { job.status = "cancelled"; job.message = "Cancelled before starting."; try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ } return; }
      job.status = "running";
      job.controller = new AbortController();
      state.runningJob = job;
      try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ }
      var context = {
        signal: job.controller.signal,
        progress: function (fraction, message) {
          job.progress = Math.max(0, Math.min(1, fraction || 0));
          if (message) job.message = message;
          try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ }
        },
        finish: function (message) {
          /* Only an explicit finish is the worker's final word. Progress
             can legitimately reach 100% with an interim label (for
             example "Hashing last.txt" before that file is hashed, or
             "Compressing entries" from ZIP creation); treating that as
             final made completed jobs read "done — Hashing last.txt".
             Remember the explicit summary so completion does not
             overwrite an honest cancelled/refused outcome with
             "done — 0 result(s) ready." */
          job.progress = 1;
          if (message) {
            job.message = message;
            job.finalMessage = message;
          }
          try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ }
        },
        addOutput: function (name, blob, originalBytes, note) {
          /* Retained results are live Blobs: cap their aggregate size so
             repeated batches cannot accumulate gigabytes until Clear.
             Oldest saved results are evicted first (with a toast);
             unsaved results are never dropped silently, so a result
             that still does not fit is refused with a clear message. */
          var native = typeof window !== "undefined" && window.Capacitor &&
            window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
          var cap = native ? Core.LIMITS.maxRetainedOutputBytesAndroid
            : Core.LIMITS.maxRetainedOutputBytes;
          /* The text result (up to 64 MB) counts against the same cap;
             it is never evicted silently, hence saved: false. */
          var retained = state.outputs.slice();
          if (state.textResult && state.textResult.text)
            retained.push({ saved: false, blob: { size:
              state.textResult.bytes || state.textResult.text.length } });
          var plan = Core.planOutputRetention(retained, blob.size, cap);
          if (!plan.ok) {
            throw new Error("Finished results already use " +
              Core.formatBytes(plan.retainedBytes) + " of the " +
              Core.formatBytes(cap) + " results limit, so \"" +
              Core.sanitizeFilename(name) + "\" was not kept. Download or " +
              "clear some results first, then run this again.");
          }
          if (plan.evict.length) {
            plan.evict.forEach(function (old) {
              var at = state.outputs.indexOf(old);
              if (at >= 0) state.outputs.splice(at, 1);
              state.jobs.forEach(function (other) {
                var jobAt = other.outputs.indexOf(old);
                if (jobAt >= 0) other.outputs.splice(jobAt, 1);
              });
            });
            toast("Removed " + plan.evict.length + " oldest saved result(s) " +
              "to stay within the " + Core.formatBytes(cap) + " results limit.");
          }
          /* A single retained result may exceed the Android share cap
             (retention allows far more), but then it can never be
             saved on Android: downloadBlob refuses it and the results
             ZIP is capped too. Warn when the result is created/kept,
             not only when saving is attempted, so it is not a silent
             dead end. Desktop saving has no such cap, so non-native
             platforms get no warning and retention is unchanged. */
          var oversizeNote = native && blob.size > MAX_NATIVE_SHARE_BYTES
            ? "Over the " + Core.formatBytes(MAX_NATIVE_SHARE_BYTES) +
              " Android save limit: this result cannot be saved on this " +
              "device. Split it into smaller results and save each part."
            : "";
          var output = { id: nextId(), name: name, blob: blob, saved: false,
            originalBytes: originalBytes || 0,
            note: [note || "", oversizeNote].filter(Boolean).join("; ") };
          job.outputs.push(output);
          state.outputs.push(output);
          if (oversizeNote)
            toast("\"" + Core.sanitizeFilename(name) + "\" is " +
              Core.formatBytes(blob.size) + ". " + oversizeNote);
          try { renderQueue(); } catch (ignore) { /* rendering must not kill jobs */ }
          return output;
        },
        throwIfCancelled: function () {
          if (job.cancelled || job.controller.signal.aborted) {
            var error = new Error("Cancelled by user.");
            error.name = "AbortError";
            throw error;
          }
        }
      };
      try {
        await worker(context);
        job.status = job.cancelled ? "cancelled" : "done";
        job.progress = 1;
        job.message = job.finalMessage || (job.outputs.length + " result(s) ready.");
      } catch (error) {
        if (error && error.name === "AbortError") {
          job.status = "cancelled";
          job.message = "Cancelled. Finished results were kept.";
        } else {
          job.status = "error";
          job.message = error && error.message ? error.message : String(error);
        }
      } finally {
        state.runningJob = null;
        job.controller = null;
        try { renderQueue(); } catch (ignore) { /* queue must survive a render failure */ }
      }
    }).catch(function () {
      // A failure outside the worker try/catch (for example rendering)
      // must never poison the chain and silently stop every later job.
      if (job.status === "queued" || job.status === "running") {
        job.status = "error";
        job.message = "The job could not be started. Please try again.";
      }
      state.runningJob = null;
      job.controller = null;
      try { renderQueue(); } catch (ignore) { /* keep the chain alive */ }
    });
    return job;
  }

  /* ---------- images ---------- */
  async function decodeImage(file, resizeWidth, forbidFullDecode) {
    if (window.createImageBitmap) {
      try {
        /* When the planned output is smaller than the source, ask the
           decoder for a scaled bitmap instead of allocating the full
           resolution (up to 80 MP, ~320 MB) only to shrink it on the
           canvas. resizeWidth alone preserves the aspect ratio. */
        var options = { imageOrientation: "from-image" };
        if (resizeWidth > 0) {
          options.resizeWidth = Math.round(resizeWidth);
          options.resizeQuality = "high";
        }
        return await window.createImageBitmap(file, options);
      } catch (ignore) { /* fall through to the Image element path */ }
    }
    /* The Image element always decodes at full size. When the caller
       forbids that (an over-gate source on Android that only passed
       because the planned output is small), a failed or unavailable
       scaled decode must fail honestly instead of silently allocating
       the full bitmap the gate exists to prevent. */
    if (forbidFullDecode) {
      throw new Error("This image could not be decoded scaled on this device, " +
        "and decoding it at full size is not safe here. Try a smaller resize or another image.");
    }
    var url = URL.createObjectURL(file);
    try {
      var img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
  }
  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, type, quality); });
  }
  async function convertImageFile(file, options) {
    var head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    var detected = Core.sniffType(head);
    if (["jpeg", "png", "webp", "gif"].indexOf(detected) === -1) {
      throw new Error(Core.sanitizeFilename(file.name) + " is not a supported image (detected: " + detected + ").");
    }
    var warnings = [];
    // Header inspection before decode: enforce the stated 80-megapixel cap
    // before allocating a decoded bitmap, and warn about animation loss.
    var probe = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
    var headerDims = Core.parseImageDimensions(probe);
    var cmykPastProbe = false;
    if (detected === "jpeg" && file.size > probe.length &&
        (!headerDims || !Core.jpegUsesCmyk(probe))) {
      // SOF can sit past 1 MB of APP segments (and so can the Adobe
      // APP14 marker): walk segment headers by slicing only headers,
      // skipping payloads, before any decode. The 1 MB probe alone
      // missed the CMYK warning for such files.
      var off = 2;
      var segments = 0;
      while (off + 4 <= file.size && segments < 8192) {
        segments += 1;
        var seg = new Uint8Array(await file.slice(off, Math.min(off + 10, file.size)).arrayBuffer());
        if (seg[0] !== 0xff) break;
        var marker = seg[1];
        if (marker === 0xda || marker === 0xd9) break;
        var segLen = (seg[2] << 8) | seg[3];
        if (segLen < 2) break;
        if (marker === 0xee && segLen >= 14 && seg.length >= 9 &&
            String.fromCharCode(seg[4], seg[5], seg[6], seg[7], seg[8]) === "Adobe") {
          var tail = new Uint8Array(await file.slice(off + 2 + segLen - 1, off + 2 + segLen).arrayBuffer());
          if (tail[0] === 2) cmykPastProbe = true;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          if (!headerDims && seg.length >= 9)
            headerDims = { height: (seg[5] << 8) | seg[6], width: (seg[7] << 8) | seg[8] };
          if (seg.length >= 10 && seg[9] === 4) cmykPastProbe = true;
          if (headerDims && cmykPastProbe) break;
        }
        off += 2 + segLen;
      }
    }
    if (headerDims && headerDims.width * headerDims.height > Core.LIMITS.maxImagePixels) {
      throw new Error(Core.sanitizeFilename(file.name) + " is " + headerDims.width + "×" +
        headerDims.height + " (" + Math.round(headerDims.width * headerDims.height / 1000000) +
        " megapixels); the limit is " + (Core.LIMITS.maxImagePixels / 1000000) + " megapixels.");
    }
    if (detected === "gif" || detected === "webp" || detected === "png") {
      var all = file.size <= 1024 * 1024 ? probe
        : new Uint8Array(await file.arrayBuffer());
      if (Core.isAnimatedImage(all)) {
        warnings.push("animated " + detected.toUpperCase() + ": only the first frame was kept");
      }
    }
    if (detected === "jpeg" && (cmykPastProbe || Core.jpegUsesCmyk(probe))) {
      warnings.push("CMYK JPEG: colors were converted to RGB and may shift slightly");
    }
    var originalHasGps = false, originalHasMetadata = false, orientation = 1;
    try {
      var meta = Core.parseImageMetadata(probe);
      originalHasGps = !!meta.hasGps;
      originalHasMetadata = !!meta.hasMetadata;
      orientation = parseInt(meta.fields.Orientation, 10) || 1;
      if (meta.blocks.some(function (b) { return /ICC color profile/.test(b.name); })) {
        warnings.push("embedded ICC color profile is not carried into the converted file");
      }
    } catch (ignore) { /* metadata probe is advisory only */ }
    /* Plan the output size from the header before decoding, so a
       downscale decodes scaled and a huge full-size decode on Android
       is refused with guidance instead of risking an OOM crash. */
    /* Header dimensions are the stored (pre-orientation) size, while
       decoding with imageOrientation:"from-image" returns the oriented
       size. Orientations 5-8 transpose the image, so plan from the
       oriented dimensions or a sideways photo gets the wrong output
       size and aspect. */
    var orientedDims = headerDims && orientation >= 5 && orientation <= 8
      ? { width: headerDims.height, height: headerDims.width }
      : headerDims;
    var planned = null;
    if (orientedDims && orientedDims.width > 0 && orientedDims.height > 0) {
      try { planned = Core.computeResize(orientedDims.width, orientedDims.height, options.resize); }
      catch (ignore) { planned = null; }
    }
    var nativeDecode = typeof window !== "undefined" && window.Capacitor &&
      window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (nativeDecode && headerDims &&
        headerDims.width * headerDims.height > Core.LIMITS.maxAndroidDecodePixels &&
        (!planned || planned.width * planned.height > Core.LIMITS.maxAndroidDecodePixels)) {
      throw new Error(Core.sanitizeFilename(file.name) + " is " +
        Math.round(headerDims.width * headerDims.height / 1000000) +
        " megapixels; full-size decoding over " +
        (Core.LIMITS.maxAndroidDecodePixels / 1000000) +
        " megapixels is not safe on Android. Choose a resize (for example " +
        "a maximum dimension) so it decodes scaled instead.");
    }
    /* The decode gate above only bounds the source bitmap. An upscale
       (scale 400%, or a large exact size) of an under-gate source would
       still allocate an up-to-80-megapixel output canvas (~320 MB RGBA)
       on Android, so gate the planned output canvas the same way. */
    if (nativeDecode && planned &&
        planned.width * planned.height > Core.LIMITS.maxAndroidDecodePixels) {
      throw new Error("That resize would produce a " +
        Math.round(planned.width * planned.height / 1000000) +
        "-megapixel image, over the " +
        (Core.LIMITS.maxAndroidDecodePixels / 1000000) +
        "-megapixel output limit that is safe on Android. Choose a smaller resize.");
    }
    var decodeWidth = planned && orientedDims && planned.width < orientedDims.width
      ? planned.width : 0;
    /* An over-gate source on Android passed the check above only
       because the planned output is small, so its decode must stay
       scaled: forbid the full-size Image fallback in decodeImage. */
    var forbidFullDecode = nativeDecode && headerDims &&
      headerDims.width * headerDims.height > Core.LIMITS.maxAndroidDecodePixels;
    var bitmap = await decodeImage(file, decodeWidth, forbidFullDecode);
    try {
      var srcW = bitmap.width || bitmap.naturalWidth;
      var srcH = bitmap.height || bitmap.naturalHeight;
      if (!srcW || !srcH) throw new Error("Could not read the image dimensions.");
      if (srcW * srcH > Core.LIMITS.maxImagePixels) {
        throw new Error("This image decodes to more than " +
          (Core.LIMITS.maxImagePixels / 1000000) + " megapixels and exceeds the safety limit.");
      }
      /* The planned size is the final size. Recomputing the resize from
         the decoded bitmap would apply it twice when the decoder already
         returned a scaled bitmap (scale 50% became 25% of the original).
         Only fall back to computing from the bitmap when there was no
         header plan, or the decoded aspect disagrees with both the
         oriented source and the plan (a header that lied). */
      var size = planned;
      if (size) {
        var srcAspect = srcW / srcH;
        var near = function (w, h) { return Math.abs(srcAspect - w / h) / (w / h) < 0.02; };
        if (!near(orientedDims.width, orientedDims.height) && !near(size.width, size.height))
          size = null;
      }
      if (!size) size = Core.computeResize(srcW, srcH, options.resize);
      if (nativeDecode && size.width * size.height > Core.LIMITS.maxAndroidDecodePixels) {
        throw new Error("That resize would produce a " +
          Math.round(size.width * size.height / 1000000) +
          "-megapixel image, over the " +
          (Core.LIMITS.maxAndroidDecodePixels / 1000000) +
          "-megapixel output limit that is safe on Android. Choose a smaller resize.");
      }
      var canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      var ctx = canvas.getContext("2d");
      if (options.format === "image/jpeg") {
        ctx.fillStyle = options.background;
        ctx.fillRect(0, 0, size.width, size.height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);

      var quality = options.quality;
      var blob = await canvasToBlob(canvas, options.format, quality);
      if (!blob) throw new Error("The device image encoder returned no data.");
      if (blob.type !== options.format) {
        throw new Error("This device cannot encode " + options.format.replace("image/", "").toUpperCase() +
          " (it returned " + (blob.type || "an unknown type") + " instead). Choose JPEG or PNG.");
      }
      if (options.targetBytes && options.format === "image/png") {
        warnings.push("target size does not apply to PNG (lossless); " +
          "the PNG was kept at full quality, so resize it or choose JPEG/WebP to aim for a size");
      }
      if (options.targetBytes && options.format !== "image/png") {
        var low = 0.1, high = quality, best = blob;
        for (var attempt = 0; attempt < 7 && best.size > options.targetBytes; attempt += 1) {
          var mid = (low + high) / 2;
          var candidate = await canvasToBlob(canvas, options.format, mid);
          if (!candidate || candidate.type !== options.format) break;
          if (candidate.size <= options.targetBytes) { best = candidate; low = mid; }
          else { high = mid; if (candidate.size < best.size) best = candidate; }
          quality = mid;
        }
        blob = best;
        if (blob.size > options.targetBytes) {
          warnings.push("target size could not be reached at acceptable quality; smallest result kept");
        }
      }
      canvas.width = 0; canvas.height = 0; // release the backing store promptly
      return { blob: blob, width: size.width, height: size.height, warnings: warnings, detected: detected,
        originalHasGps: originalHasGps, originalHasMetadata: originalHasMetadata };
    } finally {
      if (bitmap.close) bitmap.close();
    }
  }
  function runImages() {
    var items = state.files.images.slice();
    if (items.length === 0) { toast("Add at least one image first."); return; }
    var format = $("#images-format").value;
    var mode = $("#images-resize-mode").value;
    var resize = {};
    if (mode === "max") resize.maxDimension = Number($("#images-max").value) || 2048;
    if (mode === "scale") resize.scalePercent = Number($("#images-scale").value) || 100;
    if (mode === "exact") {
      resize.exactWidth = Number($("#images-width").value) || 0;
      resize.exactHeight = Number($("#images-height").value) || 0;
      resize.keepAspect = !(resize.exactWidth && resize.exactHeight);
    }
    var targetKb = Number($("#images-target").value) || 0;
    var options = {
      format: format,
      quality: Number($("#images-quality").value) / 100,
      background: $("#images-background").value,
      resize: resize,
      targetBytes: targetKb > 0 ? targetKb * 1024 : 0
    };
    var badResize = (mode === "max" && !(resize.maxDimension >= 16 && resize.maxDimension <= 16384)) ||
      (mode === "scale" && !(resize.scalePercent >= 1 && resize.scalePercent <= 400)) ||
      (mode === "exact" && !((resize.exactWidth === 0 || (resize.exactWidth >= 1 && resize.exactWidth <= 16384)) &&
        (resize.exactHeight === 0 || (resize.exactHeight >= 1 && resize.exactHeight <= 16384)) &&
        (resize.exactWidth >= 1 || resize.exactHeight >= 1)));
    if (badResize) { toast("Enter a valid resize value (longest side 16-16384, scale 1-400%, or exact width/height 1-16384)."); return; }
    var keepSmaller = $("#images-keep-smaller").checked;
    var ext = format === "image/jpeg" ? "jpg" : format.replace("image/", "");
    enqueue("Convert " + items.length + " image(s) to " + ext.toUpperCase(), async function (ctx) {
      var taken = new Set();
      var failures = [];
      for (var i = 0; i < items.length; i += 1) {
        ctx.throwIfCancelled();
        var file = items[i].file;
        ctx.progress(i / items.length, "Converting " + Core.sanitizeFilename(file.name));
        try {
          var result = await convertImageFile(file, options);
          var name = Core.uniqueName(Core.baseName(file.name) + "." + ext, taken);
          var sameFormat = (result.detected === "jpeg" && format === "image/jpeg") ||
            (result.detected === "png" && format === "image/png") ||
            (result.detected === "webp" && format === "image/webp");
          if (keepSmaller && sameFormat && mode === "none" && result.blob.size >= file.size) {
            /* Keeping the original also keeps everything re-encoding would
               have removed. Conversion warnings (animation, CMYK, ICC)
               do not describe this output; the metadata warning does. */
            var keptNote = "original kept, conversion was not smaller" +
              (result.originalHasGps
                ? "; warning: GPS location metadata remains in the kept original"
                : result.originalHasMetadata
                  ? "; warning: EXIF/metadata remains in the kept original"
                  : "; original metadata, if any, was not removed");
            ctx.addOutput(name, file, file.size, keptNote);
            ctx.progress((i + 1) / items.length, file.name + ": " + keptNote + ".");
          } else {
            ctx.addOutput(name, result.blob, file.size, result.warnings.join("; "));
            if (result.warnings.length) {
              ctx.progress((i + 1) / items.length, file.name + ": " + result.warnings.join("; ") + ".");
            }
          }
        } catch (error) {
          if (error && error.name === "AbortError") throw error;
          failures.push(error.message);
        }
      }
      ctx.progress(1);
      if (failures.length) throw new Error(failures.length + " file(s) failed: " + failures[0]);
    }, "images");
  }

  /* ---------- PDF (library loaded lazily, only for this tool) ---------- */
  var pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromise) {
      pdfLibPromise = new Promise(function (resolve, reject) {
        var script = document.createElement("script");
        script.src = "vendor/pdf-lib.min.js";
        script.onload = function () {
          if (window.PDFLib) resolve(window.PDFLib);
          else {
            /* Reset like onerror does, or every later PDF attempt until
               reload reuses this cached rejection and never retries. */
            pdfLibPromise = null;
            reject(new Error("The PDF engine loaded but did not initialize."));
          }
        };
        script.onerror = function () {
          pdfLibPromise = null;
          reject(new Error("The PDF engine could not be loaded from the app package."));
        };
        document.head.appendChild(script);
      });
    }
    return pdfLibPromise;
  }
  async function loadPdfDocument(PDFLib, file) {
    var head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (Core.sniffType(head) !== "pdf") {
      throw new Error(Core.sanitizeFilename(file.name) + " is not a PDF file (content check failed).");
    }
    try {
      return await PDFLib.PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false });
    } catch (error) {
      var message = String(error && error.message || error);
      if (/encrypt/i.test(message)) {
        throw new Error(Core.sanitizeFilename(file.name) +
          " is password-protected. FileForge does not open encrypted PDFs.");
      }
      throw new Error(Core.sanitizeFilename(file.name) + " could not be opened as a PDF: " + message);
    }
  }
  function checkPdfPages(doc, file) {
    var count = doc.getPageCount();
    if (count < 1) throw new Error(Core.sanitizeFilename(file.name) + " has no pages.");
    if (count > Core.LIMITS.maxPdfPages) {
      throw new Error(Core.sanitizeFilename(file.name) + " has " + count +
        " pages; the limit is " + Core.LIMITS.maxPdfPages + ".");
    }
    return count;
  }
  function pdfBlob(bytes) { return new Blob([bytes], { type: "application/pdf" }); }

  function runPdf() {
    var mode = $("#pdf-mode").value;
    var items = state.files.pdf.slice();
    if (items.length === 0) { toast("Add at least one file first."); return; }
    if (mode === "merge" && items.length < 2) { toast("Add at least two PDFs to merge."); return; }
    if (mode !== "merge" && mode !== "images" && items.length > 1)
      toast("This PDF operation uses one file: only " + Core.sanitizeFilename(items[0].file.name) +
        " will be processed; " + (items.length - 1) + " extra file(s) are ignored.");
    var pagesInput = $("#pdf-pages").value;
    enqueue("PDF: " + mode, async function (ctx) {
      var PDFLib = await loadPdfLib();
      ctx.throwIfCancelled();
      if (mode === "merge") {
        var merged = await PDFLib.PDFDocument.create();
        var totalIn = 0;
        for (var i = 0; i < items.length; i += 1) {
          ctx.throwIfCancelled();
          ctx.progress(i / items.length, "Merging " + Core.sanitizeFilename(items[i].file.name));
          var source = await loadPdfDocument(PDFLib, items[i].file);
          var sourcePages = checkPdfPages(source, items[i].file);
          if (merged.getPageCount() + sourcePages > Core.LIMITS.maxPdfPages) {
            throw new Error("The merged PDF would exceed " + Core.LIMITS.maxPdfPages + " pages.");
          }
          totalIn += items[i].file.size;
          var copied = await merged.copyPages(source, source.getPageIndices());
          copied.forEach(function (page) { merged.addPage(page); });
          if (merged.getPageCount() > Core.LIMITS.maxPdfPages) {
            throw new Error("The merged PDF would exceed " + Core.LIMITS.maxPdfPages + " pages.");
          }
        }
        merged.setTitle("Merged with FileForge");
        merged.setProducer("FileForge by A.R.J");
        ctx.addOutput("merged.pdf", pdfBlob(await merged.save({ useObjectStreams: true })), totalIn);
        return;
      }
      if (mode === "images") {
        var doc = await PDFLib.PDFDocument.create();
        var pageSize = $("#pdf-page-size").value;
        var margin = Math.max(0, Math.min(144, Number($("#pdf-margin").value) || 0));
        var totalBytes = 0;
        var pdfNotes = [];
        var pdfFailures = [];
        var addedPages = 0;
        for (var j = 0; j < items.length; j += 1) {
          ctx.throwIfCancelled();
          var file = items[j].file;
          // One bad image must not kill the whole batch: collect the
          // failure, keep adding the rest, and report what was skipped.
          try {
          totalBytes += file.size;
          ctx.progress(j / items.length, "Adding " + Core.sanitizeFilename(file.name));
          var head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
          var detected = Core.sniffType(head);
          if (["jpeg", "png", "webp", "gif"].indexOf(detected) === -1) {
            throw new Error(Core.sanitizeFilename(file.name) + " is not a JPEG, PNG, WebP, or GIF image.");
          }
          // Never embed raw camera bytes: EXIF/GPS would ride into the PDF
          // and the orientation flag would be ignored. The plan strips
          // metadata losslessly, or re-encodes to bake orientation (and
          // for animation/CMYK/WebP/GIF). Warnings are reported, not dropped.
          var plan = Core.imagePdfPlan(new Uint8Array(await file.arrayBuffer()));
          var fileWarnings = plan.warnings.slice();
          var embedded;
          if (plan.action === "strip") {
            // Enforce the same pre-decode pixel cap as the Images tool:
            // embedding must not bypass it with a decompression bomb.
            var probe = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
            var headerDims = Core.parseImageDimensions(probe);
            if (!headerDims || !headerDims.width || !headerDims.height ||
                headerDims.width > Core.LIMITS.maxImageDimension ||
                headerDims.height > Core.LIMITS.maxImageDimension ||
                headerDims.width * headerDims.height > Core.LIMITS.maxImagePixels) {
              throw new Error(Core.sanitizeFilename(file.name) +
                " exceeds the image safety limit (" + (Core.LIMITS.maxImagePixels / 1000000) +
                " megapixels) or its dimensions could not be verified.");
            }
            embedded = detected === "jpeg"
              ? await doc.embedJpg(plan.data)
              : await doc.embedPng(plan.data);
          } else {
            var converted = await convertImageFile(file, {
              format: "image/png", quality: 1, background: "#0b0b0f", resize: {}, targetBytes: 0
            });
            converted.warnings.forEach(function (warning) {
              if (fileWarnings.indexOf(warning) === -1) fileWarnings.push(warning);
            });
            embedded = await doc.embedPng(await converted.blob.arrayBuffer());
          }
          if (fileWarnings.length) {
            pdfNotes.push(Core.sanitizeFilename(file.name) + ": " + fileWarnings.join("; "));
            ctx.progress((j + 1) / items.length,
              Core.sanitizeFilename(file.name) + ": " + fileWarnings.join("; ") + ".");
          }
          var dims = embedded.scale(1);
          var pageW, pageH, drawW, drawH;
          if (pageSize === "fit") {
            // PDF pages are capped at 14400 pt per side; scale huge images down.
            var fitScale = Math.min(1, (14400 - margin * 2) / dims.width,
              (14400 - margin * 2) / dims.height);
            pageW = dims.width * fitScale + margin * 2;
            pageH = dims.height * fitScale + margin * 2;
            drawW = dims.width * fitScale; drawH = dims.height * fitScale;
          } else {
            var base = pageSize === "letter" ? [612, 792] : [595.28, 841.89];
            var landscape = dims.width > dims.height;
            pageW = landscape ? base[1] : base[0];
            pageH = landscape ? base[0] : base[1];
            var scale = Math.min((pageW - margin * 2) / dims.width, (pageH - margin * 2) / dims.height);
            drawW = dims.width * scale; drawH = dims.height * scale;
          }
          var page = doc.addPage([pageW, pageH]);
          page.drawImage(embedded, {
            x: (pageW - drawW) / 2, y: (pageH - drawH) / 2, width: drawW, height: drawH
          });
          addedPages += 1;
          } catch (imageError) {
            if (ctx.signal && ctx.signal.aborted) throw imageError;
            pdfFailures.push(Core.sanitizeFilename(file.name) + ": " +
              (imageError && imageError.message ? imageError.message : "could not be added"));
            ctx.progress((j + 1) / items.length,
              "Skipped " + Core.sanitizeFilename(file.name) + ".");
          }
        }
        if (addedPages === 0)
          throw new Error("No image could be added to the PDF. " + pdfFailures.join(" | "));
        if (pdfFailures.length)
          pdfNotes.push("Skipped " + pdfFailures.length + " image(s): " + pdfFailures.join(" | "));
        doc.setTitle("Images to PDF with FileForge");
        doc.setProducer("FileForge by A.R.J");
        ctx.addOutput("images.pdf", pdfBlob(await doc.save({ useObjectStreams: true })), totalBytes,
          pdfNotes.join(" | "));
        return;
      }
      // Single-PDF operations use the first file.
      var inputFile = items[0].file;
      var input = await loadPdfDocument(PDFLib, inputFile);
      var pageCount = checkPdfPages(input, inputFile);
      if (mode === "info") {
        var panel = $("#pdf-info");
        panel.hidden = false;
        panel.textContent = "";
        var heading = document.createElement("h3");
        heading.textContent = "PDF inspection: " + Core.sanitizeFilename(inputFile.name);
        panel.appendChild(heading);
        var table = document.createElement("table");
        var rows = [
          ["Pages", String(pageCount)],
          ["File size", Core.formatBytes(inputFile.size)],
          ["Title", input.getTitle() || "Not set"],
          ["Author", input.getAuthor() || "Not set"],
          ["Creator", input.getCreator() || "Not set"],
          ["Producer", input.getProducer() || "Not set"]
        ];
        var first = input.getPage(0).getSize();
        rows.push(["First page size", Math.round(first.width) + " × " + Math.round(first.height) + " pt"]);
        rows.forEach(function (row) {
          var tr = document.createElement("tr");
          var th = document.createElement("th"); th.textContent = row[0];
          var td = document.createElement("td"); td.textContent = row[1];
          tr.append(th, td); table.appendChild(tr);
        });
        panel.appendChild(table);
        ctx.finish("Inspection complete: " + pageCount + " page(s).");
        return;
      }
      var groups = Core.parsePageRanges(pagesInput, pageCount);
      if (mode === "split") {
        var taken = new Set();
        for (var g = 0; g < groups.length; g += 1) {
          ctx.throwIfCancelled();
          ctx.progress(g / groups.length, "Extracting pages " + (groups[g][0] + 1) + "-" + (groups[g][groups[g].length - 1] + 1));
          var part = await PDFLib.PDFDocument.create();
          var pages = await part.copyPages(input, groups[g]);
          pages.forEach(function (page) { part.addPage(page); });
          part.setProducer("FileForge by A.R.J");
          var label = groups[g].length === 1
            ? "page-" + (groups[g][0] + 1)
            : "pages-" + (groups[g][0] + 1) + "-" + (groups[g][groups[g].length - 1] + 1);
          ctx.addOutput(Core.uniqueName(Core.baseName(inputFile.name) + "-" + label + ".pdf", taken),
            pdfBlob(await part.save({ useObjectStreams: true })), inputFile.size);
        }
        return;
      }
      if (mode === "rotate") {
        var angle = Number($("#pdf-rotation").value) || 90;
        var selected = new Set([].concat.apply([], groups));
        input.getPages().forEach(function (page, index) {
          if (selected.has(index)) {
            var current = page.getRotation().angle || 0;
            page.setRotation(PDFLib.degrees((current + angle) % 360));
          }
        });
        input.setProducer("FileForge by A.R.J");
        ctx.addOutput(Core.baseName(inputFile.name) + "-rotated.pdf",
          pdfBlob(await input.save({ useObjectStreams: true })), inputFile.size);
        return;
      }
      if (mode === "remove") {
        var removeSet = new Set([].concat.apply([], groups));
        var keep = input.getPageIndices().filter(function (index) { return !removeSet.has(index); });
        if (keep.length === 0) throw new Error("That would remove every page. Keep at least one page.");
        var trimmed = await PDFLib.PDFDocument.create();
        var keptPages = await trimmed.copyPages(input, keep);
        keptPages.forEach(function (page) { trimmed.addPage(page); });
        trimmed.setProducer("FileForge by A.R.J");
        ctx.addOutput(Core.baseName(inputFile.name) + "-trimmed.pdf",
          pdfBlob(await trimmed.save({ useObjectStreams: true })), inputFile.size);
        return;
      }
      throw new Error("Unknown PDF operation.");
    });
  }

  /* ---------- text ---------- */
  function textExtension(to) {
    return { json: "json", csv: "csv", markdown: "md", html: "html", text: "txt" }[to] || "txt";
  }
  /* Replace the text input only after confirming the overwrite of any
     existing input/result (unless the user turned confirmations off).
     A running background conversion is cancelled and its late reply
     invalidated, so a stale result can never land on the new input;
     declining the confirmation leaves the conversion running. The old
     result is cleared because it describes the old input. */
  async function replaceTextInput(text, label) {
    var hasText = $("#text-source").value !== "" || $("#text-result").value !== "" ||
      state.textResult || textWorker;
    if (hasText && state.settings && state.settings.confirmClear &&
        !(await confirmModal(label + " will replace the current text input and result. Continue?",
          "Replace text")))
      return false;
    cancelTextConversion();
    $("#text-source").value = text;
    $("#text-result").value = "";
    $("#text-result-meta").textContent = "";
    state.textResult = null;
    $("#text-download").disabled = true;
    $("#text-copy").disabled = true;
    return true;
  }
  async function loadTextFile(file) {
    if (file.size > Core.LIMITS.maxTextBytes) {
      toast("Text files are limited to " + Core.formatBytes(Core.LIMITS.maxTextBytes) + ".");
      return false;
    }
    try {
      var decoded = Core.decodeTextBytes(new Uint8Array(await file.arrayBuffer()));
      if (!(await replaceTextInput(decoded.text,
          "Loading " + Core.sanitizeFilename(file.name)))) return false;
      toast("Loaded " + Core.sanitizeFilename(file.name) + " (" + decoded.encoding + ").");
      return true;
    } catch (error) {
      toast(Core.sanitizeFilename(file.name) + " was not loaded: " + error.message);
      return false;
    }
  }
  /* Large conversions run in a Web Worker so a 20 MB CSV cannot freeze
     the UI (or trip Android's not-responding dialog) on the main thread.
     The Convert button becomes Cancel while the worker runs; small
     inputs convert synchronously as before. If no worker can start,
     only modest inputs fall back to the main thread. */
  var textWorker = null;
  var textConversionId = 0;
  function setTextBusy(busy) {
    var button = $("#text-run");
    if (button) button.textContent = busy ? "Cancel conversion" : "Convert";
  }
  function cancelTextConversion() {
    if (!textWorker) return false;
    textConversionId += 1; // ignore the cancelled worker's late reply
    textWorker.terminate();
    textWorker = null;
    setTextBusy(false);
    return true;
  }
  function textByteLength(text) {
    if (typeof TextEncoder !== "undefined")
      return new TextEncoder().encode(text).length;
    if (typeof Blob !== "undefined") return new Blob([text]).size;
    return String(text).length;
  }
  function finishText(result, conversion) {
    var previewLimit = 2 * 1024 * 1024;
    var truncated = result.length > previewLimit;
    var bytes = textByteLength(result);
    /* The text result counts against the same retained-results cap as
       file outputs (measured in UTF-8 bytes, not characters). Oldest
       saved outputs may be evicted; if unsaved results fill the cap,
       refuse honestly instead of holding everything at once. */
    var native = typeof window !== "undefined" && window.Capacitor &&
      window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    var cap = native ? Core.LIMITS.maxRetainedOutputBytesAndroid
      : Core.LIMITS.maxRetainedOutputBytes;
    var plan = Core.planOutputRetention(state.outputs || [], bytes, cap);
    if (!plan.ok) {
      failText(new Error("Finished results already use " +
        Core.formatBytes(plan.retainedBytes) + " of the " +
        Core.formatBytes(cap) + " results limit, so this text result was " +
        "not kept. Download or clear some results first, then convert again."));
      return;
    }
    var evictNote = "";
    if (plan.evict.length) {
      plan.evict.forEach(function (old) {
        var at = (state.outputs || []).indexOf(old);
        if (at >= 0) state.outputs.splice(at, 1);
        (state.jobs || []).forEach(function (other) {
          var jobAt = other.outputs.indexOf(old);
          if (jobAt >= 0) other.outputs.splice(jobAt, 1);
        });
      });
      evictNote = " Removed " + plan.evict.length + " oldest saved result(s) " +
        "to stay within the " + Core.formatBytes(cap) + " results limit.";
    }
    $("#text-result").value = truncated
      ? result.slice(0, previewLimit) + "\n\n[Preview truncated. Download or copy the full result.]"
      : result;
    state.textResult = {
      text: result,
      bytes: bytes,
      truncated: truncated,
      name: "fileforge-output." + textExtension(conversion.to),
      type: conversion.to === "json" ? "application/json" : "text/plain"
    };
    $("#text-result-meta").textContent = "· " + Core.formatBytes(bytes) +
      " · " + result.split("\n").length + " lines" + (truncated ? " · preview truncated" : "");
    $("#text-download").disabled = false;
    $("#text-copy").disabled = false;
    toast("Conversion complete." + evictNote);
  }
  function failText(error) {
    $("#text-result").value = "";
    state.textResult = null;
    $("#text-download").disabled = true;
    $("#text-copy").disabled = true;
    toast(error && error.message ? error.message : String(error));
  }
  /* The worker code inlines the core source (core-source.js, generated
     from core.js and kept byte-identical by tests) instead of
     importScripts(core.js): on Windows the page runs from file://,
     where a blob worker cannot importScripts a file URL and fetch of a
     file URL is likewise blocked, so every large conversion was
     refused there. A blob worker with inlined code needs no loading. */
  function buildTextWorkerCode(coreSource) {
    if (typeof coreSource !== "string" || !coreSource) return null;
    return coreSource + "\n;onmessage=function(e){var d=e.data;try{" +
      "postMessage({ok:true,result:self.FileForgeCore.convertText(d.source,d.from,d.to,d.options)});" +
      "}catch(err){postMessage({ok:false,message:err&&err.message?err.message:String(err)});}};";
  }
  function convertTextInWorker(source, conversion, options) {
    return new Promise(function (resolve, reject) {
      var code = buildTextWorkerCode(
        typeof window !== "undefined" ? window.FileForgeCoreSource : null);
      if (!code && typeof window !== "undefined" && window.location &&
          /^https?:/.test(window.location.href || "")) {
        /* Fallback only where importScripts can actually load (the
           Android https shell) if the generated source failed to load;
           on file:// there is no loading fallback, by design above. */
        code = "importScripts(" +
          JSON.stringify(new URL("core.js", window.location.href).href) + ");" +
          "onmessage=function(e){var d=e.data;try{" +
          "postMessage({ok:true,result:self.FileForgeCore.convertText(d.source,d.from,d.to,d.options)});" +
          "}catch(err){postMessage({ok:false,message:err&&err.message?err.message:String(err)});}};";
      }
      if (!code) {
        var missing = new Error("The background converter could not start on this device.");
        missing.code = "worker-unavailable";
        reject(missing); return;
      }
      var worker;
      try {
        worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      } catch (error) {
        /* A constructor throw (CSP/origin/WebView limits) is the same
           "no worker" condition as onerror: normalize it to the
           sentinel the caller matches, or the synchronous fallback
           for modest inputs is unreachable on exactly those devices. */
        var unavailable = new Error("The background converter could not start on this device.");
        unavailable.code = "worker-unavailable";
        reject(unavailable); return;
      }
      textWorker = worker;
      worker.onmessage = function (event) {
        if (textWorker === worker) textWorker = null;
        worker.terminate();
        if (event.data && event.data.ok) resolve(event.data.result);
        else reject(new Error(event.data && event.data.message ? event.data.message : "Conversion failed."));
      };
      worker.onerror = function () {
        if (textWorker === worker) textWorker = null;
        worker.terminate();
        var unavailable = new Error("The background converter could not start on this device.");
        unavailable.code = "worker-unavailable";
        reject(unavailable);
      };
      worker.postMessage({ source: source, from: conversion.from, to: conversion.to, options: options });
    });
  }
  function runText() {
    if (cancelTextConversion()) {
      toast("Conversion cancelled.");
      return;
    }
    var select = $("#text-conversion");
    var conversion = Core.TEXT_CONVERSIONS[Number(select.value) || 0];
    var source = $("#text-source").value;
    if (!source.trim()) { toast("Paste text or load a file first."); return; }
    var options = {
      inferTypes: $("#text-infer").checked,
      minify: $("#text-minify").checked,
      outDelimiter: ($("#text-out-delimiter") || {}).value || ","
    };
    var sourceBytes = textByteLength(source);
    if (sourceBytes <= 256 * 1024 || typeof Worker === "undefined") {
      if (sourceBytes > 2 * 1024 * 1024) {
        failText(new Error("That input is too large to convert safely on " +
          "this device without a background worker. Split it into smaller files."));
        return;
      }
      try { finishText(Core.convertText(source, conversion.from, conversion.to, options), conversion); }
      catch (error) { failText(error); }
      return;
    }
    var id = ++textConversionId;
    setTextBusy(true);
    toast("Converting in the background…");
    convertTextInWorker(source, conversion, options).then(function (result) {
      if (id !== textConversionId) return;
      setTextBusy(false);
      finishText(result, conversion);
    }, function (error) {
      if (id !== textConversionId) return;
      setTextBusy(false);
      if (sourceBytes <= 2 * 1024 * 1024 &&
          (error.code === "worker-unavailable" ||
           /background converter could not start/.test(error.message || ""))) {
        try { finishText(Core.convertText(source, conversion.from, conversion.to, options), conversion); }
        catch (syncError) { failText(syncError); }
        return;
      }
      failText(error);
    });
  }

  /* ---------- ZIP ---------- */
  function runZip() {
    var mode = $("#zip-mode").value;
    var items = state.files.zip.slice();
    if (items.length === 0) { toast("Add at least one file first."); return; }
    if (mode === "create") {
      var archiveName = Core.sanitizeFilename($("#zip-name").value || "fileforge-archive.zip");
      if (!/\.zip$/i.test(archiveName)) archiveName += ".zip";
      var compress = $("#zip-compress").checked;
      enqueue("Create ZIP with " + items.length + " file(s)", async function (ctx) {
        var entries = [];
        var totalIn = 0;
        for (var i = 0; i < items.length; i += 1) {
          ctx.throwIfCancelled();
          ctx.progress(i / items.length * 0.5, "Reading " + Core.sanitizeFilename(items[i].file.name));
          totalIn += items[i].file.size;
          entries.push({ name: items[i].file.name, data: new Uint8Array(await items[i].file.arrayBuffer()) });
        }
        var bytes = await Core.buildZip(entries, {
          compress: compress,
          signal: ctx.signal,
          onProgress: function (fraction) { ctx.progress(0.5 + fraction * 0.5, "Compressing entries"); }
        });
        ctx.addOutput(archiveName, new Blob([bytes], { type: "application/zip" }), totalIn);
      });
      return;
    }
    var archive = items[0].file;
    if (items.length > 1)
      toast("Extract uses one archive: only " + Core.sanitizeFilename(archive.name) +
        " will be opened; " + (items.length - 1) + " extra file(s) are ignored.");
    enqueue("Inspect and extract " + Core.sanitizeFilename(archive.name), async function (ctx) {
      var bytes = new Uint8Array(await archive.arrayBuffer());
      if (Core.sniffType(bytes.subarray(0, 8)) !== "zip") {
        throw new Error(Core.sanitizeFilename(archive.name) + " is not a ZIP archive (content check failed).");
      }
      var directory = Core.parseZipDirectory(bytes);
      var panel = $("#zip-entries");
      panel.hidden = false;
      panel.textContent = "";
      var heading = document.createElement("h3");
      heading.textContent = "Archive contents: " + directory.entries.length + " entries, " +
        Core.formatBytes(directory.totalUncompressed) + " uncompressed. Safety checks passed.";
      panel.appendChild(heading);
      var table = document.createElement("table");
      directory.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        var th = document.createElement("th"); th.textContent = entry.name;
        var td = document.createElement("td");
        td.textContent = entry.isDirectory ? "Folder" :
          Core.formatBytes(entry.uncompressedSize) + " · " +
          (entry.method === 8 ? "deflate" : "stored") + " · CRC verified on extract";
        tr.append(th, td); table.appendChild(tr);
      });
      panel.appendChild(table);
      var fileEntries = directory.entries.filter(function (entry) { return !entry.isDirectory; });
      var taken = new Set();
      var failures = [];
      var extracted = 0;
      for (var i = 0; i < fileEntries.length; i += 1) {
        ctx.throwIfCancelled();
        ctx.progress(i / Math.max(1, fileEntries.length), "Extracting " + fileEntries[i].name);
        try {
          var data = await Core.extractZipEntry(bytes, fileEntries[i], { signal: ctx.signal });
          var flatName = Core.uniqueName(
            Core.sanitizeFilename(fileEntries[i].name.split("/").pop(), "extracted-file"), taken);
          ctx.addOutput(flatName, new Blob([data], { type: "application/octet-stream" }), 0,
            "from " + fileEntries[i].name);
          extracted += 1;
        } catch (error) {
          if (error && error.name === "AbortError") throw error;
          failures.push(error.message);
        }
      }
      ctx.finish(extracted + " file(s) extracted and CRC-verified.");
      if (failures.length) {
        throw new Error(failures.length + " entr" + (failures.length === 1 ? "y" : "ies") +
          " failed; extracted files were kept. First failure: " + failures[0]);
      }
    }, "zip-extract");
  }

  /* ---------- hash ---------- */
  function runHash() {
    var items = state.files.hash.slice();
    if (items.length === 0) { toast("Add at least one file first."); return; }
    var algorithms = $$(".hash-algo").filter(function (box) { return box.checked; })
      .map(function (box) { return box.value; });
    if (algorithms.length === 0) { toast("Select at least one hash algorithm."); return; }
    if (!window.crypto || !window.crypto.subtle) {
      toast("This device does not provide the Web Crypto API, so hashing is unavailable here.");
      return;
    }
    var expected = Core.parseExpectedHash($("#hash-expected").value);
    enqueue("Hash " + items.length + " file(s)", async function (ctx) {
      var panel = $("#hash-results");
      panel.hidden = false;
      panel.textContent = "";
      var checksumLines = {};
      for (var i = 0; i < items.length; i += 1) {
        ctx.throwIfCancelled();
        var file = items[i].file;
        ctx.progress(i / items.length, "Reading " + Core.sanitizeFilename(file.name));
        // Chunked read so progress and cancellation work on large files.
        // Web Crypto digests a whole buffer, so the file is assembled in
        // memory (bounded by the 100 MB per-file cap) before hashing.
        var buffer = await (async function () {
          var chunks = []; var read = 0;
          var reader = file.stream ? file.stream().getReader() : null;
          if (!reader) return file.arrayBuffer();
          try {
            for (;;) {
              ctx.throwIfCancelled();
              var part = await reader.read();
              if (part.done) break;
              chunks.push(part.value); read += part.value.length;
              ctx.progress((i + (file.size ? read / file.size : 1)) / items.length,
                "Reading " + Core.sanitizeFilename(file.name) + " · " +
                Core.formatBytes(read) + " of " + Core.formatBytes(file.size));
            }
          } catch (error) {
            try { await reader.cancel(); } catch (ignore) { /* already closed */ }
            throw error;
          } finally {
            try { reader.releaseLock(); } catch (ignore) { /* released */ }
          }
          var joined = new Uint8Array(read); var at = 0;
          chunks.forEach(function (chunk) { joined.set(chunk, at); at += chunk.length; });
          return joined.buffer;
        })();
        ctx.throwIfCancelled();
        ctx.progress((i + 1) / items.length, "Hashing " + Core.sanitizeFilename(file.name));
        var heading = document.createElement("h3");
        heading.textContent = Core.sanitizeFilename(file.name) + " · " + Core.formatBytes(file.size);
        panel.appendChild(heading);
        for (var a = 0; a < algorithms.length; a += 1) {
          var digest = await window.crypto.subtle.digest(algorithms[a], buffer);
          var hex = Core.toHex(digest);
          var line = document.createElement("p");
          line.className = "mono";
          line.textContent = algorithms[a] + "  " + hex;
          panel.appendChild(line);
          (checksumLines[algorithms[a]] = checksumLines[algorithms[a]] || []).push(hex + "  " + Core.sanitizeFilename(file.name));
          if (expected) {
            var verdict = document.createElement("p");
            if (hex === expected) {
              verdict.className = "ok-text";
              verdict.textContent = "Match: the " + algorithms[a] + " checksum equals the expected value.";
            } else if (expected.length === hex.length) {
              verdict.className = "warn-text";
              verdict.textContent = "No match: the " + algorithms[a] + " checksum differs from the expected value.";
            } else {
              verdict.className = "warn-text";
              verdict.textContent = "The expected value has " + expected.length +
                " hex characters; " + algorithms[a] + " produces " + hex.length + ".";
            }
            panel.appendChild(verdict);
          }
        }
      }
      algorithms.forEach(function (algorithm) {
        var name = algorithms.length === 1 ? "checksums.txt" :
          "checksums-" + algorithm.toLowerCase().replace("-", "") + ".txt";
        ctx.addOutput(name,
          new Blob([(checksumLines[algorithm] || []).join("\n") + "\n"], { type: "text/plain" }), 0,
          algorithm + " checksums");
      });
      ctx.progress(1);
    });
  }

  /* ---------- metadata ---------- */
  function runMetadata() {
    var items = state.files.metadata.slice();
    if (items.length === 0) { toast("Add at least one JPEG, PNG, or WebP image first."); return; }
    var keepIcc = $("#metadata-keep-icc").checked;
    enqueue("Inspect and clean metadata for " + items.length + " image(s)", async function (ctx) {
      var panel = $("#metadata-results");
      panel.hidden = false;
      panel.textContent = "";
      var taken = new Set();
      var failures = [];
      for (var i = 0; i < items.length; i += 1) {
        ctx.throwIfCancelled();
        var file = items[i].file;
        ctx.progress(i / items.length, "Inspecting " + Core.sanitizeFilename(file.name));
        try {
          var bytes = new Uint8Array(await file.arrayBuffer());
          var before = Core.parseImageMetadata(bytes);
          var heading = document.createElement("h3");
          heading.textContent = Core.sanitizeFilename(file.name) + " · " + before.type.toUpperCase() +
            " · " + Core.formatBytes(file.size);
          panel.appendChild(heading);
          var summary = document.createElement("p");
          summary.textContent = before.hasMetadata
            ? "Metadata blocks found: " + before.blocks.map(function (b) { return b.name; }).join(", ") + "." +
              (before.hasGps ? " GPS location data is present." : "")
            : "No personal metadata blocks were found.";
          if (before.hasGps) summary.className = "warn-text";
          panel.appendChild(summary);
          var fieldNames = Object.keys(before.fields);
          if (fieldNames.length) {
            var table = document.createElement("table");
            fieldNames.forEach(function (field) {
              var tr = document.createElement("tr");
              var th = document.createElement("th"); th.textContent = field;
              var td = document.createElement("td"); td.textContent = before.fields[field];
              tr.append(th, td); table.appendChild(tr);
            });
            panel.appendChild(table);
          }
          if (before.fields.Orientation && before.fields.Orientation !== "1") {
            var warning = document.createElement("p");
            warning.className = "warn-text";
            warning.textContent = "Orientation flag is " + before.fields.Orientation +
              ". Cleaning removes it, so the cleaned image may display rotated. " +
              "Use the Images tool to bake orientation into the pixels instead.";
            panel.appendChild(warning);
          }
          var cleaned = Core.stripImageMetadata(bytes, { keepIcc: keepIcc });
          var after = Core.parseImageMetadata(cleaned.data);
          var verify = document.createElement("p");
          verify.className = after.hasMetadata ? "warn-text" : "ok-text";
          verify.textContent = after.hasMetadata
            ? "Verification: some metadata blocks remain (" +
              after.blocks.map(function (b) { return b.name; }).join(", ") + ")."
            : "Verification: no personal metadata remains in the cleaned file. Pixels were not re-encoded.";
          panel.appendChild(verify);
          var ext = cleaned.type === "jpeg" ? "jpg" : cleaned.type;
          var mime = cleaned.type === "jpeg" ? "image/jpeg" : "image/" + cleaned.type;
          ctx.addOutput(
            Core.uniqueName(Core.baseName(file.name) + "-clean." + ext, taken),
            new Blob([cleaned.data], { type: mime }), file.size);
        } catch (error) {
          if (error && error.name === "AbortError") throw error;
          failures.push(error.message);
        }
      }
      ctx.progress(1);
      if (failures.length) throw new Error(failures.length + " file(s) failed: " + failures[0]);
    }, "metadata");
  }

  async function clearText() {
    var workerRunning = typeof textWorker !== "undefined" && !!textWorker;
    var hasText = $("#text-source").value !== "" || $("#text-result").value !== "" ||
      state.textResult || workerRunning;
    if (hasText && state.settings.confirmClear &&
        !(await confirmModal("Clear the text input and result? This cannot be undone.", "Clear text")))
      return false;
    /* Cancel any running conversion so its late result cannot
       repopulate the fields the user just cleared. Declining the
       confirmation above leaves the conversion running. */
    if (typeof cancelTextConversion === "function") cancelTextConversion();
    $("#text-source").value = ""; $("#text-result").value = "";
    $("#text-result-meta").textContent = "";
    state.textResult = null;
    $("#text-download").disabled = true; $("#text-copy").disabled = true;
    return true;
  }

  /* ---------- wiring ---------- */
  function init() {
    cleanupShareCopies();
    renderHome();
    renderGuide();
    renderLimits();
    loadSettings();
    loadPro();
    wirePro();
    /* Multi-tab: another tab may activate/deactivate Pro or change
       settings; reload instead of overwriting its newer state with
       this tab's stale copy on the next save. */
    window.addEventListener("storage", function (event) {
      if (!event.key || event.key === "fileforge-pro-state") loadPro();
      if (!event.key || event.key === "fileforge-settings") loadSettings();
    });
    wireDropzones();
    renderQueue();

    var conversionSelect = $("#text-conversion");
    Core.TEXT_CONVERSIONS.forEach(function (conversion, index) {
      var option = document.createElement("option");
      option.value = String(index);
      option.textContent = conversion.label;
      conversionSelect.appendChild(option);
    });

    $("#images-quality").addEventListener("input", function (event) {
      $("#images-quality-out").textContent = event.target.value;
    });
    $("#images-run").addEventListener("click", runImages);
    $("#pdf-run").addEventListener("click", runPdf);
    var pdfMode = $("#pdf-mode").value;
    $("#pdf-mode").addEventListener("change", async function (event) {
      var mode = event.target.value;
      if (state.files.pdf.length && !(await confirmModal(
          "Switching PDF mode clears the " + state.files.pdf.length + " selected file(s). Continue?",
          "Switch mode"))) { event.target.value = pdfMode; return; }
      pdfMode = mode;
      var input = $("#pdf-input");
      if (mode === "images") {
        input.accept = "image/jpeg,image/png,image/webp,image/gif";
        $("#pdf-drop-hint").textContent = "or tap to browse · images become pages in list order";
        event.target.closest("section").querySelector(".dropzone strong").textContent = "Drop images here";
      } else {
        input.accept = "application/pdf,.pdf";
        $("#pdf-drop-hint").textContent = "or tap to browse · merge keeps the order shown below";
        event.target.closest("section").querySelector(".dropzone strong").textContent = "Drop PDFs here";
      }
      clearFiles("pdf");
    });
    $("#text-run").addEventListener("click", runText);
    $("#text-clear").addEventListener("click", function () { clearText(); });
    $("#text-sample").addEventListener("click", async function () {
      if (!(await replaceTextInput(
          "name,city,score\n\"Ada, A.\",London,98\nGrace,New York,95\n",
          "Loading the sample"))) return;
      conversionSelect.value = "0";
      toast("Sample CSV loaded.");
    });
    $("#text-download").addEventListener("click", async function () {
      if (state.textResult) {
        var outcome = await downloadBlob(
          new Blob([state.textResult.text], { type: state.textResult.type }), state.textResult.name);
        if (outcome === "shared" || outcome === "saved") state.textResult.saved = true;
      }
    });
    $("#text-copy").addEventListener("click", async function () {
      if (!state.textResult) return;
      try {
        await navigator.clipboard.writeText(state.textResult.text);
        state.textResult.saved = true;
        toast("Result copied.");
      } catch (ignore) {
        if (state.textResult.truncated) {
          // Selecting the preview would copy only part of the result.
          toast("Copy was blocked and the preview is truncated, so selecting " +
            "it would copy only part of the result. Download the full result instead.");
        } else {
          $("#text-result").select();
          toast("Copy was blocked; the result is selected for manual copying.");
        }
      }
    });
    $("#zip-run").addEventListener("click", runZip);
    var zipMode = $("#zip-mode").value;
    $("#zip-mode").addEventListener("change", async function (event) {
      if (state.files.zip.length && !(await confirmModal(
          "Switching ZIP mode clears the " + state.files.zip.length + " selected file(s). Continue?",
          "Switch mode"))) { event.target.value = zipMode; return; }
      zipMode = event.target.value;
      var extract = event.target.value === "extract";
      $("#zip-input").accept = extract ? "application/zip,.zip" : "";
      $("#zip-input").multiple = !extract;
      $("#zip-drop-title").textContent = extract ? "Drop one ZIP archive" : "Drop files to archive";
      $("#zip-run").textContent = extract ? "Inspect and extract" : "Create ZIP";
      clearFiles("zip");
    });
    $("#hash-run").addEventListener("click", runHash);
    $("#metadata-run").addEventListener("click", runMetadata);

    $("#queue-toggle").addEventListener("click", function () { toggleQueue(); });
    $("#queue-close").addEventListener("click", function () { toggleQueue(false); });
    $("#queue-clear").addEventListener("click", async function () {
      if (state.outputs.length && state.settings.confirmClear) {
        var confirmed = await confirmModal(
          "Clear all finished results? Downloaded files are not affected, but results that were not downloaded will be lost.",
          "Clear results");
        if (!confirmed) return;
      }
      state.jobs = state.jobs.filter(function (job) {
        return job.status === "running" || job.status === "queued";
      });
      state.outputs = [];
      state.jobs.forEach(function (job) { job.outputs = []; });
      renderQueue();
    });
    $("#queue-download-all").addEventListener("click", function () { downloadAllResults(); });

    $("#modal-confirm").addEventListener("click", function () { closeModal(true); });
    $("#modal-cancel").addEventListener("click", function () { closeModal(false); });
    $("#modal-backdrop").addEventListener("click", function (event) {
      if (event.target === event.currentTarget) closeModal(false);
    });

    $("#setting-reduced-motion").addEventListener("change", function (event) {
      state.settings.reducedMotion = event.target.checked;
      applySettings(); saveSettings();
    });
    $("#setting-confirm-clear").addEventListener("change", function (event) {
      state.settings.confirmClear = event.target.checked;
      saveSettings();
    });
    $("#settings-reset").addEventListener("click", async function () {
      var confirmed = await confirmModal("Reset settings and clear all results?", "Reset");
      if (!confirmed) return;
      state.settings = { reducedMotion: false, confirmClear: true };
      applySettings(); saveSettings();
      // Keep queued/running jobs intact; only finished results are cleared.
      state.jobs = state.jobs.filter(function (job) {
        return job.status === "running" || job.status === "queued";
      });
      state.outputs = [];
      state.jobs.forEach(function (job) { job.outputs = []; });
      renderQueue();
      toast("Settings reset. Finished results were cleared.");
    });

    window.addEventListener("online", updateOnlineBadge);
    window.addEventListener("offline", updateOnlineBadge);
    updateOnlineBadge();

    var initial = (window.location.hash || "#home").slice(1);
    showView(["home", "images", "pdf", "text", "zip", "hash", "metadata", "pro", "guide", "install", "settings"]
      .indexOf(initial) >= 0 ? initial : "home", false);

    // Offline shell for the packaged app. Skipped on file:// (Windows portable
    // uses the bundled files directly) and inside the native Android shell.
    // Rust/WebAssembly CRC-32 accelerator for large ZIP integrity checks.
    // Optional: without it, core.js uses its JavaScript implementation.
    if (window.FileForgeRustCore) {
      window.FileForgeRustCore.ready().then(function (impl) {
        if (impl) Core.setRustCore(impl);
      }).catch(function () { /* JavaScript fallback stays active */ });
    }

    var isNative = window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform();
    if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol) && !isNative) {
      navigator.serviceWorker.register("sw.js").catch(function () {
        /* The app still works; it simply will not cache the shell. */
      });
    }
  }
  function updateOnlineBadge() {
    $("#offline-badge").textContent = navigator.onLine
      ? "Offline-ready · files stay on this device"
      : "Offline · FileForge keeps working";
  }

  // Lifecycle cleanup: revoke preview URLs and stop timers on close so no
  // orphaned work remains after the app window goes away.
  window.addEventListener("pagehide", function () {
    if (toastTimer) window.clearTimeout(toastTimer);
    Object.keys(state.files).forEach(function (tool) {
      state.files[tool].forEach(function (item) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    });
    if (state.runningJob && state.runningJob.controller) state.runningJob.controller.abort();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

/* ---- Back law (2026-12-17) by A.R.J ----
   Internal Back is immediate unless unsaved data or a running operation
   would be lost. Back on the root screen (Android) and closing the desktop
   window ask Stay/Exit first. The Android shell calls __arjBack(); the
   desktop shell calls __arjRequestExit() and closes only if it resolves
   true. */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var NAME = "FileForge", RED_DOMINANT = false;
  var open = false, settle = null, backdropEl = null, lastFocus = null;

  function warning() {
    try {
      var parts = [];
      var r = state.jobs.filter(function (j) { return j.status === "running"; })[0];
      var q = state.jobs.filter(function (j) { return j.status === "queued"; }).length;
      if (r) parts.push("A job is running (" + r.title + "). Exiting will cancel it" +
        (q ? " and " + q + " queued job(s)" : "") + ", and unfinished results will be lost.");
      else if (q) parts.push(q + " job(s) are queued. Exiting will cancel them before they run.");
      var unsaved = state.outputs.filter(function (o) { return !o.saved; }).length;
      if (unsaved) parts.push(unsaved + " finished result(s) are not confirmed saved yet and will be lost.");
      if (state.textResult && !state.textResult.saved)
        parts.push("The text conversion result is not confirmed saved or copied yet and will be lost.");
      return parts.length ? parts.join(" ") : null;
    } catch (e) { return null; }
  }
  function flush() { try { if (state.runningJob && state.runningJob.controller) state.runningJob.controller.abort(); } catch (e) { /* best effort before exit */ } }
  function closeDialog(result) {
    if (!open) return;
    open = false;
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    var s = settle; settle = null;
    if (s) s(result);
  }
  function exitNow() {
    flush();
    closeDialog(true);
    try {
      if (window.ArjNative && window.ArjNative.exitApp) { window.ArjNative.exitApp(); return; }
      var cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (cap && cap.exitApp) { cap.exitApp(); return; }
    } catch (e) { /* desktop shell closes via the resolved promise */ }
  }
  function showDialog(title, body, stayLabel, exitLabel, onExit) {
    if (open) return Promise.resolve(false);
    open = true;
    lastFocus = document.activeElement;
    return new Promise(function (resolve) {
      settle = resolve;
      backdropEl = document.createElement("div");
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      backdropEl.className = "arj-exit-backdrop";
      var panel = document.createElement("div");
      panel.className = "arj-exit-panel" + (RED_DOMINANT ? " arj-exit-panel-red" : "");
      var h = document.createElement("h2");
      h.textContent = title;
      h.className = "arj-exit-title";
      var p = document.createElement("p");
      p.textContent = body;
      p.className = "arj-exit-body";
      var row = document.createElement("div");
      row.className = "arj-exit-row";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.className = "arj-exit-btn" + (primary ? " arj-exit-btn-primary" : "");
        return b;
      }
      var stay = button(stayLabel, false), exit = button(exitLabel, true);
      stay.addEventListener("click", function () { closeDialog(false); });
      exit.addEventListener("click", function () { onExit(); });
      backdropEl.addEventListener("mousedown", function (e) { if (e.target === backdropEl) closeDialog(false); });
      backdropEl.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(false); }
        if (e.key === "Tab") {
          e.preventDefault();
          (document.activeElement === stay ? exit : stay).focus();
        }
      });
      row.appendChild(stay); row.appendChild(exit);
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(row);
      backdropEl.appendChild(panel);
      document.body.appendChild(backdropEl);
      stay.focus();
    });
  }
  function showExit() {
    var w = warning();
    return showDialog("Exit " + NAME + "?",
      w ? w + " Exit anyway, or stay?" : "You are on the main screen. Exit " + NAME + ", or stay?",
      "Stay", "Exit", exitNow);
  }
  window.__arjRequestExit = function () { return showExit(); };
  window.__arjBack = function () {
    if (open) { closeDialog(false); return true; }
    if (document.querySelector(".arj-guide-backdrop")) { try { history.back(); } catch (e) {} return true; }
    if (!$("#modal-backdrop").hidden) { closeModal(false); return true; }
    if (!$("#queue-panel").hidden && state.view === "home") { toggleQueue(false); return true; }
    if (state.view !== "home") { goBack(); return true; }
    showExit();
    return true;
  };
})();

})();
