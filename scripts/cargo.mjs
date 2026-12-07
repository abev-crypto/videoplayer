import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepareRustEnvironment } from "./rust-env.mjs";

const child = spawn("cargo", process.argv.slice(2), {
  cwd: fileURLToPath(new URL("../src-tauri", import.meta.url)),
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
