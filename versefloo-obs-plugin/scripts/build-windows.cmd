@echo off
rem SPDX-License-Identifier: GPL-2.0-or-later
rem Builds the plugin for Windows x64, in build_x64\. The first run also downloads the files pinned in
rem buildspec.json (checking their checksums) and builds libobs, so it takes much longer.
rem Usage: scripts\build-windows.cmd [RelWithDebInfo or Release]
setlocal
cd /d "%~dp0.."
set "CONFIG=%~1"
if not defined CONFIG set "CONFIG=RelWithDebInfo"
call "%~dp0msvc-env.cmd" cmake --preset windows-x64 -DVERSEFLOO_BUILD_TESTS=OFF
if errorlevel 1 exit /b 1
call "%~dp0msvc-env.cmd" cmake --build build_x64 --config %CONFIG% --parallel 2
if errorlevel 1 exit /b 1
echo Built build_x64\%CONFIG%\versefloo-obs.dll
