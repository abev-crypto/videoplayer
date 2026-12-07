import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const toolsDirectory = join(root, "media-tools");
export const toolsManifest = JSON.parse(readFileSync(join(toolsDirectory, "manifest.json"), "utf8"));
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");

/** One verified local copy; no machine installation, registry, or PATH writes. */
export async function prepareMediaTools(profile = "release") {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The media tools package requires Windows x64.");
  const runtime = join(toolsDirectory, "runtime");
  const expected = { ...toolsManifest.files, "LICENSE.txt": toolsManifest.licenseSha256 };
  if (!Object.entries(expected).every(([name, digest]) => existsSync(join(runtime, name)) && hash(join(runtime, name)) === digest)) {
    const cache = join(toolsDirectory, "cache");
    mkdirSync(cache, { recursive: true });
    const archive = join(cache, toolsManifest.asset);
    if (!existsSync(archive) || hash(archive) !== toolsManifest.archiveSha256) {
      const response = await fetch(toolsManifest.url);
      if (!response.ok) throw new Error(`Media tools download failed (${response.status}).`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== toolsManifest.archiveSha256) throw new Error("The media archive does not match its pinned hash.");
      writeFileSync(archive, bytes);
    }
    const extracted = join(toolsDirectory, "extracted");
    mkdirSync(extracted, { recursive: true });
    const prefix = toolsManifest.archiveDirectory;
    execFileSync("tar.exe", ["-xf", archive, "-C", extracted, ...Object.keys(toolsManifest.files).map(name => `${prefix}/bin/${name}`), `${prefix}/LICENSE.txt`], { windowsHide: true });
    mkdirSync(runtime, { recursive: true });
    for (const [name, digest] of Object.entries(expected)) {
      const source = join(extracted, prefix, name === "LICENSE.txt" ? name : `bin/${name}`);
      if (hash(source) !== digest) throw new Error(`The shipped media file is invalid: ${name}`);
      copyFileSync(source, join(runtime, name));
    }
  }
  for (const name of ["NOTICE.txt", "manifest.json"]) copyFileSync(join(toolsDirectory, name), join(runtime, name));
  writeFileSync(join(runtime, "build-configuration.txt"), execFileSync(join(runtime, "ffmpeg.exe"), ["-version"], { encoding: "utf8", windowsHide: true }));
  const destination = join(root, "src-tauri", "target", profile, "tools");
  mkdirSync(destination, { recursive: true });
  for (const name of [...Object.keys(expected), "NOTICE.txt", "manifest.json", "build-configuration.txt"]) {
    const source = join(runtime, name), target = join(destination, name);
    if (!existsSync(target) || hash(source) !== hash(target)) copyFileSync(source, target);
  }
  return runtime;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await prepareMediaTools(process.argv.includes("--debug") ? "debug" : "release");
  console.log("Prepared the pinned shared FFmpeg and FFprobe runtime.");
}
