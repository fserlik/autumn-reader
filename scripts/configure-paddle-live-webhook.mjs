// Create the Paddle Live webhook destination and store its signing secret in a
// DPAPI-protected per-user file outside the repository. Does not deploy or
// configure Supabase secrets.
import { spawn } from "node:child_process";
import path from "node:path";
import { unlink } from "node:fs/promises";

const apiKey = process.env.PADDLE_LIVE_API_KEY;
if (!apiKey) throw new Error("PADDLE_LIVE_API_KEY is not configured.");
if (process.platform !== "win32" || !process.env.LOCALAPPDATA) {
  throw new Error("A Windows user profile is required to protect the webhook secret with DPAPI.");
}

const endpoint = "https://xzgyvydmoejtshfxjybi.supabase.co/functions/v1/paddle-webhook";
const destinationDir = path.join(process.env.LOCALAPPDATA, "AutumnReaderSecrets");
const secretPath = path.join(destinationDir, "paddle-live-webhook-secret.dpapi");
const events = [
  "transaction.completed",
  "transaction.paid",
  "transaction.payment_failed",
  "transaction.past_due",
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.canceled",
  "subscription.paused",
  "subscription.resumed",
  "subscription.past_due",
  "subscription.trialing",
  "subscription.imported",
  "adjustment.created",
  "adjustment.updated",
];

async function api(pathname, method = "GET", body) {
  const response = await fetch(`https://api.paddle.com${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Paddle-Version": "1",
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Paddle webhook API failed: HTTP ${response.status} (${result?.error?.code ?? result?.error?.type ?? "request_error"})`);
  }
  return result.data;
}

const powershell = String.raw`
$ErrorActionPreference = 'Stop'
$dir = $env:AUTUMN_PADDLE_SECRET_DIR
$target = $env:AUTUMN_PADDLE_SECRET_FILE
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -LiteralPath $dir -AclObject $acl
$secret = [Console]::In.ReadLine()
if ([string]::IsNullOrWhiteSpace($secret)) { throw 'Empty secret input' }
$secure = ConvertTo-SecureString $secret -AsPlainText -Force
$encrypted = ConvertFrom-SecureString $secure
[IO.File]::WriteAllText($target, $encrypted, [Text.Encoding]::UTF8)
$roundtrip = ConvertTo-SecureString ([IO.File]::ReadAllText($target))
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($roundtrip)
try { if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) -ne $secret) { throw 'DPAPI verification failed' } }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
$secret = $null
$secure.Dispose()
$roundtrip.Dispose()
Write-Output 'DPAPI_SECRET_STORED'
`;

function storeSecret(secret) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      powershell,
    ], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        AUTUMN_PADDLE_SECRET_DIR: destinationDir,
        AUTUMN_PADDLE_SECRET_FILE: secretPath,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (part) => stdout += part);
    child.stderr.setEncoding("utf8").on("data", (part) => stderr += part);
    child.once("error", () => reject(new Error("Could not start protected secret storage.")));
    child.once("close", (code) => {
      if (code === 0 && stdout.includes("DPAPI_SECRET_STORED")) resolve();
      else reject(new Error(`Could not store webhook secret securely (PowerShell exit ${code}).`));
      stdout = "";
      stderr = "";
    });
    child.stdin.end(`${secret}\n`);
  });
}

const current = await api("/notification-settings?per_page=100");
const existing = current.find((item) => item.type === "url" && item.destination === endpoint);
if (existing) {
  throw new Error("A Production Paddle webhook destination already exists; verify/rotate its secret before continuing.");
}

await storeSecret("DPAPI_PREFLIGHT_ONLY");
await unlink(secretPath);

const created = await api("/notification-settings", "POST", {
  description: "Autumn Reader Paddle Live billing events",
  type: "url",
  destination: endpoint,
  api_version: 1,
  include_sensitive_fields: false,
  subscribed_events: events,
  traffic_source: "platform",
});

if (typeof created?.endpoint_secret_key !== "string" || !created.endpoint_secret_key) {
  throw new Error("Paddle created the destination without returning its webhook signing secret.");
}

await storeSecret(created.endpoint_secret_key);
const verify = await api(`/notification-settings/${created.id}`);
if (verify.destination !== endpoint || !verify.active || verify.traffic_source !== "platform") {
  throw new Error("Created Paddle Live destination failed its configuration check.");
}

console.log(JSON.stringify({
  environment: "production",
  destination_id: created.id,
  host: new URL(verify.destination).host,
  active: verify.active,
  traffic_source: verify.traffic_source,
  subscribed_events: (verify.subscribed_events ?? []).map((event) => event.name),
  include_sensitive_fields: verify.include_sensitive_fields,
  signing_secret: "stored encrypted with Windows DPAPI; value not printed",
  protected_secret_file: secretPath,
  supabase_production_secret_changed: false,
}, null, 2));
