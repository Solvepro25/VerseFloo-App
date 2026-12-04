@echo off
rem SPDX-License-Identifier: GPL-2.0-or-later
rem Builds the Windows x64 release files in release\<version>\: the installer, a zip for manual
rem installs, and SHA256SUMS.txt. Signs the DLL and installer only when a certificate is given:
rem   VERSEFLOO_SIGN_PFX=<file.pfx>  VERSEFLOO_SIGN_PASSWORD=<password>
rem Usage: scripts\package-windows.cmd [Release or RelWithDebInfo]
setlocal
cd /d "%~dp0.."
set "CONFIG=%~1"
if not defined CONFIG set "CONFIG=Release"
call "%~dp0build-windows.cmd" %CONFIG%
if errorlevel 1 exit /b 1
for /f "usebackq delims=" %%v in (`python -I -c "import json;print(json.load(open('buildspec.json'))['version'])"`) do set "VERSION=%%v"
if not defined VERSION exit /b 1
set "OUT=%CD%\release\%VERSION%"
set "STAGE=%CD%\release\stage"
set "BASE=VerseFloo-OBS-Plugin-v%VERSION%-Windows-x64"
if exist "%STAGE%" rmdir /s /q "%STAGE%"
if exist "%OUT%" rmdir /s /q "%OUT%"
mkdir "%OUT%"
call "%~dp0msvc-env.cmd" cmake --install build_x64 --config %CONFIG% --prefix "%STAGE%"
if errorlevel 1 exit /b 1
rem debugging symbols are published separately, never installed
if exist "%STAGE%\versefloo-obs\bin\64bit\versefloo-obs.pdb" move /y "%STAGE%\versefloo-obs\bin\64bit\versefloo-obs.pdb" "%CD%\release\%BASE%.pdb" >nul

if defined VERSEFLOO_SIGN_PFX (
  call "%~dp0msvc-env.cmd" signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f "%VERSEFLOO_SIGN_PFX%" /p "%VERSEFLOO_SIGN_PASSWORD%" "%STAGE%\versefloo-obs\bin\64bit\versefloo-obs.dll"
  if errorlevel 1 exit /b 1
) else (
  echo No code-signing certificate: the DLL and installer are NOT signed.
)

set "MAKENSIS=makensis"
where makensis >nul 2>nul || set "MAKENSIS=%CD%\.deps\tools\nsis-3.10\makensis.exe"
"%MAKENSIS%" -V2 -WX /DVERSION=%VERSION% "/DSOURCE=%STAGE%" "/DOUTFILE=%OUT%\%BASE%.exe" installers\windows\versefloo-obs.nsi
if errorlevel 1 exit /b 1
if defined VERSEFLOO_SIGN_PFX (
  call "%~dp0msvc-env.cmd" signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f "%VERSEFLOO_SIGN_PFX%" /p "%VERSEFLOO_SIGN_PASSWORD%" "%OUT%\%BASE%.exe"
  if errorlevel 1 exit /b 1
)

powershell -NoProfile -Command "Compress-Archive -Path '%STAGE%\versefloo-obs' -DestinationPath '%OUT%\%BASE%.zip' -Force"
if errorlevel 1 exit /b 1
python -I scripts\checksums.py "%OUT%"
if errorlevel 1 exit /b 1
echo Release files are in %OUT%
