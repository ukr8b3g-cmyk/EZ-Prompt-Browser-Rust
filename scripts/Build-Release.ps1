param(
    [Parameter(Mandatory)][string]$NsisCompiler,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$versionLine = Select-String -LiteralPath (Join-Path $project 'Cargo.toml') -Pattern '^version = "([^"]+)"'
$version = $versionLine.Matches[0].Groups[1].Value
$nsis = (Resolve-Path -LiteralPath $NsisCompiler).Path
$dist = Join-Path $project 'dist'
$payload = Join-Path $dist ("payload-" + [Guid]::NewGuid().ToString('N'))

Push-Location $project
try {
    $cargoArgs = @('--locked')
    if ($Offline) { $cargoArgs += '--offline' }
    & cargo build --release @cargoArgs
    if ($LASTEXITCODE -ne 0) { throw 'Rust build failed' }

    New-Item -ItemType Directory -Path $payload | Out-Null
    Copy-Item -LiteralPath 'assets' -Destination $payload -Recurse
    Copy-Item -LiteralPath 'target/release/ez-prompt-browser-rust.exe' -Destination (Join-Path $payload 'EZ Prompt Browser Rust.exe')
    Copy-Item -LiteralPath 'LICENSE' -Destination $payload

    $framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
    $csc = Join-Path $framework 'csc.exe'
    $uiaClient = Join-Path $framework 'WPF/UIAutomationClient.dll'
    $uiaTypes = Join-Path $framework 'WPF/UIAutomationTypes.dll'
    $helperDir = Join-Path $payload 'assets'
    $explorerBridge = Join-Path $helperDir 'ExplorerBridge.exe'
    $fileActions = Join-Path $helperDir 'FileActions.exe'
    & $csc /nologo /optimize+ /platform:x64 "/out:$explorerBridge" "/reference:$uiaClient" "/reference:$uiaTypes" (Join-Path $project 'windows\ExplorerBridge.cs')
    if ($LASTEXITCODE -ne 0) { throw 'ExplorerBridge build failed' }
    & $csc /nologo /optimize+ /platform:x64 "/out:$fileActions" /reference:System.Windows.Forms.dll (Join-Path $project 'windows\WindowsFiles.cs')
    if ($LASTEXITCODE -ne 0) { throw 'FileActions build failed' }

    & (Join-Path $PSScriptRoot 'Write-ThirdPartyLicenses.ps1') -OutFile (Join-Path $payload 'THIRD-PARTY-LICENSES.txt') -Offline:$Offline
    $removeScript = Join-Path $dist "uninstall-$version.nsh"
    $uninstallCommands = @(
        Get-ChildItem -LiteralPath $payload -Recurse -File | ForEach-Object {
            '  Delete "$INSTDIR\' + $_.FullName.Substring($payload.Length + 1) + '"'
        }
        Get-ChildItem -LiteralPath $payload -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
            '  RMDir "$INSTDIR\' + $_.FullName.Substring($payload.Length + 1) + '"'
        }
    )
    Set-Content -LiteralPath $removeScript -Value $uninstallCommands -Encoding ascii

    $prefix = "EZ-Prompt-Browser-Rust-$version-Windows-x64"
    $installer = Join-Path $dist "$prefix-Setup.exe"
    $zip = Join-Path $dist "$prefix.zip"
    & $nsis /V2 "/DVERSION=$version" "/DPAYLOAD=$payload" "/DARTIFACT=$installer" "/DUNINSTALL_FILES=$removeScript" 'windows/setup.nsi'
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $installer)) { throw 'Installer build failed' }
    $entries = @(Get-ChildItem -LiteralPath $payload | Select-Object -ExpandProperty FullName)
    Compress-Archive -LiteralPath $entries -DestinationPath $zip -Force
    $hashes = foreach ($file in @($installer,$zip)) {
        (Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant() + '  ' + (Split-Path -Leaf $file)
    }
    Set-Content -LiteralPath (Join-Path $dist 'SHA256SUMS.txt') -Value $hashes -Encoding ascii
    Get-Item -LiteralPath $installer,$zip | Select-Object Name, Length
} finally {
    Pop-Location
}
