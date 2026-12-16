// Apply FileForge launcher icons to the generated Android project.
// Run after `npx cap add android`. Adaptive icon: gold/red artwork on the
// glossy black brand background, artwork inside the safe zone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resDir = path.join(mobileDir, "android", "app", "src", "main", "res");
if (!fs.existsSync(resDir)) {
  throw new Error("Android project not found. Run: npm run add:android");
}
const densities = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];
for (const density of densities) {
  const source = path.join(mobileDir, "resources", `mipmap-${density}`);
  const target = path.join(resDir, `mipmap-${density}`);
  fs.mkdirSync(target, { recursive: true });
  for (const file of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"]) {
    fs.copyFileSync(path.join(source, file), path.join(target, file));
  }
}
const valuesDir = path.join(resDir, "values");
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, "ic_launcher_background.xml"),
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
    '    <color name="ic_launcher_background">#0B0B0F</color>\n</resources>\n'
);
const adaptiveDir = path.join(resDir, "mipmap-anydpi-v26");
fs.mkdirSync(adaptiveDir, { recursive: true });
const adaptive =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '    <background android:drawable="@color/ic_launcher_background"/>\n' +
  '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n' +
  "</adaptive-icon>\n";
fs.writeFileSync(path.join(adaptiveDir, "ic_launcher.xml"), adaptive);
fs.writeFileSync(path.join(adaptiveDir, "ic_launcher_round.xml"), adaptive);
console.log("FileForge Android launcher icons applied.");
