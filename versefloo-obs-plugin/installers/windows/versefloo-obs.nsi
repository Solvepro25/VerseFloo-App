; SPDX-License-Identifier: GPL-2.0-or-later
; Windows x64 installer for VerseFloo for OBS Studio (NSIS 3).
;
;   makensis /DVERSION=1.0.0 /DSOURCE=<folder> [/DOUTFILE=<file.exe>] versefloo-obs.nsi
;
; SOURCE is the folder `cmake --install build_x64 --prefix <folder>` makes: it holds
; versefloo-obs\bin\64bit\versefloo-obs.dll and versefloo-obs\data. scripts\package-windows.cmd does
; all of this.
;
; What it does (see docs/OBS_INSTALLATION.md and docs/OBS_COMPATIBILITY.md):
; - finds OBS Studio from the registry, or lets the user pick its folder (custom and portable copies);
; - refuses OBS older than 32.0.0, and asks the user to close OBS first;
; - installed OBS: writes only to %ProgramData%\obs-studio\plugins\versefloo-obs, using the layout of the
;   OBS version found (32: bin\64bit; 33 and later: flat), and removes our own file from the other one;
; - portable OBS: writes only our own files inside that folder;
; - never writes to C:\Program Files\obs-studio and never removes files it did not install;
; - upgrades in place and never touches the saved sign-in, so the user stays connected;
; - the uninstaller removes our files and this Windows account's saved VerseFloo sign-in.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"

!ifndef VERSION
  !error "Pass /DVERSION=x.y.z"
!endif
!ifndef SOURCE
  !error "Pass /DSOURCE=<folder made by cmake --install>"
!endif
!ifndef OUTFILE
  !define OUTFILE "VerseFloo-OBS-Plugin-v${VERSION}-Windows-x64.exe"
!endif

!define NAME "VerseFloo for OBS Studio"
!define PLUGIN "versefloo-obs"
!define MIN_OBS "32.0.0"
!define FLAT_FROM "33.0.0"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\VerseFloo-OBS-Plugin"
; the plugin's entry in Windows Credential Manager (src/plugin.cpp, kStoreName)
!define STORE "VerseFloo for OBS Studio"

Name "${NAME}"
OutFile "${OUTFILE}"
RequestExecutionLevel admin
ManifestDPIAware true
SetCompressor /SOLID lzma
InstallDir "$PROGRAMFILES64\${NAME}" ; only the uninstaller goes here
BrandingText "VerseFloo - versefloo.com"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "CompanyName" "VerseFloo"
VIAddVersionKey "FileDescription" "${NAME} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "VerseFloo. GPL-2.0-or-later."

Var ObsDir     ; the OBS folder the user confirmed
Var ObsVersion ; such as 32.2.2
Var Portable   ; 1 for a portable copy of OBS
Var PluginDir  ; gets versefloo-obs.dll
Var DataDir    ; gets the fonts
Var OtherFile  ; our DLL in the other layout, removed if present

!define MUI_ABORTWARNING
!define MUI_ICON "${NSISDIR}\Contrib\Graphics\Icons\modern-install.ico"
!define MUI_UNICON "${NSISDIR}\Contrib\Graphics\Icons\modern-uninstall.ico"
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} ${VERSION}: the VerseFloo control dock and the Scripture, Lyrics and Presentation sources.$\r$\n$\r$\nPlease close OBS Studio before you continue."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\..\LICENSE"
!define MUI_DIRECTORYPAGE_VARIABLE $ObsDir
!define MUI_DIRECTORYPAGE_TEXT_TOP "Choose the folder where OBS Studio is installed. For a normal installation, VerseFloo is added to OBS's plugin folder in ProgramData and nothing in this folder changes. For a portable copy of OBS, VerseFloo is added inside it."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "OBS Studio folder"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckObs
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "${NAME} is installed. Open OBS Studio, then choose Docks > VerseFloo and press Connect Account."
!define MUI_FINISHPAGE_LINK "Help and troubleshooting: versefloo.com/obs"
!define MUI_FINISHPAGE_LINK_LOCATION "https://versefloo.com/obs"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  SetShellVarContext all ; $APPDATA is then ProgramData, where OBS looks for plugins
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "${NAME} needs 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  ; /OBS=<folder> chooses the OBS folder, for silent installs (/S)
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/OBS=" $ObsDir
  ${If} ${Errors}
    ReadRegStr $ObsDir HKLM "SOFTWARE\OBS Studio" ""
  ${EndIf}
  ${If} $ObsDir == ""
    StrCpy $ObsDir "$PROGRAMFILES64\obs-studio"
  ${EndIf}
FunctionEnd

