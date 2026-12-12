import { notices } from "./notices.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = file => readFileSync(join(root, file), "utf8");
const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
const nsis = join(root, "src-tauri/target/release/nsis/x64");
const output = join(root, "release/online");
mkdirSync(output, {recursive:true});
mkdirSync(join(root, "output"), {recursive:true});
const work = mkdtempSync(join(root, "output/online-"));
const internal = JSON.parse(read("release/windows/package-manifest.json"));
const version = JSON.parse(read("src-tauri/tauri.conf.json")).version;
const filename = "Videotape-" + version + "-x64-setup.exe";
assert.equal(internal.installer.file, filename);
assert.equal(sha(join(root, "release/windows", filename)), internal.installer.sha256);

const ffmpeg = {
  version: "9.1", license: "GPL-3.0-or-later",
  url: "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build-shared.zip",
  archiveSha256: "d010a19b78d5eae62dca8d4c7f195acd56dae8ed6fb85f72821edd9437da2898"
};
const mpv = JSON.parse(read("native-engine/manifest.json"));
const helpers = JSON.parse(read("url-tools/manifest.json"));
const yt = helpers.downloads.find(f => f.name === "yt-dlp.exe");
const deno = helpers.downloads.find(f => f.name === "deno.zip");
const runtime = new Set();
function download(label, url, digest, entries) {
  assert.ok(url.startsWith("https://github.com/"));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const plan = [label, url, digest];
  for (const [entry, dest] of entries) {
    assert.match(dest, /^(mpv|tools|url-tools)\\[\w.-]+$/);
    assert.ok(!runtime.has(dest));
    runtime.add(dest);
    if (entry) plan.push(entry);
    plan.push(dest);
  }
  return plan.join("\t");
}
const prefix = "ffmpeg-9.1-full_build-shared/";
const plan = [
  download("FFmpeg", ffmpeg.url, ffmpeg.archiveSha256, [
    ...Object.keys(internal.mediaTools.files).map(name => [prefix + "bin/" + name, "tools\\" + name]),
    [prefix + "LICENSE", "tools\\LICENSE.txt"]
  ]),
  download("libmpv", mpv.url, mpv.archiveSha256, [["libmpv-2.dll", "mpv\\libmpv-2.dll"]]),
  download("yt-dlp", yt.url, yt.sha256, [["", "url-tools\\yt-dlp.exe"]]),
  download("Deno", deno.url, deno.sha256, [["deno.exe", "url-tools\\deno.exe"]]),
];
writeFileSync(join(work, "downloads.tsv"), plan.join("\n"));
const helper = join(work, "RuntimeSetup.exe");
execFileSync(join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), [
  "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/out:" + helper,
  "/resource:downloads.tsv,Downloads", "/r:System.IO.Compression.dll", join(root, "scripts/online/RuntimeSetup.cs")
], {cwd:work, stdio:"inherit", windowsHide:true});

write(join(work, "ffmpeg.json"), ffmpeg);
const credits = await notices(root);
writeFileSync(join(work, "NOTICE.txt"), "Videotape Setup downloads the unmodified runtime components from their upstream releases.\r\n" +
  [ffmpeg.url, mpv.url, yt.url, deno.url].join("\r\n") + "\r\nSee the included license texts and manifests.\r\n\r\n" + credits);

