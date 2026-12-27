$ErrorActionPreference = 'Stop'

$arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
if ($arch -ne 'X64' -and $arch -ne 'Arm64') { throw 'This release requires 64-bit Windows.' }
if ($arch -eq 'Arm64') { Write-Host 'Installing the x64 build via Windows emulation.' }
$asset = 'bang-viec-windows-x64.zip'
$base = 'https://github.com/ho-doan/bang-viec/releases'
if ($env:BANGVIEC_VERSION) {
    if ($env:BANGVIEC_VERSION -notmatch '^v\d+\.\d+\.\d+([.-][a-zA-Z0-9.-]+)?$') { throw 'Invalid BANGVIEC_VERSION.' }
    $base = "$base/download/$env:BANGVIEC_VERSION"
} else {
    $base = "$base/latest/download"
}
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ([System.Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $scratch | Out-Null
try {
    $archive = Join-Path $scratch $asset
    $checksum = Join-Path $scratch "$asset.sha256"
    $sourceDir = if ($env:BANGVIEC_ASSET_DIR) { $env:BANGVIEC_ASSET_DIR } else { $PSScriptRoot }
    if ((Test-Path (Join-Path $sourceDir $asset)) -and (Test-Path (Join-Path $sourceDir "$asset.sha256"))) {
        Copy-Item (Join-Path $sourceDir $asset) $archive
        Copy-Item (Join-Path $sourceDir "$asset.sha256") $checksum
    } elseif (Get-Command gh -ErrorAction SilentlyContinue) {
        $downloadArgs = @('release', 'download', '--repo', 'ho-doan/bang-viec', '--pattern', $asset, '--pattern', "$asset.sha256", '--dir', $scratch)
        if ($env:BANGVIEC_VERSION) { $downloadArgs += $env:BANGVIEC_VERSION }
        & gh @downloadArgs
        if ($LASTEXITCODE -ne 0) { throw 'Sign in with GitHub CLI or download the two release assets next to the installer.' }
    } else {
        Invoke-WebRequest "$base/$asset" -OutFile $archive
        Invoke-WebRequest "$base/$asset.sha256" -OutFile $checksum
    }
    if ((Get-FileHash -Path $archive -Algorithm SHA256).Hash -ine (Get-Content -Raw $checksum).Trim()) { throw 'Release checksum does not match.' }
    $unpacked = Join-Path $scratch 'extract'
    Expand-Archive -LiteralPath $archive -DestinationPath $unpacked
    $installDir = if ($env:BANGVIEC_INSTALL_DIR) { $env:BANGVIEC_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\BangViec' }
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    Copy-Item -Path (Join-Path $unpacked '*') -Destination $installDir -Recurse -Force
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (($userPath -split ';') -notcontains $installDir) {
        [Environment]::SetEnvironmentVariable('Path', (($userPath, $installDir | Where-Object { $_ }) -join ';'), 'User')
    }
    $env:Path += ";$installDir"
    Write-Host "Installed $installDir. Run bang-viec-cli run from your project."
} finally {
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
