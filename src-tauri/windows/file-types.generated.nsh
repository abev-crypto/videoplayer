; Generated from the native supported-extension list.
!include nsDialogs.nsh
Var FrameFileTypes
Var FrameOpenDefaults
Var FrameDefaultsCheck
Var FrameType_mp4
Var FrameChecked_mp4
Var FrameType_mov
Var FrameChecked_mov
Var FrameType_mkv
Var FrameChecked_mkv
Var FrameType_webm
Var FrameChecked_webm
Var FrameType_avi
Var FrameChecked_avi
Var FrameType_m4v
Var FrameChecked_m4v
Var FrameType_mpeg
Var FrameChecked_mpeg
Var FrameType_mpg
Var FrameChecked_mpg
Var FrameType_wmv
Var FrameChecked_wmv
Var FrameType_mts
Var FrameChecked_mts
Var FrameType_m2ts
Var FrameChecked_m2ts
Var FrameType_flv
Var FrameChecked_flv
Var FrameType_ogv
Var FrameChecked_ogv
Var FrameType_ts
Var FrameChecked_ts
Var FrameType_mxf
Var FrameChecked_mxf
Var FrameType_vob
Var FrameChecked_vob
Var FrameType_3gp
Var FrameChecked_3gp
Var FrameType_3g2
Var FrameChecked_3g2
Function FrameFileTypesBuild
StrCpy $FrameFileTypes ""
${If} $FrameChecked_mp4 == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mp4"
${EndIf}
${If} $FrameChecked_mov == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mov"
${EndIf}
${If} $FrameChecked_mkv == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mkv"
${EndIf}
${If} $FrameChecked_webm == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,webm"
${EndIf}
${If} $FrameChecked_avi == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,avi"
${EndIf}
${If} $FrameChecked_m4v == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,m4v"
${EndIf}
${If} $FrameChecked_mpeg == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mpeg"
${EndIf}
${If} $FrameChecked_mpg == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mpg"
${EndIf}
${If} $FrameChecked_wmv == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,wmv"
${EndIf}
${If} $FrameChecked_mts == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mts"
${EndIf}
${If} $FrameChecked_m2ts == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,m2ts"
${EndIf}
${If} $FrameChecked_flv == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,flv"
${EndIf}
${If} $FrameChecked_ogv == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,ogv"
${EndIf}
${If} $FrameChecked_ts == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,ts"
${EndIf}
${If} $FrameChecked_mxf == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,mxf"
${EndIf}
${If} $FrameChecked_vob == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,vob"
${EndIf}
${If} $FrameChecked_3gp == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,3gp"
${EndIf}
${If} $FrameChecked_3g2 == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,3g2"
${EndIf}
FunctionEnd
Function FrameFileTypesLoad
SetRegView 64
StrCpy $1 "legacy"
ReadRegStr $2 HKLM "Software\FRAME\ShellIntegration" "FRAME.Owner"
${If} $2 == "${FRAME_OWNER}"
ClearErrors
ReadRegStr $0 HKLM "Software\FRAME\ShellIntegration" "FileTypeSelection"
${IfNot} ${Errors}
StrCpy $1 "saved"
StrCpy $0 ",$0,"
${EndIf}
${EndIf}
StrCpy $FrameChecked_mp4 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mp4," ">"
  StrCpy $FrameChecked_mp4 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mp4 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mov 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mov," ">"
  StrCpy $FrameChecked_mov 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mov 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mkv 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mkv," ">"
  StrCpy $FrameChecked_mkv 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mkv 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_webm 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",webm," ">"
  StrCpy $FrameChecked_webm 0
  ${If} $2 != ""
    StrCpy $FrameChecked_webm 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_avi 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",avi," ">"
  StrCpy $FrameChecked_avi 0
  ${If} $2 != ""
    StrCpy $FrameChecked_avi 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_m4v 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",m4v," ">"
  StrCpy $FrameChecked_m4v 0
  ${If} $2 != ""
    StrCpy $FrameChecked_m4v 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mpeg 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mpeg," ">"
  StrCpy $FrameChecked_mpeg 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mpeg 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mpg 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mpg," ">"
  StrCpy $FrameChecked_mpg 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mpg 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_wmv 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",wmv," ">"
  StrCpy $FrameChecked_wmv 0
  ${If} $2 != ""
    StrCpy $FrameChecked_wmv 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mts 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mts," ">"
  StrCpy $FrameChecked_mts 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mts 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_m2ts 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",m2ts," ">"
  StrCpy $FrameChecked_m2ts 0
  ${If} $2 != ""
    StrCpy $FrameChecked_m2ts 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_flv 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",flv," ">"
  StrCpy $FrameChecked_flv 0
  ${If} $2 != ""
    StrCpy $FrameChecked_flv 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_ogv 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",ogv," ">"
  StrCpy $FrameChecked_ogv 0
  ${If} $2 != ""
    StrCpy $FrameChecked_ogv 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_ts 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",ts," ">"
  StrCpy $FrameChecked_ts 0
  ${If} $2 != ""
    StrCpy $FrameChecked_ts 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_mxf 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",mxf," ">"
  StrCpy $FrameChecked_mxf 0
  ${If} $2 != ""
    StrCpy $FrameChecked_mxf 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_vob 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",vob," ">"
  StrCpy $FrameChecked_vob 0
  ${If} $2 != ""
    StrCpy $FrameChecked_vob 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_3gp 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",3gp," ">"
  StrCpy $FrameChecked_3gp 0
  ${If} $2 != ""
    StrCpy $FrameChecked_3gp 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_3g2 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",3g2," ">"
  StrCpy $FrameChecked_3g2 0
  ${If} $2 != ""
    StrCpy $FrameChecked_3g2 1
  ${EndIf}
