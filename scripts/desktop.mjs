import {prepareUrlTools} from './url-tools.mjs';
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { prepareRustEnvironment } from "./rust-env.mjs";
import { prepareNativeEngine } from "./native-engine.mjs";
import { prepareMediaTools } from "./media-tools.mjs";
import { prepareIntegrationInclude } from "./windows-integration.mjs";

const projectDirectory = fileURLToPath(new URL("..", import.meta.url));
const tauriCLI = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);
if (["dev", "build", "bundle"].includes(process.argv[2])) {
  await prepareUrlTools(process.argv[2] === "dev" || process.argv.includes("--debug") ? "debug" : "release");
  await prepareNativeEngine(process.argv[2] === "dev" || process.argv.includes("--debug") ? "debug" : "release");
  await prepareMediaTools(process.argv[2] === "dev" || process.argv.includes("--debug") ? "debug" : "release");
  if (!existsSync(fileURLToPath(new URL("../windows-thumbnail/target/release/frame_thumbnail_provider.dll", import.meta.url)))) {
    execFileSync(process.execPath, [fileURLToPath(new URL("./thumbnail.mjs", import.meta.url)), "build", "--release", "--lib"], { cwd: projectDirectory, stdio: "inherit", windowsHide: true });
  }
  prepareIntegrationInclude(projectDirectory, process.argv[2] === "dev" || process.argv.includes("--debug") ? "debug" : "release");
}
const child = spawn(process.execPath, [tauriCLI, ...process.argv.slice(2)], {
  cwd: projectDirectory,
  env: prepareRustEnvironment(),
  stdio: "inherit",
  windowsHide: true,
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
