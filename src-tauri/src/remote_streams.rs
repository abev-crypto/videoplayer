//! Early native playback and the independently cancellable original-file download.
//! Signed resolver data stays in memory or in the download's temporary directory.
use crate::{
    cancellation::{self, Cancellation},
    media::AppState,
    processes::arguments,
    remote_sources::{self, Download},
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{Arc, Condvar, Mutex, Weak},
    thread::JoinHandle,
    time::Duration,
};

#[derive(Clone, Debug, Default)]
pub struct Network {
    pub video: String,
    pub audio: Option<String>,
    pub headers: Vec<String>,
}
pub struct Plan {
    pub browser:Option<crate::browser_sessions::Choice>,
    pub network: Network,
    pub fingerprint: String,
    pub name: String,
    pub info: Value,
}
impl Plan {
    pub fn parse(info: Value) -> Result<Self, String> {
        Self::parse_source(info,None)
    }
    fn parse_source(info:Value,source:Option<&remote_sources::UrlSource>)->Result<Self,String>{
        if info["is_live"].as_bool() == Some(true)
            || info["duration"].as_f64().is_some_and(|d| !d.is_finite() || d <= 0.)
        {
            return Err("Choose a finite video, not a live stream.".into());
        }
        let formats: Vec<&Value> = info["requested_formats"]
            .as_array()
            .map(|v| v.iter().collect())
            .unwrap_or_else(|| vec![&info]);
        let video = formats
            .iter()
            .copied()
            .find(|v| v["vcodec"] != "none" && v["url"].is_string())
            .ok_or("No playable video URL was returned.")?;
        let audio = formats
            .iter()
            .copied()
            .find(|v| v["vcodec"] == "none" && v["acodec"].as_str().is_some_and(|c| c != "none"));
        let url = |v: &Value| -> Result<String, String> {
            let text = v["url"].as_str().ok_or("No media URL was returned.")?;
            let parsed =
                tauri::Url::parse(text).map_err(|_| "The resolved media URL is invalid.")?;
            if !["http", "https"].contains(&parsed.scheme())
                || parsed.host_str().is_none()
                || !parsed.username().is_empty()
                || parsed.password().is_some()
            {
                return Err("The resolved media URL is unsupported.".into());
            }
            Ok(text.into())
        };
        let mut headers = Vec::new();
        if let Some(map) = video["http_headers"]
            .as_object()
            .or_else(|| info["http_headers"].as_object())
        {
            for (key, value) in map {
                if let Some(value) = value.as_str() {
                    if key.is_empty()
                        || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                        || value.contains(['\r', '\n', '\0'])
                    {
                        return Err("The resolved media headers are invalid.".into());
                    }
                    headers.push(format!("{key}: {value}"));
                }
            }
        }
        let network = Network {
            video: url(video)?,
            audio: audio.map(url).transpose()?,
            headers,
        };
        let identity = if let Some(source)=source.filter(|s|s.kind!=remote_sources::Kind::Site){
            format!("remote-stream-v1\0{}",source.identity)
        }else{format!(
            "youtube-stream-v1\0{}\0{}",
            info["id"]
                .as_str()
                .ok_or("No video identity was returned.")?,
            info["format_id"]
                .as_str()
                .ok_or("No format identity was returned.")?
        )};
        Ok(Self {
            browser:None,
            network,
            fingerprint: format!("{:x}", Sha256::digest(identity.as_bytes())),
            name: info["title"]
                .as_str()
                .unwrap_or("YouTube video")
                .chars()
                .take(512)
                .collect(),
            info,
        })
    }
}
pub fn resolve(
    state: &AppState,
    source: &remote_sources::UrlSource,
    cancel: Option<&Cancellation>,
    browser:Option<&crate::browser_sessions::Choice>,
) -> Result<Plan, String> {
    let helper = remote_sources::tool("yt-dlp.exe")?;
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
    ]);
    if source.kind==remote_sources::Kind::Site {
        let deno=remote_sources::tool("deno.exe")?;
        args.push("--js-runtimes".into());args.push(format!("deno:{}",deno.display()).into());
    }else{args.push("--force-generic-extractor".into());}
    args.extend(arguments(&[
        "--socket-timeout",
        "15",
        "--retries",
        "1",
        "--no-cache-dir",
        "--match-filter",
        "!is_live",
        "-f",
        "bv*+ba/b",
        "--skip-download",
        "--dump-single-json",
        "--",
        &source.download,
    ]));
    if let Some(browser)=browser{let auth=browser.arguments()?;args.splice(0..0,auth);}
    let text = state
        .processes
        .run_cancellable(
            &helper.to_string_lossy(),
            &args,
            Duration::from_secs(90),
            None,
            cancel,
        )
        .map_err(|e| if browser.is_some(){crate::browser_sessions::retry_error(&e.message)}else{format!("Could not resolve this video URL.\n{}", e.message)})?;
    cancellation::check(cancel)?;
    let mut plan=Plan::parse_source(
        serde_json::from_str(&text).map_err(|_| "Could not read the video URL information.")?,
        Some(source),
    )?;
    plan.browser=browser.cloned();
    if browser.is_some(){crate::browser_sessions::without_credentials(&mut plan.info);}
    Ok(plan)
}

