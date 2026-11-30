[CmdletBinding()]
param([switch]$Build)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$productionConfig = Join-Path $projectRoot '.env.production.local'
$expectedProjectRef = 'xzgyvydmoejtshfxjybi'
$stagingProjectRef = 'pcysaqvlrsbfytgrxgrb'
$windowsTauriConfig = Join-Path $projectRoot 'src-tauri\tauri.windows.conf.json'
$tauriConfigPath = Join-Path $projectRoot 'src-tauri\tauri.conf.json'
$sherpaLibDirectory = Join-Path $projectRoot 'src-tauri\target\sherpa-onnx-prebuilt\windows-link\lib'
$requiredSherpaFiles = @('sherpa-onnx-c-api.lib', 'onnxruntime.lib', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll')

if (!(Test-Path -LiteralPath $productionConfig -PathType Leaf)) {
  if (!$Build) {
    Write-Output '.env.production.local is not configured.'
    Write-Output 'No build was started. Create the local config with the Production project ref and public publishable key.'
    exit 0
  }
  throw 'Missing .env.production.local. Add only the Production project ref and Supabase publishable key; no private Paddle/API key belongs in this file.'
}

$config = @{}
foreach ($line in Get-Content -LiteralPath $productionConfig) {
  $parts = $line -split ':', 2
  if ($parts.Count -eq 2) { $config[$parts[0].Trim().ToLowerInvariant()] = $parts[1].Trim() }
}
$configuredRef = [string]$config['supabase project ref']
$publishableKey = [string]$config['publishable key']
if ($configuredRef -ne $expectedProjectRef -or !$publishableKey -or !$publishableKey.StartsWith('sb_publishable_') -or $publishableKey -match '^(replace|your[_ -])') {
  throw 'Production build config must identify the expected Supabase Production ref and include its public publishable key.'
}
if ($config.Keys | Where-Object { $_ -match '(api.?key|service.?role|secret|webhook|reconcile)' }) {
  throw 'The Production frontend config contains a private credential field; remove it before building.'
}
if (!(Test-Path -LiteralPath $windowsTauriConfig -PathType Leaf) -or
    !(Test-Path -LiteralPath $tauriConfigPath -PathType Leaf)) {
  throw 'Required Tauri Production configuration is missing.'
}
$baseTauriConfig = Get-Content -LiteralPath $tauriConfigPath -Raw | ConvertFrom-Json
if ($baseTauriConfig.identifier -ne 'app.autumnreader.reader') {
  throw 'Base Tauri configuration does not use the Production application identifier.'
}
foreach ($name in $requiredSherpaFiles) {
  if (!(Test-Path -LiteralPath (Join-Path $sherpaLibDirectory $name) -PathType Leaf)) {
    throw "Missing required Windows native build asset: $name"
  }
}

$vswhere = 'C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere -PathType Leaf)) {
  throw 'Visual Studio Installer vswhere.exe was not found.'
}
$vsInstall = (& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1)
if (!$vsInstall) { throw 'Visual Studio Build Tools with the x64 C++ component is not installed.' }
$vsDevCmd = Join-Path $vsInstall 'Common7\Tools\VsDevCmd.bat'
if (!(Test-Path -LiteralPath $vsDevCmd -PathType Leaf)) { throw 'Visual Studio VsDevCmd.bat was not found.' }

if (!$Build) {
  Write-Output 'Production portable builder preflight passed. No build was started.'
  Write-Output "Visual Studio Build Tools: $vsInstall"
  Write-Output "Supabase target: $expectedProjectRef"
  Write-Output 'Next invocation to build: add -Build after the Production backend and release checks are approved.'
  exit 0
}

