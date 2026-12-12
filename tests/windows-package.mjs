import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { toolsManifest } from "../scripts/media-tools.mjs";
import {urlToolsManifest} from '../scripts/url-tools.mjs';
import {prepareRustEnvironment} from '../scripts/rust-env.mjs';

const root = fileURLToPath(new URL("..", import.meta.url));
const artifact = process.argv[2];
const output = join(root, "output", `package-verification-${Date.now()}`);
mkdirSync(output, { recursive: true });
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
let packageRoot = join(root, "src-tauri/target/release");
const sevenZip = [process.env.FRAME_7ZIP_PATH, "C:/Program Files/7-Zip/7z.exe"].find(path => path && existsSync(path));
if (artifact) {
  if (!sevenZip) throw new Error("7-Zip is needed to inspect the installer without running it.");
  packageRoot = join(output, "extracted");
  execFileSync(sevenZip, ["x", "-y", `-o${packageRoot}`, artifact], { windowsHide: true, stdio: "pipe" });
  assert.equal(hash(join(packageRoot, "frame-review-player.exe")), hash(join(root, "src-tauri/target/release/frame-review-player.exe")), "The installer must contain the current release executable.");
}

const config = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
assert.equal(config.bundle.windows.nsis.installMode, "perMachine");
assert.equal(config.bundle.windows.webviewInstallMode.type, "embedBootstrapper");
const tools = join(packageRoot, "tools");
for (const [file, digest] of Object.entries(toolsManifest.files)) assert.equal(hash(join(tools, file)), digest, file);
assert.equal(hash(join(tools, "LICENSE.txt")), toolsManifest.licenseSha256);
assert.ok(!existsSync(join(tools, "ffplay.exe")));
assert.ok(readFileSync(join(tools, "NOTICE.txt"), "utf8").includes("NOT been assembled"));
const shared = readdirSync(tools).filter(file => file.endsWith(".dll"));
assert.equal(shared.length, 7);
console.log("PASS pinned FFmpeg/FFprobe share exactly one library set with licenses and provenance");

const manifest = JSON.parse(readFileSync(join(packageRoot, "Explorer/provider.json"), "utf8"));
assert.match(manifest.sha256, /^[a-f0-9]{64}$/);
assert.equal(manifest.file, `frame_thumbnail_provider-${manifest.sha256.slice(0, 16)}.dll`);
assert.equal(hash(join(packageRoot, "Explorer", manifest.file)), manifest.sha256);
const mpv = JSON.parse(readFileSync(join(root, "native-engine/manifest.json"), "utf8"));
assert.equal(hash(join(packageRoot, "mpv/libmpv-2.dll")), mpv.librarySha256);
assert.ok(existsSync(join(packageRoot, "mpv/LICENSE.LGPL")));
console.log("PASS native engine and content-hashed Explorer provider are present in the same package");
const urlHelpers=join(packageRoot,'url-tools');
for(const [file,digest]of Object.entries(urlToolsManifest.files))assert.equal(hash(join(urlHelpers,file)),digest,file);
assert.ok(!existsSync(join(urlHelpers,'deno.zip')));
assert.equal(execFileSync(join(urlHelpers,'yt-dlp.exe'),['--version'],{windowsHide:true,encoding:'utf8'}).trim(),urlToolsManifest.ytDlpVersion);
assert.match(execFileSync(join(urlHelpers,'deno.exe'),['--version'],{windowsHide:true,encoding:'utf8'}),new RegExp(urlToolsManifest.denoVersion.replaceAll('.','\\.')));
console.log('PASS pinned URL helpers, licenses and notices run without an installed Python or JavaScript runtime');

