// Generate core-source.js from core.js by A.R.J.
// The text-conversion worker inlines this source into a blob worker
// because importScripts/fetch of core.js are blocked on file://
// (Windows). Tests assert the generated copy stays byte-identical to
// core.js; re-run this script after every core.js change:
//   node scripts/generate-core-source.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = fs.readFileSync(path.join(root, "core.js"), "utf8");
const out =
  "/* FileForge core source for the text worker by A.R.J. GENERATED from\n" +
  "   core.js by scripts/generate-core-source.mjs; do not edit by hand.\n" +
  "   Inlined into a blob worker so large text conversions also work on\n" +
  "   file:// (Windows), where importScripts/fetch of core.js are blocked. */\n" +
  "(function (global) {\n" +
  "  \"use strict\";\n" +
  "  var source = " + JSON.stringify(core) + ";\n" +
  "  global.FileForgeCoreSource = source;\n" +
  "  if (typeof module !== \"undefined\" && module.exports) module.exports = source;\n" +
  "})(typeof window !== \"undefined\" ? window : globalThis);\n";
fs.writeFileSync(path.join(root, "core-source.js"), out);
console.log("Wrote core-source.js (" + out.length + " chars) from core.js (" + core.length + " chars).");
