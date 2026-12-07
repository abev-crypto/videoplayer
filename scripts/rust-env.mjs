import { existsSync } from "node:fs";
import { execFileSync, execSync } from "node:child_process";
import { join } from "node:path";
import { homedir } from "node:os";

// Keep machine-specific compiler discovery out of the application and package scripts.
export function prepareRustEnvironment() {
  let environment = { ...process.env };
  const cargoDirectory = [
    environment.CARGO_HOME && join(environment.CARGO_HOME, "bin"),
    join(homedir(), ".cargo", "bin"),
    join(
      homedir(),
      ".rustup",
      "toolchains",
      "stable-x86_64-pc-windows-msvc",
      "bin",
    ),
  ].find(
    (directory) =>
      directory &&
      existsSync(
        join(directory, process.platform === "win32" ? "cargo.exe" : "cargo"),
      ),
  );

  if (process.platform === "win32" && !hasCompilerLibraries(environment)) {
    const installer = join(
      environment["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
      "Microsoft Visual Studio",
      "Installer",
      "vswhere.exe",
    );
    if (existsSync(installer)) {
      try {
        const installations = JSON.parse(
          execFileSync(
            installer,
            [
              "-all",
              "-products",
              "*",
              "-requires",
              "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
              "-format",
              "json",
              "-utf8",
            ],
            { encoding: "utf8", windowsHide: true },
          ),
        );
        const usable = installations
          .filter(
            (instance) => instance.isComplete && !instance.isRebootRequired,
          )
          .sort((a, b) =>
            b.installationVersion.localeCompare(
              a.installationVersion,
              undefined,
              { numeric: true },
            ),
          );
        for (const instance of usable) {
          const setup = join(
            instance.installationPath,
            "Common7",
            "Tools",
            "VsDevCmd.bat",
          );
          if (!existsSync(setup)) continue;
          const output = execSync(
            `chcp 65001 >nul && call "${setup}" -no_logo -host_arch=x64 -arch=x64 >nul && set`,
            { encoding: "utf8", windowsHide: true, env: environment },
          );
          const configured = { ...environment };
          for (const line of output.split(/\r?\n/)) {
            const separator = line.indexOf("=");
            if (separator <= 0) continue;
            const key = line.slice(0, separator);
            const existing = Object.keys(configured).find(
              (candidate) => candidate.toLowerCase() === key.toLowerCase(),
            );
            configured[existing || key] = line.slice(separator + 1);
          }
          if (hasCompilerLibraries(configured)) {
            environment = configured;
            break;
          }
        }
      } catch (error) {
        console.warn(`Visual C++ environment discovery: ${error.message}`);
      }
    }
  }

  if (cargoDirectory) {
    const pathKey =
      Object.keys(environment).find((key) => key.toLowerCase() === "path") ||
      "PATH";
    environment[pathKey] =
      cargoDirectory +
      (process.platform === "win32" ? ";" : ":") +
      (environment[pathKey] || "");
  }
  return environment;
}

function hasCompilerLibraries(environment) {
  return Boolean(
    environment.VCToolsInstallDir &&
      existsSync(
        join(environment.VCToolsInstallDir, "lib", "x64", "msvcrt.lib"),
      ),
  );
}
