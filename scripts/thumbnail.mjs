import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareRustEnvironment } from './rust-env.mjs';

const directory = fileURLToPath(new URL('../windows-thumbnail', import.meta.url));
const args = process.argv.slice(2);
const child = spawn('cargo', args.length ? args : ['build', '--release'], {
  cwd: directory, env: prepareRustEnvironment(), stdio: 'inherit', windowsHide: true,
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
