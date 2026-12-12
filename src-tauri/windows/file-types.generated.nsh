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
Var FrameType_png
Var FrameChecked_png
Var FrameType_jpg
Var FrameChecked_jpg
Var FrameType_jpeg
Var FrameChecked_jpeg
Var FrameType_bmp
Var FrameChecked_bmp
Var FrameType_gif
Var FrameChecked_gif
Var FrameType_tif
Var FrameChecked_tif
Var FrameType_tiff
Var FrameChecked_tiff
Var FrameType_webp
Var FrameChecked_webp
Var FrameType_exr
Var FrameChecked_exr
Var FrameType_tga
Var FrameChecked_tga
Var FrameType_psd
Var FrameChecked_psd
Var FrameType_dds
Var FrameChecked_dds
Var FrameType_hdr
Var FrameChecked_hdr
Var FrameType_qoi
Var FrameChecked_qoi
Var FrameType_pnm
Var FrameChecked_pnm
Var FrameType_pbm
Var FrameChecked_pbm
Var FrameType_pgm
Var FrameChecked_pgm
Var FrameType_ppm
Var FrameChecked_ppm
Var FrameType_pam
Var FrameChecked_pam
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
${If} $FrameChecked_png == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,png"
${EndIf}
${If} $FrameChecked_jpg == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,jpg"
${EndIf}
${If} $FrameChecked_jpeg == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,jpeg"
${EndIf}
${If} $FrameChecked_bmp == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,bmp"
${EndIf}
${If} $FrameChecked_gif == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,gif"
${EndIf}
${If} $FrameChecked_tif == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,tif"
${EndIf}
${If} $FrameChecked_tiff == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,tiff"
${EndIf}
${If} $FrameChecked_webp == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,webp"
${EndIf}
${If} $FrameChecked_exr == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,exr"
${EndIf}
${If} $FrameChecked_tga == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,tga"
${EndIf}
${If} $FrameChecked_psd == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,psd"
${EndIf}
${If} $FrameChecked_dds == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,dds"
${EndIf}
${If} $FrameChecked_hdr == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,hdr"
${EndIf}
${If} $FrameChecked_qoi == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,qoi"
${EndIf}
${If} $FrameChecked_pnm == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,pnm"
${EndIf}
${If} $FrameChecked_pbm == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,pbm"
${EndIf}
${If} $FrameChecked_pgm == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,pgm"
${EndIf}
${If} $FrameChecked_ppm == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,ppm"
${EndIf}
${If} $FrameChecked_pam == 1
  StrCpy $FrameFileTypes "$FrameFileTypes,pam"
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
StrCpy $FrameChecked_png 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",png," ">"
  StrCpy $FrameChecked_png 0
  ${If} $2 != ""
    StrCpy $FrameChecked_png 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_jpg 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",jpg," ">"
  StrCpy $FrameChecked_jpg 0
  ${If} $2 != ""
    StrCpy $FrameChecked_jpg 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_jpeg 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",jpeg," ">"
  StrCpy $FrameChecked_jpeg 0
  ${If} $2 != ""
    StrCpy $FrameChecked_jpeg 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_bmp 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",bmp," ">"
  StrCpy $FrameChecked_bmp 0
  ${If} $2 != ""
    StrCpy $FrameChecked_bmp 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_gif 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",gif," ">"
  StrCpy $FrameChecked_gif 0
  ${If} $2 != ""
    StrCpy $FrameChecked_gif 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_tif 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",tif," ">"
  StrCpy $FrameChecked_tif 0
  ${If} $2 != ""
    StrCpy $FrameChecked_tif 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_tiff 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",tiff," ">"
  StrCpy $FrameChecked_tiff 0
  ${If} $2 != ""
    StrCpy $FrameChecked_tiff 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_webp 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",webp," ">"
  StrCpy $FrameChecked_webp 0
  ${If} $2 != ""
    StrCpy $FrameChecked_webp 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_exr 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",exr," ">"
  StrCpy $FrameChecked_exr 0
  ${If} $2 != ""
    StrCpy $FrameChecked_exr 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_tga 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",tga," ">"
  StrCpy $FrameChecked_tga 0
  ${If} $2 != ""
    StrCpy $FrameChecked_tga 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_psd 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",psd," ">"
  StrCpy $FrameChecked_psd 0
  ${If} $2 != ""
    StrCpy $FrameChecked_psd 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_dds 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",dds," ">"
  StrCpy $FrameChecked_dds 0
  ${If} $2 != ""
    StrCpy $FrameChecked_dds 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_hdr 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",hdr," ">"
  StrCpy $FrameChecked_hdr 0
  ${If} $2 != ""
    StrCpy $FrameChecked_hdr 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_qoi 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",qoi," ">"
  StrCpy $FrameChecked_qoi 0
  ${If} $2 != ""
    StrCpy $FrameChecked_qoi 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_pnm 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",pnm," ">"
  StrCpy $FrameChecked_pnm 0
  ${If} $2 != ""
    StrCpy $FrameChecked_pnm 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_pbm 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",pbm," ">"
  StrCpy $FrameChecked_pbm 0
  ${If} $2 != ""
    StrCpy $FrameChecked_pbm 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_pgm 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",pgm," ">"
  StrCpy $FrameChecked_pgm 0
  ${If} $2 != ""
    StrCpy $FrameChecked_pgm 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_ppm 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",ppm," ">"
  StrCpy $FrameChecked_ppm 0
  ${If} $2 != ""
    StrCpy $FrameChecked_ppm 1
  ${EndIf}