const cleanEnvironment = { ...process.env, PATH: join(process.env.SystemRoot || "C:/Windows", "System32"), FRAME_FFMPEG_PATH: "", FRAME_FFPROBE_PATH: "" };
const ffmpeg = (args) => execFileSync(join(tools, "ffmpeg.exe"), ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { env: cleanEnvironment, windowsHide: true, timeout: 15000 });
const fixture = join(output, "Video-日本語.mp4");
ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", fixture]);
const metadata = JSON.parse(execFileSync(join(tools, "ffprobe.exe"), ["-v", "error", "-show_streams", "-of", "json", fixture], { env: cleanEnvironment, encoding: "utf8", windowsHide: true, timeout: 15000 }));
assert.equal(metadata.streams.find(stream => stream.codec_type === "video").width, 320);
assert.equal(metadata.streams.find(stream => stream.codec_type === "audio").codec_name, "aac");
ffmpeg(["-ss", "0.2", "-i", fixture, "-frames:v", "1", join(output, "frame.png")]);
ffmpeg(["-i", fixture, "-vf", "fps=5,scale=160:-1", join(output, "clip.gif")]);
console.log("PASS bundled tools decode/probe/PNG/GIF/H264/AAC with no installed FFmpeg in PATH");

const hook = readFileSync(join(root, "src-tauri/windows/hooks.nsh"), "utf8");
assert.ok(hook.includes("--register-machine-shell"));
assert.ok(hook.includes("--unregister-machine-shell"));
assert.ok(hook.includes('Delete /REBOOTOK "$INSTDIR\\Explorer\\${FRAME_PROVIDER_FILE}"'));
assert.ok(!/WriteReg\w*[^\n]*UserChoice/i.test(hook));
assert.ok(!/RMDir\s+\/r/i.test(hook));
console.log("PASS installer hooks contain owned registration and exact delayed DLL cleanup, without recursive data removal");
const generated=readFileSync(join(root,'src-tauri/target/release/nsis/x64/installer.nsi'),'utf8');
assert.match(generated,/!define PRODUCTNAME "Videotape"/);assert.match(generated,/!define UPGRADEPRODUCTNAME "FRAME"/);
const defaults=generated.slice(generated.indexOf('${If} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"'),generated.indexOf('Call RestorePreviousInstallLocation')+'Call RestorePreviousInstallLocation'.length);
assert.match(defaults,/\$PROGRAMFILES64\\\$\{PRODUCTNAME\}/);assert.ok(!defaults.includes('${UPGRADEPRODUCTNAME}'));
assert.match(generated,/Function RestorePreviousInstallLocation\s+ReadRegStr \$4 SHCTX "\$\{MANUPRODUCTKEY\}" ""\s+StrCmp \$4 "" \+2 0\s+StrCpy \$INSTDIR \$4/);
assert.match(generated,/Page custom FrameFileTypesCreate FrameFileTypesLeave/);assert.match(generated,/Function \.onInit[\s\S]*Call FrameFileTypesLoad/);const choices=readFileSync(join(root,'src-tauri/windows/file-types.generated.nsh'),'utf8');for(const extension of readFileSync(join(root,'src-tauri/src/video_files.rs'),'utf8').match(/SUPPORTED_EXTENSIONS[^=]*=\s*&\[([\s\S]*?)\]/)[1].matchAll(/"([a-z0-9]+)"/g))assert.ok(choices.includes('FrameType_'+extension[1]));assert.match(hook,/--file-types=\$FrameFileTypes/);console.log('PASS generated installer preserves upgrade location and offers the complete native extension list independently of Windows defaults');
if (artifact) {
  const executionManifest = join(output, "installer.manifest");
  try {
    execFileSync("mt.exe", ["-nologo", "-inputresource:" + artifact + ";#1", "-out:" + executionManifest],
      {env:prepareRustEnvironment(), windowsHide:true, stdio:"pipe"});
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // GNU toolchains may lack the Windows SDK. Read the same RT_MANIFEST #1
    // directly from the PE resources, independent of the NSIS payload.
    const xml = execFileSync(sevenZip, ["x", "-tPE", "-so", artifact, ".rsrc\\MANIFEST\\1"],
      {windowsHide:true, stdio:"pipe"});
    writeFileSync(executionManifest, xml);
  }
  assert.match(readFileSync(executionManifest,'utf8'),/requestedExecutionLevel[^>]*level="requireAdministrator"/);
  console.log('PASS actual installer execution manifest requests administrator confirmation');
}
writeFileSync(join(output, "result.json"), JSON.stringify({ artifact: artifact ?? null, artifactSha256: artifact ? hash(artifact) : null, provider: manifest, tools: toolsManifest.version, checks: artifact?7:6 }, null, 2));
console.log(`Package proof: ${output}`);
