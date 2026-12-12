import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
if (args.some(arg => !["--native", "--help", "--list"].includes(arg))) {
  console.error("Usage: node scripts/test-ui.mjs [--native] [--list]"); process.exit(2);
}
if (args.includes("--help")) {
  console.log("Default: headless browser App/components with controlled desktop adapters; never launches Videotape.");
  console.log("--native: serial tests of the built Windows app; close Videotape first. FRAME_NATIVE_SOURCE is passed through unchanged.");
  console.log("--list: print selected scripts without running them."); process.exit(0);
}
const native = args.includes("--native");
const tests = native ? ["backlog-native", "backlog-window-native", "native-settings", "loading-cancellation", "native-pause", "fullscreen-window-native", "slider-pointer-native", "wheel-zoom-native", "hover-chrome-native", "image-viewer-native", "comparison-group-native", "url-performance-native"]
  : ["notification-browser", "workspace-browser", "todo-browser", "notes-url-browser", "interface-browser", "annotation-chrome-browser", "annotation-text-browser", "presentation-browser", "tabs-browser", "interaction-browser", "pen-browser", "editing-browser", "drag-disable-browser", "video-gestures-browser", "simple-chrome-browser", "interaction-steps-browser", "comparison-browser", "native-transport-intent-browser", "hud-scene-browser", "letterbox-browser", "thumbnail-browser", "glass-browser", "playback-range-browser", "preferences-browser", "source-view-browser", "shortcuts-browser", "timeline-browser", "controls-browser", "widgets-browser", "taskbar-browser", "drop-routing-browser", "numeric-browser", "save-failure-browser", "loading-browser", "fullscreen-chrome-browser", "focus-browser", "review-presentation-browser", "slider-pointer-browser", "motion-settings-browser", "hud-details-browser", "tab-reorder-browser", "media-drop-browser"];
console.log(native ? "Native UI acceptance: actual built Videotape, one test process at a time." : "Browser UI acceptance: actual App/components, mocked desktop boundaries; no Videotape window.");
if (args.includes("--list")) { tests.forEach(test => console.log(`tests/${test}.mjs`)); process.exit(0); }
for (const test of tests) {
  console.log(`\nRunning ${test}`);
  const result = spawnSync(process.execPath, [join(root, "tests", `${test}.mjs`)], { cwd: root, env: process.env, stdio: "inherit", windowsHide: true });
  if (result.error) { console.error(result.error.message); process.exit(1); }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`\nPASS ${tests.length} ${native ? "native" : "browser"} UI scripts.`);