; Checks the chosen folder and works out where the plugin goes. Silent installs call it from the section.
Function CheckObs
  ${IfNot} ${FileExists} "$ObsDir\bin\64bit\obs64.exe"
    MessageBox MB_ICONEXCLAMATION "OBS Studio was not found in $ObsDir.$\r$\n$\r$\nInstall OBS Studio ${MIN_OBS} or later from obsproject.com, or choose the folder where it is installed." /SD IDOK
    Abort
  ${EndIf}
  ${GetFileVersion} "$ObsDir\bin\64bit\obs64.exe" $0
  ${WordFind} "$0" "." "-1{" $ObsVersion ; 32.2.2.0 becomes 32.2.2
  ${VersionCompare} "$ObsVersion" "${MIN_OBS}" $1
  ${If} $1 == 2
    MessageBox MB_ICONEXCLAMATION "This is OBS Studio $ObsVersion. ${NAME} needs OBS Studio ${MIN_OBS} or later. Please update OBS first." /SD IDOK
    Abort
  ${EndIf}

  StrCpy $Portable 0
  ${If} ${FileExists} "$ObsDir\portable_mode.txt"
  ${OrIf} ${FileExists} "$ObsDir\portable_mode"
  ${OrIf} ${FileExists} "$ObsDir\obs_portable_mode.txt"
    StrCpy $Portable 1
  ${EndIf}

  ${VersionCompare} "$ObsVersion" "${FLAT_FROM}" $1
  ${If} $Portable == 1
    ${If} $1 == 2 ; OBS 32
      StrCpy $PluginDir "$ObsDir\obs-plugins\64bit"
      StrCpy $DataDir "$ObsDir\data\obs-plugins\${PLUGIN}"
      StrCpy $OtherFile "$ObsDir\plugins\${PLUGIN}\${PLUGIN}.dll"
    ${Else}
      StrCpy $PluginDir "$ObsDir\plugins\${PLUGIN}"
      StrCpy $DataDir "$ObsDir\plugins\${PLUGIN}\data"
      StrCpy $OtherFile "$ObsDir\obs-plugins\64bit\${PLUGIN}.dll"
    ${EndIf}
  ${Else}
    ${If} $1 == 2
      StrCpy $PluginDir "$APPDATA\obs-studio\plugins\${PLUGIN}\bin\64bit"
      StrCpy $OtherFile "$APPDATA\obs-studio\plugins\${PLUGIN}\${PLUGIN}.dll"
    ${Else}
      StrCpy $PluginDir "$APPDATA\obs-studio\plugins\${PLUGIN}"
      StrCpy $OtherFile "$APPDATA\obs-studio\plugins\${PLUGIN}\bin\64bit\${PLUGIN}.dll"
    ${EndIf}
    StrCpy $DataDir "$APPDATA\obs-studio\plugins\${PLUGIN}\data"
  ${EndIf}
FunctionEnd

; Asks the user to close OBS, because Windows will not replace a DLL that OBS has loaded.
Function WaitForObsToClose
  ${Do}
    nsExec::ExecToStack 'tasklist /FI "IMAGENAME eq obs64.exe" /NH'
    Pop $0 ; exit code
    Push "obs64.exe" ; the output is already on the stack
    Call StrContains
    Pop $0
    ${If} $0 == ""
      ${Break}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "OBS Studio is open. Close it, then choose Retry." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
FunctionEnd

; Leaves the needle on the stack if the haystack contains it, otherwise "".
; Usage: Push <haystack>, Push <needle>, Call StrContains, Pop <result>. Keeps every register.
Function StrContains
  Exch $R1 ; needle
  Exch
  Exch $R2 ; haystack
  Push $R0
  Push $R3
  Push $R4
  Push $R5
  StrLen $R3 $R1
  StrCpy $R4 0
  StrCpy $R0 ""
  ${Do}
    StrCpy $R5 $R2 $R3 $R4
    ${If} $R5 == $R1
      StrCpy $R0 $R1
      ${Break}
    ${ElseIf} $R5 == ""
      ${Break}
    ${EndIf}
    IntOp $R4 $R4 + 1
  ${Loop}
  Pop $R5
  Pop $R4
  Pop $R3
  Exch $R0 ; result on the stack, $R0 restored
  Exch
  Pop $R2
  Exch
  Pop $R1
FunctionEnd

Section "VerseFloo for OBS Studio" Main
  SectionIn RO
  SetRegView 64
  ${If} ${Silent}
    Call CheckObs
  ${EndIf}
  Call WaitForObsToClose

  ; one layout only: our DLL in the other one would be loaded too, or flagged by OBS 33
  Delete "$OtherFile"
  SetOutPath "$PluginDir"
  File "/oname=${PLUGIN}.dll" "${SOURCE}\${PLUGIN}\bin\64bit\${PLUGIN}.dll"
  RMDir /r "$DataDir\fonts" ; only our own fonts, so an upgrade leaves no old files
  SetOutPath "$DataDir"
  File /r "${SOURCE}\${PLUGIN}\data\*.*"

  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "Publisher" "VerseFloo"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "URLInfoAbout" "https://versefloo.com/obs"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "HelpLink" "https://versefloo.com/obs"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKLM "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  ; what the uninstaller removes; nothing else
  WriteRegStr HKLM "${UNINSTALL_KEY}" "PluginFile" "$PluginDir\${PLUGIN}.dll"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DataFolder" "$DataDir"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "ObsFolder" "$ObsDir"
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$DataDir" "/S=0K" $0 $1 $2
  IntOp $0 $0 + 1200
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "EstimatedSize" $0
  DetailPrint "Installed for OBS Studio $ObsVersion in $PluginDir"
SectionEnd

Function un.onInit
  SetShellVarContext all
  SetRegView 64
FunctionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegStr $0 HKLM "${UNINSTALL_KEY}" "PluginFile"
  ReadRegStr $1 HKLM "${UNINSTALL_KEY}" "DataFolder"
  ${If} $0 != ""
    Delete "$0"
    ${GetParent} "$0" $2
    RMDir "$2" ; only if empty
  ${EndIf}
  ${If} $1 != ""
    RMDir /r "$1\fonts"
    RMDir "$1"
  ${EndIf}
  ; the plugin's own folders in ProgramData, if now empty
  RMDir "$APPDATA\obs-studio\plugins\${PLUGIN}\bin\64bit"
  RMDir "$APPDATA\obs-studio\plugins\${PLUGIN}\bin"
  RMDir "$APPDATA\obs-studio\plugins\${PLUGIN}"
  ; the saved sign-in of the Windows account running the uninstaller (other accounts: see OBS_INSTALLATION.md)
  nsExec::Exec 'cmdkey /delete:"${STORE}"'
  Pop $3
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTALL_KEY}"
SectionEnd
