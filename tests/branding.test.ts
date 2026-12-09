import test from "node:test";
import {brandSvg} from "../src/domain/brandGeometry.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = (path:string) => readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("Videotape display/version changes preserve the installed application and upgrade identities",()=>{
  const config=JSON.parse(read("src-tauri/tauri.conf.json")),npm=JSON.parse(read("package.json")),lock=JSON.parse(read("package-lock.json"));
  assert.equal(config.productName,"Videotape");assert.match(config.version,/^\d+\.\d+\.\d+$/);
  assert.equal(config.identifier,"local.frame.reviewplayer");assert.equal(config.app.windows[0].title,"Videotape — Video Review");
  assert.equal(config.bundle.windows.nsis.template,"./windows/installer.nsi");
  assert.equal(npm.version,config.version);assert.equal(lock.version,config.version);assert.equal(lock.packages[""].version,config.version);
  assert.equal(npm.devDependencies["@tauri-apps/cli"],"2.12.4");
  for(const path of ["src-tauri/Cargo.toml","src-tauri/Cargo.lock"])
    assert.equal(/name = "frame-review-player"\r?\nversion = "([^"]+)"/.exec(read(path))?.[1],config.version);
  assert.match(read("src-tauri/src/shell_integration.rs"),/const CAPABILITIES: &str = r"Software\\FRAME\\Capabilities"/);
  assert.match(read("src-tauri/src/shell_integration.rs"),/"FriendlyAppName", "Videotape"/);
  assert.match(read("FRAME.cmd"),/Videotape\.cmd/);assert.match(read("Videotape.cmd"),/frame-review-player\.exe/);
});

test("the pinned upstream installer keeps its base while adding owned upgrade guards and file-type selection",()=>{
  const template=read("src-tauri/windows/installer.nsi").replaceAll("\r\n","\n");
  assert.match(template,/!define UPGRADEPRODUCTNAME "FRAME"/);
  assert.match(template,/Uninstall\\\$\{UPGRADEPRODUCTNAME\}/);
  assert.match(template,/MANUPRODUCTKEY "\$\{MANUKEY\}\\\$\{UPGRADEPRODUCTNAME\}"/);
  const defaults=template.slice(template.indexOf('${If} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"'),template.indexOf('Call RestorePreviousInstallLocation')+'Call RestorePreviousInstallLocation'.length);
  assert.match(defaults,/\$PROGRAMFILES64\\\$\{PRODUCTNAME\}/);
  assert.ok(!defaults.includes('${UPGRADEPRODUCTNAME}'));
  assert.match(template,/Function RestorePreviousInstallLocation\s+ReadRegStr \$4 SHCTX "\$\{MANUPRODUCTKEY\}" ""\s+StrCmp \$4 "" \+2 0\s+StrCpy \$INSTDIR \$4/);
  const upstream=template
    .replace(/; Videotape is the display name; FRAME remains the established upgrade identity\.\r?\n!define UPGRADEPRODUCTNAME "FRAME"\r?\n/,"")
    .replaceAll("${UPGRADEPRODUCTNAME}","${PRODUCTNAME}")
    .replace(/\n; Videotape: per-extension registration is separate from default selection\.\nPage custom FrameFileTypesCreate FrameFileTypesLeave\n/,"")
    .replace(/  ; Preserve the previous choices before an upgrade can invoke its uninstaller\.\n  Call FrameFileTypesLoad\n/,"")
    .replace(/^ *!insertmacro FRAME_GUARD_SHORTCUT_DESTINATION.*\r?\n/gm,"");
  assert.equal(createHash("sha256").update(upstream).digest("hex"),"d00089d3b1a2c4a30d7b6e098079100cb8f25e980f84d4515aca4597b95e967d");
  const hook=read("src-tauri/windows/hooks.nsh");
  const migration=hook.slice(hook.indexOf("!macro FRAME_RENAME_OWNED_SHORTCUT"),hook.indexOf("!macro FRAME_GUARD_SHORTCUT_DESTINATION"));
  assert.match(migration,/IsShortcutTarget "\$\{OLD_PATH\}" "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/);
  assert.match(migration,/IsShortcutTarget "\$\{NEW_PATH\}" "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/);
  assert.ok(!/DeleteRegKey[^\n]*UserChoice|RMDir\s+\/r/i.test(hook));
});

test("the monochrome app mark provides native raster sizes through 256px and matches the SVG geometry",()=>{
  const ico=readFileSync(new URL("../src-tauri/icons/icon.ico",import.meta.url));
  assert.equal(ico.readUInt16LE(0),0);assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),7);
  const sizes=[];
  for(let index=0;index<7;index++){
    const offset=6+index*16,size=ico[offset]||256,bytes=ico.readUInt32LE(offset+8),start=ico.readUInt32LE(offset+12);
    sizes.push(size);assert.equal(ico[offset+1]||256,size);assert.ok(start+bytes<=ico.length);
    assert.equal(ico.subarray(start,start+8).toString("hex"),"89504e470d0a1a0a");
  }
  assert.deepEqual(sizes,[16,24,32,48,64,128,256]);assert.equal(read("public/favicon.svg").trim(),brandSvg);
});
