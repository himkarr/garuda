param(
    [switch]$SkipCompile
)

# Builds the Garuda firmware envs and writes bundles in the format the
# Garuda Studio web app expects:
#     firmware/<env>_esp32-wroom-32u_uart.js
#     window.GARUDA_FIRMWARE["<key>"] = { bootloader, partitionTable, app }
#
# Run from Windows PowerShell (needs uvx + PlatformIO, as used before):
#     .\build_bundles.ps1
#     .\build_bundles.ps1 -SkipCompile     # just re-bundle last build

$ErrorActionPreference = 'Stop'
$root   = $PSScriptRoot
$fwDir  = Join-Path $root 'firmware'
$binRoot = Join-Path $root 'binaries'
$keySuffix = 'esp32-wroom-32u_uart'

$envs = @(
    'garuda-suite',
    'garuda-wifi-analyzer',
    'garuda-gpio-blink',
    'garuda-portal',
    'garuda-eviltwin'
)

New-Item -ItemType Directory -Force -Path $binRoot | Out-Null

if (-not $SkipCompile) {
    # Use the default PlatformIO core (%USERPROFILE%\.platformio)
    foreach ($e in $envs) {
        Write-Host "=== Building $e ===" -ForegroundColor Cyan
        & uvx --offline --from platformio pio run -d $fwDir -e $e
        if ($LASTEXITCODE -ne 0) { throw "Build failed for $e" }
    }
}

foreach ($e in $envs) {
    $buildPath = Join-Path $fwDir ".pio\build\$e"
    $outBinDir = Join-Path $binRoot $e
    New-Item -ItemType Directory -Force -Path $outBinDir | Out-Null

    $boot = Join-Path $buildPath 'bootloader.bin'
    $part = Join-Path $buildPath 'partitions.bin'
    $app  = Join-Path $buildPath 'firmware.bin'

    if (-not (Test-Path $app)) { throw "Missing $app (build $e first)." }

    Copy-Item $boot (Join-Path $outBinDir 'bootloader.bin') -Force
    Copy-Item $part (Join-Path $outBinDir 'partitions.bin') -Force
    Copy-Item $app  (Join-Path $outBinDir 'firmware.bin')   -Force

    $b64Boot = [Convert]::ToBase64String([IO.File]::ReadAllBytes($boot))
    $b64Part = [Convert]::ToBase64String([IO.File]::ReadAllBytes($part))
    $b64App  = [Convert]::ToBase64String([IO.File]::ReadAllBytes($app))

    $key = "${e}_${keySuffix}"
    $nl = [Environment]::NewLine
    $jsContent = 'window.GARUDA_FIRMWARE = window.GARUDA_FIRMWARE || {};' + $nl +
                 'window.GARUDA_FIRMWARE["' + $key + '"] = {' + $nl +
                 '  bootloader: "' + $b64Boot + '",' + $nl +
                 '  partitionTable: "' + $b64Part + '",' + $nl +
                 '  app: "' + $b64App + '"' + $nl +
                 '};' + $nl
    $target = Join-Path $fwDir "$key.js"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText($target, $jsContent, $utf8NoBom)
    Write-Host "[OK] $e -> firmware/$key.js" -ForegroundColor Green
}

# The built-in "Garuda" profile has no prefix, so the app looks for
# firmware/<chip>_<console>.js. Alias the suite build (the Himkar firmware)
# under that key so "Garuda" and "Garuda Suite" are the same image.
$suiteKey = "garuda-suite_$keySuffix"
$aliasKey = $keySuffix   # esp32-wroom-32u_uart
$suiteFile = Join-Path $fwDir "$suiteKey.js"
if (Test-Path $suiteFile) {
    $aliasJs = [IO.File]::ReadAllText($suiteFile).Replace($suiteKey, $aliasKey)
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $fwDir "$aliasKey.js"), $aliasJs, $utf8NoBom)
    Write-Host "[OK] Garuda profile -> firmware/$aliasKey.js" -ForegroundColor Green
}
