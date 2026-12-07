; One elevated installer owns Videotape and its isolated Explorer component.
; Never writes UserChoice, extension defaults, PATH, or another provider CLSID.
!include "${__FILEDIR__}\integration.generated.nsh"
!include "${__FILEDIR__}\file-types.generated.nsh"
!define FRAME_LEGACY_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAME.ExplorerThumbnails"

Function FrameCheckOwnedKey
  Exch $0
  Push $1
  Push $2
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000002, w r0, i 0, i 0x20119, *p.r1) i.r2'
  ${If} $2 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    ReadRegStr $1 HKLM "$0" "FRAME.Owner"
    ${If} $1 != "${FRAME_OWNER}"
      MessageBox MB_ICONSTOP "A registration not owned by Videotape occupies a reserved key. Nothing will be overwritten.$\r$\n$0"
      Abort
    ${EndIf}
  ${ElseIf} $2 != 2
    MessageBox MB_ICONSTOP "Windows registration ownership could not be checked (error $2). Installation stopped."
    Abort
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Rename only a shortcut whose target belongs to this installation. An unrelated
; shortcut already named Videotape is preserved, together with the old link.
!macro FRAME_RENAME_OWNED_SHORTCUT OLD_PATH NEW_PATH
  !insertmacro IsShortcutTarget "${OLD_PATH}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 == 1
    ${If} ${FileExists} "${NEW_PATH}"
      !insertmacro IsShortcutTarget "${NEW_PATH}" "$INSTDIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 == 1
        Delete "${OLD_PATH}"
      ${EndIf}
    ${Else}
      Rename "${OLD_PATH}" "${NEW_PATH}"
    ${EndIf}
  ${EndIf}
!macroend

!macro FRAME_GUARD_SHORTCUT_DESTINATION SHORTCUT_PATH
  ${If} ${FileExists} "${SHORTCUT_PATH}"
    !insertmacro IsShortcutTarget "${SHORTCUT_PATH}" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 != 1
      Return
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  SetRegView 64
  !insertmacro FRAME_CHECK_RESERVED_KEYS
  ReadRegStr $0 HKLM "${FRAME_PROVIDER_KEY}\InprocServer32" ""
  ${GetParent} "$0" $1
  ${If} $0 != ""
  ${AndIf} $1 != "$INSTDIR\Explorer"
    MessageBox MB_ICONSTOP "A Videotape Explorer component is registered at another location. Its registration and files will be preserved. Uninstall that component before choosing this location."
    Abort
  ${EndIf}
  ReadRegStr $0 HKLM "Software\RegisteredApplications" "FRAME"
  ${If} $0 != ""
  ${AndIf} $0 != "Software\FRAME\Capabilities"
    MessageBox MB_ICONSTOP "Another application's Videotape entry in Windows Default Apps will be preserved. Installation stopped."
    Abort
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --register-machine-shell "--file-types=$FrameFileTypes"' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Videotape was copied, but Windows integration could not be registered. Run the installer again to repair it. Existing default applications have not been changed."
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro FRAME_RENAME_OWNED_SHORTCUT "$SMPROGRAMS\$AppStartMenuFolder\FRAME.lnk" "$SMPROGRAMS\$AppStartMenuFolder\Videotape.lnk"
  !insertmacro FRAME_RENAME_OWNED_SHORTCUT "$SMPROGRAMS\FRAME.lnk" "$SMPROGRAMS\Videotape.lnk"
  !insertmacro FRAME_RENAME_OWNED_SHORTCUT "$DESKTOP\FRAME.lnk" "$DESKTOP\Videotape.lnk"
  ${If} $FrameOpenDefaults == 1
    nsis_tauri_utils::RunAsUser "$WINDIR\explorer.exe" "ms-settings:defaultapps?registeredAppMachine=FRAME"
  ${EndIf}
  ; Fold the optional, owned component into this installation. Its old
  ; uninstaller must not later remove the unified install's live COM class.
  ReadRegStr $0 HKLM "${FRAME_LEGACY_UNINSTALL}" "FRAME.Owner"
  ReadRegStr $1 HKLM "${FRAME_LEGACY_UNINSTALL}" "InstallLocation"
  ${If} $0 == "${FRAME_OWNER}"
  ${AndIf} $1 == "$INSTDIR\Explorer"
    DeleteRegKey HKLM "${FRAME_LEGACY_UNINSTALL}"
    Delete "$INSTDIR\Explorer\uninstall.exe"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  SetRegView 64
  ReadRegStr $0 HKLM "${FRAME_PROVIDER_KEY}" "FRAME.Owner"
  ReadRegStr $1 HKLM "${FRAME_PROVIDER_KEY}\InprocServer32" ""
  ${GetParent} "$1" $2
  ${If} $0 != "${FRAME_OWNER}"
  ${AndIf} $2 == "$INSTDIR\Explorer"
    MessageBox MB_ICONSTOP "Another registration now uses this Explorer component. Its files will be preserved; uninstall was stopped."
    Abort
  ${EndIf}
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-machine-shell' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Videotape's Windows registration could not be removed safely. Its files have been preserved."
    Abort
  ${EndIf}
  ; Current-user cleanup removes an entry only if it points to this executable.
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-shell' $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Explorer can hold the DLL; defer only our file without restarting Explorer.
  Delete /REBOOTOK "$INSTDIR\Explorer\${FRAME_PROVIDER_FILE}"
  RMDir "$INSTDIR\Explorer"
  RMDir "$INSTDIR"
  ; Application data is preserved by default. Only Tauri's explicit delete-data
  ; checkbox can remove this application's reviews/settings.
!macroend
