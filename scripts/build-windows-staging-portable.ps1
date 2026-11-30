$ErrorActionPreference = 'Stop'
$buildStartedUtc = [DateTimeOffset]::UtcNow.ToString('o')
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$configPath = Join-Path $projectRoot '.env.staging.local'
$expectedProjectRef = 'pcysaqvlrsbfytgrxgrb'
$productionProjectRef = 'xzgyvydmoejtshfxjybi'
$outputDirectory = Join-Path $projectRoot 'local-builds\AutumnReader-0.5.0-Windows-Staging-Portable'
$archivePath = Join-Path $projectRoot 'local-builds\AutumnReader-0.5.0-Windows-Staging-Portable.zip'
$stagingTauriConfig = Join-Path $projectRoot 'src-tauri\tauri.staging.conf.json'
$sherpaLibDirectory = Join-Path $projectRoot 'src-tauri\target\sherpa-onnx-prebuilt\windows-link\lib'
$config = @{}

if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    throw 'Falta .env.staging.local; no se compilara con un endpoint desconocido.'
}
foreach ($line in Get-Content -LiteralPath $configPath) {
    $parts = $line -split ':', 2
    if ($parts.Count -eq 2) { $config[$parts[0].Trim()] = $parts[1].Trim() }
}
if ($config['Supabase Project Ref'] -ne $expectedProjectRef -or -not $config['publishable key'] -or -not $config['publishable key'].StartsWith('sb_publishable_')) {
    throw 'La configuracion local no identifica el proyecto Supabase Staging esperado.'
}
if (-not (Test-Path -LiteralPath $stagingTauriConfig -PathType Leaf)) {
    throw 'Falta la configuracion Tauri aislada para Staging.'
}
$tauriConfig = Get-Content -LiteralPath $stagingTauriConfig -Raw | ConvertFrom-Json
if ($tauriConfig.identifier -ne 'app.autumnreader.reader.staging') {
    throw 'La configuracion Tauri no usa el identificador aislado de Staging.'
}
$requiredSherpaFiles = @('sherpa-onnx-c-api.lib','onnxruntime.lib','sherpa-onnx-c-api.dll','onnxruntime.dll')
foreach ($name in $requiredSherpaFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $sherpaLibDirectory $name) -PathType Leaf)) {
        throw "Falta la biblioteca nativa Windows necesaria para el portable: $name"
    }
}

$previousUrl = $env:VITE_SUPABASE_URL
$previousKey = $env:VITE_SUPABASE_PUBLISHABLE_KEY
$previousAnon = $env:VITE_SUPABASE_ANON_KEY
$previousAppEnv = $env:VITE_APP_ENV
$previousProjectRef = $env:VITE_SUPABASE_PROJECT_REF
$previousSherpaLibDirectory = $env:SHERPA_ONNX_LIB_DIR
$env:VITE_SUPABASE_URL = "https://$expectedProjectRef.supabase.co"
$env:VITE_SUPABASE_PUBLISHABLE_KEY = $config['publishable key']
$env:VITE_APP_ENV = 'staging'
$env:VITE_SUPABASE_PROJECT_REF = $expectedProjectRef
$env:SHERPA_ONNX_LIB_DIR = $sherpaLibDirectory
Remove-Item Env:VITE_SUPABASE_ANON_KEY -ErrorAction SilentlyContinue

