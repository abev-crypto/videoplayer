use crate::{
    media::{display_path, AppState},
    processes::arguments,
    reviews::atomic_write,
    unique_id,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};

const FPS: u64 = 30;
const CHUNK_FRAMES: u64 = FPS * 2;
const PROXY_LIMIT: u64 = 768 * 1024 * 1024;
const CACHE_LIMIT: u64 = 2 * 1024 * 1024 * 1024;
type Progress = Arc<Mutex<Box<dyn FnMut(f64) + Send>>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ReversePlayback {
    pub path: String,
    pub duration: f64,
    pub anchor: f64,
    pub fps: f64,
    pub width: u32,
    pub height: u32,
}

pub struct ReversePreviews {
    directory: PathBuf,
    generation: Mutex<()>,
}

struct WorkDirectory(PathBuf);
impl Drop for WorkDirectory {
    fn drop(&mut self) {
        clear_work_directory(&self.0);
    }
}

fn clear_work_directory(path: &Path) {
    if let Ok(files) = fs::read_dir(path) {
        for file in files.flatten() {
            if file.path().is_file() {
                let _ = fs::remove_file(file.path());
            }
        }
    }
    let _ = fs::remove_dir(path);
}

fn update(progress: &Progress, value: f64) {
    if let Ok(mut progress) = progress.lock() {
        progress(value.clamp(0.0, 1.0));
    }
}

fn chunk_ranges(frames: u64) -> Vec<(u64, u64)> {
    (0..frames.div_ceil(CHUNK_FRAMES))
        .rev()
        .map(|index| {
            let start = index * CHUNK_FRAMES;
            (start, CHUNK_FRAMES.min(frames - start))
        })
        .collect()
}

