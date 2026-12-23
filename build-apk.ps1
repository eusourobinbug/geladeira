# Gera o APK de debug do OS Geladeira.
# Uso (no PowerShell, dentro da pasta do projeto):  powershell -ExecutionPolicy Bypass -File .\build-apk.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Java do Android Studio (roda o Gradle; o JDK 21 dos plugins é baixado sozinho na 1a vez)
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr' }
# Pasta temporária curta evita o erro "Unable to establish loopback connection" do Java no Windows
New-Item -ItemType Directory -Force C:\gtmp | Out-Null
$env:JAVA_TOOL_OPTIONS = '-Djdk.net.unixdomain.tmpdir=C:\gtmp'

if (-not (Test-Path node_modules)) { npm install }
npm run build:web
npx cap sync android

Push-Location android
& .\gradlew.bat assembleDebug --console=plain
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "Build falhou (código $code)" }

$apk = 'android\app\build\outputs\apk\debug\app-debug.apk'
Copy-Item $apk '..\OS-Geladeira-debug.apk' -Force
Write-Host "APK gerado: $(Resolve-Path '..\OS-Geladeira-debug.apk')"
