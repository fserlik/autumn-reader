$ErrorActionPreference = 'Stop'
$secretDir = Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets'
$webhookFile = Join-Path $secretDir 'paddle-live-webhook-secret.dpapi'
$bundleFile = Join-Path $secretDir 'paddle-live-production-secrets.dpapi'

if (Test-Path -LiteralPath $bundleFile) {
  Write-Output 'An encrypted Live secret bundle already exists; it was not replaced.'
  exit 0
}
if (!(Test-Path -LiteralPath $webhookFile)) {
  throw 'The encrypted Paddle Live webhook signing secret is missing.'
}

$encryptedWebhook = [IO.File]::ReadAllText($webhookFile).Trim()
$secureWebhook = ConvertTo-SecureString $encryptedWebhook
$webhookPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureWebhook)
$webhook = $null
$reconcile = $null
$bundle = $null
$bundleSecure = $null
try {
  $webhook = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($webhookPtr)
  $randomBytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($randomBytes) } finally { $rng.Dispose() }
  $reconcile = [BitConverter]::ToString($randomBytes).Replace('-', '').ToLowerInvariant()
  [Array]::Clear($randomBytes, 0, $randomBytes.Length)
  $bundle = @{ webhook = $webhook; reconcile = $reconcile } | ConvertTo-Json -Compress
  $bundleSecure = ConvertTo-SecureString $bundle -AsPlainText -Force
  $protected = ConvertFrom-SecureString $bundleSecure
  [IO.File]::WriteAllText($bundleFile, $protected, [Text.Encoding]::UTF8)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($webhookPtr)
  $secureWebhook.Dispose()
  if ($bundleSecure) { $bundleSecure.Dispose() }
  $webhook = $null
  $reconcile = $null
  $bundle = $null
  $protected = $null
  $encryptedWebhook = $null
  [GC]::Collect()
}
Write-Output 'Created a DPAPI-protected Live secret bundle; no values were printed.'
