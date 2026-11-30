$ErrorActionPreference = 'Stop'
$bundleFile = Join-Path (Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets') 'paddle-live-production-secrets.dpapi'
if (!(Test-Path -LiteralPath $bundleFile)) { throw 'The encrypted Live secret bundle is missing.' }
$encrypted = [IO.File]::ReadAllText($bundleFile).Trim()
$secure = ConvertTo-SecureString $encrypted
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) | ConvertFrom-Json
  $validWebhook = [bool]$plain.webhook
  $validReconcile = [string]$plain.reconcile -match '^[0-9a-f]{64}$'
  if (!$validWebhook -or !$validReconcile) { throw 'The protected bundle failed validation.' }
  Write-Output 'Encrypted Live secret bundle decrypts and contains both required values; no values printed.'
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secure.Dispose()
  $plain = $null
  $encrypted = $null
  [GC]::Collect()
}
