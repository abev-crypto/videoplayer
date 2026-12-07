import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { prepareRustEnvironment } from "./rust-env.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "output", "native-prototype"), sdk = join(directory, "webview2-sdk");
mkdirSync(directory, { recursive: true });
const executable = join(directory, "texture-stream-probe.exe");
const compiler = spawnSync("cl.exe", ["/nologo", "/EHsc", "/std:c++17", `/I${join(sdk, "build", "native", "include")}`,
  join(root, "tests", "texture-stream-probe.cpp"), `/Fe:${executable}`, `/Fo:${join(directory, "texture-stream-probe.obj")}`,
  "/link", "d3d11.lib", "dxgi.lib", "ole32.lib", "user32.lib"], { env: prepareRustEnvironment(), windowsHide: true, encoding: "utf8" });
if (compiler.error || compiler.status) throw new Error(compiler.error?.message ?? compiler.stdout + compiler.stderr);
console.log("Built isolated texture-stream capability probe.");
if (process.argv.includes("--run")) {
  const loader = join(sdk, "build", "native", "x64", "WebView2Loader.dll");
  if (!existsSync(loader)) throw new Error("Missing SDK WebView2Loader.dll.");
  const result = spawnSync(executable, [loader, join(directory, "webview-data")], { windowsHide: true, encoding: "utf8", timeout: 20_000 });
  writeFileSync(join(directory, "texture-stream-capability.txt"), result.stdout + result.stderr);
  console.log(result.stdout); if (result.error || result.status) throw new Error(result.error?.message ?? result.stderr);
}
