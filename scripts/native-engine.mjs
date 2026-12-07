import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "native-engine");
const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
const sha256 = path => createHash("sha256").update(readFileSync(path)).digest("hex");

/** Pinned application-local engine; no PATH, registry or system installation changes. */
export async function prepareNativeEngine(profile = "release") {
  if (process.platform !== "win32" || process.arch !== "x64") return;
  const runtime = join(directory, "runtime");
  const library = join(runtime, "libmpv-2.dll");
  if (!existsSync(library) || sha256(library) !== manifest.librarySha256) {
    const cache = join(directory, "cache");
    mkdirSync(cache, { recursive: true });
    const archive = join(cache, manifest.asset);
    const prototype = join(root, "output", "native-prototype", manifest.asset);
    if (!existsSync(archive) && existsSync(prototype) && sha256(prototype) === manifest.archiveSha256)
      copyFileSync(prototype, archive);
    if (!existsSync(archive) || sha256(archive) !== manifest.archiveSha256) {
      const response = await fetch(manifest.url);
      if (!response.ok) throw new Error(`Native engine download failed (${response.status}).`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== manifest.archiveSha256)
        throw new Error("The native engine archive does not match the pinned release.");
      writeFileSync(archive, bytes);
    }
    mkdirSync(runtime, { recursive: true });
    execFileSync("tar.exe", ["-xf", archive, "-C", runtime, "libmpv-2.dll", "LICENSE.LGPL"], { windowsHide: true });
    if (sha256(library) !== manifest.librarySha256) throw new Error("The native library hash is invalid.");
  }
  const target = join(root, "src-tauri", "target", profile, "mpv");
  mkdirSync(target, { recursive: true });
  for (const name of ["libmpv-2.dll", "LICENSE.LGPL"]) {
    const source = join(runtime, name), destination = join(target, name);
    if (!existsSync(destination) || sha256(destination) !== sha256(source)) copyFileSync(source, destination);
  }
  for (const name of ["NOTICE.txt", "manifest.json"])
    copyFileSync(join(directory, name), join(target, name));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await prepareNativeEngine(process.argv.includes("--debug") ? "debug" : "release");
  console.log("Prepared the verified application-local native playback engine.");
}
