import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { prepareMediaTools, toolsManifest } from './media-tools.mjs';
import { prepareIntegrationInclude } from './windows-integration.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const configuration = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const args = process.argv.slice(2);
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The Explorer thumbnail provider requires a Windows x64 build.');
async function run(script, parameters) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts', script), ...parameters], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${script} exited with ${code}.`)));
  });
}
await run('thumbnail.mjs', ['build', '--release', '--lib']);
const profile = args.includes('--debug') ? 'debug' : 'release';
const directory = join(root, 'src-tauri', 'target', profile);
mkdirSync(directory, { recursive: true });
await prepareMediaTools(profile);
const provider = prepareIntegrationInclude(root);
const explorer = join(directory, 'Explorer');
mkdirSync(explorer, { recursive: true });
for (const name of [provider.file, 'provider.json']) copyFileSync(join(root, 'windows-thumbnail/package', name), join(explorer, name));
const bundleOnly = args.includes('--bundle-only');
const buildArgs = args.filter(arg => !['--bundle-only', '--no-binary-patching'].includes(arg));
await run('desktop.mjs', bundleOnly
  ? ['bundle', '--no-binary-patching', ...buildArgs]
  : ['build', '--no-binary-patching', ...buildArgs]);
const output = join(root, 'release/windows');
mkdirSync(output, { recursive: true });
const artifact = readdirSync(join(directory, 'bundle/nsis')).find(name => name === `${configuration.productName}_${configuration.version}_x64-setup.exe`);
if (!artifact) throw new Error('The unified installer artifact was not produced.');
const filename = `${configuration.productName}-${configuration.version}-x64${profile === 'debug' ? '-debug' : ''}-setup.exe`;
copyFileSync(join(directory, 'bundle/nsis', artifact), join(output, filename));
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
writeFileSync(join(output, 'package-manifest.json'), JSON.stringify({
  installer: { file: filename, sha256: sha256(join(output, filename)), bytes: statSync(join(output, filename)).size },
  executable: { sha256: sha256(join(directory, 'frame-review-player.exe')), bytes: statSync(join(directory, 'frame-review-player.exe')).size },
  scope: 'All users; administrator confirmation; private/internal distribution',
  urlTools:JSON.parse(readFileSync(join(root,"url-tools/manifest.json"),"utf8")),
  provider, mediaTools: toolsManifest,
  nativeEngine: JSON.parse(readFileSync(join(root, 'native-engine/manifest.json'), 'utf8')),
  defaults: 'No UserChoice or extension-default changes; preserve third-party and other Windows thumbnail providers; replace only the known Windows MOV handler with an owned backup restored conditionally on uninstall',
  data: 'Reviews/settings retained on update and by default on uninstall; optional explicit Tauri delete-data choice',
}, null, 2) + '\n');
console.log(`Unified installer: ${join(output, filename)}`);
