#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const excludedSegments = new Set([
  ".git", ".supabase", ".temp", "node_modules", "dist", "local-builds", "target",
  "build", "builds", ".gradle", "jniLibs", ".kotlin", "test-results", "playwright-report", "reports",
]);
const excludedName = /^(?:\.env(?:\..*)?|.*\.(?:jks|keystore|dpapi|pem|p12|pfx)|.*(?:password|secret|credential).*)$/i;

function args(argv) {
  const parsed = {};
  for (const arg of argv) {
    const match = arg.match(/^--([^=]+)=(.*)$/s);
    if (!match) throw new Error(`Expected --name=value, received ${arg.split("=")[0]}`);
    parsed[match[1]] = match[2];
  }
  for (const key of ["artifact", "platform", "version", "environment"]) {
    if (!parsed[key]) throw new Error(`Missing required --${key}=...`);
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(parsed.version)) throw new Error("Invalid version value.");
  if (!/^[a-z][a-z0-9_-]*$/.test(parsed.platform)) throw new Error("Invalid platform value.");
  if (!/^[a-z][a-z0-9_-]*$/.test(parsed.environment)) throw new Error("Invalid environment value.");
  if (parsed.versionCode && !/^\d+$/.test(parsed.versionCode)) throw new Error("versionCode must be numeric.");
  if (parsed.supabase_project_ref && !/^[a-z0-9]{20}$/.test(parsed.supabase_project_ref)) throw new Error("Supabase project ref must be a 20-character ref.");
  return parsed;
}

async function fileSha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex").toUpperCase();
}

async function sourceTreeSha256() {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: repoRoot, encoding: "utf8",
  }).split("\0").filter(Boolean);
  const entries = listed.flatMap(relative => {
    const normalizedPath = relative.split(path.sep).join("/");
    const segments = normalizedPath.split("/");
    if (segments.some(segment => excludedSegments.has(segment) || excludedName.test(segment))) return [];
    const absolute = path.resolve(repoRoot, normalizedPath);
    if (!absolute.startsWith(`${repoRoot}${path.sep}`) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return [];
    return [[normalizedPath, absolute]];
  });
  entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const hash = createHash("sha256");
  for (const [relative, absolute] of entries) {
    hash.update(relative, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(absolute));
    hash.update(Buffer.from([0]));
  }
  return hash.digest("hex").toUpperCase();
}

const input = args(process.argv.slice(2));
const buildTime = input.build_timestamp_utc ? new Date(input.build_timestamp_utc) : new Date();
if (Number.isNaN(buildTime.getTime())) throw new Error("build_timestamp_utc must be a valid timestamp.");
const artifact = path.resolve(input.artifact);
if (!fs.existsSync(artifact) || !fs.statSync(artifact).isFile()) throw new Error("Artifact path must exist and be a file.");
const [{ stdout: commit }, { stdout: status }] = await Promise.all([
  execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoRoot }),
  execFileAsync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: repoRoot }),
]);
const manifest = {
  schema_version: 1,
  build_timestamp_utc: buildTime.toISOString(),
  git_commit: commit.trim(),
  working_tree_state: status.trim() ? "modified" : "clean",
  working_tree_change_count: status.trim() ? status.trim().split(/\r?\n/).length : 0,
  source_tree_sha256: await sourceTreeSha256(),
  platform: input.platform,
  version: input.version,
  version_code: input.versionCode ? Number(input.versionCode) : null,
  target_environment: input.environment,
  supabase_project_ref: input.supabase_project_ref ?? null,
  artifact_file: path.basename(artifact),
  artifact_sha256: await fileSha256(artifact),
};
const output = path.resolve(input.output ?? `${artifact}.provenance.json`);
fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, {
  encoding: "utf8",
  flag: input.overwrite === "true" ? "w" : "wx",
});
process.stdout.write(`Build provenance written: ${output}\n`);
process.stdout.write(`commit=${manifest.git_commit}; tree_sha256=${manifest.source_tree_sha256}; artifact_sha256=${manifest.artifact_sha256}\n`);
