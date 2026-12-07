import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "performance");
mkdirSync(output, { recursive: true });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const active = execFileSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true }).trim();
assert.equal(Number(active), 0, "Close FRAME before performance sampling.");
const child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [join(root, "output", "playwright", "features-日本語.mp4")], {
  cwd: root, windowsHide: true, env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9228 --remote-debugging-address=127.0.0.1" },
});
let browser, page;
function sample() {
  const command = `$rows = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId); $ids = [System.Collections.Generic.HashSet[int]]::new(); [void]$ids.Add(${child.pid}); do { $changed = $false; foreach ($row in $rows) { if ($ids.Contains([int]$row.ParentProcessId) -and $ids.Add([int]$row.ProcessId)) { $changed = $true } } } while ($changed); $items = @(foreach ($id in $ids) { $process = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($process) { [pscustomobject]@{ name = $process.ProcessName; cpu = $process.TotalProcessorTime.TotalMilliseconds; working = $process.WorkingSet64; private = $process.PrivateMemorySize64 } } }); ConvertTo-Json -InputObject $items -Compress`;
  const processes = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", windowsHide: true }));
  return { at: performance.now(), count: processes.length, processes, cpu: processes.reduce((sum, item) => sum + item.cpu, 0), working: processes.reduce((sum, item) => sum + item.working, 0), private: processes.reduce((sum, item) => sum + item.private, 0) };
}
function interval(before, after) {
  const cpuMs = after.cpu - before.cpu, elapsed = after.at - before.at;
  return { processes: after.count, elapsedMs: Math.round(elapsed), cpuMs: Math.round(cpuMs), oneLogicalCorePercent: Number((cpuMs / elapsed * 100).toFixed(2)), privateMiB: Number((after.private / 1048576).toFixed(1)), summedWorkingSetMiB: Number((after.working / 1048576).toFixed(1)) };
}
try {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch("http://127.0.0.1:9228/json/version")).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited during performance startup.");
    await wait(200);
  }
  browser = await chromium.connectOverCDP("http://127.0.0.1:9228");
  page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => document.querySelector(".primary-slot video")?.readyState >= 2);
  await page.evaluate(() => { const video = document.querySelector(".primary-slot video"); video.pause(); video.currentTime = 1; });
  await wait(3000);
  const idleBefore = sample(); await wait(3000); const idleAfter = sample();
  const framesBefore = await page.evaluate(() => { const video = document.querySelector(".primary-slot video"); video.playbackRate = 1; void video.play(); return video.getVideoPlaybackQuality().totalVideoFrames; });
  const playingBefore = sample(); await wait(3000); const playingAfter = sample();
  const frames = await page.evaluate(() => { const video = document.querySelector(".primary-slot video"); video.pause(); return video.getVideoPlaybackQuality().totalVideoFrames; }) - framesBefore;
  assert.ok(frames > 30, "Playback must actually decode video during sampling.");
  const report = { fixture: "640x360 H.264/AAC, 30fps, local file, 1x", metric: "FRAME and descendant WebView2 processes; private bytes and summed working sets; CPU normalized to one logical core. Debugging connection is enabled during sampling.", idle: interval(idleBefore, idleAfter), playing: interval(playingBefore, playingAfter), decodedFrames: frames };
  writeFileSync(join(output, "native-performance.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:window|close"));
  for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(100);
  assert.notEqual(child.exitCode, null);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child.exitCode === null) child.kill();
}
