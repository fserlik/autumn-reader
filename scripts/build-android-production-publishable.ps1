[CmdletBinding()]
param(
  [switch]$Build,
  [ValidateRange(1, 2100000000)][int]$VersionCode = 5013
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$projectRef = 'xzgyvydmoejtshfxjybi'
$prodBundleRoot = 'D:\autumn-reader-backups\supabase-keys'
$prodBundle = Get-ChildItem -LiteralPath $prodBundleRoot -Filter "supabase-production-$projectRef-*.dpapi.json" -File |
  Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
$signingBundlePath = Join-Path $env:LOCALAPPDATA 'AutumnReaderSecrets\android-upload-signing-20261128-v2.dpapi'
$java17 = Join-Path $env:ProgramFiles 'Java\jdk-17'
$versionName = '0.5.0'

if (!$prodBundle) { throw 'No DPAPI Production Supabase key bundle is available.' }
if (!(Test-Path -LiteralPath $signingBundlePath -PathType Leaf)) { throw 'Android upload signing DPAPI bundle is unavailable.' }
foreach ($helper in @('prepare-android-billing.ps1','inspect-android-aab.py')) {
  if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $helper) -PathType Leaf)) { throw "Required Android Release helper is missing: $helper" }
}
if (!(Test-Path -LiteralPath (Join-Path $java17 'bin\java.exe') -PathType Leaf)) { throw 'JDK 17 is unavailable.' }
if (!(Test-Path -LiteralPath $env:ANDROID_HOME -PathType Container)) { throw 'ANDROID_HOME is unavailable.' }
$ndkRoot = Join-Path $env:ANDROID_HOME 'ndk'
$ndk = Get-ChildItem -LiteralPath $ndkRoot -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'source.properties') } |
  Sort-Object Name -Descending | Select-Object -First 1
