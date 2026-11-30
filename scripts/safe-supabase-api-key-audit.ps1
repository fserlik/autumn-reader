[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z0-9]{20}$')]
  [string]$ProjectRef,
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'

function ConvertTo-SafeKeyInventory {
  param([Parameter(Mandatory = $true)][string]$JsonText)

  # Never include parser exceptions or the input in errors: CLI JSON may carry
  # credential values even when --reveal was not passed (legacy keys included).
  try { $parsed = ConvertFrom-Json -InputObject $JsonText -ErrorAction Stop }
  catch { throw 'Supabase key response was not valid JSON; raw response suppressed.' }

  if ($parsed -is [array]) { $records = $parsed }
  elseif ($parsed.PSObject.Properties['data']) { $records = $parsed.data }
  elseif ($parsed.PSObject.Properties['keys']) { $records = $parsed.keys }
  else { throw 'Supabase key response had an unrecognized structure; raw response suppressed.' }

  $summary = @()
  foreach ($record in $records) {
    $name = [string]$record.name
    $kind = [string]$record.type
    $value = [string]$record.api_key
    if (!$value) { $value = [string]$record.key }
    $classification = 'unknown'
    if ($name -match '(?i)publishable' -or $kind -match '(?i)publishable' -or $value.StartsWith('sb_publishable_')) {
      $classification = 'publishable'
    } elseif ($name -match '(?i)secret|service_role' -or $kind -match '(?i)secret|service_role' -or $value.StartsWith('sb_secret_')) {
      $classification = 'secret'
    } elseif ($name -match '(?i)^anon$' -or $kind -match '(?i)^anon$') {
      $classification = 'legacy-anon'
    } elseif ($name -match '(?i)service.?role' -or $kind -match '(?i)service.?role') {
      $classification = 'legacy-service-role'
    }
    $summary += [pscustomobject]@{
      Name = if ($name -match '^[A-Za-z0-9_.-]{1,80}$') { $name } else { 'unnamed' }
      Type = $classification
      ValuePresent = [bool]$value
    }
    $value = $null
  }
  return ,$summary
}

function Get-JsonDocuments {
  param([Parameter(Mandatory = $true)][string]$Text)
  foreach ($start in [regex]::Matches($Text, '[\[{]')) {
    $stack = New-Object 'System.Collections.Generic.List[char]'
    $inString = $false
    $escaped = $false
    for ($i = $start.Index; $i -lt $Text.Length; $i++) {
      $ch = $Text[$i]
      if ($inString) {
        if ($escaped) { $escaped = $false; continue }
        if ($ch -eq '\') { $escaped = $true; continue }
        if ($ch -eq '"') { $inString = $false }
        continue
      }
      if ($ch -eq '"') { $inString = $true; continue }
      if ($ch -eq '{' -or $ch -eq '[') { $stack.Add($ch); continue }
      if ($ch -eq '}' -or $ch -eq ']') {
        if ($stack.Count -eq 0) { break }
        $open = $stack[$stack.Count - 1]
        if (($open -eq '{' -and $ch -ne '}') -or ($open -eq '[' -and $ch -ne ']')) { break }
        $stack.RemoveAt($stack.Count - 1)
        if ($stack.Count -eq 0) { $Text.Substring($start.Index, $i - $start.Index + 1); break }
      }
    }
  }
}

if ($SelfTest) {
  $fixture = '[{"name":"anon","type":"anon","api_key":"SYNTHETIC_LEGACY_ANON_VALUE"},{"name":"default","type":"secret","api_key":"sb_secret_SYNTHETIC_VALUE"},{"name":"default","type":"publishable","api_key":"sb_publishable_SYNTHETIC_VALUE"}]'
  $summary = ConvertTo-SafeKeyInventory -JsonText $fixture
  $serialized = ConvertTo-Json -InputObject $summary -Compress
  if ($summary.Count -ne 3 -or $serialized -match 'SYNTHETIC_.*VALUE') { throw 'Safe parser regression check failed.' }
  $rejectedMalformed = $false
  try { [void](ConvertTo-SafeKeyInventory -JsonText '{"secret":"SYNTHETIC_PARSE_FAILURE_VALUE"') }
  catch {
    $rejectedMalformed = $true
    if ($_.Exception.Message -match 'SYNTHETIC_PARSE_FAILURE_VALUE') { throw 'Safe parser leaked synthetic input in a parser error.' }
    if ($_.Exception.Message -notmatch 'raw response suppressed') { throw 'Safe parser regression check failed.' }
  }
  if (!$rejectedMalformed) { throw 'Safe parser regression check failed to reject malformed JSON.' }
  Write-Output 'Safe parser self-test passed; only key names, categories, and presence flags are emitted.'
  exit 0
}

$oldPreference = $ErrorActionPreference
$rawOutput = $null
$parsedSummary = $null
$outputLines = $null
$json = $null
try {
  # Capture every stream in memory. Never pipe the CLI output to the host or
  # attach the raw value to an exception/error record.
  $ErrorActionPreference = 'Continue'
  $outputLines = & npx supabase projects api-keys --remote=$ProjectRef --output-format json 2>&1
  $exitCode = $LASTEXITCODE
  $rawOutput = (@($outputLines) | ForEach-Object { [string]$_ }) -join "`n"
  if ($exitCode -ne 0) { throw 'Supabase CLI could not list API keys; raw output suppressed.' }

  # CLI versions may emit target/status notices around JSON and trailing update
  # notices after it. Extract balanced candidate documents entirely in memory.
  $rawOutput = [regex]::Replace($rawOutput, "`e\[[0-?]*[ -/]*[@-~]", '')
  $parsed = $false
  foreach ($json in @(Get-JsonDocuments -Text $rawOutput)) {
    try {
      $parsedSummary = ConvertTo-SafeKeyInventory -JsonText $json
      $parsed = $true
      break
    } catch { $parsedSummary = $null }
  }
  if (!$parsed) { throw 'Supabase CLI returned no recognized key JSON; raw output suppressed.' }
  $parsedSummary | Select-Object Name, Type, ValuePresent | Format-Table -AutoSize
  Write-Output 'Credential values were suppressed.'
} catch {
  # Only emit our own constant messages, never $_ or the captured response.
  $message = $_.Exception.Message
  if ($message -notin @(
    'Supabase CLI could not list API keys; raw output suppressed.',
    'Supabase CLI returned no recognized key JSON; raw output suppressed.',
    'Supabase key response was not valid JSON; raw response suppressed.',
    'Supabase key response had an unrecognized structure; raw response suppressed.'
  )) { $message = 'Supabase key audit failed; raw output suppressed.' }
  Write-Error -Message $message -ErrorAction Continue
  exit 1
} finally {
  $rawOutput = $null
  $parsedSummary = $null
  $outputLines = $null
  $json = $null
  $parsed = $null
  $ErrorActionPreference = $oldPreference
}
