@echo off
rem SPDX-License-Identifier: GPL-2.0-or-later
rem Builds the core and runs its unit tests.
rem Usage: scripts\test-windows.cmd         normal build, in build\
rem        scripts\test-windows.cmd asan    with AddressSanitizer, in build-asan\
setlocal
cd /d "%~dp0.."
set "DIR=build"
set "SANITIZER="
if /i "%~1"=="asan" (
  set "DIR=build-asan"
  set "SANITIZER=address"
)
rem the dock tests use the Qt that build-windows.cmd downloads
set "UI=OFF"
set "QT="
for /d %%d in (.deps\obs-deps-qt6-*-x64) do (
  set "UI=ON"
  set "QT=%%~fd"
)
if "%UI%"=="OFF" echo Skipping the dock tests: run scripts\build-windows.cmd first to get Qt.
call "%~dp0msvc-env.cmd" cmake -S . -B %DIR% -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DVERSEFLOO_SANITIZER=%SANITIZER% -DVERSEFLOO_BUILD_UI=%UI% "-DCMAKE_PREFIX_PATH=%QT%"
if errorlevel 1 exit /b 1
call "%~dp0msvc-env.cmd" cmake --build %DIR% --parallel 2
if errorlevel 1 exit /b 1
call "%~dp0msvc-env.cmd" ctest --test-dir %DIR% --output-on-failure --no-tests=error
exit /b %errorlevel%
