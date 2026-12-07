import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, delimiter } from 'node:path';
import { prepareRustEnvironment } from './rust-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = join(root, 'output', 'shell-verification');
mkdirSync(directory, { recursive: true });
const active = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process -Name frame-review-player -ErrorAction SilentlyContinue | Measure-Object).Count'], { encoding: 'utf8', windowsHide: true }).trim();
if (Number(active) !== 0 && !process.env.FRAME_VERIFY_DIRECT_ONLY) throw new Error('Close Videotape first. Shell verification must run independently of the player process.');
const engine = process.env.FRAME_FFMPEG_PATH || (process.env.PATH || '').split(delimiter).map(path => join(path, 'ffmpeg.exe')).find(path => existsSync(path));
if (!engine) throw new Error('FFmpeg is required for native codec verification.');
const formats = [['mp4', 'libx264'], ['webm', 'libvpx-vp9'], ['mkv', 'ffv1'], ['avi', 'ffv1']];
const fixtures = formats.map(([extension, codec]) => {
  const filename = join(directory, `Video-日本語-${codec}.${extension}`);
  execFileSync(engine, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=1', '-c:v', codec, filename], { windowsHide: true });
  return filename;
});
async function cargo(args) {
  await new Promise((resolve, reject) => {
    const child = spawn('cargo', args, {
      cwd: join(root, 'windows-thumbnail'), env: { ...prepareRustEnvironment(), FRAME_VERIFY_OUTPUT_DIR: directory }, stdio: 'inherit', windowsHide: true,
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Native shell verification failed (${code}).`)));
  });
}
await cargo(['build', '--release', '--lib']);
const builtDll = join(root, 'windows-thumbnail', 'target', 'release', 'frame_thumbnail_provider.dll');
const clsid = readFileSync(join(root, 'windows-thumbnail/src/lib.rs'), 'utf8').match(/pub const CLSID_TEXT: &str = "([^"]+)"/)?.[1];
const owner = readFileSync(join(root, 'src-tauri/src/shell_integration.rs'), 'utf8').match(/const OWNER: &str = "([^"]+)"/)?.[1];
if (!clsid || !owner) throw new Error('The component identity/ownership contract could not be read.');
const machine = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', `$key=Get-ItemProperty -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\Software\\Classes\\CLSID\\${clsid}' -ErrorAction SilentlyContinue; $server=Get-ItemProperty -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\Software\\Classes\\CLSID\\${clsid}\\InprocServer32' -ErrorAction SilentlyContinue; @{exists=($null -ne $key);owner=$key.'FRAME.Owner';scope=$key.'FRAME.Scope';path=$server.'(default)'} | ConvertTo-Json -Compress`], { encoding: 'utf8', windowsHide: true }));
let dll;
if (machine.exists) {
  if (machine.owner !== owner || machine.scope !== 'machine' || !existsSync(machine.path || '')) throw new Error('An unrelated or incomplete machine component occupies this CLSID; nothing will be overwritten.');
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  if (hash(machine.path) !== hash(builtDll)) throw new Error('The installed component differs from the current build. Reinstall its matching package before acceptance.');
  dll = machine.path;
  console.log('Using the actual installed Program Files component.');
} else {
  if (process.env.FRAME_VERIFY_MACHINE_REQUIRED) throw new Error('The optional machine component is not installed.');
  dll = join(directory, 'verification-provider.dll');
  copyFileSync(builtDll, dll);
}
await cargo(['run', '--release', '--bin', 'verify', '--', dll, engine, ...fixtures]);
