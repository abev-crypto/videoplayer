import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../output/loading", import.meta.url)); mkdirSync(directory, { recursive: true });
const path = process.argv[2]; if (!path) throw new Error("Pass a source file to inspect without modifying it.");
const start = performance.now(), real = realpathSync(path), stat = statSync(real);
const report = { path: real, bytes: stat.size, modified: stat.mtime.toISOString(), fileCheckMs: performance.now() - start, probes: [] };
function run(executable, args) {
  const start = performance.now();
  const result = spawnSync(executable, args, { windowsHide: true, encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return { ms: performance.now() - start, status: result.status, error: result.error?.message ?? (result.status ? result.stderr.slice(-1500) : undefined), output: result.stdout };
}
for (let attempt = 0; attempt < 3; attempt++) {
  const result = run(process.env.FRAME_FFPROBE_PATH || "ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", real]);
  report.probes.push({ attempt, ms: result.ms, status: result.status, error: result.error });
  if (!result.status && result.output) report.metadata = JSON.parse(result.output);
  if (attempt === 0) {
    const first = run(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", real, "-map", "0:v:0", "-frames:v", "1", "-an", "-f", "null", "-"]);
    report.firstDecodedFrame = { ms: first.ms, status: first.status, error: first.error };
  }
}
writeFileSync(join(directory, "supplied-source.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, metadata: report.metadata ? { format: report.metadata.format, streams: report.metadata.streams.map(stream => ({ codec: stream.codec_name, type: stream.codec_type, profile: stream.profile, pix_fmt: stream.pix_fmt, width: stream.width, height: stream.height, fps: stream.avg_frame_rate, start: stream.start_time, duration: stream.duration, bit_rate: stream.bit_rate, tags: stream.tags, side_data_list: stream.side_data_list })) } : undefined }));
