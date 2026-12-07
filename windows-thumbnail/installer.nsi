Unicode true
RequestExecutionLevel admin
ManifestDPIAware true
Name "Videotape Explorer Thumbnails"
OutFile "${OUTPUT_FILE}"
InstallDir "$PROGRAMFILES64\FRAME\Explorer"
SetCompressor /SOLID lzma
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "Videotape Explorer Thumbnails"
VIAddVersionKey /LANG=1033 "FileDescription" "Isolated video thumbnail component for Videotape"
VIAddVersionKey /LANG=1033 "ProductVersion" "1.0.0"
VIAddVersionKey /LANG=1033 "FileVersion" "1.0.0.0"
VIAddVersionKey /LANG=1033 "LegalCopyright" ""

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!define OWNER "${COMPONENT_OWNER}"
!define CLASS_KEY "Software\Classes\CLSID\${PROVIDER_CLSID}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAME.ExplorerThumbnails"
!define DLL_NAME "frame_thumbnail_provider.dll"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; A reserved component key may be upgraded only when it is already ours.
; Foreign keys are rejected, so no prior handler or owner needs overwriting.
Function CheckOwnedKey
  Exch $0
  Push $1
  Push $2
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000002, w r0, i 0, i 0x20119, *p.r1) i.r2'
  ${If} $2 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    ReadRegStr $1 HKLM "$0" "FRAME.Owner"
    ${If} $1 != "${OWNER}"
      MessageBox MB_ICONSTOP "A registration not owned by Videotape already occupies this component key. Nothing will be overwritten.$\r$\n$0"
      Abort
    ${EndIf}
  ${ElseIf} $2 != 2
    MessageBox MB_ICONSTOP "The component registry key could not be checked (error $2). Nothing will be overwritten."
    Abort
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "This component requires Windows x64."
    Abort
  ${EndIf}
  SetRegView 64
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 != "Admin"
    MessageBox MB_ICONSTOP "Windows administrator confirmation is required to install the Explorer component."
    Abort
  ${EndIf}
  Push "${CLASS_KEY}"
  Call CheckOwnedKey
  Push "${UNINSTALL_KEY}"
  Call CheckOwnedKey
  ReadRegStr $0 HKLM "${CLASS_KEY}\InprocServer32" ""
  ${If} $0 != ""
  ${AndIf} $0 != "$INSTDIR\${DLL_NAME}"
    MessageBox MB_ICONSTOP "Another Videotape thumbnail installation is registered at a different location. Uninstall that component first; its registration will be preserved."
    Abort
  ${EndIf}
FunctionEnd

Section "Explorer component"
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /oname=${DLL_NAME} "${PROVIDER_DLL}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ClearErrors
  WriteRegStr HKLM "${CLASS_KEY}" "" "Videotape Video Thumbnail Provider"
  WriteRegStr HKLM "${CLASS_KEY}" "FRAME.Owner" "${OWNER}"
  WriteRegStr HKLM "${CLASS_KEY}" "FRAME.Scope" "machine"
  WriteRegStr HKLM "${CLASS_KEY}\InprocServer32" "" "$INSTDIR\${DLL_NAME}"
  WriteRegStr HKLM "${CLASS_KEY}\InprocServer32" "ThreadingModel" "Apartment"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "FRAME.Owner" "${OWNER}"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayName" "Videotape Explorer Thumbnails"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayVersion" "1.0.0"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "Publisher" "Videotape"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\uninstall.exe$\"'
  WriteRegStr HKLM "${UNINSTALL_KEY}" "QuietUninstallString" '$\"$INSTDIR\uninstall.exe$\" /S'
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoRepair" 1
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "Windows could not finish registering the component. Its uninstaller can remove the Videotape-owned entries."
    Abort
  ${EndIf}
  ; No file associations, UserChoice, existing provider CLSIDs, global decoder
  ; configuration or isolation settings are changed by this optional installer.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
  SetRegView 64
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000002, w "${CLASS_KEY}", i 0, i 0x20119, *p.r2) i.r3'
  ${If} $3 == 0
    System::Call 'advapi32::RegCloseKey(p r2)'
  ${ElseIf} $3 != 2
    MessageBox MB_ICONSTOP "The component ownership could not be checked. Its registration and files have been preserved."
    Abort
  ${EndIf}
  ReadRegStr $0 HKLM "${CLASS_KEY}" "FRAME.Owner"
  ReadRegStr $1 HKLM "${CLASS_KEY}\InprocServer32" ""
  ${If} $0 == "${OWNER}"
    ${If} $1 == "$INSTDIR\${DLL_NAME}"
    ${OrIf} $1 == ""
      DeleteRegKey HKLM "${CLASS_KEY}"
    ${Else}
      MessageBox MB_ICONINFORMATION "A different Videotape component is now registered. Its files and registration have been preserved."
      Abort
    ${EndIf}
  ${ElseIf} $3 == 0
    MessageBox MB_ICONINFORMATION "This registration is no longer owned by Videotape. It has been preserved."
    Abort
  ${EndIf}
  ReadRegStr $0 HKLM "${UNINSTALL_KEY}" "FRAME.Owner"
  ReadRegStr $1 HKLM "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 == "${OWNER}"
  ${AndIf} $1 == "$INSTDIR"
    DeleteRegKey HKLM "${UNINSTALL_KEY}"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; An isolated Explorer host may still hold the DLL. Do not terminate Explorer.
  Delete /REBOOTOK "$INSTDIR\${DLL_NAME}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  RMDir "$PROGRAMFILES64\FRAME"
SectionEnd