pub struct Job {
    pub network: Network,
    cancel: Cancellation,
    result: Mutex<Option<Result<Download, String>>>,
    changed: Condvar,
}
impl Job {
    pub fn cancel(&self) {
        self.cancel.cancel();
        self.changed.notify_all();
    }
    pub fn ready(&self) -> Option<Download> {
        self.result.lock().ok()?.as_ref()?.as_ref().ok().cloned()
    }
    pub fn original(&self, cancel: Option<&Cancellation>) -> Result<PathBuf, String> {
        let mut result = self
            .result
            .lock()
            .map_err(|_| "Could not access the original download.")?;
        loop {
            cancellation::check(cancel)?;
            self.cancel.check()?;
            if let Some(result) = result.as_ref() {
                return result.as_ref().map(|d| d.path.clone()).map_err(|e| {
                    format!("The background download failed. Reopen the URL to retry.\n{e}")
                });
            }
            result = self
                .changed
                .wait_timeout(result, Duration::from_millis(40))
                .map_err(|_| "Could not wait for the original download.")?
                .0;
        }
    }
}
// A Session owns one lease; comparison aliases share that Session. The worker's
// Arc does not keep the source alive after its last tab/comparison has closed.
pub struct Lease(pub Arc<Job>);
impl Drop for Lease {
    fn drop(&mut self) {
        self.0.cancel();
    }
}
#[cfg(test)]
pub(crate) fn pending_lease() -> Lease {
    Lease(Arc::new(Job {
        network: Default::default(),
        cancel: Default::default(),
        result: Mutex::new(None),
        changed: Condvar::new(),
    }))
}
#[cfg(test)]
impl Lease {
    pub fn is_cancelled(&self) -> bool {
        self.0.cancel.is_cancelled()
    }
}
#[derive(Default)]
struct Workers {
    closed: bool,
    entries: Vec<(Weak<Job>, JoinHandle<()>)>,
}
#[derive(Default)]
pub struct Streams(Mutex<Workers>);
impl Streams {
    pub fn start(&self, state: Arc<AppState>, input: String, plan: Plan) -> Result<Lease, String> {
        let mut workers = self
            .0
            .lock()
            .map_err(|_| "Could not start the original download.")?;
        if workers.closed {
            return Err("The player is closing.".into());
        }
        workers.entries.retain(|(_, thread)| !thread.is_finished());
        let job = Arc::new(Job {
            network: plan.network.clone(),
            cancel: Default::default(),
            result: Mutex::new(None),
            changed: Condvar::new(),
        });
        let worker = job.clone();
        let thread = std::thread::Builder::new()
            .name("original-download".into())
            .spawn(move || {
                let result = state.remote_sources.fetch_prepared(
                    &state,
                    &input,
                    Some(&worker.cancel),
                    Box::new(|_| {}),
                    Some(&plan),
                );
                if let Ok(mut slot) = worker.result.lock() {
                    *slot = Some(result);
                    worker.changed.notify_all();
                }
            })
            .map_err(|e| e.to_string())?;
        workers.entries.push((Arc::downgrade(&job), thread));
        Ok(Lease(job))
    }
    pub fn cancel(&self) {
        if let Ok(mut workers) = self.0.lock() {
            workers.closed = true;
            for (job, _) in &workers.entries {
                if let Some(job) = job.upgrade() {
                    job.cancel.cancel();
                    job.changed.notify_all();
                }
            }
        }
    }
    pub fn close(&self) {
        self.cancel();
        let entries = self
            .0
            .lock()
            .map(|mut w| std::mem::take(&mut w.entries))
            .unwrap_or_default();
        for (_, thread) in entries {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn last_source_close_cancels_a_real_background_download_and_removes_partial_files() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
            sync::{
                atomic::{AtomicBool, Ordering},
                mpsc,
            },
            time::Instant,
        };
        let Some(fixture) = crate::test_support::Fixture::new() else {
            return;
        };
        let state = Arc::new(AppState::new(fixture.path("remote-state")));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let input = format!("http://{}/slow.mp4", listener.local_addr().unwrap());
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let (started, received) = mpsc::channel();
        let server = std::thread::spawn(move || {
            while !stopped.load(Ordering::Acquire) {
                let Ok((mut stream, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(10));
                    continue;
                };
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                stream
                    .set_write_timeout(Some(Duration::from_millis(100)))
                    .unwrap();
                let mut request = [0; 16384];
                let Ok(n) = stream.read(&mut request) else {
                    continue;
                };
                let head = String::from_utf8_lossy(&request[..n]).starts_with("HEAD ");
                if write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: 10000000\r\nConnection: close\r\n\r\n").is_err(){continue;}
                if head {
                    continue;
                }
                let _ = started.send(());
                while !stopped.load(Ordering::Acquire) {
                    if stream.write_all(&[0; 4096]).is_err() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        });
        struct Cleanup {
            state: Arc<AppState>,
            stop: Arc<AtomicBool>,
            server: Option<JoinHandle<()>>,
        }
        impl Drop for Cleanup {
            fn drop(&mut self) {
                self.state.remote_sources.streams.close();
                self.stop.store(true, Ordering::Release);
                if let Some(server) = self.server.take() {
                    let _ = server.join();
                }
            }
        }
        let _cleanup = Cleanup {
            state: state.clone(),
            stop,
            server: Some(server),
        };
        let format = serde_json::json!({"url":input,"format_id":"direct","ext":"mp4","protocol":"http","vcodec":"h264","acodec":"aac"});
        let mut info = format.clone();
        info["id"] = "cancel-test".into();
        info["title"] = "Cancel test".into();
        info["extractor"] = "generic".into();
        info["extractor_key"] = "Generic".into();
        info["webpage_url"] = input.clone().into();
        info["duration"] = 12.into();
        info["formats"] = serde_json::json!([format]);
        let lease = state
            .remote_sources
            .streams
            .start(state.clone(), input.clone(), Plan::parse(info).unwrap())
            .unwrap();
        let job = lease.0.clone();
        received
            .recv_timeout(Duration::from_secs(10))
            .expect("The bundled downloader did not request the prepared URL");
        assert!(job.ready().is_none());
        let export_cancel = Cancellation::default();
        export_cancel.cancel();
        assert!(job.original(Some(&export_cancel)).is_err());
        assert!(!job.cancel.is_cancelled());
        let now = Instant::now();
        drop(lease);
        state.remote_sources.streams.close();
        assert!(now.elapsed() < Duration::from_secs(3));
        assert_eq!(state.processes.active_children(), 0);
        assert!(job.result.lock().unwrap().as_ref().unwrap().is_err());
        assert!(state.remote_sources.cached(&input).unwrap().is_none());
        assert!(std::fs::read_dir(state.directory.join("remote-sources"))
            .unwrap()
            .all(|entry| !entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("pending-")));
    }
    #[test]
    fn selected_video_and_audio_keep_signed_queries_and_safe_headers() {
        let info = serde_json::json!({"id":"abc","format_id":"137+140","duration":12.,"requested_formats":[{"vcodec":"h264","acodec":"none","url":"https://example.com/V.mp4?sig=A,b","http_headers":{"User-Agent":"test, agent"}},{"vcodec":"none","acodec":"aac","url":"https://example.com/A.m4a?sig=C"}]});
        let plan = Plan::parse(info.clone()).unwrap();
        assert!(plan.network.video.ends_with("sig=A,b"));
        assert!(plan.network.audio.unwrap().ends_with("sig=C"));
        assert_eq!(plan.network.headers, vec!["User-Agent: test, agent"]);
        let mut updated = info.clone();
        updated["requested_formats"][0]["url"] = "https://example.com/new?sig=renewed".into();
        assert_eq!(Plan::parse(updated).unwrap().fingerprint, plan.fingerprint);
        let mut invalid = info;
        invalid["requested_formats"][0]["http_headers"]["User-Agent"] =
            "bad\r\nInjected: yes".into();
        assert!(Plan::parse(invalid).is_err());
    }
    #[test]
    fn export_wait_cancellation_does_not_cancel_the_download_but_last_lease_does() {
        let job = Arc::new(Job {
            network: Default::default(),
            cancel: Default::default(),
            result: Mutex::new(None),
            changed: Condvar::new(),
        });
        let lease = Lease(job.clone());
        let cancel = Cancellation::default();
        cancel.cancel();
        assert!(job.original(Some(&cancel)).is_err());
        assert!(!job.cancel.is_cancelled());
        drop(lease);
        assert!(job.cancel.is_cancelled());
        assert!(job.original(None).is_err());
    }
}