${EndIf}
Call FrameFileTypesBuild
FunctionEnd
Function FrameFileTypesCreate
Call SkipIfPassive
IfSilent 0 +2
Abort
!insertmacro MUI_HEADER_TEXT "File types" "Choose the formats offered in Open with."
nsDialogs::Create 1018
Pop $0
${If} $0 == "error"
Abort
${EndIf}
${NSD_CreateLabel} 0 0 100% 24% "Register Videotape for the selected formats. Windows keeps your current default apps. To choose new defaults, use Windows Settings after installation."
Pop $0
${NSD_CreateButton} 0 26% 25% 12% "Select all"
Pop $0
${NSD_OnClick} $0 FrameFileTypesAll
${NSD_CreateButton} 28% 26% 25% 12% "Clear all"
Pop $0
${NSD_OnClick} $0 FrameFileTypesNone
${NSD_CreateCheckbox} 0% 42% 32% 8% ".MP4"
Pop $FrameType_mp4
${NSD_SetState} $FrameType_mp4 $FrameChecked_mp4
${NSD_CreateCheckbox} 33% 42% 32% 8% ".MOV"
Pop $FrameType_mov
${NSD_SetState} $FrameType_mov $FrameChecked_mov
${NSD_CreateCheckbox} 66% 42% 32% 8% ".MKV"
Pop $FrameType_mkv
${NSD_SetState} $FrameType_mkv $FrameChecked_mkv
${NSD_CreateCheckbox} 0% 50% 32% 8% ".WEBM"
Pop $FrameType_webm
${NSD_SetState} $FrameType_webm $FrameChecked_webm
${NSD_CreateCheckbox} 33% 50% 32% 8% ".AVI"
Pop $FrameType_avi
${NSD_SetState} $FrameType_avi $FrameChecked_avi
${NSD_CreateCheckbox} 66% 50% 32% 8% ".M4V"
Pop $FrameType_m4v
${NSD_SetState} $FrameType_m4v $FrameChecked_m4v
${NSD_CreateCheckbox} 0% 58% 32% 8% ".MPEG"
Pop $FrameType_mpeg
${NSD_SetState} $FrameType_mpeg $FrameChecked_mpeg
${NSD_CreateCheckbox} 33% 58% 32% 8% ".MPG"
Pop $FrameType_mpg
${NSD_SetState} $FrameType_mpg $FrameChecked_mpg
${NSD_CreateCheckbox} 66% 58% 32% 8% ".WMV"
Pop $FrameType_wmv
${NSD_SetState} $FrameType_wmv $FrameChecked_wmv
${NSD_CreateCheckbox} 0% 66% 32% 8% ".MTS"
Pop $FrameType_mts
${NSD_SetState} $FrameType_mts $FrameChecked_mts
${NSD_CreateCheckbox} 33% 66% 32% 8% ".M2TS"
Pop $FrameType_m2ts
${NSD_SetState} $FrameType_m2ts $FrameChecked_m2ts
${NSD_CreateCheckbox} 66% 66% 32% 8% ".FLV"
Pop $FrameType_flv
${NSD_SetState} $FrameType_flv $FrameChecked_flv
${NSD_CreateCheckbox} 0% 74% 32% 8% ".OGV"
Pop $FrameType_ogv
${NSD_SetState} $FrameType_ogv $FrameChecked_ogv
${NSD_CreateCheckbox} 33% 74% 32% 8% ".TS"
Pop $FrameType_ts
${NSD_SetState} $FrameType_ts $FrameChecked_ts
${NSD_CreateCheckbox} 66% 74% 32% 8% ".MXF"
Pop $FrameType_mxf
${NSD_SetState} $FrameType_mxf $FrameChecked_mxf
${NSD_CreateCheckbox} 0% 82% 32% 8% ".VOB"
Pop $FrameType_vob
${NSD_SetState} $FrameType_vob $FrameChecked_vob
${NSD_CreateCheckbox} 33% 82% 32% 8% ".3GP"
Pop $FrameType_3gp
${NSD_SetState} $FrameType_3gp $FrameChecked_3gp
${NSD_CreateCheckbox} 66% 82% 32% 8% ".3G2"
Pop $FrameType_3g2
${NSD_SetState} $FrameType_3g2 $FrameChecked_3g2
${NSD_CreateCheckbox} 0 92% 100% 8% "Open Windows Default Apps after installation"
Pop $FrameDefaultsCheck
${NSD_SetState} $FrameDefaultsCheck $FrameOpenDefaults
nsDialogs::Show
FunctionEnd
Function FrameFileTypesLeave
${NSD_GetState} $FrameType_mp4 $FrameChecked_mp4
${NSD_GetState} $FrameType_mov $FrameChecked_mov
${NSD_GetState} $FrameType_mkv $FrameChecked_mkv
${NSD_GetState} $FrameType_webm $FrameChecked_webm
${NSD_GetState} $FrameType_avi $FrameChecked_avi
${NSD_GetState} $FrameType_m4v $FrameChecked_m4v
${NSD_GetState} $FrameType_mpeg $FrameChecked_mpeg
${NSD_GetState} $FrameType_mpg $FrameChecked_mpg
${NSD_GetState} $FrameType_wmv $FrameChecked_wmv
${NSD_GetState} $FrameType_mts $FrameChecked_mts
${NSD_GetState} $FrameType_m2ts $FrameChecked_m2ts
${NSD_GetState} $FrameType_flv $FrameChecked_flv
${NSD_GetState} $FrameType_ogv $FrameChecked_ogv
${NSD_GetState} $FrameType_ts $FrameChecked_ts
${NSD_GetState} $FrameType_mxf $FrameChecked_mxf
${NSD_GetState} $FrameType_vob $FrameChecked_vob
${NSD_GetState} $FrameType_3gp $FrameChecked_3gp
${NSD_GetState} $FrameType_3g2 $FrameChecked_3g2
${NSD_GetState} $FrameDefaultsCheck $FrameOpenDefaults
Call FrameFileTypesBuild
FunctionEnd
Function FrameFileTypesAll
${NSD_SetState} $FrameType_mp4 1
${NSD_SetState} $FrameType_mov 1
${NSD_SetState} $FrameType_mkv 1
${NSD_SetState} $FrameType_webm 1
${NSD_SetState} $FrameType_avi 1
${NSD_SetState} $FrameType_m4v 1
${NSD_SetState} $FrameType_mpeg 1
${NSD_SetState} $FrameType_mpg 1
${NSD_SetState} $FrameType_wmv 1
${NSD_SetState} $FrameType_mts 1
${NSD_SetState} $FrameType_m2ts 1
${NSD_SetState} $FrameType_flv 1
${NSD_SetState} $FrameType_ogv 1
${NSD_SetState} $FrameType_ts 1
${NSD_SetState} $FrameType_mxf 1
${NSD_SetState} $FrameType_vob 1
${NSD_SetState} $FrameType_3gp 1
${NSD_SetState} $FrameType_3g2 1
FunctionEnd
Function FrameFileTypesNone
${NSD_SetState} $FrameType_mp4 0
${NSD_SetState} $FrameType_mov 0
${NSD_SetState} $FrameType_mkv 0
${NSD_SetState} $FrameType_webm 0
${NSD_SetState} $FrameType_avi 0
${NSD_SetState} $FrameType_m4v 0
${NSD_SetState} $FrameType_mpeg 0
${NSD_SetState} $FrameType_mpg 0
${NSD_SetState} $FrameType_wmv 0
${NSD_SetState} $FrameType_mts 0
${NSD_SetState} $FrameType_m2ts 0
${NSD_SetState} $FrameType_flv 0
${NSD_SetState} $FrameType_ogv 0
${NSD_SetState} $FrameType_ts 0
${NSD_SetState} $FrameType_mxf 0
${NSD_SetState} $FrameType_vob 0
${NSD_SetState} $FrameType_3gp 0
${NSD_SetState} $FrameType_3g2 0
FunctionEnd
