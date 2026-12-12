import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ffmpeg = process.env.FRAME_FFMPEG_PATH || join(root, "media-tools/runtime/ffmpeg.exe");

function writePsd(path, width, height, embedded) {
  const header = Buffer.alloc(34);
  header.write("8BPS");
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(3, 12);
  header.writeUInt32BE(height, 14);
  header.writeUInt32BE(width, 18);
  header.writeUInt16BE(8, 22);
  header.writeUInt16BE(3, 24);
  const parts = [header];
  if (embedded) {
    const jpeg = execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=160x90",
      "-frames:v", "1", "-f", "mjpeg", "-"], { windowsHide: true });
    const resource = Buffer.alloc(40 + jpeg.length + (jpeg.length & 1));
    resource.write("8BIM");
    resource.writeUInt16BE(1036, 4);
    [28 + jpeg.length, 1, 160, 90, 480, 43200, jpeg.length].forEach((v, i) => resource.writeUInt32BE(v, 8 + 4*i));
    resource.writeUInt16BE(24, 36);
    resource.writeUInt16BE(1, 38);
    jpeg.copy(resource, 40);
    header.writeUInt32BE(resource.length, 30);
    parts.push(resource);
  }
  // RLE with one independently compressed row per channel.
  const table = Buffer.alloc(6 + 6 * height);
  table.writeUInt16BE(1, 4);
  parts.push(table);
  for (let i = 0; i < 3 * height; i++) {
    const row = Buffer.alloc(Math.ceil(width / 128) * 2);
    for (let x = 0; x < width; x += 128) {
      const n = Math.min(128, width - x);
      row[x / 64] = n === 1 ? 0 : 257 - n;
      row[x / 64 + 1] = (x / 2 + i * 13) & 255;
    }
    table.writeUInt16BE(row.length, 6 + 2*i);
    parts.push(row);
  }
  writeFileSync(path, Buffer.concat(parts));
}

function writeDds(path, width, height) {
  const bytes = Buffer.alloc(128 + width * height / 2);
  bytes.write("DDS ");
  [124, 0x81007, height, width, width * height / 2].forEach((value, index) => bytes.writeUInt32LE(value, 4 + index * 4));
  bytes.writeUInt32LE(32, 76);
  bytes.writeUInt32LE(4, 80);
  bytes.write("DXT1", 84);
  bytes.writeUInt32LE(0x1000, 108);
  for (let block = 0; block < width * height / 16; block++) {
    bytes.writeUInt16LE((block * 97 % 65534) + 1, 128 + block * 8);
  }
  writeFileSync(path, bytes);
}

export function makeExtraImages(output, large = false) {
  mkdirSync(output, { recursive: true });
  const [width, height] = large ? [3840, 2160] : [320, 180];
  const encoders = {
    exr: ["-pix_fmt", "gbrpf32le", "-compression", "zip16"],
    tga: ["-pix_fmt", "bgra", "-rle", "1"],
    hdr: ["-c:v", "hdr"],
    qoi: ["-c:v", "qoi"],
    ppm: ["-c:v", "ppm"],
  };
  const paths = Object.entries(encoders).map(([extension, args]) => {
    const path = join(output, `preview.${extension}`);
    execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-f", "lavfi", "-i", `testsrc=s=${width}x${height}`, "-frames:v", "1", ...args, path], { windowsHide: true });
    return path;
  });
  const dds = join(output, "preview.dds");
  writeDds(dds, width, height);
  const psd = join(output, "preview.psd"), flat = join(output, "composite.psd");
  writePsd(psd, width, height, true);
  writePsd(flat, width, height, false);
  return [...paths, dds, psd, flat];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = resolve(process.env.FRAME_EXTRA_IMAGE_DIR || join(root, "output/playwright", `extra-images-${Date.now()}`));
  const verifier = join(root, "windows-thumbnail/target/release/verify.exe");
  const dll = join(root, "windows-thumbnail/target/release/frame_thumbnail_provider.dll");
  const files = makeExtraImages(output, true);
  const mode = process.argv[2] || "direct";
  const env = { ...process.env, FRAME_VERIFY_IMAGE: "1", FRAME_VERIFY_OUTPUT_DIR: output };
  if (mode === "direct") {
    execFileSync(verifier, [dll, ffmpeg, ...files], { env: { ...env, FRAME_VERIFY_DIRECT_ONLY: "1" }, stdio: "inherit", windowsHide: true });
  } else {
    for (const file of files) {
      if (process.argv[3] && !process.argv[3].split(",").includes(extname(file).slice(1))) continue;
      const result = spawnSync(verifier, [dll, ffmpeg, file], {
        env: { ...env, FRAME_VERIFY_SOURCE_ONLY: "1", FRAME_VERIFY_FORCE_SHELL: "1" },
        stdio: "inherit", windowsHide: true,
      });
      if (result.status !== 0 && mode === "registered") process.exitCode = 1;
    }
  }
}
