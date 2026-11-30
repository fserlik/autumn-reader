[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRef = 'xzgyvydmoejtshfxjybi'
$secretRoot = 'D:\autumn-reader-backups\supabase-keys'
$rawLines = $null
$rawText = $null
$document = $null
$publishable = $null
$secret = $null
$target = $null
$created = $false

try {
  # The CLI response is captured in memory. Never forward or include it in an error.
  $ErrorActionPreference = 'Continue'
  $rawLines = & npx supabase projects api-keys --reveal --remote=$projectRef --output-format json 2>&1
  $exitCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($exitCode -ne 0) { throw 'API key retrieval failed.' }
  $rawText = (@($rawLines | ForEach-Object { [string]$_ }) -join "`n")
  $jsonStart = $rawText.IndexOf('{')
  if ($jsonStart -lt 0) { throw 'API key response was unavailable.' }
  $document = $rawText.Substring($jsonStart) | ConvertFrom-Json -ErrorAction Stop
  $records = if ($document -is [array]) { $document } elseif ($document.keys) { $document.keys } elseif ($document.data) { $document.data } else { @() }
  foreach ($record in $records) {
    $name = [string]$record.name
    $type = [string]$record.type
    $value = [string]$record.api_key
    if (!$value) { $value = [string]$record.key }
    if ($name -eq 'default' -and $type -match '(?i)publishable' -and $value.StartsWith('sb_publishable_')) { $publishable = $value }
    if ($name -eq 'default' -and $type -match '(?i)secret' -and $value.StartsWith('sb_secret_')) { $secret = $value }
    $value = $null
  }
  if (!$publishable -or !$secret) { throw 'Default publishable/secret key pair was not found.' }

  $publishableSecure = ConvertTo-SecureString -String $publishable -AsPlainText -Force
  $secretSecure = ConvertTo-SecureString -String $secret -AsPlainText -Force
  if (!(Test-Path -LiteralPath $secretRoot -PathType Container)) { New-Item -ItemType Directory -Path $secretRoot | Out-Null }
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $target = Join-Path $secretRoot "supabase-production-$projectRef-$stamp.dpapi.json"
  if (Test-Path -LiteralPath $target) { throw 'Target DPAPI bundle already exists.' }
  $record = [ordered]@{
    format = 1
    environment = 'production'
    project_ref = $projectRef
    created_utc = [DateTime]::UtcNow.ToString('o')
    publishable_dpapi = ConvertFrom-SecureString -SecureString $publishableSecure
    secret_dpapi = ConvertFrom-SecureString -SecureString $secretSecure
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
  Write-Output 'Production Supabase default publishable and secret keys stored with CurrentUser DPAPI; values suppressed.'
  Write-Output "Encrypted bundle: $target"
} catch {
  if ($created -and $target -and (Test-Path -LiteralPath $target)) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }
  throw 'Could not create a protected Production key bundle; response and credential values were suppressed.'
} finally {
  if ($publishableSecure) { $publishableSecure.Dispose() }
  if ($secretSecure) { $secretSecure.Dispose() }
  $publishable = $null; $secret = $null; $rawText = $null; $rawLines = $null; $document = $null; $records = $null; $record = $null
}
