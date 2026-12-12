import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Compile just the production download and copy blocks into a per-user test
// program. Never run the real installer, change registrations or uninstall.
const root = fileURLToPath(new URL("../", import.meta.url));
const work = resolve(process.argv[2]);
const target = mkdtempSync(join(root, "output/setup test-"));
const packageDir = join(root, "release/online");
const manifest = JSON.parse(readFileSync(join(packageDir, "package-manifest.json"), "utf8"));
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const artifact = join(packageDir, manifest.installer.file);
assert.equal(hash(artifact), manifest.installer.sha256);
const run = (program, args) => execFileSync(program, args, {cwd:target, windowsHide:true, encoding:"utf8"});
const seven = process.env.FRAME_7ZIP_PATH || "C:/Program Files/7-Zip/7z.exe";
const contents = run(seven, ["l", "-slt", artifact]);
assert.doesNotMatch(contents, /Path = (tools|mpv|url-tools)\\.*\.(dll|exe)$/im);
assert.match(run(seven, ["x","-so","-tPE",artifact,".rsrc\\MANIFEST\\1"]), /requestedExecutionLevel[^>]*level="requireAdministrator"/);
run(seven, ["x","-oarchive","-y",artifact]);
const embedded = join(target,"archive","$PLUGINSDIR/RuntimeSetup.exe");
assert.equal(hash(embedded), manifest.runtimeSetupSha256);
assert.equal(hash(join(work,"RuntimeSetup.exe")), manifest.runtimeSetupSha256);
const original = readFileSync(join(work,"installer.nsi"),"utf8");
const prepare = original.slice(original.indexOf("  InitPluginsDir\r\n  File"), original.indexOf("FunctionEnd", original.indexOf("  InitPluginsDir\r\n  File")));
assert.ok(prepare.includes("RuntimeSetup.exe"));
const resources = original.slice(original.indexOf("; Copy resources"), original.indexOf("WriteUninstaller ",original.indexOf("; Copy resources")));
assert.ok(resources.includes("CopyFileW"));
const harness = [
  'Unicode true', 'RequestExecutionLevel user', 'OutFile "check.exe"', 'SilentInstall silent',
  'Function .onInit', prepare, 'FunctionEnd', 'Section', '  StrCpy $INSTDIR "$EXEDIR\\Videotape Test"',
  '  SetOutPath $INSTDIR', resources, 'SectionEnd'
].join("\r\n");
writeFileSync(join(target,"check.nsi"),harness);
const compiler = join(process.env.LOCALAPPDATA,"tauri/NSIS/makensis.exe");
run(existsSync(compiler) ? compiler : "makensis.exe", ["/V2","/INPUTCHARSET","UTF8","check.nsi"]);
run(join(target,"check.exe"),["/S"]);
const installed = join(target, "Videotape Test");
const ffmpeg = join(installed,"tools/ffmpeg.exe");
assert.match(run(ffmpeg, ["-version"]), /ffmpeg version 9\.1/);
assert.match(run(join(installed,"tools/ffprobe.exe"),["-version"]), /ffprobe version 9\.1/);
assert.equal(readdirSync(join(installed,"tools")).filter(f=>f.endsWith(".dll")).length,7);
const mpv = JSON.parse(readFileSync(join(root,"native-engine/manifest.json")));
assert.equal(hash(join(installed, "mpv/libmpv-2.dll")),mpv.librarySha256);
const helpers = JSON.parse(readFileSync(join(root,"url-tools/manifest.json")));
for (const [file,sha] of Object.entries(helpers.files)) assert.equal(hash(join(installed,"url-tools",file)),sha);
assert.equal(hash(join(installed,"Explorer",manifest.provider.file)),manifest.provider.sha256);
assert.equal(hash(join(target,"archive/Explorer",manifest.provider.file)),manifest.provider.sha256);
assert.equal(hash(join(target,"archive/frame-review-player.exe")),manifest.executable.sha256);
run(seven,["x","-y","-o" + installed,artifact,"frame-review-player.exe"]);
console.log("PASS online bootstrap, pinned downloads, runtime placement and packaged app hashes");
console.log(installed);
