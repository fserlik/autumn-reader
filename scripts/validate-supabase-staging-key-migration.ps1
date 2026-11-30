[CmdletBinding()]
param(
  [string]$ConfigPath = 'D:\autumn-reader\.env.staging.local',
  [string]$KeyBundlePath = 'D:\autumn-reader-backups\supabase-keys\supabase-staging-pcysaqvlrsbfytgrxgrb-20261129T221607Z.dpapi.json'
)

$ErrorActionPreference = 'Stop'
$project = 'pcysaqvlrsbfytgrxgrb'
$base = "https://$project.supabase.co"
$config = @{}
foreach ($line in Get-Content -LiteralPath $ConfigPath) {
  if ($line -match '^\s*([^:=]+?)\s*[:=]\s*(.*?)\s*$') {
    $name = ($matches[1] -replace '[^A-Za-z0-9]', '').ToLowerInvariant()
    $config[$name] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
$bundle = Get-Content -LiteralPath $KeyBundlePath -Raw | ConvertFrom-Json
if ($bundle.environment -ne 'staging' -or $bundle.project_ref -ne $project) { throw 'Wrong key bundle target.' }
$publishable = [System.Net.NetworkCredential]::new('', (ConvertTo-SecureString $bundle.publishable_dpapi)).Password
if (!$publishable.StartsWith('sb_publishable_')) { throw 'Invalid publishable key format.' }
$email = $config['testuseremail']; $password = $config['testuserpassword']
if (!$email -or !$password) { throw 'Staging test account is missing.' }

Add-Type -AssemblyName System.Net.Http
$client = [System.Net.Http.HttpClient]::new()
$client.Timeout = [TimeSpan]::FromSeconds(25)
$client.DefaultRequestHeaders.UserAgent.ParseAdd('autumn-reader-staging-validation/1.0')
function Invoke-Json {
  param([string]$Method, [string]$Url, [string]$ApiKey, [string]$Token, [AllowNull()][object]$Body)
  $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method), $Url)
  [void]$request.Headers.TryAddWithoutValidation('apikey', $ApiKey)
  if ($Token) { [void]$request.Headers.TryAddWithoutValidation('Authorization', "Bearer $Token") }
  if ($null -ne $Body) {
    $json = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
    $request.Content = [System.Net.Http.StringContent]::new($json, [Text.Encoding]::UTF8, 'application/json')
  }
  $response = $null
  try {
    $response = $client.SendAsync($request).GetAwaiter().GetResult()
    $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $parsed = $null
    if ($content) { try { $parsed = ConvertFrom-Json -InputObject $content -ErrorAction Stop } catch { } }
    return [pscustomobject]@{ status = [int]$response.StatusCode; body = $parsed }
  } finally {
    if ($response) { $response.Dispose() }
    $request.Dispose(); $content = $null; $json = $null
  }
}

$token = $null; $deviceId = [guid]::NewGuid().ToString(); $deviceAdded = $false; $results = @()
try {
  $login = Invoke-Json POST "$base/auth/v1/token?grant_type=password" $publishable $null @{ email = $email; password = $password }
  $token = [string]$login.body.access_token
  $results += [pscustomobject]@{ check = 'authenticated-login'; http = $login.status; success = [bool]$token }
  if (!$token) { throw 'Staging login failed.' }

  $deviceSecret = [guid]::NewGuid().ToString()
  $device = Invoke-Json POST "$base/rest/v1/rpc/register_device" $publishable $token @{ p_device = $deviceId; p_secret = $deviceSecret; p_platform = 'windows'; p_name = 'API key migration validation' }
  $deviceAdded = ($device.status -eq 200 -and [bool]$device.body.allowed)
  $results += [pscustomobject]@{ check = 'temporary-device'; http = $device.status; allowed = $device.body.allowed; active = $device.body.active_devices; max = $device.body.max_devices }
  if (!$deviceAdded) { throw 'Temporary device registration failed.' }

  $entitlements = Invoke-Json POST "$base/rest/v1/rpc/get_user_entitlements" $publishable $token @{}
  $e = $entitlements.body
  $results += [pscustomobject]@{ check = 'entitlements'; http = $entitlements.status; plan = $e.plan; storageBytes = $e.cloudStorageBytes; maxDevices = $e.maxDevices; subscriptionStatus = $e.subscriptionStatus; billingPeriod = $e.billingPeriod }

  $pricing = Invoke-Json POST "$base/functions/v1/paddle-pricing" $publishable $token @{}
  $results += [pscustomobject]@{ check = 'paddle-pricing-sandbox'; http = $pricing.status; currency = $pricing.body.currencyCode; monthly = $pricing.body.prices.monthly.amount; annual = $pricing.body.prices.annual.amount; errorCode = $pricing.body.code }

  $checkout = Invoke-Json POST "$base/functions/v1/paddle-checkout" $publishable $token @{ checkAvailability = $true }
  $results += [pscustomobject]@{ check = 'paddle-checkout-availability'; http = $checkout.status; available = $checkout.body.available; environment = $checkout.body.environment }

  $portal = Invoke-Json POST "$base/functions/v1/paddle-portal" $publishable $token @{}
  $portalHost = $null
  if ($portal.body.portalUrl) { try { $portalHost = ([uri]$portal.body.portalUrl).Host } catch { } }
  $results += [pscustomobject]@{ check = 'paddle-customer-portal'; http = $portal.status; urlPresent = [bool]$portal.body.portalUrl; host = $portalHost; errorCode = $portal.body.code }

  $play = Invoke-Json POST "$base/functions/v1/google-play-register-account" $publishable $token @{}
  $results += [pscustomobject]@{ check = 'google-play-account-binding'; http = $play.status; bindingPresent = [bool]$play.body.obfuscatedAccountId; errorCode = $play.body.code }

  $usage = Invoke-Json POST "$base/functions/v1/translate-text" $publishable $token @{ action = 'usage' }
  $results += [pscustomobject]@{ check = 'translation-usage'; http = $usage.status; responsePresent = ($null -ne $usage.body); errorCode = $usage.body.code }

  $translation = Invoke-Json POST "$base/functions/v1/translate-text" $publishable $token @{ text = 'Hi'; targetLanguage = 'ES' }
  $results += [pscustomobject]@{ check = 'translation-provider'; http = $translation.status; translated = [bool]$translation.body.text; detectedLanguage = $translation.body.detectedSourceLanguage; errorCode = $translation.body.code }
} catch {
  $results += [pscustomobject]@{ check = 'validation-stop'; reason = $_.Exception.Message }
} finally {
  if ($deviceAdded -and $token) {
    try {
      $cleanup = Invoke-Json POST "$base/rest/v1/rpc/remove_account_device" $publishable $token @{ p_device = $deviceId }
      $results += [pscustomobject]@{ check = 'temporary-device-cleanup'; http = $cleanup.status; removed = [bool]$cleanup.body.removed }
    } catch { $results += [pscustomobject]@{ check = 'temporary-device-cleanup'; error = $_.Exception.GetType().Name } }
  }
  if ($token) {
    try { $logout = Invoke-Json POST "$base/auth/v1/logout" $publishable $token @{}; $results += [pscustomobject]@{ check = 'test-session-logout'; http = $logout.status } }
    catch { $results += [pscustomobject]@{ check = 'test-session-logout'; error = $_.Exception.GetType().Name } }
  }
  $client.Dispose(); $config.Clear(); $publishable = $null; $email = $null; $password = $null; $token = $null; $deviceSecret = $null; $bundle = $null
}
$results | ConvertTo-Json -Depth 5 -Compress
