import fs from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const [artifactArg, expectedRef] = process.argv.slice(2);
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!artifactArg || expectedRef !== "xzgyvydmoejtshfxjybi" || !key?.startsWith("sb_publishable_")) {
  throw new Error("Usage: verify-android-production-publishable.mjs <production-aab> xzgyvydmoejtshfxjybi (key supplied in process environment)");
}
const artifact = path.resolve(artifactArg);
const zip = await JSZip.loadAsync(fs.readFileSync(artifact));
const native = zip.file("base/lib/arm64-v8a/libautumn_reader_lib.so");
if (!native) throw new Error("Production AAB is missing its ARM64 native library.");
const library = await native.async("nodebuffer");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildRoot = path.join(repo, "src-tauri/target/aarch64-linux-android/release/build");
const expectedHost = `${expectedRef}.supabase.co`;
const stagingHost = "pcysaqvlrsbfytgrxgrb.supabase.co";
let productionFound = false;
let publishableFound = false;
let stagingFound = false;
for (const entry of fs.readdirSync(buildRoot, { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith("autumn-reader-")) continue;
  const assets = path.join(buildRoot, entry.name, "out/tauri-codegen-assets");
  if (!fs.existsSync(assets)) continue;
  for (const name of fs.readdirSync(assets)) {
    const file = path.join(assets, name);
    if (!fs.statSync(file).isFile()) continue;
    const compressed = fs.readFileSync(file);
    if (!library.includes(compressed)) continue;
    let decoded;
    try { decoded = brotliDecompressSync(compressed).toString("utf8"); } catch { continue; }
    if (decoded.includes(expectedHost)) productionFound = true;
    if (decoded.includes(key)) publishableFound = true;
    if (decoded.includes(stagingHost)) stagingFound = true;
  }
}
if (!productionFound || !publishableFound || stagingFound) {
  throw new Error(`Production AAB configuration validation failed (production=${productionFound}, publishable=${publishableFound}, staging=${stagingFound}).`);
}
process.stdout.write("ANDROID_PRODUCTION_SUPABASE_CONFIG=PASS (production URL/key present; Staging absent)\n");
