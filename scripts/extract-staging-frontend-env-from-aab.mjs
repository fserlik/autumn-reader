import fs from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const [artifactArg, outputDirArg] = process.argv.slice(2);
if (!artifactArg || !outputDirArg) throw new Error("Usage: extract-staging-frontend-env-from-aab.mjs <known-staging-aab> <private-output-dir>");
const artifact = path.resolve(artifactArg);
const outputDir = path.resolve(outputDirArg);
const zip = await JSZip.loadAsync(fs.readFileSync(artifact));
const native = zip.file("base/lib/arm64-v8a/libautumn_reader_lib.so");
if (!native) throw new Error("Known Staging AAB has no ARM64 native library.");
const library = await native.async("nodebuffer");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const codegenRoot = path.join(repoRoot, "src-tauri/target/aarch64-linux-android/release/build");
const stagingHost = "pcysaqvlrsbfytgrxgrb.supabase.co";
const productionHost = "xzgyvydmoejtshfxjybi.supabase.co";
const keyPattern = /sb_publishable_[A-Za-z0-9_-]{20,}/g;
const urls = new Set();
const keys = new Set();
let productionFound = false;

for (const entry of fs.readdirSync(codegenRoot, { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith("autumn-reader-")) continue;
  const assets = path.join(codegenRoot, entry.name, "out/tauri-codegen-assets");
  if (!fs.existsSync(assets)) continue;
  for (const name of fs.readdirSync(assets)) {
    const file = path.join(assets, name);
    if (!fs.statSync(file).isFile()) continue;
    const compressed = fs.readFileSync(file);
    if (!library.includes(compressed)) continue;
    let decoded;
    try { decoded = brotliDecompressSync(compressed).toString("utf8"); } catch { continue; }
    if (decoded.includes(productionHost)) productionFound = true;
    if (!decoded.includes(stagingHost)) continue;
    for (const match of decoded.matchAll(/https:\/\/[A-Za-z0-9.-]+\.supabase\.co/g)) {
      if (match[0].includes(stagingHost)) urls.add(match[0]);
    }
    for (const match of decoded.matchAll(keyPattern)) keys.add(match[0]);
  }
}
if (productionFound) throw new Error("Refusing to derive Staging config from an artifact containing a Production endpoint.");
if (urls.size !== 1 || keys.size !== 1) throw new Error(`Staging config extraction did not produce one URL and one sb_publishable key (urlCount=${urls.size}, keyCount=${keys.size}).`);
fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
const envFile = path.join(outputDir, ".env.staging.local");
fs.writeFileSync(envFile,
  `VITE_SUPABASE_URL=${[...urls][0]}\nVITE_SUPABASE_PUBLISHABLE_KEY=${[...keys][0]}\nVITE_STAGING_PLAY_SYNC_TEST_HOOK=1\n`,
  { encoding: "utf8", mode: 0o600, flag: "wx" },
);
process.stdout.write("STAGING_FRONTEND_CONFIG=PASS\n");
