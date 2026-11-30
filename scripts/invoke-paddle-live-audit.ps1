[CmdletBinding()]
param([string]$CredentialFile)

$ErrorActionPreference = 'Stop'
$secretDir = Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets'
if (!$CredentialFile) {
  $latest = Get-ChildItem -LiteralPath $secretDir -Filter 'paddle-live-credentials-*.dpapi' -File -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
  if (!$latest) { throw 'No encrypted Paddle Live credentials file was found.' }
  $CredentialFile = $latest.FullName
}
if (!(Test-Path -LiteralPath $CredentialFile -PathType Leaf)) { throw 'The selected encrypted Paddle Live credential file was not found.' }

$encrypted = [IO.File]::ReadAllText($CredentialFile).Trim()
$secure = ConvertTo-SecureString $encrypted
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$plain = $null
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) | ConvertFrom-Json
  if (!$plain.api_key -or !$plain.client_token) { throw 'Encrypted credential file is incomplete.' }
  $env:PADDLE_LIVE_API_KEY = [string]$plain.api_key
  $env:PADDLE_LIVE_CLIENT_TOKEN = [string]$plain.client_token
  Push-Location (Split-Path -Parent $PSScriptRoot)
  try {
    & node scripts/audit-paddle-live.mjs
    if ($LASTEXITCODE -ne 0) { throw 'The read-only Paddle Live audit failed.' }
  } finally { Pop-Location }
} finally {
  Remove-Item Env:PADDLE_LIVE_API_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:PADDLE_LIVE_CLIENT_TOKEN -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secure.Dispose()
  $plain = $null
  $encrypted = $null
  [GC]::Collect()
}
