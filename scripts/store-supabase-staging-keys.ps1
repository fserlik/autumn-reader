[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRef = 'pcysaqvlrsbfytgrxgrb'
$secretRoot = 'D:\autumn-reader-backups\supabase-keys'
$secrets = @{}
$target = $null
$created = $false

function Assert-KeyPrefix {
  param([Security.SecureString]$Value, [string]$Prefix, [string]$Label)
  $ptr = [IntPtr]::Zero
  try {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if (!$plain.StartsWith($Prefix, [StringComparison]::Ordinal)) { throw "$Label has an invalid key format." }
  } finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $plain = $null
  }
}

try {
  $secrets.publishable = Read-Host 'Paste the Supabase STAGING sb_publishable key (input hidden)' -AsSecureString
  Assert-KeyPrefix $secrets.publishable 'sb_publishable_' 'Publishable key'
  $secrets.secret = Read-Host 'Paste the Supabase STAGING sb_secret key (input hidden)' -AsSecureString
  Assert-KeyPrefix $secrets.secret 'sb_secret_' 'Secret key'

  if (!(Test-Path -LiteralPath $secretRoot -PathType Container)) {
    New-Item -ItemType Directory -Path $secretRoot | Out-Null
  }
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $target = Join-Path $secretRoot "supabase-staging-$projectRef-$stamp.dpapi.json"
  if (Test-Path -LiteralPath $target) { throw 'Target credential file already exists; refusing to overwrite.' }

  # Windows PowerShell uses CurrentUser DPAPI for ConvertFrom-SecureString.
  # The file stores only separately encrypted SecureString payloads.
  $record = [ordered]@{
    format = 1
    environment = 'staging'
    project_ref = $projectRef
    created_utc = [DateTime]::UtcNow.ToString('o')
    publishable_dpapi = ConvertFrom-SecureString -SecureString $secrets.publishable
    secret_dpapi = ConvertFrom-SecureString -SecureString $secrets.secret
  }
  $json = ConvertTo-Json -InputObject $record -Depth 3 -Compress
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($json)
  $stream = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $created = $true
  try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) }
  finally { $stream.Dispose(); [Array]::Clear($bytes, 0, $bytes.Length); $json = $null }

  $acl = Get-Acl -LiteralPath $target
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleAll($rule) }
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule([Security.Principal.WindowsIdentity]::GetCurrent().User, 'FullControl', 'Allow')))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')), 'FullControl', 'Allow')))
  Set-Acl -LiteralPath $target -AclObject $acl
  Write-Output 'Staging publishable and secret keys were stored with CurrentUser DPAPI; no key values were emitted.'
  Write-Output "Encrypted file: $target"
} catch {
  if ($created -and $target -and (Test-Path -LiteralPath $target)) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }
  throw 'Could not store the Staging credential bundle; no credential values or exception details were emitted.'
} finally {
  foreach ($value in $secrets.Values) { if ($value -is [Security.SecureString]) { $value.Dispose() } }
  $secrets.Clear()
}
