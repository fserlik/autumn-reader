[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$secretDir = Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets'

function Read-SecretText([string]$Prompt) {
  $secureValue = Read-Host -Prompt $Prompt -AsSecureString
  if (!$secureValue -or $secureValue.Length -eq 0) {
    if ($secureValue) { $secureValue.Dispose() }
    throw 'A required Paddle credential was not provided.'
  }
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secureValue.Dispose()
  }
}

$apiKey = $null
$clientToken = $null
$payload = $null
$payloadSecure = $null
$protected = $null
$targetFile = $null
$createdFile = $false
try {
  $apiKey = Read-SecretText 'Paddle Live API Key (entrada oculta)'
  $clientToken = Read-SecretText 'Paddle Live client-side token (entrada oculta)'

  if ($apiKey -notmatch '^pdl_live_apikey_[A-Za-z0-9_-]+$') {
    throw 'The API key format is not a Paddle Live API key.'
  }
  if ($clientToken -notmatch '^live_[A-Za-z0-9]{27}$') {
    throw 'The client-side token format is not a Paddle Live token.'
  }

  $headers = @{
    Authorization = "Bearer $apiKey"
    'Paddle-Version' = '1'
    Accept = 'application/json'
  }
  try {
    $root = Invoke-RestMethod -Method Get -Uri 'https://api.paddle.com/' -Headers $headers -TimeoutSec 15
  } catch {
    throw 'Paddle Live API authentication failed. No response body or credential was logged.'
  }
  if ($root.data.api.environment -ne 'production') {
    throw 'The supplied API key did not authenticate to the Paddle Live environment.'
  }

  $permissions = @($root.data.caller.permissions | ForEach-Object { [string]$_ })
  $runtimePermissions = @(
    'price.read',
    'transaction.write',
    'customer_portal_session.write',
    'notification.read',
    'subscription.read'
  )
  $missingRuntime = @($runtimePermissions | Where-Object { $_ -notin $permissions })
  if ($missingRuntime.Count -gt 0) {
    throw ('API key is valid for Live, but missing runtime permission(s): ' + ($missingRuntime -join ', '))
  }
  if ('client_token.read' -notin $permissions) {
    throw 'API key is valid for Live but lacks client_token.read, required to verify the submitted token without exposing it.'
  }

  $matchedToken = $false
  $after = $null
  for ($page = 0; $page -lt 20 -and !$matchedToken; $page++) {
    $uri = 'https://api.paddle.com/client-tokens?per_page=100&status=active'
    if ($after) { $uri += '&after=' + [Uri]::EscapeDataString($after) }
    try {
      $tokenPage = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers -TimeoutSec 15
    } catch {
      throw 'The API key authenticated, but the active client-token list could not be read. No response body or credential was logged.'
    }
    $matchedToken = @($tokenPage.data | Where-Object { $_.status -eq 'active' -and $_.token -ceq $clientToken }).Count -gt 0
    $hasMore = [bool]$tokenPage.meta.pagination.has_more
    if (!$hasMore -or !$tokenPage.data -or $tokenPage.data.Count -eq 0) { break }
    $after = [string]$tokenPage.data[-1].id
  }
  if (!$matchedToken) {
    throw 'The submitted client-side token was not found as an active token in this Paddle Live account.'
  }

  if (!(Test-Path -LiteralPath $secretDir)) {
    New-Item -ItemType Directory -Path $secretDir | Out-Null
  }
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $targetFile = Join-Path $secretDir "paddle-live-credentials-$stamp.dpapi"
  if (Test-Path -LiteralPath $targetFile) {
    throw 'The timestamped credential file already exists; refusing to overwrite it.'
  }

  $payload = @{ api_key = $apiKey; client_token = $clientToken } | ConvertTo-Json -Compress
  $payloadSecure = ConvertTo-SecureString $payload -AsPlainText -Force
  $protected = ConvertFrom-SecureString $payloadSecure
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($protected)
  $stream = [IO.File]::Open($targetFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $createdFile = $true
  try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose(); [Array]::Clear($bytes, 0, $bytes.Length) }

  $acl = Get-Acl -LiteralPath $targetFile
  $acl.SetAccessRuleProtection($true, $false)
  $acl.Access | ForEach-Object { [void]$acl.RemoveAccessRuleAll($_) }
  $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $currentRule = New-Object Security.AccessControl.FileSystemAccessRule($currentSid, 'FullControl', 'Allow')
  $systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
  $systemRule = New-Object Security.AccessControl.FileSystemAccessRule($systemSid, 'FullControl', 'Allow')
  $acl.AddAccessRule($currentRule)
  $acl.AddAccessRule($systemRule)
  Set-Acl -LiteralPath $targetFile -AclObject $acl

  Write-Output 'Paddle Live credentials validated with read-only API calls and stored using CurrentUser DPAPI.'
  Write-Output 'API key permission check: required runtime scopes present; client_token.read verified.'
  Write-Output 'Client-side token check: active token matched this Live account.'
  Write-Output "Encrypted file: $targetFile"
  Write-Output 'No credential values were printed or written as plaintext.'
} catch {
  if ($createdFile -and $targetFile -and (Test-Path -LiteralPath $targetFile)) {
    Remove-Item -LiteralPath $targetFile -Force -ErrorAction SilentlyContinue
  }
  throw $_.Exception.Message
} finally {
  $apiKey = $null
  $clientToken = $null
  $payload = $null
  $protected = $null
  if ($payloadSecure) { $payloadSecure.Dispose() }
  [GC]::Collect()
}
