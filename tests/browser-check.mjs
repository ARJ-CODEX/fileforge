/* FileForge browser check by A.R.J.
   Serves the app package locally, drives it in headless Chromium over CDP at
   desktop and phone sizes, exercises every tool with generated files, and
   captures screenshots. Usage: node tests/browser-check.mjs [chromium-path] */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const chromium = process.argv[2] || process.env.CHROMIUM || [
  "/opt/meta-chromium/chrome",
  path.join(process.env.HOME || "", ".cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell"),
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/opt/google/chrome/chrome",
].find((p) => fs.existsSync(p));
if (!chromium) { console.error("No Chromium/Chrome executable found. Set CHROMIUM=/path/to/chrome."); process.exit(1); }
const MIME = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".md": "text/markdown", ".wasm": "application/wasm"
};
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const file = path.join(root, urlPath === "/" ? "index.html" : urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const debugPort = 20000 + Math.floor(Math.random() * 20000);
const profile = fs.mkdtempSync("/tmp/fileforge-chrome-");
const browser = spawn(chromium, [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
  "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForDebugger() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not ready yet */ }
    await sleep(250);
  }
  throw new Error("Chromium debugging endpoint did not start.");
}

const ws = new WebSocket(await waitForDebugger());
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let messageId = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    consoleErrors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
  }
  if (message.method === "Runtime.exceptionThrown") {
    consoleErrors.push("exception: " + (message.params.exceptionDetails.text || ""));
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    consoleErrors.push("log: " + message.params.entry.text);
  }
};
function send(method, params = {}) {
  messageId += 1;
  const id = messageId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression, awaitPromise: true, returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error("Page evaluation failed: " +
      (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
  }
  return result.result.value;
}
async function screenshot(file) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(root, "docs", file), Buffer.from(data, "base64"));
}

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
  for (let i = 0; i < 40; i += 1) {
    const ready = await evaluate(`document.querySelectorAll('.tool-card').length`).catch(() => 0);
    if (ready === 6) break;
    await sleep(250);
  }

  check("desktop home renders tool grid",
    await evaluate(`document.querySelectorAll('.tool-card').length`) === 6);
  check("no horizontal overflow (desktop)",
    await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await screenshot("screenshot-desktop.png");

  // Text tool through the real UI.
  const textResult = await evaluate(`(async () => {
    document.querySelector('[data-nav="text"]').click();
    document.querySelector('#text-sample').click();
    document.querySelector('#text-run').click();
    return document.querySelector('#text-result').value;
  })()`);
  check("CSV sample converts to JSON", textResult.includes('"Ada, A."'), textResult.slice(0, 60));

  // Images, PDF, ZIP, hash, metadata with generated files via drop events.
  const toolResults = await evaluate(`(async () => {
    const out = {};
    const drop = (tool, files) => {
      const zone = document.querySelector('[data-dropzone="' + tool + '"]');
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      zone.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
    };
    const waitJobs = async (count) => {
      for (let i = 0; i < 100; i += 1) {
        const statuses = Array.from(document.querySelectorAll('.job-status')).map((el) => el.textContent);
        const finished = statuses.filter((s) => /^(done|error|cancelled)/.test(s)).length;
        if (finished >= count) return statuses;
        await new Promise((r) => setTimeout(r, 200));
      }
      return Array.from(document.querySelectorAll('.job-status')).map((el) => el.textContent);
    };

    // Generate a PNG photo-like image on a canvas.
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 640, 480);
    gradient.addColorStop(0, '#d90429'); gradient.addColorStop(1, '#d4af37');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#0b0b0f'; ctx.beginPath(); ctx.arc(320, 240, 120, 0, 7); ctx.fill();
    const pngBlob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const pngFile = new File([pngBlob], 'sample.png', { type: 'image/png' });

    document.querySelector('[data-nav="images"]').click();
    drop('images', [pngFile]);
    document.querySelector('#images-format').value = 'image/webp';
    document.querySelector('#images-run').click();
    out.imageJobs = await waitJobs(1);
    out.imageOutput = document.querySelector('.job-item')?.textContent || '';

    // Metadata on the same PNG (no metadata expected, clean copy produced).
    document.querySelector('[data-nav="metadata"]').click();
    drop('metadata', [pngFile]);
    document.querySelector('#metadata-run').click();
    out.metadataJobs = await waitJobs(2);
    out.metadataPanel = document.querySelector('#metadata-results').textContent.slice(0, 200);

    // Hash with verification.
    document.querySelector('[data-nav="hash"]').click();
    const hello = new File(['hello fileforge'], 'hello.txt', { type: 'text/plain' });
    drop('hash', [hello]);
    document.querySelector('#hash-run').click();
    out.hashJobs = await waitJobs(3);
    out.hashPanel = document.querySelector('#hash-results').textContent.slice(0, 200);

    // ZIP create then extract the produced archive bytes via core API parity:
    // create through the UI first.
    document.querySelector('[data-nav="zip"]').click();
    drop('zip', [hello, new File(['second file contents '.repeat(50)], 'second.txt')]);
    document.querySelector('#zip-run').click();
    out.zipJobs = await waitJobs(4);
    out.zipOutput = document.querySelector('.job-item')?.textContent || '';

    // PDF: images-to-PDF from the generated PNG, then inspect/merge needs
    // PDFs; generate two PDFs with the bundled engine and merge via UI.
    document.querySelector('[data-nav="pdf"]').click();
    const mode = document.querySelector('#pdf-mode');
    // Changing mode with selected files opens a confirmation modal first;
    // confirm it so the previous mode's files are cleared before dropping new ones.
    const setMode = async (value) => {
      mode.value = value; mode.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 30));
      const backdrop = document.querySelector('#modal-backdrop');
      if (backdrop && !backdrop.hidden) {
        document.querySelector('#modal-confirm').click();
        await new Promise((r) => setTimeout(r, 40));
      }
      await new Promise((r) => setTimeout(r, 30));
    };
    await setMode('images');
    drop('pdf', [pngFile]);
    document.querySelector('#pdf-run').click();
    out.pdfImageJobs = await waitJobs(5);

    const script = document.createElement('script');
    script.src = 'vendor/pdf-lib.min.js';
    await new Promise((resolve, reject) => { script.onload = resolve; script.onerror = reject; document.head.appendChild(script); });
    const makePdf = async (label) => {
      const doc = await window.PDFLib.PDFDocument.create();
      const page = doc.addPage([300, 400]);
      page.drawText(label, { x: 40, y: 350, size: 20 });
      doc.addPage([300, 400]);
      return new File([await doc.save()], label + '.pdf', { type: 'application/pdf' });
    };
    await setMode('merge');
    drop('pdf', [await makePdf('one'), await makePdf('two')]);
    document.querySelector('#pdf-run').click();
    out.pdfMergeJobs = await waitJobs(6);
    out.pdfOutput = document.querySelector('.job-item')?.textContent || '';

    // Split the first PDF (2 pages) into ranges.
    await setMode('split');
    drop('pdf', [await makePdf('splitme')]);
    document.querySelector('#pdf-pages').value = '1,2';
    document.querySelector('#pdf-run').click();
    out.pdfSplitJobs = await waitJobs(7);

    // Escape returns home; guide renders.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    out.viewAfterEscape = document.querySelector('.view.is-active')?.id;
    document.querySelector('[data-nav="guide"]').click();
    out.guideSections = document.querySelectorAll('#guide-body h3').length;
    document.querySelector('[data-nav="install"]').click();
    out.installCards = document.querySelectorAll('#view-install .install-card').length;
    out.queueText = document.querySelector('#queue-status').textContent;
    return out;
  })()`);

  console.log(JSON.stringify(toolResults, null, 2));
  const allJobs = toolResults.pdfSplitJobs || [];
  check("all 7 browser jobs finished done",
    allJobs.length >= 7 && allJobs.every((status) => status.startsWith("done")),
    allJobs.join(" | "));
  check("image conversion produced WebP output", /sample\.webp/.test(toolResults.imageOutput), toolResults.imageOutput.slice(0, 120));
  check("metadata panel verified clean file", /no personal metadata/i.test(toolResults.metadataPanel));
  check("hash panel shows SHA-256", /SHA-256\s+[0-9a-f]{64}/.test(toolResults.hashPanel));
  check("ZIP creation produced archive", /\.zip/.test(toolResults.zipOutput));
  check("PDF merge produced merged.pdf", /merged\.pdf/.test(toolResults.pdfOutput));
  check("Escape returns home", toolResults.viewAfterEscape === "view-home");
  check("guide sections render", toolResults.guideSections >= 10, String(toolResults.guideSections));
  check("install cards render", toolResults.installCards === 3);
  await screenshot("screenshot-tools-desktop.png");

  // Pro and Support: placeholders disabled, invalid key rejected, valid key
  // activates locally, persists across reload, then deactivates.
  const proResults = await evaluate(`(async () => {
    const out = {};
    document.querySelector('.rail-btn[data-nav="pro"]').click();
    out.view = document.querySelector('.view.is-active')?.id;
    out.planPill = document.querySelector('#pro-plan-pill').textContent;
    out.featureRows = document.querySelectorAll('#pro-feature-rows tr').length;
    out.disabledPlaceholders = Array.from(document.querySelectorAll('#view-pro button[disabled]'))
      .map((btn) => btn.textContent.trim());
    out.supportCopy = document.querySelector('#view-pro').textContent;
    out.badgeHiddenAtStart = document.querySelector('#supporter-badge').hidden;
    const input = document.querySelector('#pro-key-input');
    input.value = 'FF-PRO-AAAA-AAAA-AAAA-AAAA';
    document.querySelector('#pro-activate-form').requestSubmit();
    out.invalidMessage = document.querySelector('#pro-activate-message').textContent;
    out.planAfterInvalid = document.querySelector('#pro-plan-pill').textContent;
    // Derive a checksum-valid key through the public validator; no usable
    // key is hard-coded in the repository.
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let validKey = null;
    for (const a of alphabet) {
      for (const b of alphabet) {
        const candidate = 'FF-PRO-AAAA-AAAA-AAAA-AA' + a + b;
        if (window.FileForgePro.validateLicenseKey(candidate).ok) { validKey = candidate; break; }
      }
      if (validKey) break;
    }
    input.value = validKey.toLowerCase();
    document.querySelector('#pro-activate-form').requestSubmit();
    out.planAfterValid = document.querySelector('#pro-plan-pill').textContent;
    out.maskedKey = document.querySelector('#pro-masked-key').textContent;
    out.badgeVisible = !document.querySelector('#supporter-badge').hidden;
    out.inputCleared = input.value === '';
    out.storedPlan = JSON.parse(localStorage.getItem('fileforge-pro-state')).plan;
    return out;
  })()`);
  console.log(JSON.stringify(proResults, null, 2));
  check("Pro view opens on free plan", proResults.view === "view-pro" && /Free plan/.test(proResults.planPill));
  check("Pro feature table renders free and planned rows", proResults.featureRows === 12, String(proResults.featureRows));
  check("no placeholder buttons; support via coffee donate icon",
    proResults.disabledPlaceholders.length === 0 &&
    /coffee \(donate\) icon/.test(proResults.supportCopy) &&
    /official donate page/.test(proResults.supportCopy),
    proResults.disabledPlaceholders.join(" | "));
  check("invalid license key rejected with checksum message",
    /checksum/i.test(proResults.invalidMessage) && /Free plan/.test(proResults.planAfterInvalid),
    proResults.invalidMessage);
  check("valid license key activates Pro locally",
    /Pro plan/.test(proResults.planAfterValid) && proResults.badgeVisible &&
    proResults.inputCleared && proResults.storedPlan === "pro",
    proResults.planAfterValid);
  check("activated key is masked in UI",
    /^FF-PRO-••••-••••-••••-[0-9A-Z]{4}$/.test(proResults.maskedKey), proResults.maskedKey);
  check("no horizontal overflow (desktop Pro view)",
    await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await evaluate(`window.scrollTo(0, 0)`);
  await sleep(700);
  await screenshot("screenshot-pro-desktop.png");

  await send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html#pro` });
  for (let i = 0; i < 40; i += 1) {
    const ready = await evaluate(`document.querySelectorAll('.tool-card').length`).catch(() => 0);
    if (ready === 6) break;
    await sleep(250);
  }
  const persisted = await evaluate(`({
    view: document.querySelector('.view.is-active')?.id,
    pill: document.querySelector('#pro-plan-pill').textContent,
    badgeVisible: !document.querySelector('#supporter-badge').hidden
  })`);
  check("Pro activation persists across reload",
    persisted.view === "view-pro" && /Pro plan/.test(persisted.pill) && persisted.badgeVisible,
    JSON.stringify(persisted));
  const deactivated = await evaluate(`(async () => {
    document.querySelector('#pro-deactivate').click();
    await new Promise((r) => setTimeout(r, 200));
    document.querySelector('#modal-confirm').click();
    await new Promise((r) => setTimeout(r, 200));
    return {
      pill: document.querySelector('#pro-plan-pill').textContent,
      badgeHidden: document.querySelector('#supporter-badge').hidden,
      stored: localStorage.getItem('fileforge-pro-state'),
      message: document.querySelector('#pro-activate-message').textContent
    };
  })()`);
  check("deactivation returns to free plan and clears storage",
    /Free plan/.test(deactivated.pill) && deactivated.badgeHidden &&
    deactivated.stored === null && /deactivated/i.test(deactivated.message),
    JSON.stringify(deactivated));

  // Phone size.
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true
  });
  await evaluate(`document.querySelector('[data-nav="home"]').click()`);
  await sleep(600);
  check("no horizontal overflow (phone)",
    await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await screenshot("screenshot-mobile.png");
  await evaluate(`document.querySelector('[data-nav="images"]').click()`);
  await sleep(400);
  check("no horizontal overflow (phone tool view)",
    await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await screenshot("screenshot-images-mobile.png");
  await evaluate(`document.querySelector('.rail-btn[data-nav="pro"]').click()`);
  await sleep(400);
  check("no horizontal overflow (phone Pro view)",
    await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await screenshot("screenshot-pro-mobile.png");

  // Offline shell: service worker registered and cache populated.
  const swState = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    const registration = await navigator.serviceWorker.getRegistration();
    const keys = await caches.keys();
    return (registration ? 'registered' : 'none') + ':' + keys.join(',');
  })()`);
  check("service worker registered with shell cache", /registered:.*fileforge-shell/.test(swState), swState);

  // Rust/WebAssembly CRC-32 accelerator loads under the app CSP and
  // agrees with the JavaScript reference on a large buffer.
  const rustState = await evaluate(`(async () => {
    for (let i = 0; i < 40 && !window.FileForgeCore.rustCoreActive(); i += 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
    const bytes = new Uint8Array(200000);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31) & 0xff;
    return {
      active: window.FileForgeCore.rustCoreActive(),
      match: window.FileForgeCore.crc32(bytes) === window.FileForgeCore.crc32Js(bytes)
    };
  })()`);
  check("rust core active in browser and matches JavaScript CRC-32",
    rustState.active && rustState.match, JSON.stringify(rustState));

  check("no console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
} finally {
  try { ws.close(); } catch { /* already closed */ }
  browser.kill("SIGTERM");
  server.close();
  await sleep(300);
  try { browser.kill("SIGKILL"); } catch { /* already exited */ }
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch { /* Chrome can still hold the profile briefly on Windows; temp dir is disposable */ }
}

const failed = results.filter((result) => !result.pass);
console.log(`\nBrowser check: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length) process.exit(1);
