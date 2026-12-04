@echo off
rem SPDX-License-Identifier: GPL-2.0-or-later
rem Runs a command with the Visual Studio 2022 x64 tools (compiler, SDK, CMake, Ninja) on PATH.
rem Usage: scripts\msvc-env.cmd cmake --build build
setlocal
set "VSINSTALLER=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer"
if not exist "%VSINSTALLER%\vswhere.exe" goto :no_installer

rem for /f mishandles a quoted program path followed by quoted arguments, so run vswhere from its own
rem folder. The .\ is required when NoDefaultCurrentDirectoryInExePath is set.
set "VSDIR="
pushd "%VSINSTALLER%"
for /f "usebackq delims=" %%i in (`.\vswhere.exe -latest -products * -version "[17,18)" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDIR=%%i"
popd
if not defined VSDIR goto :no_tools

rem vcvars64.bat looks for vswhere.exe too
set "PATH=%VSINSTALLER%;%PATH%"
call "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
set "PATH=%VSDIR%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;%VSDIR%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
%*
exit /b %errorlevel%

:no_installer
echo Visual Studio Installer was not found. Install Visual Studio 2022 Build Tools with C++. 1>&2
exit /b 1

:no_tools
echo Visual Studio 2022 C++ tools were not found. 1>&2
exit /b 1
