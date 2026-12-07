import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The Explorer component requires Windows x64.');
async function run(command, args) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Component packaging failed (${code}).`)));
  });
}
await run(process.execPath, [join(root, 'scripts/thumbnail.mjs'), 'build', '--release', '--lib']);
const compiler = [process.env.FRAME_MAKENSIS_PATH, join(process.env.LOCALAPPDATA || '', 'tauri/NSIS/makensis.exe')].find(path => path && existsSync(path));
if (!compiler) throw new Error('Build the normal Windows package once to obtain the verified NSIS tools, or set FRAME_MAKENSIS_PATH.');
const clsid = readFileSync(join(root, 'windows-thumbnail/src/lib.rs'), 'utf8').match(/pub const CLSID_TEXT: &str = "([^"]+)"/)?.[1];
const owner = readFileSync(join(root, 'src-tauri/src/shell_integration.rs'), 'utf8').match(/const OWNER: &str = "([^"]+)"/)?.[1];
if (!clsid || !owner) throw new Error('The provider identity/ownership contract could not be read.');
const directory = join(root, 'release/windows');
mkdirSync(directory, { recursive: true });
await run(compiler, [
  `/DPROVIDER_CLSID=${clsid}`,
  `/DCOMPONENT_OWNER=${owner}`,
  `/DPROVIDER_DLL=${join(root, 'windows-thumbnail/target/release/frame_thumbnail_provider.dll')}`,
  `/DOUTPUT_FILE=${join(directory, 'Videotape-Explorer-Thumbnails-1.0.0-x64-setup.exe')}`,
  join(root, 'windows-thumbnail/installer.nsi'),
]);
