use crate::{
    media::{display_path, AppState},
    model::MediaInfo,
    processes::arguments,
    unique_id,
};
use serde_json::Value;
use std::{
    env,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

pub struct Fixture {
    pub directory: PathBuf,
    pub state: AppState,
}

impl Fixture {
    pub fn new() -> Option<Self> {
        let directory = env::temp_dir().join(format!("frame-native-tests-{}", unique_id()));
        fs::create_dir_all(&directory).unwrap();
        let fixture = Self {
            state: AppState::new(directory.clone()),
            directory,
        };
        for executable in [
            &fixture.state.ffmpeg,
            &env::var("FRAME_FFPROBE_PATH").unwrap_or_else(|_| "ffprobe".into()),
        ] {
            match fixture.state.processes.run(
                executable,
                &arguments(&["-version"]),
                Duration::from_secs(5),
                None,
            ) {
                Ok(_) => {}
                Err(error) if error.missing => {
                    eprintln!("Skipping native media test: {executable} is unavailable");
                    return None;
                }
                Err(error) => panic!("Cannot execute media test: {}", error.message),
            }
        }
        Some(fixture)
    }

    pub fn path(&self, name: &str) -> PathBuf {
        self.directory.join(name)
    }

    pub fn ffmpeg(&self, args: Vec<OsString>) {
        let mut full = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]);
        full.extend(args);
        self.state
            .processes
            .run(&self.state.ffmpeg, &full, Duration::from_secs(30), None)
            .unwrap();
    }

    pub fn video(&self, name: &str) -> PathBuf {
        let output = self.path(name);
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=25:d=2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ]);
        args.push(output.as_os_str().into());
        self.ffmpeg(args);
        output
    }

    pub fn vfr(&self) -> PathBuf {
        let output = self.path("VFR.mp4");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=25:d=1",
            "-vf",
            "select='eq(n,0)+eq(n,1)+eq(n,4)+eq(n,7)+eq(n,12)+eq(n,20)'",
            "-fps_mode",
            "vfr",
            "-c:v",
            "libx264",
            "-bf",
            "0",
        ]);
        args.push(output.as_os_str().into());
        self.ffmpeg(args);
        output
    }

    pub fn probe(&self, filename: &Path) -> Value {
        let executable = env::var("FRAME_FFPROBE_PATH").unwrap_or_else(|_| "ffprobe".into());
        let mut args = arguments(&[
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ]);
        args.push(filename.as_os_str().into());
        let output = self
            .state
            .processes
            .run(&executable, &args, Duration::from_secs(10), None)
            .unwrap();
        serde_json::from_str(&output).unwrap()
    }

    pub fn media(&self, filename: &Path) -> MediaInfo {
        let data = self.probe(filename);
        let streams = data["streams"].as_array().unwrap();
        let video = streams.iter().find(|s| s["codec_type"] == "video").unwrap();
        let mut width = video["width"].as_u64().unwrap() as u32;
        let mut height = video["height"].as_u64().unwrap() as u32;
        let rotated = video["side_data_list"].as_array().is_some_and(|items| {
            items.iter().any(|item| {
                item["rotation"]
                    .as_f64()
                    .is_some_and(|rotation| ((rotation.abs() % 180.0) - 90.0).abs() < 0.1)
            })
        });
        if rotated {
            std::mem::swap(&mut width, &mut height);
        }
        MediaInfo {
            id: "test-media".into(),
            name: filename.file_name().unwrap().to_string_lossy().to_string(),
            path: display_path(filename),
            playback_path: display_path(filename),
            size: fs::metadata(filename).unwrap().len(),
            duration: data["format"]["duration"]
                .as_str()
                .unwrap()
                .parse()
                .unwrap(),
            width,
            height,
            display_aspect_ratio: None,
            file_details: None,
            fps: 25.0,
            codec: video["codec_name"].as_str().unwrap().to_string(),
            src_url: String::new(),
            converted: false,
            has_audio: streams.iter().any(|s| s["codec_type"] == "audio"),
            can_probe: true,
            still_image: false,
            sequence: None,
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.state.processes.close();
        let resolved = self.directory.canonicalize();
        let temporary = env::temp_dir().canonicalize();
        if let (Ok(resolved), Ok(temporary)) = (resolved, temporary) {
            if resolved.parent() == Some(temporary.as_path())
                && resolved
                    .file_name()
                    .is_some_and(|name| name.to_string_lossy().starts_with("frame-native-tests-"))
            {
                let _ = fs::remove_dir_all(resolved);
            }
        }
    }
}