${EndIf}
StrCpy $FrameChecked_pam 1
${If} $1 != "legacy"
  ${StrLoc} $2 $0 ",pam," ">"
  StrCpy $FrameChecked_pam 0
  ${If} $2 != ""
    StrCpy $FrameChecked_pam 1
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
${NSD_CreateCheckbox} 0% 40% 19% 6% ".MP4"
Pop $FrameType_mp4
${NSD_SetState} $FrameType_mp4 $FrameChecked_mp4
${NSD_CreateCheckbox} 20% 40% 19% 6% ".MOV"
Pop $FrameType_mov
${NSD_SetState} $FrameType_mov $FrameChecked_mov
${NSD_CreateCheckbox} 40% 40% 19% 6% ".MKV"
Pop $FrameType_mkv
${NSD_SetState} $FrameType_mkv $FrameChecked_mkv
${NSD_CreateCheckbox} 60% 40% 19% 6% ".WEBM"
Pop $FrameType_webm
${NSD_SetState} $FrameType_webm $FrameChecked_webm
${NSD_CreateCheckbox} 80% 40% 19% 6% ".AVI"
Pop $FrameType_avi
${NSD_SetState} $FrameType_avi $FrameChecked_avi
${NSD_CreateCheckbox} 0% 46% 19% 6% ".M4V"
Pop $FrameType_m4v
${NSD_SetState} $FrameType_m4v $FrameChecked_m4v
${NSD_CreateCheckbox} 20% 46% 19% 6% ".MPEG"
Pop $FrameType_mpeg
${NSD_SetState} $FrameType_mpeg $FrameChecked_mpeg
${NSD_CreateCheckbox} 40% 46% 19% 6% ".MPG"
Pop $FrameType_mpg
${NSD_SetState} $FrameType_mpg $FrameChecked_mpg
${NSD_CreateCheckbox} 60% 46% 19% 6% ".WMV"
Pop $FrameType_wmv
${NSD_SetState} $FrameType_wmv $FrameChecked_wmv
${NSD_CreateCheckbox} 80% 46% 19% 6% ".MTS"
Pop $FrameType_mts
${NSD_SetState} $FrameType_mts $FrameChecked_mts
${NSD_CreateCheckbox} 0% 52% 19% 6% ".M2TS"
Pop $FrameType_m2ts
${NSD_SetState} $FrameType_m2ts $FrameChecked_m2ts
${NSD_CreateCheckbox} 20% 52% 19% 6% ".FLV"
Pop $FrameType_flv
${NSD_SetState} $FrameType_flv $FrameChecked_flv
${NSD_CreateCheckbox} 40% 52% 19% 6% ".OGV"
Pop $FrameType_ogv
${NSD_SetState} $FrameType_ogv $FrameChecked_ogv
${NSD_CreateCheckbox} 60% 52% 19% 6% ".TS"
Pop $FrameType_ts
${NSD_SetState} $FrameType_ts $FrameChecked_ts
${NSD_CreateCheckbox} 80% 52% 19% 6% ".MXF"
Pop $FrameType_mxf
${NSD_SetState} $FrameType_mxf $FrameChecked_mxf
${NSD_CreateCheckbox} 0% 58% 19% 6% ".VOB"
Pop $FrameType_vob
${NSD_SetState} $FrameType_vob $FrameChecked_vob
${NSD_CreateCheckbox} 20% 58% 19% 6% ".3GP"
Pop $FrameType_3gp
${NSD_SetState} $FrameType_3gp $FrameChecked_3gp
${NSD_CreateCheckbox} 40% 58% 19% 6% ".3G2"
Pop $FrameType_3g2
${NSD_SetState} $FrameType_3g2 $FrameChecked_3g2
${NSD_CreateCheckbox} 60% 58% 19% 6% ".PNG"
Pop $FrameType_png
${NSD_SetState} $FrameType_png $FrameChecked_png
${NSD_CreateCheckbox} 80% 58% 19% 6% ".JPG"
Pop $FrameType_jpg
${NSD_SetState} $FrameType_jpg $FrameChecked_jpg
${NSD_CreateCheckbox} 0% 64% 19% 6% ".JPEG"
Pop $FrameType_jpeg
${NSD_SetState} $FrameType_jpeg $FrameChecked_jpeg
${NSD_CreateCheckbox} 20% 64% 19% 6% ".BMP"
Pop $FrameType_bmp
${NSD_SetState} $FrameType_bmp $FrameChecked_bmp
${NSD_CreateCheckbox} 40% 64% 19% 6% ".GIF"
Pop $FrameType_gif
${NSD_SetState} $FrameType_gif $FrameChecked_gif
${NSD_CreateCheckbox} 60% 64% 19% 6% ".TIF"
Pop $FrameType_tif
${NSD_SetState} $FrameType_tif $FrameChecked_tif
${NSD_CreateCheckbox} 80% 64% 19% 6% ".TIFF"
Pop $FrameType_tiff
${NSD_SetState} $FrameType_tiff $FrameChecked_tiff
${NSD_CreateCheckbox} 0% 70% 19% 6% ".WEBP"
Pop $FrameType_webp
${NSD_SetState} $FrameType_webp $FrameChecked_webp
${NSD_CreateCheckbox} 20% 70% 19% 6% ".EXR"
Pop $FrameType_exr
${NSD_SetState} $FrameType_exr $FrameChecked_exr
${NSD_CreateCheckbox} 40% 70% 19% 6% ".TGA"
Pop $FrameType_tga
${NSD_SetState} $FrameType_tga $FrameChecked_tga
${NSD_CreateCheckbox} 60% 70% 19% 6% ".PSD"
Pop $FrameType_psd
${NSD_SetState} $FrameType_psd $FrameChecked_psd
${NSD_CreateCheckbox} 80% 70% 19% 6% ".DDS"
Pop $FrameType_dds
${NSD_SetState} $FrameType_dds $FrameChecked_dds
${NSD_CreateCheckbox} 0% 76% 19% 6% ".HDR"
Pop $FrameType_hdr
${NSD_SetState} $FrameType_hdr $FrameChecked_hdr
${NSD_CreateCheckbox} 20% 76% 19% 6% ".QOI"
Pop $FrameType_qoi
${NSD_SetState} $FrameType_qoi $FrameChecked_qoi
${NSD_CreateCheckbox} 40% 76% 19% 6% ".PNM"
Pop $FrameType_pnm
${NSD_SetState} $FrameType_pnm $FrameChecked_pnm
${NSD_CreateCheckbox} 60% 76% 19% 6% ".PBM"
Pop $FrameType_pbm
${NSD_SetState} $FrameType_pbm $FrameChecked_pbm
${NSD_CreateCheckbox} 80% 76% 19% 6% ".PGM"
Pop $FrameType_pgm
${NSD_SetState} $FrameType_pgm $FrameChecked_pgm
${NSD_CreateCheckbox} 0% 82% 19% 6% ".PPM"
Pop $FrameType_ppm
${NSD_SetState} $FrameType_ppm $FrameChecked_ppm
${NSD_CreateCheckbox} 20% 82% 19% 6% ".PAM"
Pop $FrameType_pam
${NSD_SetState} $FrameType_pam $FrameChecked_pam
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
${NSD_GetState} $FrameType_png $FrameChecked_png
${NSD_GetState} $FrameType_jpg $FrameChecked_jpg
${NSD_GetState} $FrameType_jpeg $FrameChecked_jpeg
${NSD_GetState} $FrameType_bmp $FrameChecked_bmp
${NSD_GetState} $FrameType_gif $FrameChecked_gif
${NSD_GetState} $FrameType_tif $FrameChecked_tif
${NSD_GetState} $FrameType_tiff $FrameChecked_tiff
${NSD_GetState} $FrameType_webp $FrameChecked_webp
${NSD_GetState} $FrameType_exr $FrameChecked_exr
${NSD_GetState} $FrameType_tga $FrameChecked_tga
${NSD_GetState} $FrameType_psd $FrameChecked_psd
${NSD_GetState} $FrameType_dds $FrameChecked_dds
${NSD_GetState} $FrameType_hdr $FrameChecked_hdr
${NSD_GetState} $FrameType_qoi $FrameChecked_qoi
${NSD_GetState} $FrameType_pnm $FrameChecked_pnm
${NSD_GetState} $FrameType_pbm $FrameChecked_pbm
${NSD_GetState} $FrameType_pgm $FrameChecked_pgm
${NSD_GetState} $FrameType_ppm $FrameChecked_ppm
${NSD_GetState} $FrameType_pam $FrameChecked_pam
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
${NSD_SetState} $FrameType_png 1
${NSD_SetState} $FrameType_jpg 1
${NSD_SetState} $FrameType_jpeg 1
${NSD_SetState} $FrameType_bmp 1
${NSD_SetState} $FrameType_gif 1
${NSD_SetState} $FrameType_tif 1
${NSD_SetState} $FrameType_tiff 1
${NSD_SetState} $FrameType_webp 1
${NSD_SetState} $FrameType_exr 1
${NSD_SetState} $FrameType_tga 1
${NSD_SetState} $FrameType_psd 1
${NSD_SetState} $FrameType_dds 1
${NSD_SetState} $FrameType_hdr 1
${NSD_SetState} $FrameType_qoi 1
${NSD_SetState} $FrameType_pnm 1
${NSD_SetState} $FrameType_pbm 1
${NSD_SetState} $FrameType_pgm 1
${NSD_SetState} $FrameType_ppm 1
${NSD_SetState} $FrameType_pam 1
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
${NSD_SetState} $FrameType_png 0
${NSD_SetState} $FrameType_jpg 0
${NSD_SetState} $FrameType_jpeg 0
${NSD_SetState} $FrameType_bmp 0
${NSD_SetState} $FrameType_gif 0
${NSD_SetState} $FrameType_tif 0
${NSD_SetState} $FrameType_tiff 0
${NSD_SetState} $FrameType_webp 0
${NSD_SetState} $FrameType_exr 0
${NSD_SetState} $FrameType_tga 0
${NSD_SetState} $FrameType_psd 0
${NSD_SetState} $FrameType_dds 0
${NSD_SetState} $FrameType_hdr 0
${NSD_SetState} $FrameType_qoi 0
${NSD_SetState} $FrameType_pnm 0
${NSD_SetState} $FrameType_pbm 0
${NSD_SetState} $FrameType_pgm 0
${NSD_SetState} $FrameType_ppm 0
${NSD_SetState} $FrameType_pam 0
FunctionEnd
