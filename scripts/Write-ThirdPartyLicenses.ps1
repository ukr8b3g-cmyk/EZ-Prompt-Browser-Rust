param(
    [Parameter(Mandatory)][string]$OutFile,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$argsForCargo = @('--locked', '--format-version=1', '--filter-platform', 'x86_64-pc-windows-msvc')
if ($Offline) { $argsForCargo += '--offline' }
$metadata = & cargo metadata @argsForCargo
if ($LASTEXITCODE -ne 0) { throw 'Could not enumerate dependency licenses' }
$dependencies = $metadata | ConvertFrom-Json
$resolved = [System.Collections.Generic.HashSet[string]]::new()
foreach ($node in $dependencies.resolve.nodes) { [void]$resolved.Add($node.id) }
$sections = @('Third-party notices for EZ Prompt Browser Rust')
foreach ($dependency in $dependencies.packages | Where-Object { $_.source -and $resolved.Contains($_.id) } | Sort-Object name,version) {
    $sections += "`n--- $($dependency.name) $($dependency.version) ($($dependency.license)) ---"
    $directory = Split-Path -Parent $dependency.manifest_path
    $licenseFiles = @(Get-ChildItem -LiteralPath $directory -File | Where-Object Name -Match '^(LICENSE|LICENCE|COPYING|COPYRIGHT|NOTICE)(\b|[-_])')
    if ($dependency.license_file) {
        $licenseFiles += Get-Item -LiteralPath (Join-Path $directory $dependency.license_file)
    }
    foreach ($license in $licenseFiles | Sort-Object FullName -Unique) {
        $sections += Get-Content -LiteralPath $license.FullName -Raw -Encoding utf8
    }
}
Set-Content -LiteralPath $OutFile -Value $sections -Encoding utf8