fn prune(directory: &Path, limit: u64) -> Result<(), String> {
    let mut files = Vec::new();
    for file in fs::read_dir(directory)
        .map_err(|error| error.to_string())?
        .flatten()
    {
        let path = file.path();
        if path.extension().is_some_and(|extension| extension == "mp4") {
            if let Ok(metadata) = file.metadata() {
                files.push((
                    path,
                    metadata.len(),
                    metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                ));
            }
        }
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    let mut total: u64 = files.iter().map(|(_, length, _)| length).sum();
    for (path, length, _) in files {
        if total <= limit {
            return Ok(());
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(length);
            let _ = fs::remove_file(path.with_extension("json"));
        }
    }
    if total > limit {
        Err("The reverse preview cache is busy. Stop reverse playback and try again.".into())
    } else {
        Ok(())
    }
}

impl ReversePreviews {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            generation: Mutex::new(()),
        }
    }

    #[cfg(test)]
    pub fn prepare(
        &self,
        state: &AppState,
        id: &str,
        on_progress: Box<dyn FnMut(f64) + Send>,
    ) -> Result<ReversePlayback, String> {
        self.prepare_cancellable(state, id, on_progress, None)
    }
    pub fn prepare_cancellable(
        &self, state: &AppState, id: &str, on_progress: Box<dyn FnMut(f64) + Send>,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<ReversePlayback, String> {
        crate::cancellation::check(cancellation)?;
        let session = state.session(id)?;
        let source=session.original(cancellation)?;
        let _generation = crate::cancellation::lock(&self.generation, cancellation)?;
        fs::create_dir_all(&self.directory).map_err(|error| error.to_string())?;
        let destination = self
            .directory
            .join(format!("reverse-{}-v1-f30.mp4", session.fingerprint));
        let description = destination.with_extension("json");
        if destination.is_file()
            && fs::metadata(&destination)
                .is_ok_and(|value| value.len() > 0 && value.len() < PROXY_LIMIT)
        {
            let cached = fs::metadata(&description)
                .ok()
                .filter(|value| value.len() <= 4_096)
                .and_then(|_| fs::read(&description).ok())
                .and_then(|bytes| serde_json::from_slice::<ReversePlayback>(&bytes).ok());
            let cached = match cached {
                Some(value) if valid(&value) => Ok(value),
                _ => probe(state, &destination, cancellation),
            };
            if let Ok(mut cached) = cached {
                crate::cancellation::check(cancellation)?;
                cached.path = display_path(&destination);
                if let Ok(file) = fs::OpenOptions::new().write(true).open(&destination) {
                    let _ = file.set_modified(SystemTime::now());
                }
                return Ok(cached);
            }
        }
        for file in fs::read_dir(&self.directory)
            .map_err(|error| error.to_string())?
            .flatten()
        {
            if file.file_name().to_string_lossy().starts_with(".job-") && file.path().is_dir() {
                clear_work_directory(&file.path());
            }
        }
        // Forward normalization + all reversed chunks never exceed 2*PROXY_LIMIT.
        // Delete normalization before final concatenation, keeping total disk use below CACHE_LIMIT.
        prune(&self.directory, CACHE_LIMIT - 2 * PROXY_LIMIT)?;
        let progress: Progress = Arc::new(Mutex::new(on_progress));
        update(&progress, 0.0);
        let work = WorkDirectory(self.directory.join(format!(".job-{}", unique_id())));
        fs::create_dir(&work.0).map_err(|error| error.to_string())?;
        let forward = work.0.join("forward.mp4");
        let mut args = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"]);
        args.push(source.as_os_str().into());
        args.extend(arguments(&["-map", "0:v:0", "-an", "-vf", "scale=w='min(iw,1280)':h='min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30:start_time=0:round=near",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-bf", "0", "-r", "30", "-video_track_timescale", "90000", "-fs", &PROXY_LIMIT.to_string(),
            "-progress", "pipe:1", "-nostats"]));
        args.push(forward.as_os_str().into());
        let duration = session.source_info.duration;
        let first_progress = progress.clone();
        state
            .processes
            .run_cancellable(
                &state.ffmpeg,
                &args,
                Duration::ZERO,
                Some(Box::new(move |line| {
                    if let Some(time) = line
                        .strip_prefix("out_time_us=")
                        .and_then(|text| text.parse::<f64>().ok())
                    {
                        if duration > 0.0 {
                            update(
                                &first_progress,
                                (time / 1_000_000.0 / duration).min(1.0) * 0.35,
                            );
                        }
                    }
                })), cancellation,
            )
            .map_err(|error| format!("Could not prepare reverse playback.\n{}", error.message))?;
        if fs::metadata(&forward)
            .map_err(|error| error.to_string())?
            .len()
            >= PROXY_LIMIT
        {
            return Err(
                "This reverse preview would exceed the 768 MiB per-video cache limit.".into(),
            );
        }
        let normalized = probe(state, &forward, cancellation)?;
        let frame_count = ((normalized.anchor * normalized.fps).round() as u64) + 1;
        let ranges = chunk_ranges(frame_count);
        let mut chunks = Vec::new();
        let mut chunk_bytes = 0u64;
        let mut complete_frames = 0u64;
        for (index, (start, frames)) in ranges.iter().enumerate() {
            crate::cancellation::check(cancellation)?;
            let chunk = work.0.join(format!("part-{index:06}.mp4"));
            let start_time = format!("{:.9}", *start as f64 / FPS as f64);
            let remaining = PROXY_LIMIT.saturating_sub(chunk_bytes);
            if remaining == 0 {
                return Err("The reverse preview exceeds its bounded cache size.".into());
            }
            let chunk_duration = format!("{:.9}", *frames as f64 / FPS as f64);
            // Bound the input before reverse buffers frames; an output frame limit alone is insufficient.
            let mut args = arguments(&[
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-ss",
                &start_time,
                "-t",
                &chunk_duration,
                "-i",
            ]);
            args.push(forward.as_os_str().into());
            args.extend(arguments(&[
                "-map",
                "0:v:0",
                "-an",
                "-frames:v",
                &frames.to_string(),
                "-vf",
                &format!("trim=end_frame={frames},reverse,setpts=N/(30*TB)"),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "22",
                "-pix_fmt",
                "yuv420p",
                "-bf",
                "0",
                "-r",
                "30",
                "-profile:v",
                "high",
                "-level:v",
                "3.1",
                "-video_track_timescale",
                "90000",
                "-fs",
                &remaining.to_string(),
            ]));
            args.push(chunk.as_os_str().into());
            state
                .processes
                .run_cancellable(&state.ffmpeg, &args, Duration::ZERO, None, cancellation)
                .map_err(|error| error.message)?;
            chunk_bytes += fs::metadata(&chunk)
                .map_err(|error| error.to_string())?
                .len();
            if chunk_bytes >= PROXY_LIMIT {
                return Err("The reverse preview exceeds its bounded cache size.".into());
            }
            let info = probe(state, &chunk, cancellation)?;
            if (info.duration * info.fps).round() as u64 != *frames {
                return Err("A reverse preview chunk did not contain all expected frames.".into());
            }
            chunks.push(chunk.file_name().unwrap().to_string_lossy().to_string());
            complete_frames += *frames;
            update(
                &progress,
                0.35 + 0.55 * complete_frames as f64 / frame_count as f64,
            );
        }
        fs::remove_file(&forward).map_err(|error| error.to_string())?;
        let manifest = work.0.join("chunks.txt");
        fs::write(
            &manifest,
            chunks
                .iter()
                .map(|name| format!("file '{name}'\n"))
                .collect::<String>(),
        )
        .map_err(|error| error.to_string())?;
        let final_file = work.0.join("reverse.mp4");
        let mut args = arguments(&[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
        ]);
        args.push(manifest.as_os_str().into());
        args.extend(arguments(&[
            "-map",
            "0:v:0",
            "-an",
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            "-fs",
            &PROXY_LIMIT.to_string(),
        ]));
        args.push(final_file.as_os_str().into());
        state
            .processes
            .run_cancellable(&state.ffmpeg, &args, Duration::ZERO, None, cancellation)
            .map_err(|error| error.message)?;
        if fs::metadata(&final_file)
            .map_err(|error| error.to_string())?
            .len()
            >= PROXY_LIMIT
        {
            return Err("The reverse preview exceeds its bounded cache size.".into());
        }
        let mut result = probe(state, &final_file, cancellation)?;
        if (result.duration * result.fps).round() as u64 != frame_count {
            return Err("The reverse preview did not preserve its complete frame sequence.".into());
        }
        crate::cancellation::check(cancellation)?;
        fs::rename(&final_file, &destination).map_err(|error| error.to_string())?;
        result.path = display_path(&destination);
        atomic_write(
            &description,
            &serde_json::to_vec(&result).map_err(|error| error.to_string())?,
        )?;
        update(&progress, 1.0);
        Ok(result)
    }
}

