import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

// These crates omit the license file from their published crate archive.
const upstream = {
  exr:"johannesvollmer/exrs/773af1efd2a250f976601c8708ae980333e0c681/LICENSE.md",
  lebe:"johannesvollmer/lebe/ba4d7627603056f807b930b4e1022316f39d12bb/LICENSE-BSD-3-Clause",
  "alloc-stdlib":"dropbox/rust-alloc-no-stdlib/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE",
  "webview2-com":"wravery/webview2-rs/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE",
};
export async function notices(root) {
  const packages = new Map(), sections = [];
  for (const dir of ["src-tauri","windows-thumbnail"]) {
    const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1","--locked",
      "--filter-platform","x86_64-pc-windows-msvc","--manifest-path",dir + "/Cargo.toml"],
      {cwd:root, windowsHide:true, maxBuffer:32*1024*1024}));
    for (const pkg of metadata.packages) {
      if (pkg.source) packages.set(pkg.id, {...pkg,dir:dirname(pkg.manifest_path),
        sourceUrl:"https://crates.io/crates/" + pkg.name + "/" + pkg.version});
    }
  }
  for (const name of ["react","react-dom","scheduler","@tauri-apps/api"]) {
    const dir = join(root,"node_modules",name);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json")));
    packages.set(name,{...pkg,dir,sourceUrl:"https://www.npmjs.com/package/" + name + "/v/" + pkg.version});
  }
  for (const id of [...packages.keys()].sort()) {
    const pkg = packages.get(id);
    const lines = [pkg.name + " " + pkg.version, pkg.license, pkg.sourceUrl];
    for (const file of readdirSync(pkg.dir,{withFileTypes:true})) {
      if (file.isFile() && /^(licen[cs]e|unlicense|copying|notice|copyright)/i.test(file.name))
        lines.push(readFileSync(join(pkg.dir,file.name),"utf8").trim());
    }
    const path = upstream[pkg.name.startsWith("webview2-com") ? "webview2-com" : pkg.name];
    if (path && lines.length === 3) {
      const response = await fetch("https://raw.githubusercontent.com/" + path);
      if (!response.ok) throw Error("Could not retrieve license for " + pkg.name);
      lines.push(await response.text());
    }
    sections.push(lines.join("\n"));
  }
  sections.push("Tauri NSIS template\n" + readFileSync(join(root,"src-tauri/windows/TAURI-LICENSE-MIT"),"utf8"));
  return sections.join("\n\n" + "-".repeat(70) + "\n\n");
}