if (!$ndk) { throw 'Android NDK is unavailable.' }
$propertiesPath = Join-Path $repo 'src-tauri\gen\android\app\tauri.properties'
if (!(Test-Path -LiteralPath $propertiesPath -PathType Leaf)) { throw 'Generated Android project is unavailable; no build started.' }
$package = 'app.autumnreader.reader'
$temporaryRoot = Join-Path $env:LOCALAPPDATA ('AutumnReaderBuildTmp\android-production-' + [guid]::NewGuid().ToString('N'))
$overlayPath = Join-Path $temporaryRoot 'config.json'
$signingPath = Join-Path $temporaryRoot 'signing.properties'
$createdOverlay = $false; $createdSigning = $false
$envNames = @('VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY','VITE_APP_ENV','VITE_SUPABASE_PROJECT_REF','AUTUMN_ANDROID_PACKAGE','AUTUMN_UPLOAD_SIGNING_PROPERTIES','JAVA_HOME','NDK_HOME','PATH','GRADLE_OPTS')
$previousEnv = @{}
foreach ($name in $envNames) { $previousEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$plainProd = $null; $plainSigning = $null; $prod = $null; $signing = $null; $publicKey = $null
$prodSecure = $null; $signingSecure = $null; $ptr = [IntPtr]::Zero
try {
  $prodSecure = ConvertTo-SecureString (Get-Content -LiteralPath $prodBundle.FullName -Raw | ForEach-Object { (ConvertFrom-Json $_).publishable_dpapi })
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($prodSecure)
  $publicKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $ptr = [IntPtr]::Zero; $prodSecure.Dispose(); $prodSecure = $null
  $prodMeta = Get-Content -LiteralPath $prodBundle.FullName -Raw | ConvertFrom-Json
  if ($prodMeta.environment -ne 'production' -or $prodMeta.project_ref -ne $projectRef -or !$publicKey.StartsWith('sb_publishable_')) { throw 'Production key bundle target or key type is invalid.' }

  $signingSecure = ConvertTo-SecureString (Get-Content -LiteralPath $signingBundlePath -Raw)
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($signingSecure)
  $plainSigning = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $ptr = [IntPtr]::Zero; $signingSecure.Dispose(); $signingSecure = $null
  $signing = $plainSigning | ConvertFrom-Json
  if (!$signing.keystore -or !(Test-Path -LiteralPath $signing.keystore -PathType Leaf) -or !$signing.keyAlias -or !$signing.storePassword -or !$signing.keyPassword) { throw 'Android signing bundle failed structural validation.' }
  if (!$Build) { Write-Output "Android Production build preflight passed; project=$projectRef; versionCode=$VersionCode; no build started."; exit 0 }

  New-Item -ItemType Directory -Force -Path $temporaryRoot | Out-Null
  $acl = Get-Acl -LiteralPath $temporaryRoot; $acl.SetAccessRuleProtection($true,$false)
  foreach($rule in @($acl.Access)){[void]$acl.RemoveAccessRuleAll($rule)}
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule([Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','Allow')))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),'FullControl','Allow')))
  Set-Acl -LiteralPath $temporaryRoot -AclObject $acl
  $signingText = "keystore=$(([string]$signing.keystore).Replace('\','/'))`nstorePassword=$($signing.storePassword)`nkeyAlias=$($signing.keyAlias)`nkeyPassword=$($signing.keyPassword)`n"
  [IO.File]::WriteAllText($signingPath,$signingText,[Text.UTF8Encoding]::new($false)); $createdSigning = $true
  $json = ConvertTo-Json -Compress -InputObject @{bundle=@{android=@{versionCode=$VersionCode}}}
  [IO.File]::WriteAllText($overlayPath,$json,[Text.UTF8Encoding]::new($false)); $createdOverlay = $true
  $env:VITE_SUPABASE_URL = "https://$projectRef.supabase.co"
  $env:VITE_SUPABASE_PUBLISHABLE_KEY = $publicKey
  $env:VITE_APP_ENV = 'production'; $env:VITE_SUPABASE_PROJECT_REF = $projectRef
  $env:AUTUMN_ANDROID_PACKAGE = $package; $env:AUTUMN_UPLOAD_SIGNING_PROPERTIES = $signingPath
  Remove-Item Env:VITE_SUPABASE_ANON_KEY,Env:VITE_STAGING_PLAY_SYNC_TEST_HOOK,Env:AUTUMN_STAGING_ENV_DIR -ErrorAction SilentlyContinue
  $env:JAVA_HOME = $java17; $env:NDK_HOME = $ndk.FullName; $env:PATH = (Join-Path $java17 'bin') + ';' + $previousEnv.PATH
  $env:GRADLE_OPTS = '-Dorg.gradle.daemon=false'
  & (Join-Path $PSScriptRoot 'prepare-android-billing.ps1')
  $generatedProps = Get-Content -LiteralPath $propertiesPath -Raw
  $generatedProps = [regex]::Replace($generatedProps,'(?m)^tauri\.android\.versionCode=\d+','tauri.android.versionCode=' + $VersionCode)
  Set-Content -LiteralPath $propertiesPath -Value $generatedProps -NoNewline
  Push-Location $repo
  try {
    & npm.cmd run tauri -- android build --target aarch64 --aab --ci --config $overlayPath
    if ($LASTEXITCODE -ne 0) { throw 'Android Production AAB build failed.' }
  } finally { Pop-Location }

  $built = Get-ChildItem -LiteralPath (Join-Path $repo 'src-tauri\gen\android\app\build\outputs\bundle') -Filter '*.aab' -File -Recurse |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  if (!$built -or $built.Length -eq 0) { throw 'Android build did not produce an AAB.' }
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $artifact = Join-Path $repo "local-builds\AutumnReader-$versionName-Android-Production-$VersionCode-$stamp.aab"
  New-Item -ItemType Directory -Force -Path (Join-Path $repo 'local-builds') | Out-Null
  Copy-Item -LiteralPath $built.FullName -Destination $artifact
  & python (Join-Path $PSScriptRoot 'inspect-android-aab.py') $artifact "--min-version-code=$VersionCode" "--expected-package=$package"
  if ($LASTEXITCODE -ne 0) { throw 'Production AAB inspection failed.' }
  & node (Join-Path $PSScriptRoot 'verify-android-production-publishable.mjs') $artifact $projectRef
  if ($LASTEXITCODE -ne 0) { throw 'Production AAB Supabase configuration inspection failed.' }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifact).Hash
  & node (Join-Path $PSScriptRoot 'write-build-provenance.mjs') "--artifact=$artifact" '--platform=android-aab' "--version=$versionName" "--versionCode=$VersionCode" '--environment=production' "--supabase_project_ref=$projectRef" "--build_timestamp_utc=$([DateTimeOffset]::UtcNow.ToString('o'))"
  if ($LASTEXITCODE -ne 0) { throw 'Android Production provenance creation failed.' }
  Write-Output "Android Production AAB created locally (not uploaded): $artifact"
  Write-Output "SHA-256: $hash"
} finally {
  if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  foreach ($name in $envNames) { [Environment]::SetEnvironmentVariable($name,$previousEnv[$name],'Process') }
  if ($createdSigning -and (Test-Path -LiteralPath $signingPath)) { [IO.File]::WriteAllBytes($signingPath,[byte[]]::new((Get-Item $signingPath).Length)); Remove-Item -LiteralPath $signingPath -Force }
  if ($createdOverlay -and (Test-Path -LiteralPath $overlayPath)) { Remove-Item -LiteralPath $overlayPath -Force }
  if (Test-Path -LiteralPath $temporaryRoot) {
    $tempBase = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'AutumnReaderBuildTmp')).TrimEnd('\') + '\'
    $resolvedTemp = [IO.Path]::GetFullPath($temporaryRoot)
    if (!$resolvedTemp.StartsWith($tempBase,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedTemp) -notmatch '^android-production-[a-f0-9]{32}$') {
      throw 'Refusing cleanup outside the isolated Android build temporary directory.'
    }
    Remove-Item -LiteralPath $resolvedTemp -Force -Recurse
  }
  if ($prodSecure) { $prodSecure.Dispose() }; if ($signingSecure) { $signingSecure.Dispose() }
  $publicKey = $null; $plainProd = $null; $plainSigning = $null; $prod = $null; $signing = $null; $prodMeta = $null; $signingText = $null
}
