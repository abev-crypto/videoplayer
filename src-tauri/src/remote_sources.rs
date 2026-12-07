//! Resolve share identities and cache completed originals. Streaming leases live
//! separately in remote_streams; signed URLs never become persisted source IDs.
use crate::{
    cancellation::{self, Cancellation},
    media::AppState,
    processes::arguments,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

pub fn is_url(value: &str) -> bool {
    value
        .get(..8)
        .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
        || value
            .get(..7)
            .is_some_and(|s| s.eq_ignore_ascii_case("http://"))
}
#[derive(Debug, PartialEq)]
pub enum Kind {
    Direct,
    Dropbox,
    Site,
}
pub struct UrlSource {
    pub identity: String,
    pub download: String,
    pub kind: Kind,
}
pub fn resolve(value: &str) -> Result<UrlSource, String> {
    let mut url = tauri::Url::parse(value.trim()).map_err(|_| "The video URL is invalid.")?;
    if !["http", "https"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Use an HTTP or HTTPS video/share URL without embedded credentials.".into());
    }
    if value.len() > 16000 {
        return Err("The video URL is too long.".into());
    }
    url.set_fragment(None);
    let host = url.host_str().unwrap().to_ascii_lowercase();
    if ["youtube.com", "www.youtube.com", "m.youtube.com"].contains(&host.as_str())
        && url.path() == "/playlist"
    {
        return Err("Drop an individual video URL. Playlists are not supported.".into());
    }
    if ["dropbox.com", "www.dropbox.com"].contains(&host.as_str())
        && (url.path().starts_with("/scl/fo/") || url.path().starts_with("/sh/"))
    {
        return Err("Drop a Dropbox file share, not a folder link.".into());
    }
    let kind = if ["dropbox.com", "www.dropbox.com"].contains(&host.as_str()) {
        Kind::Dropbox
    } else if [
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "youtu.be",
    ]
    .contains(&host.as_str())
    {
        Kind::Site
    } else {
        Kind::Direct
    };
    if kind == Kind::Dropbox {
        let pairs: Vec<_> = url
            .query_pairs()
            .filter(|(key, _)| key != "dl" && key != "raw")
            .map(|(a, b)| (a.into_owned(), b.into_owned()))
            .collect();
        url.set_query(None);
        url.query_pairs_mut().extend_pairs(pairs);
    }
    let identity = url.to_string();
    if kind == Kind::Dropbox {
        // The share-page redirect can reject extractor requests although the
        // public file works. Keep access keys and request the media host directly.
        url.set_host(Some("dl.dropboxusercontent.com"))
            .map_err(|e| e.to_string())?;
    }
    Ok(UrlSource {
        identity,
        download: url.to_string(),
        kind,
    })
}
fn digest_file(path: &Path, cancel: Option<&Cancellation>) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut digest = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        cancellation::check(cancel)?;
        let n = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        digest.update(&buffer[..n]);
    }
    Ok(format!("{:x}", digest.finalize()))
}
pub fn tool(name: &str) -> Result<PathBuf, String> {
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../../url-tools/manifest.json"))
            .map_err(|e| e.to_string())?;
    let path = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.join("url-tools").join(name)))
        .filter(|p| p.is_file())
        .unwrap_or_else(|| {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../url-tools/runtime")
                .join(name)
        });
    let expected = manifest["files"][name]
        .as_str()
        .ok_or("Unknown URL helper.")?;
    if digest_file(&path, None)? != expected {
        return Err("The URL helper is missing or damaged. Reinstall Videotape.".into());
    }
    Ok(path)
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Download {
    pub path: PathBuf,
    pub name: String,
    pub fingerprint: String,
    pub size: u64,
    pub modified_stamp: u64,
}
fn stamp(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|time| time.as_nanos() as u64)
        .unwrap_or(0)
}
fn cached_record(directory: &Path) -> Option<Download> {
    let path = directory.join("download.json");
    if fs::metadata(&path).ok()?.len() > 4096 {
        return None;
    }
    let record: Download = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    if record.path.parent() != Some(directory)
        || record.path.file_stem()?.to_str() != Some("source")
        || record.fingerprint.len() != 64
        || !record.fingerprint.bytes().all(|b| b.is_ascii_hexdigit())
        || record.name.len() > 2048
    {
        return None;
    }
    let metadata = fs::metadata(&record.path).ok()?;
    (metadata.is_file()
        && record.size > 0
        && metadata.len() == record.size
        && stamp(&metadata) == record.modified_stamp)
        .then_some(record)
}
pub struct RemoteSources {
    directory: PathBuf,
    fetch: Mutex<()>,
    pub streams: crate::remote_streams::Streams,
}
impl RemoteSources {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            fetch: Mutex::new(()),
            streams: Default::default(),
        }
    }
    pub fn fetch(
        &self,
        state: &AppState,
        input: &str,
        cancel: Option<&Cancellation>,
        progress: Box<dyn Fn(f64) + Send>,
    ) -> Result<Download, String> {
        self.fetch_prepared(state, input, cancel, progress, None)
    }
    pub fn fetch_with_browser(&self,state:&AppState,input:&str,cancel:Option<&Cancellation>,progress:Box<dyn Fn(f64)+Send>,browser:Option<&crate::browser_sessions::Choice>)->Result<Download,String>{
        self.fetch_authorized(state,input,cancel,progress,None,browser)
    }
    pub fn cached(&self, input: &str) -> Result<Option<Download>, String> {
        let source = resolve(input)?;
        let key = format!("{:x}", Sha256::digest(source.identity.as_bytes()));
        Ok(cached_record(&self.directory.join(key)))
    }
    pub fn fetch_prepared(
        &self,
        state: &AppState,
        input: &str,
        cancel: Option<&Cancellation>,
        progress: Box<dyn Fn(f64) + Send>,
        plan: Option<&crate::remote_streams::Plan>,
    ) -> Result<Download, String> {
        self.fetch_authorized(state,input,cancel,progress,plan,plan.and_then(|p|p.browser.as_ref()))
    }
    fn fetch_authorized(&self,state:&AppState,input:&str,cancel:Option<&Cancellation>,progress:Box<dyn Fn(f64)+Send>,plan:Option<&crate::remote_streams::Plan>,browser:Option<&crate::browser_sessions::Choice>)->Result<Download,String>{
        let source = resolve(input)?;
        let _guard = cancellation::lock(&self.fetch, cancel)?;
        let key = format!("{:x}", Sha256::digest(source.identity.as_bytes()));
        let final_dir = self.directory.join(&key);
        if let Some(record) = cached_record(&final_dir) {
            progress(1.);
            return Ok(record);
        }
        fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
        // No active file is evicted. A fixed disk ceiling is independent of RAM budgets.
        let mut used = 0u64;
        for entry in fs::read_dir(&self.directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                continue;
            }
            for file in fs::read_dir(entry.path()).map_err(|e| e.to_string())? {
                let file = file.map_err(|e| e.to_string())?;
                let metadata = file.metadata().map_err(|e| e.to_string())?;
                if metadata.is_file() {
                    used = used.saturating_add(metadata.len());
                }
            }
        }
        if used >= 16 * 1024 * 1024 * 1024 {
            return Err("The URL download cache is full (16 GiB). Remove unused downloads from the cache before opening another URL.".into());
        }
        let temp = self
            .directory
            .join(format!("pending-{}", crate::unique_id()));
        fs::create_dir(&temp).map_err(|e| e.to_string())?;
        let result = (|| {
            let ytdlp = tool("yt-dlp.exe")?;
            let deno = tool("deno.exe")?;
            let mut args = arguments(&[
                "--ignore-config",
                "--no-plugin-dirs",
                "--no-update",
                "--encoding",
                "utf-8",
                "--no-playlist",
                "--playlist-items",
                "1",
                "--no-remote-components",
                "--no-js-runtimes",
                "--js-runtimes",
            ]);
            args.push(format!("deno:{}", deno.display()).into());
            args.extend(arguments(&[
                "--socket-timeout",
                "15",
                "--retries",
                "2",
                "--fragment-retries",
                "2",
                "--max-filesize",
                "8G",
                "--no-continue",
                "--no-cache-dir",
                "--match-filter",
                "!is_live",
                "--newline",
                "--progress",
                "--progress-delta",
                "0.25",
                "--progress-template",
                "download:FRAME_PROGRESS:%(progress._percent_str)s",
                "--print",
                "after_move:FRAME_TITLE:%(title)j",
                "--no-simulate",
                "--ffmpeg-location",
            ]));
            args.push(
                Path::new(&state.ffmpeg)
                    .parent()
                    .unwrap_or(Path::new("."))
                    .as_os_str()
                    .into(),
            );
            args.extend(arguments(&[
                "--merge-output-format",
                "mkv",
                "-f",
                "bv*+ba/b",
                "-o",
            ]));
            args.push(temp.join("source.%(ext)s").as_os_str().into());
            if source.kind != Kind::Site {
                args.push("--force-generic-extractor".into());
            }
            if let Some(browser)=browser{args.extend(browser.arguments()?);}
            if let Some(plan) = plan {
                let info = temp.join("resolver.json");
                fs::write(
                    &info,
                    serde_json::to_vec(&plan.info).map_err(|e| e.to_string())?,
                )
                .map_err(|e| e.to_string())?;
                args.push("--load-info-json".into());
                args.push(info.as_os_str().into());
            } else {
                args.push("--".into());
                args.push(source.download.into());
            }
            let title = Arc::new(Mutex::new(String::new()));
            let title_out = title.clone();
            progress(0.);
            state.processes.run_cancellable(&ytdlp.to_string_lossy(),&args,Duration::from_secs(3600),Some(Box::new(move |line|{
                if let Some(value)=line.strip_prefix("FRAME_PROGRESS:"){if let Ok(n)=value.trim().trim_end_matches('%').parse::<f64>(){if n.is_finite(){progress((n/100.).clamp(0.,0.99));}}}
                if let Some(value)=line.strip_prefix("FRAME_TITLE:"){if let Ok(text)=serde_json::from_str::<String>(value){*title_out.lock().unwrap()=text.chars().take(512).collect();}}
            })),cancel).map_err(|e|if browser.is_some(){crate::browser_sessions::retry_error(&e.message)}else{format!("Could not fetch this URL. It may be unsupported, private, expired, or unavailable.\n{}",e.message)})?;
            cancellation::check(cancel)?;
            if plan.is_some() {
                fs::remove_file(temp.join("resolver.json")).map_err(|e| e.to_string())?;
            }
            let files: Vec<_> = fs::read_dir(&temp)
                .map_err(|e| e.to_string())?
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file() && p.file_stem().is_some_and(|s| s == "source"))
                .collect();
            if files.len() != 1 {
                return Err("The URL did not return one complete video. Live streams and playlists are not supported.".into());
            }
            let size = fs::metadata(&files[0]).map_err(|e| e.to_string())?.len();
            if size == 0 || size > 8 * 1024 * 1024 * 1024 {
                return Err("The URL video is empty or exceeds the 8 GiB download limit.".into());
            }
            if used + size > 16 * 1024 * 1024 * 1024 {
                return Err("The URL download cache would exceed 16 GiB.".into());
            }
            let hash = digest_file(&files[0], cancel)?;
            let filename = files[0].file_name().unwrap();
            let name = title.lock().unwrap().clone();
            cancellation::check(cancel)?;
            if final_dir.exists() {
                fs::remove_dir_all(&final_dir).map_err(|e| e.to_string())?;
            }
            fs::rename(&temp, &final_dir).map_err(|e| e.to_string())?;
            let record = Download {
                modified_stamp: stamp(
                    &fs::metadata(final_dir.join(filename)).map_err(|e| e.to_string())?,
                ),
                path: final_dir.join(filename),
                name: if name.is_empty() {
                    "URL video".into()
                } else {
                    name
                },
                fingerprint: plan.map(|p| p.fingerprint.clone()).unwrap_or_else(|| {
                    format!("{:x}", Sha256::digest(format!("remote\0{hash}").as_bytes()))
                }),
                size,
            };
            crate::reviews::atomic_write(
                &final_dir.join("download.json"),
                &serde_json::to_vec(&record).map_err(|e| e.to_string())?,
            )?;
            Ok(record)
        })();
        if temp.exists() {
            let _ = fs::remove_dir_all(&temp);
        }
        result
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cached_downloads_validate_identity_location_and_file_changes() {
        let directory =
            std::env::temp_dir().join(format!("videotape-url-record-{}", crate::unique_id()));
        fs::create_dir(&directory).unwrap();
        let source = directory.join("source.mp4");
        fs::write(&source, b"abc").unwrap();
        let mut record = Download {
            path: source.clone(),
            name: "Test video".into(),
            fingerprint: "a".repeat(64),
            size: 3,
            modified_stamp: stamp(&fs::metadata(&source).unwrap()),
        };
        let save = |record: &Download| {
            crate::reviews::atomic_write(
                &directory.join("download.json"),
                &serde_json::to_vec(record).unwrap(),
            )
            .unwrap()
        };
        save(&record);
        assert!(cached_record(&directory).is_some());
        record.fingerprint = "../outside".into();
        save(&record);
        assert!(cached_record(&directory).is_none());
        record.fingerprint = "a".repeat(64);
        record.path = directory.join("nested/source.mp4");
        save(&record);
        assert!(cached_record(&directory).is_none());
        record.path = source.clone();
        save(&record);
        fs::write(&source, b"changed").unwrap();
        assert!(cached_record(&directory).is_none());
        fs::remove_file(source).unwrap();
        fs::remove_file(directory.join("download.json")).unwrap();
        fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn urls_keep_share_identity_and_resolve_dropbox_independently() {
        let d = resolve("https://www.dropbox.com/scl/fi/key/movie.mov?rlkey=keep&dl=0#x").unwrap();
        assert_eq!(d.kind, Kind::Dropbox);
        assert_eq!(
            d.download,
            "https://dl.dropboxusercontent.com/scl/fi/key/movie.mov?rlkey=keep"
        );
        assert!(!d.identity.contains("dl="));
        assert_eq!(resolve("https://youtu.be/abc").unwrap().kind, Kind::Site);
        assert_eq!(
            resolve("https://example.com/Video.MOV?sig=secret")
                .unwrap()
                .kind,
            Kind::Direct
        );
        for bad in [
            "file:///C:/video.mov",
            "javascript:alert(1)",
            "https://user:pass@example.com/video",
        ] {
            assert!(resolve(bad).is_err());
        }
    }
}