fn valid(value: &ReversePlayback) -> bool {
    value.duration.is_finite()
        && value.duration > 0.0
        && value.anchor.is_finite()
        && value.anchor >= 0.0
        && value.fps == FPS as f64
        && value.width > 0
        && value.width <= 1280
        && value.height > 0
        && value.height <= 720
        && (value.duration - value.anchor - 1.0 / value.fps).abs() < 0.0001
}

fn probe(state: &AppState, file: &Path, cancellation: Option<&crate::cancellation::Cancellation>) -> Result<ReversePlayback, String> {
    let mut args = arguments(&[
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,nb_frames,r_frame_rate",
        "-of",
        "json",
    ]);
    args.push(file.as_os_str().into());
    let text = state
        .processes
        .run_cancellable(&state.ffprobe, &args, Duration::from_secs(30), None, cancellation)
        .map_err(|error| error.message)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let stream = &value["streams"][0];
    let frames = stream["nb_frames"]
        .as_str()
        .and_then(|text| text.parse::<u64>().ok())
        .ok_or("The reverse preview frame count is unavailable.")?;
    if frames == 0 {
        return Err("The reverse preview contains no video frames.".into());
    }
    if stream["r_frame_rate"].as_str() != Some("30/1") { return Err("The reverse preview frame rate is invalid.".into()); }
    let result = ReversePlayback {
        path: display_path(file),
        duration: frames as f64 / FPS as f64,
        anchor: (frames - 1) as f64 / FPS as f64,
        fps: FPS as f64,
        width: stream["width"].as_u64().unwrap_or(0) as u32,
        height: stream["height"].as_u64().unwrap_or(0) as u32,
    };
    if !valid(&result) {
        return Err("The reverse preview dimensions or timestamps are invalid.".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;

    #[test]
    fn chunk_boundaries_cover_every_frame_once_in_reverse_order() {
        assert_eq!(chunk_ranges(121), vec![(120, 1), (60, 60), (0, 60)]);
        assert_eq!(chunk_ranges(1), vec![(0, 1)]);
    }

    #[test]
    fn actual_cfr_reverse_has_correct_first_last_frames_and_vfr_clock() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        for (name, filter, fps_mode) in [("CFR", "nullsrc=s=160x90:r=30:d=8,geq=lum='16+N*0.75':cb=128:cr=128", "cfr"),
            ("VFR", "nullsrc=s=160x90:r=25:d=1,geq=lum='16+N*8':cb=128:cr=128,select='eq(n,0)+eq(n,1)+eq(n,4)+eq(n,7)+eq(n,12)+eq(n,20)'", "vfr")] {
            let source = fixture.path(&format!("{name}.mp4"));
            let mut args = arguments(&["-f", "lavfi", "-i", filter, "-fps_mode", fps_mode, "-c:v", "libx264", "-bf", "0"]);
            args.push(source.as_os_str().into()); fixture.ffmpeg(args);
            let session = fixture.state.register_source(&source).unwrap();
            let before = fs::read(&source).unwrap();
            let started = std::time::Instant::now();
            let result = fixture.state.reverse.prepare(&fixture.state, &session.media.id, Box::new(|_| {})).unwrap();
            eprintln!("{name} reverse generation: {:?}, {} bytes", started.elapsed(), fs::metadata(&result.path).unwrap().len());
            assert_eq!(result.fps, 30.0);
            if name == "CFR" { assert!((result.duration - 8.0).abs() < 0.0001); assert!((result.anchor - 239.0 / 30.0).abs() < 0.0001); }
            assert!(result.anchor - 1.0 / result.fps < result.anchor);
            let frames = (result.duration * result.fps).round() as u64;
            let args = arguments(&["-v", "error", "-i", &result.path, "-vf", &format!("select='eq(n,0)+eq(n,{})',scale=1:1", frames - 1), "-fps_mode", "passthrough", "-frames:v", "2", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
            let pixels = fixture.state.processes.stream(&fixture.state.ffmpeg, &args, Duration::from_secs(30), |reader| {
                let mut bytes = Vec::new(); reader.read_to_end(&mut bytes).map_err(|error| error.to_string())?; Ok(bytes)
            }).unwrap();
            assert_eq!(pixels.len(), 2); assert!(pixels[0] > pixels[1].saturating_add(100), "{name} first/last frames were not reversed: {pixels:?}");
            assert_eq!(before, fs::read(&source).unwrap());
            assert!(!fs::read_dir(fixture.state.reverse.directory.clone()).unwrap().any(|file| file.unwrap().file_name().to_string_lossy().starts_with(".job-")));
            assert_eq!(fixture.state.reverse.prepare(&fixture.state, &session.media.id, Box::new(|_| {})).unwrap().path, result.path);
        }
    }
}
