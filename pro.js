/* FileForge Pro and Support architecture by A.R.J.
   Entitlement/feature flags, local license-key state validation, and
   sponsor/crypto payment placeholders. This file makes no network requests.

   Honest scope: Pro is not on sale yet. No sponsor link, crypto wallet, or
   checkout is configured, so nothing here can take a payment. License-key
   validation is local only: it checks the key format and checksum on this
   device. It does not contact a server and does not prove a purchase.
   Before Pro is sold, A.R.J must configure a real payment provider and
   signed license-key verification; the placeholders below mark exactly
   where those values belong. Every tool that exists today stays free. */
(function (global) {
  "use strict";

  /* Payment configuration placeholders. All values stay null/empty until
     A.R.J supplies and verifies the real sponsor link, crypto gateway
     provider, checkout URL, and public wallet addresses. Never invent a
     wallet address or checkout URL here: a wrong address loses user funds. */
  var PAYMENT_CONFIG = Object.freeze({
    proSalesOpen: false,
    sponsorUrl: null,
    cryptoGateway: Object.freeze({
      provider: null,
      checkoutUrl: null,
      wallets: Object.freeze([])
    })
  });

  /* Feature catalogue. "available" features work today; "planned" Pro
     features are roadmap items only and stay disabled for every plan until
     they are actually built and released. No current tool is Pro-gated. */
  var FEATURES = Object.freeze([
    { id: "images", label: "Batch image convert, resize, and compress", tier: "free", status: "available" },
    { id: "pdf", label: "PDF merge, split, rotate, remove pages, inspect, images to PDF", tier: "free", status: "available" },
    { id: "text", label: "Text, CSV, JSON, and Markdown conversion", tier: "free", status: "available" },
    { id: "zip", label: "ZIP create and safe extract", tier: "free", status: "available" },
    { id: "hash", label: "File hashing and checksum verification", tier: "free", status: "available" },
    { id: "metadata", label: "Image metadata view and lossless clean", tier: "free", status: "available" },
    { id: "queue", label: "Job queue with progress, cancellation, and download-all ZIP", tier: "free", status: "available" },
    { id: "offline", label: "Fully offline use with no account and no uploads", tier: "free", status: "available" },
    { id: "supporter-badge", label: "Supporter badge in the app header", tier: "pro", status: "available" },
    { id: "saved-presets", label: "Saved tool presets (planned)", tier: "pro", status: "planned" },
    { id: "batch-recipes", label: "Batch recipes that chain tool steps (planned)", tier: "pro", status: "planned" },
    { id: "output-naming", label: "Custom output naming patterns (planned)", tier: "pro", status: "planned" }
  ]);

  function featureById(id) {
    for (var i = 0; i < FEATURES.length; i += 1) {
      if (FEATURES[i].id === id) return FEATURES[i];
    }
    return null;
  }

  /* Entitlements say what a plan is entitled to. A planned feature can be
     entitled on the Pro plan yet still not enabled, because it does not
     exist yet; isFeatureEnabled combines entitlement with availability. */
  function entitlementsFor(plan) {
    var pro = plan === "pro";
    var features = {};
    FEATURES.forEach(function (feature) {
      features[feature.id] = feature.tier === "free" || pro;
    });
    return { plan: pro ? "pro" : "free", features: features };
  }

  function hasEntitlement(entitlements, featureId) {
    return Boolean(entitlements && entitlements.features &&
      entitlements.features[featureId] === true);
  }

  function isFeatureEnabled(entitlements, featureId) {
    var feature = featureById(featureId);
    if (!feature || feature.status !== "available") return false;
    return hasEntitlement(entitlements, featureId);
  }

  /* License keys use the form FF-PRO-XXXX-XXXX-XXXX-XXXX where X is a
     Crockford base32 character (no I, L, O, or U, to avoid transcription
     confusion). The last two characters are a checksum of the first
     fourteen, so typing mistakes are caught locally. This is a format and
     checksum check only, not proof of purchase. */
  var KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  var KEY_PATTERN = /^FF-PRO-([0-9A-HJKMNP-TV-Z]{4})-([0-9A-HJKMNP-TV-Z]{4})-([0-9A-HJKMNP-TV-Z]{4})-([0-9A-HJKMNP-TV-Z]{4})$/;

  function keyChecksum(payload) {
    var text = "FILEFORGE-PRO:" + payload;
    var hash = 0x811c9dc5;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    var value = hash % 1024;
    return KEY_ALPHABET[Math.floor(value / 32)] + KEY_ALPHABET[value % 32];
  }

  function normalizeLicenseKey(value) {
    if (typeof value !== "string") return null;
    var compact = value.trim().toUpperCase().replace(/[\s-]+/g, "");
    if (!compact.startsWith("FFPRO") || compact.length !== 21) return null;
    var body = compact.slice(5);
    return "FF-PRO-" + body.slice(0, 4) + "-" + body.slice(4, 8) + "-" +
      body.slice(8, 12) + "-" + body.slice(12, 16);
  }

  function maskLicenseKey(normalizedKey) {
    if (!normalizedKey) return "";
    return "FF-PRO-••••-••••-••••-" + normalizedKey.slice(-4);
  }

  function validateLicenseKey(value) {
    if (typeof value !== "string" || value.trim() === "") {
      return { ok: false, code: "empty", message: "Enter a license key first." };
    }
    if (value.length > 64) {
      return { ok: false, code: "too-long", message: "That key is too long. FileForge keys use the form FF-PRO-XXXX-XXXX-XXXX-XXXX." };
    }
    var normalized = normalizeLicenseKey(value);
    if (!normalized || !KEY_PATTERN.test(normalized)) {
      return { ok: false, code: "format", message: "That key does not match the FileForge format FF-PRO-XXXX-XXXX-XXXX-XXXX. Check for typing mistakes; the letters I, L, O, and U are never used." };
    }
    var body = normalized.replace(/-/g, "").slice(5);
    if (keyChecksum(body.slice(0, 14)) !== body.slice(14, 16)) {
      return { ok: false, code: "checksum", message: "That key failed its checksum, so it was probably typed incorrectly. Check each group and try again." };
    }
    return { ok: true, code: "valid", key: normalized, masked: maskLicenseKey(normalized),
      message: "License key accepted on this device." };
  }

  /* Local activation state. Stored on the device only; revalidated on every
     load so corrupt or tampered state falls back to the free plan instead
     of failing or silently granting Pro. */
  function freeState() {
    return { version: 1, plan: "free", key: null, maskedKey: null, activatedAt: null, source: null };
  }

  function activateLicense(value, now) {
    var result = validateLicenseKey(value);
    if (!result.ok) return { ok: false, code: result.code, message: result.message, state: freeState() };
    var when = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
    return {
      ok: true,
      code: "activated",
      message: result.message,
      state: {
        version: 1,
        plan: "pro",
        key: result.key,
        maskedKey: result.masked,
        activatedAt: when.toISOString(),
        source: "local-key"
      }
    };
  }

  function parseStoredState(raw, now) {
    if (typeof raw !== "string" || raw === "") return freeState();
    var parsed;
    try { parsed = JSON.parse(raw); } catch (ignore) { return freeState(); }
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return freeState();
    if (parsed.plan !== "pro") return freeState();
    var result = validateLicenseKey(parsed.key);
    if (!result.ok) return freeState();
    var activatedAt = Date.parse(parsed.activatedAt);
    var reference = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
    if (!Number.isFinite(activatedAt) || activatedAt > reference + 24 * 60 * 60 * 1000) {
      return freeState();
    }
    return {
      version: 1,
      plan: "pro",
      key: result.key,
      maskedKey: result.masked,
      activatedAt: new Date(activatedAt).toISOString(),
      source: "local-key"
    };
  }

  /* Payment options derived from the placeholders. Until A.R.J configures
     real values, both options report unavailable and the UI must render
     them disabled, with no link and no checkout. */
  function paymentOptions(config) {
    var cfg = config || PAYMENT_CONFIG;
    var gateway = cfg.cryptoGateway || {};
    var wallets = Array.isArray(gateway.wallets) ? gateway.wallets : [];
    return {
      proSalesOpen: cfg.proSalesOpen === true,
      sponsor: {
        available: typeof cfg.sponsorUrl === "string" && cfg.sponsorUrl !== "",
        url: typeof cfg.sponsorUrl === "string" && cfg.sponsorUrl !== "" ? cfg.sponsorUrl : null
      },
      crypto: {
        available: typeof gateway.checkoutUrl === "string" && gateway.checkoutUrl !== "" &&
          typeof gateway.provider === "string" && gateway.provider !== "",
        provider: gateway.provider || null,
        checkoutUrl: gateway.checkoutUrl || null,
        walletCount: wallets.length
      }
    };
  }

  var api = {
    PAYMENT_CONFIG: PAYMENT_CONFIG,
    FEATURES: FEATURES,
    featureById: featureById,
    entitlementsFor: entitlementsFor,
    hasEntitlement: hasEntitlement,
    isFeatureEnabled: isFeatureEnabled,
    normalizeLicenseKey: normalizeLicenseKey,
    maskLicenseKey: maskLicenseKey,
    validateLicenseKey: validateLicenseKey,
    freeState: freeState,
    activateLicense: activateLicense,
    parseStoredState: parseStoredState,
    paymentOptions: paymentOptions
  };

  global.FileForgePro = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