try {
    Push-Location $projectRoot
    try {
        & npm run tauri -- build --no-bundle --ci --config $stagingTauriConfig
        if ($LASTEXITCODE -ne 0) { throw 'La compilacion portable de Windows fallo.' }
    }
    finally { Pop-Location }

    $builtExecutable = Join-Path $projectRoot 'src-tauri\target\release\autumn-reader.exe'
    if (-not (Test-Path -LiteralPath $builtExecutable -PathType Leaf)) {
        throw "No se encontro el ejecutable compilado: $builtExecutable"
    }
    $exeBytes = [System.IO.File]::ReadAllBytes($builtExecutable)
    $exeText = [System.Text.Encoding]::ASCII.GetString($exeBytes)
    $stagingUrl = "https://$expectedProjectRef.supabase.co"
    if (-not $exeText.Contains('app.autumnreader.reader.staging')) { throw 'El ejecutable no contiene el identificador Tauri aislado de Staging.' }
    if ($exeText.Contains($productionProjectRef)) { throw 'El ejecutable contiene una referencia a Supabase Produccion.' }

    $distFiles = Get-ChildItem -LiteralPath (Join-Path $projectRoot 'dist') -File -Recurse
    $distText = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($distFiles[0].FullName))
    foreach ($file in $distFiles | Select-Object -Skip 1) {
        $distText += [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($file.FullName))
    }
    if (-not $distText.Contains($stagingUrl)) { throw 'Los assets frontend no contienen el endpoint Supabase Staging esperado.' }
    if ($distText.Contains($productionProjectRef)) { throw 'Los assets frontend contienen una referencia a Supabase Produccion.' }
    if ((Get-Item -LiteralPath $builtExecutable).LastWriteTime -lt (Get-Item -LiteralPath (Join-Path $projectRoot 'dist')).LastWriteTime) {
        throw 'El ejecutable no es posterior a la compilacion de los assets Staging.'
    }
    & node (Join-Path $PSScriptRoot 'verify-windows-staging-portable.mjs') $builtExecutable
    if ($LASTEXITCODE -ne 0) { throw 'El ejecutable no contiene exclusivamente los assets de Staging.' }

    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    Copy-Item -LiteralPath $builtExecutable -Destination (Join-Path $outputDirectory 'Autumn Reader.exe') -Force
    $runtimeDlls = Get-ChildItem -LiteralPath $sherpaLibDirectory -Filter '*.dll' -File
    if (-not ($runtimeDlls | Where-Object Name -eq 'sherpa-onnx-c-api.dll') -or
        -not ($runtimeDlls | Where-Object Name -eq 'onnxruntime.dll')) {
        throw 'El paquete portable no incluye las DLL de TTS requeridas.'
    }
    foreach ($dll in $runtimeDlls) { Copy-Item -LiteralPath $dll.FullName -Destination $outputDirectory -Force }
    Set-Content -LiteralPath (Join-Path $outputDirectory 'README.txt') -Encoding utf8 -Value @(
        'Autumn Reader 0.5.0 - Windows portable for Supabase Staging.'
        "Supabase project ref: $expectedProjectRef"
        'Windows profile: app.autumnreader.reader.staging (separate from Production).'
        'Supabase Auth storage is scoped to this Staging project.'
        'Extract all files together and run Autumn Reader.exe.'
    )
    Set-Content -LiteralPath (Join-Path $outputDirectory 'build-info.txt') -Encoding utf8 -Value @(
        'Frontend assets were compiled with the Staging Supabase endpoint.'
        "Endpoint: $stagingUrl"
        'Tauri identifier: app.autumnreader.reader.staging'
        "Frontend assets modified: $((Get-Item -LiteralPath (Join-Path $projectRoot 'dist')).LastWriteTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))"
    )
    Compress-Archive -Path (Join-Path $outputDirectory '*') -DestinationPath $archivePath -Force
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash
    $tauriBaseConfig = Get-Content -LiteralPath (Join-Path $projectRoot 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
    $provenanceScript = Join-Path $PSScriptRoot 'write-build-provenance.mjs'
    & node $provenanceScript "--artifact=$archivePath" '--platform=windows-portable' "--version=$($tauriBaseConfig.version)" '--environment=staging' "--supabase_project_ref=$expectedProjectRef" "--build_timestamp_utc=$buildStartedUtc" '--overwrite=true'
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo registrar la procedencia del portable Windows.' }
    Write-Output "Portable Windows Staging listo: $archivePath"
    Write-Output "version=0.5.0; supabase_ref=$expectedProjectRef; production_endpoint=absent"
    Write-Output "sha256=$hash"
    Write-Output "provenance=$archivePath.provenance.json"
}
finally {
    if ($null -eq $previousUrl) { Remove-Item Env:VITE_SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:VITE_SUPABASE_URL = $previousUrl }
    if ($null -eq $previousKey) { Remove-Item Env:VITE_SUPABASE_PUBLISHABLE_KEY -ErrorAction SilentlyContinue } else { $env:VITE_SUPABASE_PUBLISHABLE_KEY = $previousKey }
    if ($null -eq $previousAnon) { Remove-Item Env:VITE_SUPABASE_ANON_KEY -ErrorAction SilentlyContinue } else { $env:VITE_SUPABASE_ANON_KEY = $previousAnon }
    if ($null -eq $previousAppEnv) { Remove-Item Env:VITE_APP_ENV -ErrorAction SilentlyContinue } else { $env:VITE_APP_ENV = $previousAppEnv }
    if ($null -eq $previousProjectRef) { Remove-Item Env:VITE_SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue } else { $env:VITE_SUPABASE_PROJECT_REF = $previousProjectRef }
    if ($null -eq $previousSherpaLibDirectory) { Remove-Item Env:SHERPA_ONNX_LIB_DIR -ErrorAction SilentlyContinue } else { $env:SHERPA_ONNX_LIB_DIR = $previousSherpaLibDirectory }
}
