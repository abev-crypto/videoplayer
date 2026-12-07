import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { prepareRustEnvironment } from "./rust-env.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "output", "native-prototype"), mpv = join(directory, "mpv");
mkdirSync(directory, { recursive: true });
const executable = join(directory, "native-texture-probe.exe");
const compiler = spawnSync("cl.exe", ["/nologo", "/EHsc", "/std:c++17", `/I${join(mpv, "include")}`,
  join(root, "tests", "native-texture-probe.cpp"), `/Fe:${executable}`, `/Fo:${join(directory, "native-texture-probe.obj")}`,
  "/link", "d3d11.lib", "dxgi.lib", "user32.lib", "psapi.lib"], { env: prepareRustEnvironment(), windowsHide: true, encoding: "utf8" });
if (compiler.error || compiler.status) throw new Error(compiler.error?.message ?? compiler.stdout + compiler.stderr);
console.log("Built isolated windowless libmpv D3D11 texture probe.");
if (process.argv[2]) {
  const result = spawnSync(executable, [join(mpv, "libmpv-2.dll"), process.argv[2]], { windowsHide: true, encoding: "utf8", timeout: 25_000 });
  writeFileSync(join(directory, "native-texture-result.txt"), result.stdout + result.stderr);
  writeFileSync(join(directory, `native-texture-result-${process.env.FRAME_PROBE_THREADS || "4"}-${process.env.FRAME_PROBE_SLICE ? "slice" : "auto"}.txt`), result.stdout + result.stderr);
  console.log(result.stdout); if (result.error || result.status) throw new Error(result.error?.message ?? result.stderr + ` (exit${result.status})`);
}
