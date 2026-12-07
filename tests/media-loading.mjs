import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, closeSync, readSync, statSync, writeSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "output", "loading"); mkdirSync(directory, { recursive: true });
const ffmpeg = process.env.FRAME_FFMPEG_PATH || "ffmpeg", ffprobe = process.env.FRAME_FFPROBE_PATH || "ffprobe";
function run(executable, args) {
  const start = performance.now();
  const result = spawnSync(executable, args, { windowsHide: true, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 120_000 });
  if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr);
  return { ms: performance.now() - start, output: result.stdout };
}
const base = join(directory, "h264-tail.mov"), sparse = join(directory, "h264-512MiB-tail.mov"), prores = join(directory, "prores-1080p.mov");
if (!existsSync(base)) run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", base]);
if (!existsSync(sparse)) {
  const input = openSync(base, "r"); let offset = 0, movie;
  while (offset < statSync(base).size) {
    const header = Buffer.alloc(16); readSync(input, header, 0, 16, offset);
    const size = header.readUInt32BE(0) === 1 ? Number(header.readBigUInt64BE(8)) : header.readUInt32BE(0);
    if (header.toString("ascii", 4, 8) === "moov") { movie = { offset, size }; break; }
    offset += size;
  }
  if (!movie || movie.offset + movie.size !== statSync(base).size) throw new Error("Fixture requires a final moov atom.");
  const data = Buffer.alloc(movie.size); readSync(input, data, 0, data.length, movie.offset); closeSync(input);
  copyFileSync(base, sparse);
  const output = openSync(sparse, "r+");
  const padding = 512 * 1024 * 1024, free = Buffer.alloc(8); free.writeUInt32BE(padding); free.write("free", 4);
  writeSync(output, free, 0, free.length, movie.offset);
  writeSync(output, data, 0, data.length, movie.offset + padding); closeSync(output);
}
if (!existsSync(prores)) run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=24:d=8", "-c:v", "prores_ks", "-profile:v", "3", "-threads", "2", "-pix_fmt", "yuv422p10le", prores]);
const files = [base, sparse, prores];
if (process.env.FRAME_LOADING_FILE) files.push(process.env.FRAME_LOADING_FILE);
const report = [];
for (const file of files) {
  const checks = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const start = performance.now(); statSync(file);
    const statMs = performance.now() - start;
    const ordinary = run(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
    const header = run(ffprobe, ["-v", "error", "-nofind_stream_info", "-show_streams", "-show_format", "-of", "json", file]);
    const firstFrame = attempt === 0 ? run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", file, "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"]).ms : undefined;
    checks.push({ statMs, ordinaryMs: ordinary.ms, headerMs: header.ms, firstFrameMs: firstFrame });
    if (attempt === 0) {
      const data = JSON.parse(header.output), stream = data.streams.find(stream => stream.codec_type === "video");
      report.push({ file, bytes: statSync(file).size, header: { codec: stream.codec_name, width: stream.width, height: stream.height, fps: stream.avg_frame_rate, duration: data.format.duration, start: data.format.start_time, audio: data.streams.some(stream => stream.codec_type === "audio") }, checks });
    }
  }
}
writeFileSync(join(directory, "phases.json"), JSON.stringify(report, null, 2));
for (const item of report) console.log(JSON.stringify(item));
if (process.env.FRAME_LOADING_COMPATIBILITY === "1") {
  const h264 = join(directory, "h264-1080p-pcm.mov"), hevc = join(directory, "hevc-720p.mov");
  if (!existsSync(h264)) run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=24:d=8", "-f", "lavfi", "-i", "sine=frequency=440:duration=8", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "0", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", h264]);
  if (!existsSync(hevc)) run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24:d=2", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "pools=2:frame-threads=2", "-tag:v", "hvc1", hevc]);
  const compatibility = [];
  for (const file of [h264, hevc, prores]) {
    const cases = [];
    for (const [mode, codecs] of [["copy-all", ["-c", "copy"]], ["copy-video-aac-audio", ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]], ["full-video-transcode", ["-vf", "scale=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-c:a", "aac", "-b:a", "192k"]]]) {
      const output = join(directory, `${file.split(/[\\/]/).at(-1)}-${mode}.mp4`);
      try {
        const result = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-map", "0:v:0", "-map", "0:a:0?", ...codecs, "-movflags", "+faststart", output]);
        const first = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", output, "-frames:v", "1", "-f", "null", "-"]);
        cases.push({ mode, ms: result.ms, outputBytes: statSync(output).size, firstDecodeMs: first.ms });
      } catch (reason) { cases.push({ mode, error: String(reason).slice(0, 320) }); }
    }
    compatibility.push({ file, bytes: statSync(file).size, cases });
  }
  writeFileSync(join(directory, "compatibility.json"), JSON.stringify(compatibility, null, 2));
  compatibility.forEach(item => console.log(JSON.stringify(item)));
}
