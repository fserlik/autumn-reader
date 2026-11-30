[CmdletBinding()]
param(
  [string]$KeyBundlePath = 'D:\autumn-reader-backups\supabase-keys\supabase-production-xzgyvydmoejtshfxjybi-20261129T233629Z.dpapi.json',
  [string]$SmokeAccountPath = 'D:\autumn-reader-backups\supabase-keys\production-auth-smoke-xzgyvydmoejtshfxjybi-20261130T005217Z.dpapi.json'
)

$ErrorActionPreference = 'Stop'
$project = 'xzgyvydmoejtshfxjybi'
$base = "https://$project.supabase.co"
$keyBundle = $null; $account = $null; $publishable = $null; $password = $null; $token = $null
$client = $null; $deviceAdded = $false; $deviceId = [guid]::NewGuid().ToString(); $results = [Collections.Generic.List[object]]::new()

function Invoke-Json {
  param([string]$Method,[string]$Url,[AllowNull()][object]$Body=$null)
  $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method),$Url)
  [void]$request.Headers.TryAddWithoutValidation('apikey',$publishable)
  if ($token) { [void]$request.Headers.TryAddWithoutValidation('Authorization',"Bearer $token") }
  if ($null -ne $Body) {
    $json = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
    $request.Content = [System.Net.Http.StringContent]::new($json,[Text.Encoding]::UTF8,'application/json')
  }
  $response = $null; $raw = $null
  try {
    $response = $client.SendAsync($request).GetAwaiter().GetResult()
    $raw = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $parsed = $null
    if ($raw) { try { $parsed = ConvertFrom-Json -InputObject $raw -ErrorAction Stop } catch { } }
    return [pscustomobject]@{ status=[int]$response.StatusCode; body=$parsed }
  } finally {
    if ($response) { $response.Dispose() }
    $request.Dispose(); $raw=$null; $json=$null
  }
}

try {
  $keyBundle = Get-Content -LiteralPath $KeyBundlePath -Raw | ConvertFrom-Json
  $account = Get-Content -LiteralPath $SmokeAccountPath -Raw | ConvertFrom-Json
  if ($keyBundle.environment -ne 'production' -or $keyBundle.project_ref -ne $project -or $account.environment -ne 'production' -or $account.project_ref -ne $project) { throw 'Credential bundle target mismatch.' }
  $publishable = [Net.NetworkCredential]::new('',(ConvertTo-SecureString $keyBundle.publishable_dpapi)).Password
  $password = [Net.NetworkCredential]::new('',(ConvertTo-SecureString $account.password_dpapi)).Password
  if (!$publishable.StartsWith('sb_publishable_') -or !$account.email -or !$password -or !$account.user_id) { throw 'Protected smoke credentials are incomplete.' }
  Add-Type -AssemblyName System.Net.Http
  $client = [Net.Http.HttpClient]::new(); $client.Timeout = [TimeSpan]::FromSeconds(25)
  $client.DefaultRequestHeaders.UserAgent.ParseAdd('autumn-reader-production-postcut-smoke/1.0')

  $login = Invoke-Json POST "$base/auth/v1/token?grant_type=password" @{email=$account.email;password=$password}
  $token = [string]$login.body.access_token
  $results.Add([pscustomobject]@{check='fresh-login-with-publishable';http=$login.status;success=[bool]$token})
  if (!$token) { throw 'Fresh authenticated login failed; response suppressed.' }

  $deviceSecret = [guid]::NewGuid().ToString()
  $device = Invoke-Json POST "$base/rest/v1/rpc/register_device" @{p_device=$deviceId;p_secret=$deviceSecret;p_platform='windows';p_name='Post-cut smoke'}
  $deviceAdded = $device.status -eq 200 -and [bool]$device.body.allowed
  $results.Add([pscustomobject]@{check='temporary-device-registration';http=$device.status;allowed=$device.body.allowed;activeDevices=$device.body.active_devices;maximum=$device.body.max_devices})

  foreach ($rpc in @('plan_catalog','get_user_entitlements','library_quota','cloud_book_identities')) {
    $r = Invoke-Json POST "$base/rest/v1/rpc/$rpc" @{}
    $item = [ordered]@{check=$rpc;http=$r.status;success=$r.status -eq 200}
    if ($rpc -eq 'plan_catalog' -and $r.status -eq 200) { $item.plans=@($r.body).Count }
    if ($rpc -eq 'get_user_entitlements' -and $r.status -eq 200) { $item.plan=$r.body.plan; $item.storageBytes=$r.body.cloudStorageBytes; $item.maxDevices=$r.body.maxDevices }
    if ($rpc -eq 'library_quota' -and $r.status -eq 200) { $item.plan=$r.body.plan; $item.maxBytes=$r.body.max_bytes }
    if ($rpc -eq 'cloud_book_identities' -and $r.status -eq 200) { $item.visibleBooks=@($r.body).Count }
    $results.Add([pscustomobject]$item)
  }

  $sync = Invoke-Json POST "$base/rest/v1/rpc/sync_changes" @{operations=@()}
  $results.Add([pscustomobject]@{check='sync-empty-batch';http=$sync.status;outcomes=@($sync.body).Count;success=$sync.status -eq 200})
  $library = Invoke-Json GET "$base/rest/v1/user_books?select=id&user_id=eq.$($account.user_id)&limit=1"
  $results.Add([pscustomobject]@{check='rls-library-read';http=$library.status;visibleRows=@($library.body).Count;success=$library.status -eq 200})
  $translation = Invoke-Json POST "$base/functions/v1/translate-text" @{action='usage'}
  $results.Add([pscustomobject]@{check='translation-usage-no-provider-call';http=$translation.status;success=$translation.status -eq 200})
  $missingBook = Invoke-Json POST "$base/functions/v1/book-storage" @{action='download';bookId=[guid]::NewGuid().ToString()}
  $results.Add([pscustomobject]@{check='book-storage-rejects-unknown-book';http=$missingBook.status;expected=$missingBook.status -eq 403})
} catch {
  $results.Add([pscustomobject]@{check='smoke-aborted';reason=$_.Exception.Message})
} finally {
  if ($deviceAdded -and $token) {
    try { $remove=Invoke-Json POST "$base/rest/v1/rpc/remove_account_device" @{p_device=$deviceId}; $results.Add([pscustomobject]@{check='temporary-device-cleanup';http=$remove.status;removed=[bool]$remove.body.removed}) }
    catch { $results.Add([pscustomobject]@{check='temporary-device-cleanup';error=$_.Exception.GetType().Name}) }
  }
  if ($token) { try { $logout=Invoke-Json POST "$base/auth/v1/logout" @{}; $results.Add([pscustomobject]@{check='test-session-logout';http=$logout.status}) } catch { $results.Add([pscustomobject]@{check='test-session-logout';error=$_.Exception.GetType().Name}) } }
  if ($client) { $client.Dispose() }
  $keyBundle=$null; $account=$null; $publishable=$null; $password=$null; $token=$null; $deviceSecret=$null
}
$results | ConvertTo-Json -Depth 5 -Compress
if (@($results | Where-Object { $_.success -eq $false -or $_.expected -eq $false -or $_.check -eq 'smoke-aborted' }).Count) { exit 1 }