$envLines = & $env:ComSpec /d /c ('call "{0}" -arch=amd64 -host_arch=amd64 >nul && set' -f $vsDevCmd)
if ($LASTEXITCODE -ne 0) { throw 'Could not load the Visual Studio x64 build environment.' }
foreach ($entry in $envLines) {
  $separator = $entry.IndexOf('=')
  if ($separator -gt 0) {
    $name = $entry.Substring(0, $separator)
    $value = $entry.Substring($separator + 1)
    Set-Item -Path ("Env:{0}" -f $name) -Value $value
  }
}
if (!(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
  throw 'Visual Studio environment loaded without an x64 cl.exe compiler.'
}

$timestamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$outputDirectory = Join-Path $projectRoot "local-builds\AutumnReader-$($baseTauriConfig.version)-Windows-Production-Portable-$timestamp"
$archivePath = "$outputDirectory.zip"
if ((Test-Path -LiteralPath $outputDirectory) -or (Test-Path -LiteralPath $archivePath)) {
  throw 'The timestamped Production output already exists; refusing to overwrite it.'
}

$previousEnv = @{}
foreach ($key in @('VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY','VITE_APP_ENV','VITE_SUPABASE_PROJECT_REF','SHERPA_ONNX_LIB_DIR')) {
  $previousEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
try {
  $env:VITE_SUPABASE_URL = "https://$expectedProjectRef.supabase.co"
  $env:VITE_SUPABASE_PUBLISHABLE_KEY = $publishableKey
  $env:VITE_APP_ENV = 'production'
  $env:VITE_SUPABASE_PROJECT_REF = $expectedProjectRef
  $env:SHERPA_ONNX_LIB_DIR = $sherpaLibDirectory
  Remove-Item Env:VITE_SUPABASE_ANON_KEY -ErrorAction SilentlyContinue

  Push-Location $projectRoot
  try {
    & npm run tauri -- build --no-bundle --ci --target x86_64-pc-windows-msvc --config $windowsTauriConfig
    if ($LASTEXITCODE -ne 0) { throw 'Tauri Windows Production build failed.' }
  } finally { Pop-Location }

  $executable = Join-Path $projectRoot 'src-tauri\target\x86_64-pc-windows-msvc\release\autumn-reader.exe'
  if (!(Test-Path -LiteralPath $executable -PathType Leaf)) {
    $executable = Join-Path $projectRoot 'src-tauri\target\release\autumn-reader.exe'
  }
  if (!(Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'The compiled Production executable was not found.' }

  # Tauri bundles the frontend into compressed Rust resources, so checking
  # raw strings in the PE executable is not a reliable way to prove its URL or
  # API key. Verify PE identity/version here and verify the exact frontend
  # configuration in Vite's uncompressed build assets below.
  $exeInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($executable)
  if ($exeInfo.ProductName -ne 'Autumn Reader' -or $exeInfo.ProductVersion -ne $baseTauriConfig.version) {
    throw 'The executable product identity/version does not match the Production Tauri config.'
  }
  $exeText = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($executable))
  if ($exeText.Contains($stagingProjectRef) -or $exeText.Contains('pdl_live_apikey_') -or $exeText.Contains('PADDLE_API_KEY')) {
    throw 'The executable contains a Staging ref or a private Paddle API key marker.'
  }

  $distDirectory = Join-Path $projectRoot 'dist'
  $assetText = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes((Get-ChildItem -LiteralPath $distDirectory -File -Recurse | Select-Object -First 1 -ExpandProperty FullName)))
  foreach ($asset in Get-ChildItem -LiteralPath $distDirectory -File -Recurse | Select-Object -Skip 1) {
    $assetText += [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($asset.FullName))
  }
  if (!$assetText.Contains("https://$expectedProjectRef.supabase.co") -or !$assetText.Contains($publishableKey) -or $assetText.Contains($stagingProjectRef)) {
    throw 'Frontend assets do not contain only the expected Production Supabase project.'
  }
  if ($assetText.Contains('pdl_live_apikey_') -or $assetText.Contains('PADDLE_API_KEY')) {
    throw 'Frontend assets contain a private Paddle API key marker.'
  }

  New-Item -ItemType Directory -Path $outputDirectory | Out-Null
  Copy-Item -LiteralPath $executable -Destination (Join-Path $outputDirectory 'Autumn Reader.exe')
  Get-ChildItem -LiteralPath $sherpaLibDirectory -Filter '*.dll' -File | Copy-Item -Destination $outputDirectory
  Set-Content -LiteralPath (Join-Path $outputDirectory 'README.txt') -Encoding utf8 -Value @(
    "Autumn Reader $($baseTauriConfig.version) - Windows Production portable."
    "Supabase project ref: $expectedProjectRef"
    'Extract all files together and run Autumn Reader.exe.'
  )
  Compress-Archive -Path (Join-Path $outputDirectory '*') -DestinationPath $archivePath
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash
  & node (Join-Path $PSScriptRoot 'write-build-provenance.mjs') "--artifact=$archivePath" '--platform=windows-portable' "--version=$($baseTauriConfig.version)" '--environment=production' "--supabase_project_ref=$expectedProjectRef" "--build_timestamp_utc=$([DateTimeOffset]::UtcNow.ToString('o'))"
  if ($LASTEXITCODE -ne 0) { throw 'Could not write Windows Production build provenance.' }
  Write-Output "Windows Production portable created: $archivePath"
  Write-Output "SHA-256: $hash"
  Write-Output 'No Paddle API key is included in the frontend or executable.'
} finally {
  foreach ($key in $previousEnv.Keys) {
    if ($null -eq $previousEnv[$key]) { Remove-Item ("Env:{0}" -f $key) -ErrorAction SilentlyContinue }
    else { Set-Item -Path ("Env:{0}" -f $key) -Value $previousEnv[$key] }
  }
  $publishableKey = $null
  [GC]::Collect()
}
