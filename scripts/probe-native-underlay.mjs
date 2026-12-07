import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { prepareRustEnvironment } from "./rust-env.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "output", "native-prototype"), sdk = join(directory, "webview2-sdk");
mkdirSync(directory, { recursive: true });
const executable = join(directory, "native-underlay-probe.exe");
const compiler = spawnSync("cl.exe", ["/nologo", "/EHsc", "/std:c++17", `/I${join(sdk, "build", "native", "include")}`,
  join(root, "tests", "native-underlay-probe.cpp"), `/Fe:${executable}`, `/Fo:${join(directory, "native-underlay-probe.obj")}`,
  "/link", "d3d11.lib", "dxgi.lib", "ole32.lib", "user32.lib", "gdi32.lib"], { env: prepareRustEnvironment(), windowsHide: true, encoding: "utf8" });
if (compiler.error || compiler.status) throw new Error(compiler.error?.message ?? compiler.stdout + compiler.stderr);
console.log("Built isolated stable WebView2 / D3D11 sibling composition probe.");
if (process.argv.includes("--run")) {
  const result = spawnSync(executable, [join(sdk, "build", "native", "x64", "WebView2Loader.dll"),
    join(directory, "underlay-webview-data"), join(directory, "native-underlay-proof.bmp")],
    { windowsHide: true, encoding: "utf8", timeout: 25_000 });
  writeFileSync(join(directory, "native-underlay-result.txt"), result.stdout + result.stderr);
  console.log(result.stdout);
  if (result.error || result.status) throw new Error(result.error?.message ?? `${result.stderr} (exit ${result.status})`);
}
