import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
/** Both the installer choices and native registration use SUPPORTED_EXTENSIONS. */
export function writeFileTypePage(root,extensions){
 const vars=extensions.flatMap(e=>[`Var FrameType_${e}`,`Var FrameChecked_${e}`]);
 const build=extensions.flatMap(e=>[`\${If} $FrameChecked_${e} == 1`,`  StrCpy $FrameFileTypes "$FrameFileTypes,${e}"`,`\${EndIf}`]);
 const load=extensions.flatMap(e=>[`StrCpy $FrameChecked_${e} 1`,`\${If} $1 != "legacy"`,`  \${StrLoc} $2 $0 ",${e}," ">"`,`  StrCpy $FrameChecked_${e} 0`,`  \${If} $2 != ""`,`    StrCpy $FrameChecked_${e} 1`,`  \${EndIf}`,`\${EndIf}`]);
 const controls=extensions.flatMap((e,i)=>{const col=i%3,row=Math.floor(i/3);return[`\${NSD_CreateCheckbox} ${col*33}% ${42+row*8}% 32% 8% ".${e.toUpperCase()}"`,`Pop $FrameType_${e}`,`\${NSD_SetState} $FrameType_${e} $FrameChecked_${e}`];});
 const leave=extensions.map(e=>`\${NSD_GetState} $FrameType_${e} $FrameChecked_${e}`);
 const set=value=>extensions.map(e=>`\${NSD_SetState} $FrameType_${e} ${value}`);
 const code=[`; Generated from the native supported-extension list.`,
 '!include nsDialogs.nsh','Var FrameFileTypes','Var FrameOpenDefaults','Var FrameDefaultsCheck',...vars,
 'Function FrameFileTypesBuild','StrCpy $FrameFileTypes ""',...build,'FunctionEnd',
 'Function FrameFileTypesLoad','SetRegView 64','StrCpy $1 "legacy"',
 'ReadRegStr $2 HKLM "Software\\FRAME\\ShellIntegration" "FRAME.Owner"',
 '\${If} $2 == "${FRAME_OWNER}"','ClearErrors','ReadRegStr $0 HKLM "Software\\FRAME\\ShellIntegration" "FileTypeSelection"',
 '${IfNot} ${Errors}','StrCpy $1 "saved"','StrCpy $0 ",$0,"','\${EndIf}','\${EndIf}',...load,'Call FrameFileTypesBuild','FunctionEnd',
 'Function FrameFileTypesCreate','Call SkipIfPassive','IfSilent 0 +2','Abort',
 '!insertmacro MUI_HEADER_TEXT "File types" "Choose the formats offered in Open with."',
 'nsDialogs::Create 1018','Pop $0','\${If} $0 == "error"','Abort','\${EndIf}',
 '${NSD_CreateLabel} 0 0 100% 24% "Register Videotape for the selected formats. Windows keeps your current default apps. To choose new defaults, use Windows Settings after installation."','Pop $0',
 '${NSD_CreateButton} 0 26% 25% 12% "Select all"','Pop $0','${NSD_OnClick} $0 FrameFileTypesAll',
 '${NSD_CreateButton} 28% 26% 25% 12% "Clear all"','Pop $0','${NSD_OnClick} $0 FrameFileTypesNone',...controls,
 '\${NSD_CreateCheckbox} 0 92% 100% 8% "Open Windows Default Apps after installation"','Pop $FrameDefaultsCheck','\${NSD_SetState} $FrameDefaultsCheck $FrameOpenDefaults','nsDialogs::Show','FunctionEnd',
 'Function FrameFileTypesLeave',...leave,'\${NSD_GetState} $FrameDefaultsCheck $FrameOpenDefaults','Call FrameFileTypesBuild','FunctionEnd',
 'Function FrameFileTypesAll',...set(1),'FunctionEnd','Function FrameFileTypesNone',...set(0),'FunctionEnd',''];
 writeFileSync(join(root,'src-tauri/windows/file-types.generated.nsh'),code.join('\n'));
}
