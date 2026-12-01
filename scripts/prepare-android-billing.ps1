$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $repo 'src-tauri/gen/android'
$sourceRoot = Join-Path $repo 'src-tauri/android'
$basePackage = 'app.autumnreader.reader'
$basePackageDir = Join-Path $android ('app/src/main/java/' + $basePackage.Replace('.', '/'))
$gradle = Join-Path $android 'app/build.gradle.kts'
$manifest = Join-Path $android 'app/src/main/AndroidManifest.xml'
$properties = Join-Path $android 'app/tauri.properties'
$androidConfig = Get-Content -LiteralPath (Join-Path $repo 'src-tauri/tauri.android.conf.json') -Raw | ConvertFrom-Json
$versionCode = [int]$androidConfig.bundle.android.versionCode

if (!(Test-Path -LiteralPath $android)) { throw 'Generated Android project is missing. Run `npm run tauri android init` first.' }
$activityPackage = [regex]::Match((Get-Content -LiteralPath $gradle -Raw), '(?m)^\s*applicationId\s*=\s*"([A-Za-z0-9_.]+)"').Groups[1].Value
if (!$activityPackage) { throw 'Could not determine generated Android applicationId.' }
$activityPackageDir = Join-Path $android ('app/src/main/java/' + $activityPackage.Replace('.', '/'))
New-Item -ItemType Directory -Force -Path $basePackageDir,$activityPackageDir | Out-Null
foreach ($sourceName in @('GooglePlayBillingPlugin.kt','LocalLibraryPlugin.kt','NativeLibrary.kt')) {
  $source = Join-Path $sourceRoot $sourceName
  if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Required Android plugin source is missing: $sourceName" }
  Copy-Item -LiteralPath $source -Destination (Join-Path $basePackageDir $sourceName) -Force
}
$activitySource = Join-Path $sourceRoot 'MainActivity.kt'
if (!(Test-Path -LiteralPath $activitySource -PathType Leaf)) { throw 'Android MainActivity source is missing.' }
$activityText = Get-Content -LiteralPath $activitySource -Raw
$activityText = [regex]::Replace($activityText, '(?m)^package\s+[A-Za-z0-9_.]+', "package $activityPackage", 1)
Set-Content -LiteralPath (Join-Path $activityPackageDir 'MainActivity.kt') -Value $activityText -NoNewline

$gradleText = Get-Content -LiteralPath $gradle -Raw
if ($gradleText -notmatch 'com\.android\.billingclient:billing:') {
  $gradleText = $gradleText -replace '(?m)^dependencies\s*\{', "dependencies {`r`n    implementation(`"com.android.billingclient:billing:9.1.0`")"
}
$signingVars = @'
val uploadSigningProperties = Properties().apply {
    val path = System.getenv("AUTUMN_UPLOAD_SIGNING_PROPERTIES")
    if (path != null) file(path).inputStream().use { load(it) }
}
val uploadKeystorePath = uploadSigningProperties.getProperty("keystore")
val uploadStorePassword = uploadSigningProperties.getProperty("storePassword")
val uploadKeyAlias = uploadSigningProperties.getProperty("keyAlias")
val uploadKeyPassword = uploadSigningProperties.getProperty("keyPassword")

'@
if ($gradleText -match '(?m)^val uploadKeystorePath\s*=\s*System\.getenv\("AUTUMN_UPLOAD_KEYSTORE"\)') {
  $legacyVars = '(?m)^val uploadKeystorePath\s*=\s*System\.getenv\("AUTUMN_UPLOAD_KEYSTORE"\)\r?\nval uploadStorePassword\s*=\s*System\.getenv\("AUTUMN_UPLOAD_STORE_PASSWORD"\)\r?\nval uploadKeyAlias\s*=\s*System\.getenv\("AUTUMN_UPLOAD_KEY_ALIAS"\)\r?\nval uploadKeyPassword\s*=\s*System\.getenv\("AUTUMN_UPLOAD_KEY_PASSWORD"\)\r?\n?'
  $gradleText = [regex]::Replace($gradleText, $legacyVars, $signingVars, 1)
}
if ($gradleText -notmatch '(?m)^val uploadKeystorePath\s*=') {
  $gradleText = $gradleText -replace '(?m)^android\s*\{', ($signingVars + 'android {')
}
if ($gradleText -notmatch '(?m)^\s*signingConfigs\s*\{') {
  $signingConfig = @'
    signingConfigs {
        if (uploadKeystorePath != null && uploadStorePassword != null && uploadKeyAlias != null && uploadKeyPassword != null) {
            create("upload") {
                storeFile = file(uploadKeystorePath)
                storePassword = uploadStorePassword
                keyAlias = uploadKeyAlias
                keyPassword = uploadKeyPassword
            }
        }
    }
'@
  $buildTypesMarker = '    buildTypes {'
  $buildTypesIndex = $gradleText.IndexOf($buildTypesMarker, [StringComparison]::Ordinal)
  if ($buildTypesIndex -lt 0) { throw 'Could not locate Android buildTypes block to attach upload signing.' }
  $gradleText = $gradleText.Insert($buildTypesIndex, $signingConfig + "`r`n")
}
if ($gradleText -notmatch 'signingConfigs\.findByName\("upload"\)') {
  $gradleText = $gradleText -replace '(?m)(getByName\("release"\)\s*\{)', ('$1' + "`r`n            signingConfigs.findByName(`"upload`")?.let { signingConfig = it }")
}
Set-Content -LiteralPath $gradle -Value $gradleText -NoNewline

[xml]$manifestXml = Get-Content -LiteralPath $manifest -Raw
$ns = 'http://schemas.android.com/apk/res/android'
$hasPermission = $false
foreach ($node in $manifestXml.manifest.'uses-permission') {
  if ($node.GetAttribute('name', $ns) -eq 'com.android.vending.BILLING') { $hasPermission = $true }
}
if (!$hasPermission) {
  $permission = $manifestXml.CreateElement('uses-permission')
  $permission.SetAttribute('name', $ns, 'com.android.vending.BILLING')
  [void]$manifestXml.DocumentElement.InsertBefore($permission, $manifestXml.DocumentElement.FirstChild)
  $manifestXml.Save($manifest)
}
if (Test-Path -LiteralPath $properties) {
  $propertiesText = Get-Content -LiteralPath $properties -Raw
  $propertiesText = [regex]::Replace($propertiesText, '(?m)^tauri\.android\.versionCode=\d+', "tauri.android.versionCode=$versionCode")
  Set-Content -LiteralPath $properties -Value $propertiesText -NoNewline
}
Write-Output 'Google Play, local library, native TTS, and MainActivity Kotlin sources, signing configuration, Billing dependency, and manifest permission prepared.'
