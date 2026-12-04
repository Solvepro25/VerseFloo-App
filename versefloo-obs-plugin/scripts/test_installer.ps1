# SPDX-License-Identifier: GPL-2.0-or-later
# Tests the Windows installer and uninstaller against portable copies of OBS. Run it as administrator
# (the installer needs it). For each folder: remove any test copy of the plugin, install silently, check
# that exactly VerseFloo's files were added in that OBS version's layout and that Windows lists the
# uninstaller, start OBS to check the plugin loads, install again as an upgrade, uninstall, and check that
# the OBS folder is exactly as it was. OBS's settings folder (config) is left out of the comparison,
# because OBS itself writes there.
#
#   powershell -ExecutionPolicy Bypass -File scripts\test_installer.ps1 -Installer <exe> -Log <file> -Folders "<obs folder>;<obs folder>"
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Log,
    [Parameter(Mandatory)][string]$Folders, # separated by ';' (-File passes a list as one string)
    [string]$Python = 'python'
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$key = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\VerseFloo-OBS-Plugin'
$programDir = Join-Path $env:ProgramFiles 'VerseFloo for OBS Studio'
$script:failed = 0

function Say([string]$text) { $text | Out-File -Append -Encoding utf8 -LiteralPath $Log }
function Check([string]$name, [bool]$ok, [string]$detail = '') {
    if (-not $ok) { $script:failed++ }
    Say ('{0}  {1}{2}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $(if ($detail) { ": $detail" } else { '' }))
}
function Snapshot([string]$dir) {
    $map = @{}
    Get-ChildItem -LiteralPath $dir -Recurse -File -Force |
        Where-Object { -not $_.FullName.StartsWith("$dir\config\", [StringComparison]::OrdinalIgnoreCase) } |
        ForEach-Object { $map[$_.FullName.Substring($dir.Length + 1)] = "$($_.Length)|$($_.LastWriteTimeUtc.Ticks)" }
    return $map
}
function Compare-Snapshot($before, $after) {
    [pscustomobject]@{
        Added   = @($after.Keys | Where-Object { -not $before.ContainsKey($_) } | Sort-Object)
        Removed = @($before.Keys | Where-Object { -not $after.ContainsKey($_) } | Sort-Object)
        Changed = @($before.Keys | Where-Object { $after.ContainsKey($_) -and $after[$_] -ne $before[$_] } | Sort-Object)
    }
}
function Run-Installer([string[]]$arguments) {
    $p = Start-Process -FilePath $Installer -ArgumentList $arguments -Wait -PassThru
    return $p.ExitCode
}

Remove-Item -LiteralPath $Log -ErrorAction SilentlyContinue
Say "Installer: $Installer"
Check 'running as administrator' ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Check 'no earlier VerseFloo installation is registered' (-not (Test-Path $key))

foreach ($folder in ($Folders -split ';' | Where-Object { $_ })) {
    $folder = $folder.Trim().TrimEnd('\')
    Say "#### $folder"
    if (-not (Test-Path -LiteralPath "$folder\portable_mode.txt")) { Check 'the folder is a portable OBS' $false $folder; continue }
    # the test copy put there by scripts/smoke_test_obs.py, so the installer starts from a clean OBS
    & $Python -I -c "import sys; sys.path.insert(0, r'$root\scripts'); import smoke_test_obs as s; from pathlib import Path; s.remove(Path(r'$folder'))"
    $version = (Get-Item -LiteralPath "$folder\bin\64bit\obs64.exe").VersionInfo.FileVersion
    $flat = [version]($version -replace '^(\d+\.\d+\.\d+).*', '$1') -ge [version]'33.0.0'
    $expected = if ($flat) {
        @('plugins\versefloo-obs\versefloo-obs.dll', 'plugins\versefloo-obs\data\fonts\OFL.txt',
          'plugins\versefloo-obs\data\fonts\PlusJakartaSans-Regular.ttf', 'plugins\versefloo-obs\data\fonts\PlusJakartaSans-SemiBold.ttf')
    } else {
        @('obs-plugins\64bit\versefloo-obs.dll', 'data\obs-plugins\versefloo-obs\fonts\OFL.txt',
          'data\obs-plugins\versefloo-obs\fonts\PlusJakartaSans-Regular.ttf', 'data\obs-plugins\versefloo-obs\fonts\PlusJakartaSans-SemiBold.ttf')
    }
    Say "OBS $version, expected layout: $(if ($flat) { 'OBS 33 (plugins\versefloo-obs)' } else { 'OBS 32 (obs-plugins\64bit)' })"
    $clean = Snapshot $folder

    $code = Run-Installer @('/S', "/OBS=$folder")
    Check 'the silent install finished without an error' ($code -eq 0) "exit code $code"
    $diff = Compare-Snapshot $clean (Snapshot $folder)
    $added = ($diff.Added -join ', ')
    Check "exactly VerseFloo's files were added, in this OBS version's layout" (($diff.Added -join '|') -eq (($expected | Sort-Object) -join '|')) $added
    Check 'no OBS file was changed or removed' (($diff.Changed.Count + $diff.Removed.Count) -eq 0) (($diff.Changed + $diff.Removed) -join ', ')
    $entry = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
    Check 'Windows lists the uninstaller, with the version and the file it will remove' ($entry -and $entry.DisplayVersion -eq '1.0.0' -and $entry.PluginFile -eq (Join-Path $folder $expected[0]) -and (Test-Path "$programDir\Uninstall.exe")) "$($entry.DisplayName) $($entry.DisplayVersion) $($entry.PluginFile)"

    $out = & $Python -I "$root\scripts\check_installed.py" $folder 2>&1
    $out | ForEach-Object { Say "      $_" }
    Check 'OBS loads the installed plugin and closes cleanly' ($LASTEXITCODE -eq 0)

    $installed = Snapshot $folder
    $code = Run-Installer @('/S', "/OBS=$folder")
    $diff = Compare-Snapshot $installed (Snapshot $folder)
    Check 'installing again (an upgrade) works and adds or removes nothing' ($code -eq 0 -and ($diff.Added.Count + $diff.Removed.Count) -eq 0) "exit code $code; added $($diff.Added -join ', '); removed $($diff.Removed -join ', ')"

    # the NSIS uninstaller copies itself to a temporary folder and returns at once, so wait for its result
    Start-Process -FilePath "$programDir\Uninstall.exe" -ArgumentList '/S' -Wait | Out-Null
    for ($i = 0; $i -lt 60 -and ((Test-Path $key) -or (Test-Path $programDir)); $i++) { Start-Sleep -Milliseconds 500 }
    $diff = Compare-Snapshot $clean (Snapshot $folder)
    Check 'uninstalling leaves the OBS folder exactly as it was' (($diff.Added.Count + $diff.Removed.Count + $diff.Changed.Count) -eq 0) (($diff.Added + $diff.Removed + $diff.Changed) -join ', ')
    Check 'the uninstaller and its Windows entry are gone' (-not (Test-Path $key) -and -not (Test-Path $programDir))
}
Say "done: $script:failed failed"