// Keep the standard installer, registration, upgrade and exact uninstall list.
// Prepare all four downloads before the installer can remove an earlier version.
let script = read("src-tauri/target/release/nsis/x64/installer.nsi");
assert.ok(script.includes('!define VERSION "' + version + '"'));
// Optionally take the native executable and shell extension from a verified
// CI build. The provider filename is content-addressed, including in cleanup.
const ci = process.argv[2] && resolve(process.argv[2]);
const manifest = ci ? JSON.parse(readFileSync(join(ci, "package-manifest.json"), "utf8")) : internal;
assert.equal(manifest.installer.file, filename);
const payload = ci || join(root, "src-tauri/target/release");
assert.match(manifest.provider.file, /^frame_thumbnail_provider-[a-f0-9]{16}\.dll$/);
assert.equal(sha(join(payload, "frame-review-player.exe")), manifest.executable.sha256);
assert.equal(sha(join(payload, "Explorer", manifest.provider.file)), manifest.provider.sha256);
const { file, sha256 } = manifest.provider;
assert.deepEqual(JSON.parse(readFileSync(join(payload, "Explorer/provider.json"), "utf8")), {file, sha256});
assert.deepEqual(manifest.provider.extensions, internal.provider.extensions);
if (ci) {
  const source = join(root, "src-tauri/windows");
  for (const name of ["hooks.nsh", "integration.generated.nsh", "file-types.generated.nsh"]) {
    const include = readFileSync(join(source, name), "utf8");
    writeFileSync(join(work, name), include.replaceAll(internal.provider.file, manifest.provider.file));
  }
  script = script.replace(join(source, "hooks.nsh"), join(work, "hooks.nsh"))
    .replace(/^!define MAINBINARYSRCPATH .*$/m, '!define MAINBINARYSRCPATH "' + join(ci, "frame-review-player.exe") + '"')
    .replaceAll(internal.provider.file, manifest.provider.file);
  assert.ok(script.includes(join(work, "hooks.nsh")));
  if (!existsSync(join(ci, "WebView2Loader.dll")))
    script = script.replace(/^.*WebView2Loader\.dll.*$/gm, "");
}
const prepare = [
  "  InitPluginsDir",
  '  File "/oname=$PLUGINSDIR\\RuntimeSetup.exe" "' + helper + '"',
  "  ClearErrors",
  "  IfSilent quiet interactive",
  "  quiet:",
  '    ExecWait \'"$PLUGINSDIR\\RuntimeSetup.exe" /quiet\' $0',
  "    Goto prepared",
  "  interactive:",
  '    MessageBox MB_OKCANCEL "Videotape will download FFmpeg, libmpv, yt-dlp and Deno from GitHub and check their SHA-256 hashes before installation. An Internet connection is required." IDOK +2',
  "    Abort",
  '    ExecWait \'"$PLUGINSDIR\\RuntimeSetup.exe"\' $0',
  "  prepared:",
  "  IfErrors failed",
  "  StrCmp $0 0 ready",
  "  failed:",
  "    SetErrorLevel 1",
  "    Abort",
  "  ready:",
].join("\r\n");
script = script.replace(/FunctionEnd\s+Section WebView2/, prepare + "\r\nFunctionEnd\r\n\r\nSection WebView2");
assert.ok(script.includes("RuntimeSetup.exe"));
script = script.replace(/^[ \t]*File \/a "\/oname=([^"]+)" "([^"]+)"[ \t]*\r?$/gm, (line, dest, src) => {
  if (ci && (dest.startsWith("Explorer\\") || dest === "WebView2Loader.dll"))
    return line.replace(src, join(ci, dest));
  if (runtime.delete(dest)) return [
    '    System::Call \'kernel32::CopyFileW(w "$PLUGINSDIR\\runtime\\' + dest + '", w "$INSTDIR\\' + dest + '", i 0) i.r0\'',
    "    StrCmp $0 1 +4",
    '    MessageBox MB_ICONSTOP "Could not install ' + dest + '." /SD IDOK',
    "    SetErrorLevel 1",
    "    Abort",
  ].join("\r\n");
  if (dest === "tools\\build-configuration.txt") return "";
  if (dest === "tools\\manifest.json") return line.replace(src, join(work, "ffmpeg.json"));
  if (dest === "tools\\NOTICE.txt") return line.replace(src, join(work, "NOTICE.txt"));
  if (dest === "url-tools\\NOTICE.txt") {
    writeFileSync(join(work, "url-notice.txt"), "See tools/NOTICE.txt and the included URL helper licenses.\r\n");
    return line.replace(src, join(work, "url-notice.txt"));
  }
  return line;
});
assert.equal(runtime.size, 0, "Unexpected resource layout. Rebuild the internal installer first.");
assert.doesNotMatch(script, /File .*\/oname=(tools|url-tools|mpv)\\[^"]+\.(exe|dll)"/i);
const compiled = join(work, "installer.nsi");
for (const name of ["utils.nsh","FileAssociation.nsh"]) copyFileSync(join(nsis, name), join(work, name));
writeFileSync(compiled, script);
const makensis = join(process.env.LOCALAPPDATA, "tauri/NSIS/makensis.exe");
execFileSync(existsSync(makensis) ? makensis : "makensis.exe", ["/V2", "/INPUTCHARSET", "UTF8", compiled],
  {cwd:work, windowsHide:true, stdio:"inherit"});
const installer = join(output, filename);
copyFileSync(join(work, "nsis-output.exe"), installer);
write(join(output, "package-manifest.json"), {
  version, installer: {file:filename, bytes:readFileSync(installer).length, sha256:sha(installer)},
  runtimeSetupSha256:sha(helper), scope:"Windows x64 online setup, requires administrator confirmation",
  downloads: [ffmpeg, mpv, yt, deno], provider:manifest.provider, executable:manifest.executable,
});
console.log("Online installer", installer);
console.log("Build directory", work);
