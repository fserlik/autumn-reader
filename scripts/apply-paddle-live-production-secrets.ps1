[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param([switch]$Apply, [string]$CredentialFile)

$ErrorActionPreference = 'Stop'
$projectRef = 'xzgyvydmoejtshfxjybi'
$secretDir = Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets'
$bundleFile = Join-Path $secretDir 'paddle-live-production-secrets.dpapi'
$productId = 'pro_01m44h7a8t9ah1cga1sabadnqm'
$monthlyPriceId = 'pri_01m8dc5b3ckqrxnff6wvq3h5qd'
$annualPriceId = 'pri_01m8dc5b95x0p7jqkbtmcrpz5x'
$checkoutUrl = 'https://autumnreader.lat/checkout.html'

if (!$Apply) {
  Write-Output 'No changes made. Review the Production preflight, then explicitly run with -Apply after authorizing the cut.'
  exit 0
}
if (!$PSCmdlet.ShouldProcess("Supabase Production $projectRef", 'Set Paddle Live Edge Function secrets and Vault reconciliation secret')) {
  exit 0
}
if (!(Test-Path -LiteralPath $bundleFile)) {
  throw 'The encrypted Paddle Live secret bundle is missing.'
}

$apiKey = [string]$env:PADDLE_LIVE_API_KEY
$clientToken = [string]$env:PADDLE_LIVE_CLIENT_TOKEN
$credentialSecure = $null
$credentialPtr = [IntPtr]::Zero
$plainCredential = $null
$encryptedCredential = $null
if (!$apiKey -or !$clientToken) {
  if (!$CredentialFile) {
    $latestCredential = Get-ChildItem -LiteralPath $secretDir -Filter 'paddle-live-credentials-*.dpapi' -File |
      Sort-Object Name -Descending | Select-Object -First 1
    if ($latestCredential) { $CredentialFile = $latestCredential.FullName }
  }
  if (!$CredentialFile -or !(Test-Path -LiteralPath $CredentialFile -PathType Leaf)) {
    throw 'The encrypted Paddle Live API key/client-token bundle is missing.'
  }
  $secretRoot = [IO.Path]::GetFullPath($secretDir).TrimEnd('\') + '\'
  $credentialPath = [IO.Path]::GetFullPath($CredentialFile)
  if (!$credentialPath.StartsWith($secretRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The credential file must be inside the protected local secret directory.'
  }
  try {
    $encryptedCredential = [IO.File]::ReadAllText($credentialPath).Trim()
    $credentialSecure = ConvertTo-SecureString $encryptedCredential
    $credentialPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credentialSecure)
    $plainCredential = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($credentialPtr) | ConvertFrom-Json
    $apiKey = [string]$plainCredential.api_key
    $clientToken = [string]$plainCredential.client_token
  } catch {
    throw 'The DPAPI Paddle Live credential bundle could not be opened.'
  } finally {
    if ($credentialPtr -ne [IntPtr]::Zero) {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($credentialPtr)
    }
    if ($credentialSecure) { $credentialSecure.Dispose() }
    $plainCredential = $null
    $encryptedCredential = $null
    $credentialPtr = [IntPtr]::Zero
  }
}
if ($apiKey -notmatch '^pdl_live_apikey_[A-Za-z0-9_-]+$' -or
    $clientToken -notmatch '^live_[A-Za-z0-9]{27}$') {
  $apiKey = $null
  $clientToken = $null
  throw 'The available Paddle credentials do not match the required Live formats.'
}

$encryptedBundle = $null
$secureBundle = $null
$bundlePtr = [IntPtr]::Zero
$tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
$tempDir = [IO.Path]::GetFullPath((Join-Path $env:TEMP ('autumn-paddle-live-' + [guid]::NewGuid().ToString('N'))))
$envFile = Join-Path $tempDir 'paddle-secrets.env'
$vaultFile = Join-Path $tempDir 'paddle-vault.sql'
$plainBundle = $null
$tempSecrets = $null
try {
  $encryptedBundle = [IO.File]::ReadAllText($bundleFile).Trim()
  $secureBundle = ConvertTo-SecureString $encryptedBundle
  $bundlePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureBundle)
  if (!$tempDir.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Temporary secret path is outside the system temp directory.'
  }
  $plainBundle = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bundlePtr) | ConvertFrom-Json
  if (!$plainBundle.webhook -or !$plainBundle.reconcile) {
    throw 'The encrypted secret bundle is incomplete.'
  }

  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $tempDir -AclObject $acl

  $tempSecrets = [ordered]@{
    PADDLE_ENVIRONMENT = 'live'
    PADDLE_API_KEY = $apiKey
    PADDLE_WEBHOOK_SECRET = [string]$plainBundle.webhook
    PADDLE_RECONCILE_SECRET = [string]$plainBundle.reconcile
    PADDLE_CLIENT_TOKEN = $clientToken
    PADDLE_PRODUCT_ID = $productId
    PADDLE_MONTHLY_PRICE_ID = $monthlyPriceId
    PADDLE_ANNUAL_PRICE_ID = $annualPriceId
    PADDLE_CHECKOUT_URL = $checkoutUrl
  }
  $envLines = foreach ($entry in $tempSecrets.GetEnumerator()) {
    $escaped = ([string]$entry.Value).Replace('"', '\"').Replace("`r", '').Replace("`n", '')
    '{0}="{1}"' -f $entry.Key, $escaped
  }
  [IO.File]::WriteAllLines($envFile, $envLines, [Text.UTF8Encoding]::new($false))

  $sqlSecret = ([string]$plainBundle.reconcile).Replace("'", "''")
  $sql = @"
do `$$
declare v_id uuid;
begin
  select id into v_id from vault.decrypted_secrets where name = 'paddle-reconcile-secret' limit 1;
  if v_id is null then
    perform vault.create_secret('$sqlSecret', 'paddle-reconcile-secret', 'Bearer secret for Paddle Live hourly reconciliation');
  else
    perform vault.update_secret(v_id, '$sqlSecret', 'paddle-reconcile-secret', 'Bearer secret for Paddle Live hourly reconciliation');
  end if;
end
`$$;
"@
  [IO.File]::WriteAllText($vaultFile, $sql, [Text.UTF8Encoding]::new($false))

  & npx supabase db query --remote=$projectRef --file $vaultFile --yes | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not configure the Paddle reconciliation secret in Supabase Vault.' }
  & npx supabase secrets set --remote=$projectRef --env-file $envFile --yes | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not configure the Paddle Live Edge Function secrets.' }
  Write-Output 'Paddle Live Production secrets configured; values were not printed.'
} finally {
  if ($bundlePtr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bundlePtr)
  }
  if ($secureBundle) { $secureBundle.Dispose() }
  $plainBundle = $null
  $tempSecrets = $null
  $apiKey = $null
  $clientToken = $null
  $sqlSecret = $null
  $sql = $null
  if (Test-Path -LiteralPath $envFile) { Remove-Item -LiteralPath $envFile -Force }
  if (Test-Path -LiteralPath $vaultFile) { Remove-Item -LiteralPath $vaultFile -Force }
  if (Test-Path -LiteralPath $tempDir) { Remove-Item -LiteralPath $tempDir -Force }
  [GC]::Collect()
}
