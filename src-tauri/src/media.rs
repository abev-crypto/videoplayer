use crate::{
    model::{ConversionProgress, FileDetails, MediaInfo, MediaSession, Review},
    processes::{arguments, Processes},
    reviews, unique_id,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

pub struct Playback {
    pub media: MediaInfo,
    pub start_time: f64,
}

pub struct Session {
    pub remote: Option<crate::remote_streams::Lease>,
    pub source: PathBuf,
    pub source_info: MediaInfo,
    pub sequence: Option<Arc<crate::image_sequences::ImageSequence>>,
    pub(crate) source_start_time: f64,
    needs_compatible: AtomicBool,
    pub fingerprint: String,
    pub playback: Mutex<Playback>,
    conversion: Mutex<()>,
    frames: Mutex<Vec<f64>>,
}

impl Session {
    pub fn original(&self,cancel:Option<&crate::cancellation::Cancellation>)->Result<PathBuf,String>{
        match &self.remote {Some(lease)=>lease.0.original(cancel),None=>{crate::cancellation::check(cancel)?;Ok(self.source.clone())}}
    }
    pub fn ready_original(&self)->PathBuf {self.remote.as_ref().and_then(|r|r.0.ready()).map(|d|d.path).unwrap_or_else(||self.source.clone())}
}

pub struct AppState {
    pub browser_session:crate::browser_sessions::Store,
    pub remote_sources:crate::remote_sources::RemoteSources,
    pub performance: crate::performance::Store,
    pub operations: crate::cancellation::Operations,
    pub directory: PathBuf,
    pub processes: Processes,
    pub positions: crate::playback_positions::PlaybackPositions,
    pub source_views: crate::source_views::SourceViews,
    pub screenshot_settings: crate::screenshot_settings::ScreenshotSettings,
    pub waveforms: crate::waveform::Waveforms,
    pub reverse: crate::reverse::ReversePreviews,
    pub image_sequences: crate::image_sequences::ImageSequences,
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    demo: Mutex<()>,
    thumbnail_generation: Mutex<()>,
    pub ffmpeg: String,
    pub(crate) ffprobe: String,
}

pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
    }
}

fn number(value: &Value) -> f64 {
    value
        .as_f64()
        .or_else(|| value.as_str().and_then(|text| text.parse().ok()))
        .filter(|v| v.is_finite())
        .unwrap_or(0.0)
}

fn frame_rate(value: &Value) -> f64 {
    let text = value.as_str().unwrap_or("0/1");
    let mut values = text.split('/').map(|s| s.parse::<f64>().unwrap_or(0.0));
    let numerator = values.next().unwrap_or(0.0);
    let denominator = values.next().unwrap_or(1.0);
    if numerator > 0.0 && denominator > 0.0 {
        numerator / denominator
    } else {
        0.0
    }
}

fn aspect_ratio(value:&Value)->Option<f64> {
    let text=value.as_str()?;
    let (width,height)=text.split_once(':').or_else(||text.split_once('/'))?;
    let (width,height)=(width.parse::<f64>().ok()?,height.parse::<f64>().ok()?);
    let ratio=width/height;
    (width.is_finite()&&height.is_finite()&&width>0.0&&height>0.0&&ratio.is_finite()).then_some(ratio)
}

/// Presentation geometry is separate from oriented source pixels used by exports.
fn display_aspect_ratio(video:&Value,width:u32,height:u32,rotation:f64)->Option<f64> {
    let ratio=aspect_ratio(&video["display_aspect_ratio"]).or_else(||{
        (width>0&&height>0).then(||f64::from(width)/f64::from(height)*aspect_ratio(&video["sample_aspect_ratio"]).unwrap_or(1.0))
    })?;
    let oriented=if ((rotation.abs()%180.0)-90.0).abs()<0.1 {1.0/ratio}else{ratio};
    (oriented.is_finite()&&oriented>0.0).then_some(oriented)
}

struct Metadata {
    duration: f64,
    width: u32,
    height: u32,
    display_aspect_ratio: Option<f64>,
    fps: f64,
    codec: String,
    has_audio: bool,
    can_probe: bool,
    start_time: f64,
    recorded_at: Option<String>,
    frame_rate: Option<f64>,
}

fn file_fingerprint(source: &Path, file: &fs::Metadata) -> String {
    let stamp = file
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|time| time.as_nanos())
        .unwrap_or(0);
    format!(
        "{:x}",
        Sha256::digest(format!("{}\0{}\0{}", source.display(), file.len(), stamp).as_bytes())
    )
}

impl AppState {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            browser_session:crate::browser_sessions::Store::new(directory.join("browser-session.json")),
            remote_sources:crate::remote_sources::RemoteSources::new(directory.join("remote-sources")),
            performance: crate::performance::Store::new(directory.join("performance-settings.json")),
            operations: crate::cancellation::Operations::default(),
            positions: crate::playback_positions::PlaybackPositions::new(
                directory.join("playback-positions"),
            ),
            source_views: crate::source_views::SourceViews::new(directory.join("source-views")),
            screenshot_settings: crate::screenshot_settings::ScreenshotSettings::new(directory.join("screenshot-settings.json")),
            waveforms: crate::waveform::Waveforms::new(directory.join("waveforms")),
            reverse: crate::reverse::ReversePreviews::new(directory.join("reverse-previews")),
            image_sequences: crate::image_sequences::ImageSequences::new(
                directory.join("sequence-settings"),
            ),
            directory,
            processes: Processes::default(),
            sessions: Mutex::new(HashMap::new()),
            demo: Mutex::new(()),
            thumbnail_generation: Mutex::new(()),
            ffmpeg: crate::media_tools::find("ffmpeg", "FRAME_FFMPEG_PATH").to_string_lossy().into_owned(),
            ffprobe: crate::media_tools::find("ffprobe", "FRAME_FFPROBE_PATH").to_string_lossy().into_owned(),
        }
    }

    pub fn cache_directory(&self) -> PathBuf {
        self.directory.join("media-cache")
    }

    pub fn session(&self, id: &str) -> Result<Arc<Session>, String> {
        self.sessions
            .lock()
            .map_err(|_| "Could not read the video state.")?
            .get(id)
            .cloned()
            .ok_or_else(|| "Reopen the video to continue.".into())
    }

    pub fn review_path(&self, session: &Session) -> PathBuf {
        self.directory
            .join("reviews")
            .join(format!("{}.json", session.fingerprint))
    }

    fn probe(&self, filename: &Path) -> Result<Metadata, String> {
        self.probe_cancellable(filename, None)
    }
    fn probe_cancellable(
        &self,
        filename: &Path,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<Metadata, String> {
        self.probe_input(filename,&[],cancellation)
    }
    fn probe_input(&self,filename:&Path,headers:&[String],cancellation:Option<&crate::cancellation::Cancellation>)->Result<Metadata,String>{
        crate::cancellation::check(cancellation)?;
        let mut args = arguments(&[
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ]);
        if !headers.is_empty(){args.extend(arguments(&["-rw_timeout","15000000","-headers",&format!("{}\r\n",headers.join("\r\n"))]));}
        args.push(filename.as_os_str().into());
        let output = match self.processes.run_cancellable(
            &self.ffprobe,
            &args,
            Duration::from_secs(30),
            None,
            cancellation,
        ) {
            Ok(output) => output,
            Err(error) if error.missing => {
                return Ok(Metadata {
                    duration: 0.0,
                    width: 0,
                    height: 0,
                    display_aspect_ratio: None,
                    fps: 30.0,
                    codec: "unknown".into(),
                    has_audio: true,
                    can_probe: false,
                    start_time: 0.0,
                    recorded_at: None, frame_rate: None,
                })
            }
            Err(error) => return Err(format!("Could not load the video.\n{}", error.message)),
        };
        let value: Value =
            serde_json::from_str(&output).map_err(|_| "Could not read the video metadata.")?;
        let streams = value["streams"]
            .as_array()
            .ok_or("No video track was found.")?;
        let video = streams
            .iter()
            .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
            .ok_or("No video track was found. Choose a video file.")?;
        let mut width = number(&video["width"]) as u32;
        let mut height = number(&video["height"]) as u32;
        let rotation = video["side_data_list"]
            .as_array()
            .and_then(|list| list.iter().find_map(|item| item["rotation"].as_f64()))
            .unwrap_or_else(|| number(&video["tags"]["rotate"]));
        let display_aspect_ratio=display_aspect_ratio(video,width,height,rotation);
        if ((rotation.abs() % 180.0) - 90.0).abs() < 0.1 {
            std::mem::swap(&mut width, &mut height);
        }
        let average = frame_rate(&video["avg_frame_rate"]);
        let rate = if average > 0.0 {
            average
        } else {
            frame_rate(&video["r_frame_rate"])
        };
        let recorded_at=[&value["format"]["tags"]["creation_time"],&video["tags"]["creation_time"],&value["format"]["tags"]["com.apple.quicktime.creationdate"]]
            .into_iter().find_map(|value|value.as_str().filter(|value|!value.trim().is_empty()).map(str::to_owned));
        Ok(Metadata {
            duration: number(&value["format"]["duration"]).max(number(&video["duration"])),
            width,
            height,
            display_aspect_ratio,
            fps: if rate > 0.0 { rate } else { 30.0 },
            codec: video["codec_name"]
                .as_str()
                .unwrap_or("unknown")
                .to_string(),
            has_audio: streams.iter().any(|s| s["codec_type"] == "audio"),
            can_probe: true,
            recorded_at,
            frame_rate: (rate>0.0).then_some(rate),
            // Preserve audio/video lead-ins on one container timeline.
            start_time: if value["format"]["start_time"].is_null() {
                number(&video["start_time"])
            } else {
                number(&value["format"]["start_time"])
            },
        })
    }

    pub fn open_cancellable(
        &self,
        app: &AppHandle,
        filename: &Path,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaSession, String> {
        crate::cancellation::check(cancellation)?;
        let session = self.register_source_cancellable(filename, cancellation)?;
        let session = self.accept_loaded(session, cancellation)?;
        if let Err(error) = app.asset_protocol_scope().allow_file(&session.media.path) {
            let _ = self.release_media(&session.media.id);
            return Err(error.to_string());
        }
        Ok(session)
    }

    #[cfg(test)]
    pub(crate) fn register_source(&self, filename: &Path) -> Result<MediaSession, String> {
        self.register_source_cancellable(filename, None)
    }
    pub(crate) fn register_source_cancellable(
        &self,
        filename: &Path,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaSession, String> {
        self.register_source_identity(filename,cancellation,None)
    }
    fn register_source_identity(&self,filename:&Path,cancellation:Option<&crate::cancellation::Cancellation>,remote:Option<(&str,&crate::remote_sources::Download)>)->Result<MediaSession,String>{
        crate::cancellation::check(cancellation)?;
        let source = filename
            .canonicalize()
            .map_err(|error| format!("Could not open the file.\n{error}"))?;
        let file = fs::metadata(&source).map_err(|error| error.to_string())?;
        if !file.is_file() {
            return Err("Choose a video or image file.".into());
        }
        let mut fingerprint = file_fingerprint(&source, &file);
        crate::cancellation::check(cancellation)?;
        let still_image = remote.is_none() && crate::image_files::supported(filename);
        let metadata = if still_image {
            let (width, height) = crate::image_files::dimensions(&source)?;
            Metadata {
                width, height, duration: 0., fps: 0., start_time: 0.,
                codec: filename.extension().unwrap_or_default().to_string_lossy().to_ascii_uppercase(),
                display_aspect_ratio: None, recorded_at: None, frame_rate: None,
                has_audio: false, can_probe: false,
            }
        } else {
            self.probe_cancellable(&source, cancellation)?
        };
        crate::cancellation::check(cancellation)?;
        if let Some((_,record))=remote {fingerprint=record.fingerprint.clone();}
        let mut media = MediaInfo {
            id: unique_id(),
            name: source
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            path: display_path(&source),
            playback_path: display_path(&source),
            size: file.len(),
            duration: metadata.duration,
            width: metadata.width,
            height: metadata.height,
            display_aspect_ratio: metadata.display_aspect_ratio,
            file_details: Some(FileDetails {
                created_at: file.created().ok().and_then(|time|time.duration_since(UNIX_EPOCH).ok()).and_then(|time|u64::try_from(time.as_millis()).ok()),
                modified_at: file.modified().ok().and_then(|time|time.duration_since(UNIX_EPOCH).ok()).and_then(|time|u64::try_from(time.as_millis()).ok()),
                recorded_at: metadata.recorded_at, frame_rate: metadata.frame_rate,
            }),
            fps: metadata.fps,
            codec: metadata.codec,
            src_url: String::new(),
            converted: false,
            has_audio: metadata.has_audio,
            can_probe: metadata.can_probe,
            still_image,
            sequence: None,
        };
        if let Some((origin,record))=remote {media.path=origin.into();media.name=record.name.clone();media.file_details=None;}
        self.store_session(source, media, fingerprint, metadata.start_time, None)
    }

    pub fn open_url(self:&Arc<Self>,app:&AppHandle,url:&str,operation_id:Option<&str>,cancel:Option<&crate::cancellation::Cancellation>)->Result<MediaSession,String>{
        self.open_url_with_browser(app,url,operation_id,cancel,None)
    }
    pub fn open_url_with_browser(self:&Arc<Self>,app:&AppHandle,url:&str,operation_id:Option<&str>,cancel:Option<&crate::cancellation::Cancellation>,browser:Option<crate::browser_sessions::Choice>)->Result<MediaSession,String>{
        let source=crate::remote_sources::resolve(url)?;
        let native=app.try_state::<crate::native_commands::NativeBackend>().is_some_and(|b|b.available());
        if native && matches!(source.kind,crate::remote_sources::Kind::Site|crate::remote_sources::Kind::Dropbox) && self.remote_sources.cached(url)?.is_none(){
            let plan=crate::remote_streams::resolve(self,&source,cancel,browser.as_ref())?;
            let metadata=self.probe_input(Path::new(&plan.network.video),&plan.network.headers,cancel)?;
            if metadata.duration<=0.0{return Err("Choose a finite video, not a live stream.".into());}
            let has_audio=metadata.has_audio||plan.network.audio.is_some();
            let fingerprint=plan.fingerprint.clone();
            // Keep a canonical identity in UI metadata, never a fabricated
            // local file or an expiring CDN URL. Native resolves the lease.
            let identity=source.identity;
            let media=MediaInfo{id:unique_id(),name:plan.name.clone(),path:identity.clone(),playback_path:identity.clone(),size:0,
                duration:metadata.duration,width:metadata.width,height:metadata.height,display_aspect_ratio:metadata.display_aspect_ratio,
                file_details:None,fps:metadata.fps,codec:metadata.codec,src_url:String::new(),converted:false,has_audio,can_probe:true,still_image:false,sequence:None};
            crate::cancellation::check(cancel)?;
            let lease=self.remote_sources.streams.start(self.clone(),url.into(),plan)?;
            let session=self.store_session_remote(PathBuf::from(identity),media,fingerprint,metadata.start_time,None,Some(lease))?;
            return self.accept_loaded(session,cancel);
        }
        let emitter=app.clone();let id=operation_id.unwrap_or("remote").to_string();
        let record=self.remote_sources.fetch_with_browser(self,url,cancel,Box::new(move |progress|{let _=emitter.emit("conversion-progress",ConversionProgress{media_id:id.clone(),progress});}),browser.as_ref())?;
        let origin=crate::remote_sources::resolve(url)?.identity;
        let session=self.register_source_identity(&record.path,cancel,Some((&origin,&record)))?;
        let session=self.accept_loaded(session,cancel)?;
        app.asset_protocol_scope().allow_file(&session.media.playback_path).map_err(|e|e.to_string())?;
        Ok(session)
    }

    pub fn accept_loaded(
        &self,
        session: MediaSession,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaSession, String> {
        if let Err(error) = crate::cancellation::check(cancellation) {
            let _ = self.release_media(&session.media.id);
            return Err(error);
        }
        Ok(session)
    }

    pub fn release_media(&self, id: &str) -> Result<(), String> {
        let mut sessions=self.sessions.lock().map_err(|_| "Could not release the media session.")?;
        if let Some(session)=sessions.remove(id) {
            // Pending waveform/export workers can still hold an Arc. Only the
            // registered tab/comparison handles own the background download.
            if !sessions.values().any(|other|Arc::ptr_eq(other,&session)) {
                if let Some(lease)=&session.remote{lease.0.cancel();}
            }
        }
        Ok(())
    }

    /// A comparison owns its opaque handle independently of an open tab.
    /// The source, probe and frame caches remain shared until the final handle releases.
    pub fn retain_media(&self, id: &str) -> Result<MediaInfo, String> {
        let session = self.session(id)?;
        let mut media = session.playback.lock().map_err(|_| "Could not read playback metadata.")?.media.clone();
        media.id = unique_id();
        self.sessions.lock().map_err(|_| "Could not retain the media session.")?.insert(media.id.clone(), session);
        Ok(media)
    }

    fn store_session(
        &self,
        source: PathBuf,
        media: MediaInfo,
        fingerprint: String,
        start_time: f64,
        sequence: Option<Arc<crate::image_sequences::ImageSequence>>,
    ) -> Result<MediaSession, String> {
        self.store_session_remote(source,media,fingerprint,start_time,sequence,None)
    }
    fn store_session_remote(&self,source:PathBuf,media:MediaInfo,fingerprint:String,start_time:f64,sequence:Option<Arc<crate::image_sequences::ImageSequence>>,remote:Option<crate::remote_streams::Lease>)->Result<MediaSession,String>{
        let review_fps = sequence.as_ref().map(|sequence| sequence.review_fps());
        let review_duration = sequence
            .as_ref()
            .zip(review_fps)
            .map(|(sequence, fps)| sequence.files().len() as f64 / fps)
            .unwrap_or(media.duration);
        let position = if media.still_image {
            Some(0.)
        } else if sequence.is_some() {
            Some(self.positions.get(&fingerprint, review_duration)?)
        } else {
            None
        };
        let session = Arc::new(Session {
            remote,
            source,
            source_info: media.clone(),
            sequence,
            source_start_time: start_time,
            needs_compatible: AtomicBool::new(false),
            fingerprint,
            playback: Mutex::new(Playback {
                media: media.clone(),
                start_time,
            }),
            conversion: Mutex::new(()),
            frames: Mutex::new(Vec::new()),
        });
        let review = if media.still_image { Review::default() } else { reviews::load(&self.review_path(&session), review_duration) };
        self.sessions
            .lock()
            .map_err(|_| "Could not save the video state.")?
            .insert(media.id.clone(), session);
        Ok(MediaSession {
            media,
            review,
            review_fps,
            position,
        })
    }

    pub(crate) fn register_sequence(
        &self,
        inspection_id: &str,
        group_id: &str,
        fps: Option<f64>,
    ) -> Result<MediaSession, String> {
        let sequence = self.image_sequences.open(inspection_id, group_id, fps)?;
        let frame = self.image_sequences.frame(&sequence, 0)?;
        let info = sequence.metadata()?;
        let media = MediaInfo {
            id: unique_id(),
            name: sequence.name().to_string(),
            path: frame.path.clone(),
            playback_path: frame.path,
            size: fs::metadata(sequence.first_path())
                .map_err(|error| error.to_string())?
                .len(),
            duration: info.frame_count as f64 / info.fps,
            width: frame.width,
            height: frame.height,
            display_aspect_ratio: None,
            file_details: None,
            fps: info.fps,
            codec: "image-sequence".into(),
            src_url: String::new(),
            converted: false,
            has_audio: false,
            can_probe: false,
            still_image: false,
            sequence: Some(info),
        };
        self.store_session(
            sequence.first_path().to_path_buf(),
            media,
            sequence.fingerprint().to_string(),
            0.0,
            Some(sequence),
        )
    }

    pub fn open_sequence(
        &self,
        app: &AppHandle,
        inspection_id: &str,
        group_id: &str,
        fps: Option<f64>,
    ) -> Result<MediaSession, String> {
        let result = self.register_sequence(inspection_id, group_id, fps)?;
        app.asset_protocol_scope()
            .allow_file(&result.media.path)
            .map_err(|error| error.to_string())?;
        Ok(result)
    }

    pub fn sequence_frame(
        &self,
        app: &AppHandle,
        id: &str,
        index: usize,
    ) -> Result<crate::model::SequenceFrame, String> {
        let session = self.session(id)?;
        let sequence = session
            .sequence
            .as_ref()
            .ok_or("This source is not an image sequence.")?;
        let result = self.image_sequences.frame(sequence, index)?;
        app.asset_protocol_scope()
            .allow_file(&result.path)
            .map_err(|error| error.to_string())?;
        Ok(result)
    }

    pub fn set_sequence_fps(&self, id: &str, fps: f64) -> Result<MediaInfo, String> {
        let session = self.session(id)?;
        let sequence = session
            .sequence
            .as_ref()
            .ok_or("This source is not an image sequence.")?;
        let mut playback = session
            .playback
            .lock()
            .map_err(|_| "Could not read the sequence state.")?;
        self.image_sequences.save_fps(sequence, fps)?;
        let info = sequence.metadata()?;
        playback.media.fps = info.fps;
        playback.media.duration = info.frame_count as f64 / info.fps;
        playback.media.sequence = Some(info);
        Ok(playback.media.clone())
    }

    pub fn release_sequence(&self, id: &str) -> Result<(), String> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "Could not read the sequence state.")?;
        if sessions
            .get(id)
            .is_some_and(|session| session.sequence.is_some())
        {
            sessions.remove(id);
        }
        Ok(())
    }

    pub fn save_review(&self, id: &str, review: &Review) -> Result<(), String> {
        let session = self.session(id)?;
        let duration = session
            .playback
            .lock()
            .map_err(|_| "Could not read the video state.")?
            .media
            .duration;
        reviews::save(&self.review_path(&session), review, duration)
    }

    pub fn prepare_playback_cancellable(
        &self,
        app: &AppHandle,
        id: &str,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaInfo, String> {
        self.quality_media(app, id, 0, true, cancellation)
    }

    pub fn set_quality_cancellable(
        &self,
        app: &AppHandle,
        id: &str,
        height: u32,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaInfo, String> {
        self.quality_media(app, id, height, false, cancellation)
    }

    fn quality_media(
        &self,
        app: &AppHandle,
        id: &str,
        height: u32,
        force_compatible: bool,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaInfo, String> {
        let emit_app = app.clone();
        let emit_id = id.to_string();
        let _ = app.emit(
            "conversion-progress",
            ConversionProgress {
                media_id: id.to_string(),
                progress: 0.0,
            },
        );
        let media = self.apply_quality_cancellable(
            id,
            height,
            force_compatible,
            Some(Box::new(move |progress| {
                let _ = emit_app.emit(
                    "conversion-progress",
                    ConversionProgress {
                        media_id: emit_id.clone(),
                        progress,
                    },
                );
            })),
            cancellation,
        )?;
        if !crate::remote_sources::is_url(&media.playback_path) {
            app.asset_protocol_scope().allow_file(&media.playback_path).map_err(|error| error.to_string())?;
        }
        let _ = app.emit(
            "conversion-progress",
            ConversionProgress {
                media_id: id.to_string(),
                progress: 1.0,
            },
        );
        Ok(media)
    }

    #[cfg(test)]
    fn apply_quality(
        &self,
        id: &str,
        height: u32,
        force_compatible: bool,
        on_progress: Option<Box<dyn FnMut(f64) + Send>>,
    ) -> Result<MediaInfo, String> {
        self.apply_quality_cancellable(id, height, force_compatible, on_progress, None)
    }
    fn apply_quality_cancellable(
        &self,
        id: &str,
        height: u32,
        force_compatible: bool,
        on_progress: Option<Box<dyn FnMut(f64) + Send>>,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaInfo, String> {
        crate::cancellation::check(cancellation)?;
        if height > 4320 {
            return Err("Preview height must be between 0 and 4320 pixels.".into());
        }
        let session = self.session(id)?;
        if session.sequence.is_some() {
            if height != 0 {
                return Err("Image sequences display their original image frames.".into());
            }
            return session
                .playback
                .lock()
                .map(|playback| playback.media.clone())
                .map_err(|_| "Could not read the sequence state.".into());
        }
        let _conversion = crate::cancellation::lock(&session.conversion, cancellation)?;
        let target =
            if height > 0 && session.source_info.height > 0 && height >= session.source_info.height
            {
                0
            } else {
                height
            };
        let (media, start_time) = if target == 0
            && !force_compatible
            && !session.needs_compatible.load(Ordering::Acquire)
        {
            (session.source_info.clone(), session.source_start_time)
        } else {
            fs::create_dir_all(self.cache_directory()).map_err(|error| error.to_string())?;
            let suffix = if target == 0 {
                String::new()
            } else {
                format!("-h{target}")
            };
            let destination = self
                .cache_directory()
                .join(format!("{}{suffix}.mp4", session.fingerprint));
            if !destination.exists() {
                let temporary = self.cache_directory().join(format!(
                    "{}.{}.part.mp4",
                    session.fingerprint,
                    unique_id()
                ));
                let args = conversion_arguments(&session.original(cancellation)?, &temporary, target);
                let duration = session.source_info.duration;
                let mut callback = on_progress;
                let result = self.processes.run_cancellable(
                    &self.ffmpeg,
                    &args,
                    Duration::ZERO,
                    Some(Box::new(move |line| {
                        if let Some(raw) = line.strip_prefix("out_time_us=") {
                            let seconds = raw.parse::<f64>().unwrap_or(0.0) / 1_000_000.0;
                            let progress = if duration > 0.0 {
                                (seconds / duration).clamp(0.0, 0.99)
                            } else {
                                0.0
                            };
                            if let Some(callback) = callback.as_mut() {
                                callback(progress);
                            }
                        }
                    })),
                    cancellation,
                );
                if let Err(error) = result {
                    let _ = fs::remove_file(&temporary);
                    return Err(if error.missing {
                        "FFmpeg is required for quality changes and compatible playback. Install it and restart the player.".into()
                    } else {
                        format!("Could not create the playback video.\n{}", error.message)
                    });
                }
                if let Err(error) = crate::cancellation::check(cancellation) {
                    let _ = fs::remove_file(&temporary);
                    return Err(error);
                }
                fs::rename(&temporary, &destination).map_err(|error| error.to_string())?;
            }
            let metadata = self.probe_cancellable(&destination, cancellation)?;
            let mut media = session.source_info.clone();
            media.playback_path = display_path(&destination);
            media.converted = true;
            media.duration = metadata.duration;
            media.width = metadata.width;
            media.height = metadata.height;
            media.display_aspect_ratio = metadata.display_aspect_ratio;
            media.fps = metadata.fps;
            media.codec = metadata.codec;
            media.has_audio = metadata.has_audio;
            media.can_probe = metadata.can_probe;
            (media, metadata.start_time)
        };
        crate::cancellation::check(cancellation)?;
        let mut playback = crate::cancellation::lock(&session.playback, cancellation)?;
        crate::cancellation::check(cancellation)?;
        playback.media = media.clone();
        playback.start_time = start_time;
        if force_compatible {
            session.needs_compatible.store(true, Ordering::Release);
        }
        if let Ok(mut frames) = session.frames.lock() {
            frames.clear();
        }
        Ok(media)
    }

    pub fn thumbnail_cancellable(
        &self,
        app: &AppHandle,
        id: &str,
        time: f64,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<String, String> {
        crate::cancellation::check(cancellation)?;
        let session = self.session(id)?;
        if let Some(sequence) = &session.sequence {
            return self
                .sequence_frame(app, id, sequence.index_at(time)?)
                .map(|frame| frame.path);
        }
        let path = if session.source_info.still_image {
            self.still_thumbnail_file(&session.source, &session.fingerprint, cancellation)?
        } else {
            self.thumbnail_file_cancellable(id, time, cancellation)?
        };
        crate::cancellation::check(cancellation)?;
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|error| error.to_string())?;
        Ok(display_path(&path))
    }


    pub(crate) fn sibling_file(&self, id: &str, name: &str) -> Result<(PathBuf, fs::Metadata), String> {
        let session = self.session(id)?;
        if session.sequence.is_some() || session.remote.is_some() ||
            Path::new(name).file_name().and_then(|n| n.to_str()) != Some(name) ||
            name.contains([':', '/', '\\', '\0']) {
            return Err("Invalid folder preview.".into());
        }
        let parent = session.source.parent().ok_or("Media folder unavailable.")?;
        let path = parent.join(name);
        let file = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if !file.is_file() || path.canonicalize().map_err(|e| e.to_string())?.parent() != Some(parent) {
            return Err("Invalid preview source.".into());
        }
        Ok((path, file))
    }

    pub(crate) fn sibling_thumbnail(
        &self, app: &AppHandle, id: &str, name: &str, token: &crate::cancellation::Cancellation,
    ) -> Result<String, String> {
        token.check()?;
        let (path, file) = self.sibling_file(id, name)?;
        self.file_preview(app, path, file, token)
    }

    pub(crate) fn file_preview(
        &self, app: &AppHandle, path: PathBuf, file: fs::Metadata, token: &crate::cancellation::Cancellation,
    ) -> Result<String, String> {
        let fingerprint = file_fingerprint(&path, &file);
        let preview = if crate::image_files::supported(&path) {
            self.still_thumbnail_file(&path, &fingerprint, Some(token))?
        } else if crate::video_files::supported(&path) {
            self.video_preview_file(&fingerprint, 0., || Ok(path), Some(token))?
        } else {
            return Err("Unsupported preview format.".into());
        };
        token.check()?;
        app.asset_protocol_scope().allow_file(&preview).map_err(|e| e.to_string())?;
        Ok(display_path(&preview))
    }

    fn still_thumbnail_file(
        &self, source: &Path, fingerprint: &str, cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<PathBuf, String> {
        let destination = self.cache_directory().join(format!("thumb-{fingerprint}.png"));
        if !destination.is_file() {
            let _generation = crate::cancellation::lock(&self.thumbnail_generation, cancellation)?;
            if !destination.is_file() {
                let bytes = crate::image_files::thumbnail(source)?;
                crate::cancellation::check(cancellation)?;
                reviews::atomic_write(&destination, &bytes)?;
                self.prune_thumbnail_cache(&destination);
            }
        }
        Ok(destination)
    }
    #[cfg(test)]
    fn thumbnail_file(&self, id: &str, time: f64) -> Result<PathBuf, String> {
        self.thumbnail_file_cancellable(id, time, None)
    }
    fn thumbnail_file_cancellable(
        &self,
        id: &str,
        time: f64,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<PathBuf, String> {
        crate::cancellation::check(cancellation)?;
        let session = self.session(id)?;
        if !time.is_finite()
            || time < 0.0
            || (session.source_info.duration > 0.0 && time > session.source_info.duration + 0.001)
        {
            return Err("The preview timestamp is invalid.".into());
        }
        // Hover is a bucketed visual preview, not exact frame stepping. Probing
        // five seconds of decoded PTS can take tens of seconds on ProRes.
        // Accurate stepping and original-frame exports retain their PTS path.
        let fps = if session.source_info.fps.is_finite() && session.source_info.fps > 0. {
            session.source_info.fps
        } else {
            30.
        };
        let end = if session.source_info.duration > 0. {
            (session.source_info.duration - 1. / fps).max(0.)
        } else {
            time
        };
        let target = (time.min(end) * fps + 0.000001).floor() / fps;
        self.video_preview_file(&session.fingerprint, target, || session.original(cancellation), cancellation)
    }

    fn video_preview_file(
        &self, fingerprint: &str, target: f64, source: impl FnOnce() -> Result<PathBuf, String>,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<PathBuf, String> {
        fs::create_dir_all(self.cache_directory()).map_err(|error| error.to_string())?;
        let destination = self.cache_directory().join(format!(
            "thumb-{}-{}.jpg",
            fingerprint,
            (target * 1_000_000.0).round() as u64
        ));
        // A cached position never waits for a different hover decoder.
        if fs::metadata(&destination).is_ok_and(|file| file.len() > 0) { return Ok(destination); }
        let source = source()?;
        let _generation = crate::cancellation::lock(&self.thumbnail_generation, cancellation)?;
        if !fs::metadata(&destination).is_ok_and(|file| file.len() > 0) {
            let temporary = self
                .cache_directory()
                .join(format!("thumb-{}.jpg", unique_id()));
            let timestamp = format!("{:.9}", (target - 0.000001).max(0.0));
            let mut args = arguments(&[
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-ss",
                &timestamp,
                "-threads",
                "2",
                "-i",
            ]);
            args.push(source.as_os_str().into());
            args.extend(arguments(&[
                "-map",
                "0:v:0",
                "-an",
                "-sn",
                "-dn",
                "-frames:v",
                "1",
                "-vf",
                "scale=240:-2",
                "-q:v",
                "4",
            ]));
            args.push(temporary.as_os_str().into());
            if let Err(error) = self.processes.run_cancellable(
                &self.ffmpeg,
                &args,
                Duration::from_secs(15),
                None,
                cancellation,
            ) {
                let _ = fs::remove_file(&temporary);
                return Err(format!("Could not create the preview.\n{}", error.message));
            }
            if let Err(error) = crate::cancellation::check(cancellation) {
                let _ = fs::remove_file(&temporary);
                return Err(error);
            }
            if !fs::metadata(&temporary).is_ok_and(|file| file.len() > 0) {
                let _ = fs::remove_file(&temporary);
                return Err("No preview frame is available at this position.".into());
            }
            fs::rename(&temporary, &destination).map_err(|error| error.to_string())?;
            self.prune_thumbnail_cache(&destination);
        }
        Ok(destination)
    }
    fn prune_thumbnail_cache(&self, keep: &Path) {
        let Ok(entries) = fs::read_dir(self.cache_directory()) else {
            return;
        };
        let mut files = entries
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if !name.starts_with("thumb-") || !(name.ends_with(".jpg") || name.ends_with(".png")) {
                    return None;
                }
                let metadata = entry.metadata().ok()?;
                if !metadata.is_file() {
                    return None;
                }
                Some((metadata.modified().ok(), metadata.len(), entry.path()))
            })
            .collect::<Vec<_>>();
        files.sort_by_key(|(time, _, _)| *time);
        let mut bytes = files.iter().map(|(_, length, _)| *length).sum::<u64>();
        let mut count = files.len();
        for (_, length, path) in files {
            if count <= 192 && bytes <= 32 * 1024 * 1024 {
                break;
            }
            if path != keep && fs::remove_file(path).is_ok() {
                count -= 1;
                bytes = bytes.saturating_sub(length);
            }
        }
    }

    pub fn step_frame(&self, id: &str, time: f64, direction: i8) -> Result<f64, String> {
        if !time.is_finite() || time < 0.0 || ![-1, 1].contains(&direction) {
            return Err("The frame-step request is invalid.".into());
        }
        let session = self.session(id)?;
        if let Some(sequence) = &session.sequence {
            return sequence.step(time, direction);
        }
        let playback = session
            .playback
            .lock()
            .map_err(|_| "Could not read the video state.")?;
        let info = playback.media.clone();
        let origin = playback.start_time;
        drop(playback);
        if !info.can_probe {
            let end = if info.duration > 0.0 {
                (info.duration - 0.001).max(0.0)
            } else {
                f64::MAX
            };
            return Ok((time + f64::from(direction) / info.fps).clamp(0.0, end));
        }
        let mut frames = session
            .frames
            .lock()
            .map_err(|_| "Could not read the frame state.")?;
        let cached = frames.first().is_some_and(|first| *first <= time + 0.0001)
            && (frames.last().is_some_and(|last| *last > time + 0.1)
                || frames
                    .last()
                    .is_some_and(|last| *last >= info.duration - 1.1 / info.fps));
        if !cached {
            let source=if info.converted{PathBuf::from(&info.playback_path)}else{session.original(None)?};
            *frames = self.frame_timestamps(&source, time, origin)?;
        }
        choose_frame(&frames, time, direction, info.duration, info.fps)
    }

    /// Probe distinct source PTS once per expanded window, then present only the final frame.
    pub fn step_frames(&self,id:&str,time:f64,count:i32,start:f64,end:f64,token:Option<&crate::cancellation::Cancellation>)->Result<f64,String>{
        if !time.is_finite()||time<0.0||count==0||count.unsigned_abs()>100000||!start.is_finite()||!end.is_finite()||start<0.0||end<=start{return Err("The frame-step request is invalid.".into());}
        crate::cancellation::check(token)?;let session=self.session(id)?;
        if let Some(sequence)=&session.sequence{
            let info=sequence.metadata()?;let index=sequence.index_at(time)? as i64;
            let first=(start*info.fps-1e-7).ceil().max(0.0) as i64;
            let last=((end*info.fps-1e-7).ceil() as i64-1).min(info.frame_count as i64-1);
            if last<first{return Err("The selected interval contains no sequence frame.".into());}
            return Ok((index+i64::from(count)).clamp(first,last) as f64/info.fps);
        }
        let playback=session.playback.lock().map_err(|_|"Could not read the video state.")?;let info=playback.media.clone();let origin=playback.start_time;drop(playback);
        if !info.can_probe{return Err("FFprobe is required to move an exact number of source frames.".into());}
        let end=end.min(info.duration);if end<=start{return Err("The selected interval contains no video frame.".into());}
        // An IO commit can precede its seek acknowledgement; query from the constrained clock.
        let time=time.clamp(start,end-0.0001_f64.min((end-start)/2.0));
        let mut span=(f64::from(count.unsigned_abs())/info.fps.max(1.0)*1.5).max(3.0);
        loop{
            crate::cancellation::check(token)?;
            let from=if count<0{(time-span).max(start)}else{(time-2.0).max(start)};
            let to=if count>0{(time+span).min(end)}else{(time+1.0).min(end)};
            let source=if info.converted{PathBuf::from(&info.playback_path)}else{session.original(token)?};
            let frames=self.frame_timestamps_window(&source,from,to,origin,token)?;
            let frames:Vec<f64>=frames.into_iter().filter(|pts|*pts>=start-1e-7&&*pts<end-1e-7).collect();
            let current=frames.partition_point(|pts|*pts<=time+0.0001) as i64-1;
            let target=current+i64::from(count);
            if (target>=0&&target<frames.len() as i64)||(count>0&&to>=end-1e-7)||(count<0&&from<=start+1e-7){
                if frames.is_empty(){return Err("The selected interval contains no readable video frame.".into());}
                let index=target.clamp(0,frames.len() as i64-1) as usize;
                let interval=frames.get(index+1).map(|next|*next-frames[index]).unwrap_or(1.0/info.fps.max(1.0));
                return Ok((frames[index]+(interval/4.0).min(0.001)).min(end-0.000_000_1).max(start));
            }
            span*=2.0;
        }
    }

    fn frame_timestamps(&self, source: &Path, time: f64, origin: f64) -> Result<Vec<f64>, String> {
        self.frame_timestamps_window(source,(time-2.0).max(0.0),time+3.0,origin,None)
    }
    fn frame_timestamps_window(&self,source:&Path,start:f64,end:f64,origin:f64,token:Option<&crate::cancellation::Cancellation>)->Result<Vec<f64>,String>{
        let interval = format!("{}%{}", (start + origin).max(0.0), end + origin);
        let mut args = arguments(&[
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-read_intervals",
            &interval,
            "-show_frames",
            "-show_entries",
            "frame=best_effort_timestamp_time",
            "-of",
            "json",
        ]);
        args.push(source.as_os_str().into());
        let output = self
            .processes
            .run_cancellable(&self.ffprobe, &args, Duration::from_secs(60), None,token)
            .map_err(|error| error.message)?;
        let data: Value =
            serde_json::from_str(&output).map_err(|_| "Could not read the video frames.")?;
        let mut frames: Vec<f64> = data["frames"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|frame| {
                frame["best_effort_timestamp_time"]
                    .as_str()
                    .and_then(|text| text.parse::<f64>().ok())
            })
            .map(|timestamp| timestamp - origin)
            .filter(|time| time.is_finite() && *time >= -0.001)
            .collect();
        frames.sort_by(f64::total_cmp);
        frames.dedup_by(|a, b| (*a - *b).abs() < 0.000_000_1);
        Ok(frames)
    }

    pub(crate) fn capture_time_cancellable(&self, source: &Path, time: f64, cancellation: Option<&crate::cancellation::Cancellation>) -> Result<f64, String> {
        let metadata = self.probe_cancellable(source, cancellation)?;
        if !metadata.can_probe {
            return Err("FFprobe is required for accurate image exports. Install it and restart the player.".into());
        }
        let frames = self.frame_timestamps_window(source, (time-2.0).max(0.0), time+3.0, metadata.start_time, cancellation)?;
        let target = preceding_frame(&frames, time)?;
        // FFmpeg accurate seeking discards frames before -ss. Seek just before the chosen PTS.
        Ok((target - 0.000001).max(0.0))
    }

    pub fn make_demo_cancellable(
        &self,
        app: &AppHandle,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<MediaSession, String> {
        let _demo = crate::cancellation::lock(&self.demo, cancellation)?;
        fs::create_dir_all(self.cache_directory()).map_err(|error| error.to_string())?;
        let destination = self.cache_directory().join("FRAME_sample.mp4");
        if !destination.exists() {
            let temporary = self
                .cache_directory()
                .join(format!("sample.{}.mp4", unique_id()));
            let args = demo_arguments(&temporary, 12.0);
            if let Err(error) = self.processes.run_cancellable(
                &self.ffmpeg,
                &args,
                Duration::from_secs(120),
                None,
                cancellation,
            ) {
                let _ = fs::remove_file(&temporary);
                return Err(if error.missing {
                    "FFmpeg is required to create the sample. Open one of your own videos instead."
                        .into()
                } else {
                    format!("Could not create the sample.\n{}", error.message)
                });
            }
            if let Err(error) = crate::cancellation::check(cancellation) {
                let _ = fs::remove_file(&temporary);
                return Err(error);
            }
            fs::rename(temporary, &destination).map_err(|error| error.to_string())?;
        }
        self.open_cancellable(app, &destination, cancellation)
    }
}

fn preceding_frame(frames: &[f64], time: f64) -> Result<f64, String> {
    frames
        .iter()
        .rev()
        .find(|pts| **pts <= time + 0.00001)
        .or_else(|| frames.first())
        .copied()
        .ok_or_else(|| "Could not read a video frame at this timestamp.".into())
}

fn conversion_arguments(source: &Path, destination: &Path, height: u32) -> Vec<OsString> {
    let mut args = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"]);
    args.push(source.as_os_str().into());
    let scale = if height == 0 {
        "scale=ceil(iw/2)*2:ceil(ih/2)*2".to_string()
    } else {
        format!("scale=-2:'max(2,trunc(min(ih,{height})/2)*2)'")
    };
    args.extend(arguments(&[
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-vf",
        &scale,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-fps_mode",
        "passthrough",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
    ]));
    args.push(destination.as_os_str().into());
    args
}

fn demo_arguments(destination: &Path, duration: f64) -> Vec<OsString> {
    // Generate the smooth gradient at low resolution; scale before drawing crisp guides.
    let filter = format!("nullsrc=s=320x180:r=30:d={duration},geq=r='18+16*sin(X/W*4.57+T*0.3)+45*exp(-((X/W-0.5-0.164*sin(T*0.28))^2+(Y/H-0.444-0.125*cos(T*0.4))^2)*12)':g='22+26*sin(Y/H*2.05+T*0.2)+90*exp(-((X/W-0.5-0.164*sin(T*0.28))^2+(Y/H-0.444-0.125*cos(T*0.4))^2)*12)':b='40+45*sin(X/W*3.2+Y/H*1.44+T*0.15)+140*exp(-((X/W-0.5-0.164*sin(T*0.28))^2+(Y/H-0.444-0.125*cos(T*0.4))^2)*12)'");
    let audio = format!("sine=frequency=174:sample_rate=48000:duration={duration}");
    let mut args = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", &filter,
        "-f", "lavfi", "-i", &audio, "-vf", "scale=1280:720:flags=bicubic,drawgrid=w=160:h=90:t=1:c=white@0.035,drawbox=x=80:y=80:w=1120:h=560:c=white@0.12:t=1",
        "-af", "volume=0.025,afade=t=in:d=2,afade=t=out:st=10:d=2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", "-shortest"]);
    args.push(destination.as_os_str().into());
    args
}

pub fn choose_frame(
    frames: &[f64],
    time: f64,
    direction: i8,
    duration: f64,
    fps: f64,
) -> Result<f64, String> {
    if frames.is_empty() {
        return Err("Could not read a video frame at this timestamp.".into());
    }
    let current = frames.partition_point(|pts| *pts <= time + 0.0001) as isize - 1;
    let target = (current + isize::from(direction)).clamp(0, frames.len() as isize - 1) as usize;
    let interval = frames
        .get(target + 1)
        .map(|next| *next - frames[target])
        .unwrap_or(1.0 / fps);
    let inside = frames[target] + (interval / 4.0).min(0.001);
    Ok(inside.clamp(
        0.0,
        if duration > 0.0 {
            (duration - 0.0001).max(0.0)
        } else {
            f64::MAX
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;

    #[test]
    fn original_file_details_distinguish_created_recorded_and_unknown_frame_rates() {
        let Some(fixture)=Fixture::new() else{return;};
        let source=fixture.path("recorded.mov");
        let mut args=arguments(&["-f","lavfi","-i","testsrc2=s=160x90:r=30000/1001:d=0.2","-metadata","creation_time=2020-01-02T03:04:05Z","-c:v","libx264","-preset","ultrafast"]);
        args.push(source.as_os_str().into());fixture.ffmpeg(args);
        let before=fs::metadata(&source).unwrap();
        let loaded=fixture.state.register_source(&source).unwrap();
        let details=loaded.media.file_details.unwrap();
        assert!(details.recorded_at.unwrap().starts_with("2020-01-02T03:04:05"));
        assert!((details.frame_rate.unwrap()-30000.0/1001.0).abs()<0.001);
        assert_eq!(details.created_at,before.created().ok().and_then(|time|time.duration_since(UNIX_EPOCH).ok()).map(|time|time.as_millis() as u64));
        assert_eq!(details.modified_at,before.modified().ok().and_then(|time|time.duration_since(UNIX_EPOCH).ok()).map(|time|time.as_millis() as u64));
        let mut unavailable=AppState::new(fixture.path("missing-probe"));unavailable.ffprobe="videotape-test-no-such-ffprobe.exe".into();
        let fallback=unavailable.register_source(&source).unwrap().media;
        assert_eq!(fallback.fps,30.0);assert!(!fallback.can_probe);
        assert!(fallback.file_details.unwrap().frame_rate.is_none());
        let after=fs::metadata(&source).unwrap();assert_eq!(before.len(),after.len());assert_eq!(before.modified().unwrap(),after.modified().unwrap());
    }

    #[test]
    fn display_geometry_applies_sar_dar_and_rotation_without_changing_source_pixels() {
        let sar=serde_json::json!({"sample_aspect_ratio":"16:15"});
        assert_eq!(display_aspect_ratio(&sar,720,576,0.0),Some(4.0/3.0));
        let dar=serde_json::json!({"display_aspect_ratio":"16:9","sample_aspect_ratio":"1:1"});
        assert_eq!(display_aspect_ratio(&dar,720,576,0.0),Some(16.0/9.0));
        assert_eq!(display_aspect_ratio(&dar,720,576,90.0),Some(9.0/16.0));
        assert_eq!(display_aspect_ratio(&dar,720,576,-270.0),Some(9.0/16.0));
        assert_eq!(display_aspect_ratio(&serde_json::json!({"display_aspect_ratio":"0:0","sample_aspect_ratio":"N/A"}),320,240,0.0),Some(4.0/3.0));
        assert_eq!(display_aspect_ratio(&serde_json::json!({}),0,0,0.0),None);
    }

    #[test]
    fn actual_anamorphic_and_rotated_ffprobe_metadata_retains_oriented_display_aspect() {
        let Some(fixture)=Fixture::new()else{return;};
        let source=fixture.path("anamorphic.mp4");
        let mut args=arguments(&["-f","lavfi","-i","color=red:s=720x576:r=25:d=0.2","-vf","setsar=64/45","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p"]);args.push(source.as_os_str().into());fixture.ffmpeg(args);
        let metadata=fixture.state.probe(&source).unwrap();assert_eq!((metadata.width,metadata.height),(720,576));assert!((metadata.display_aspect_ratio.unwrap()-16.0/9.0).abs()<1e-9);
        let rotated=fixture.path("anamorphic-rotated.mp4");let mut args=arguments(&["-display_rotation:v:0","90","-i"]);args.push(source.as_os_str().into());args.extend(arguments(&["-c","copy"]));args.push(rotated.as_os_str().into());fixture.ffmpeg(args);
        let metadata=fixture.state.probe(&rotated).unwrap();assert_eq!((metadata.width,metadata.height),(576,720));assert!((metadata.display_aspect_ratio.unwrap()-9.0/16.0).abs()<1e-9);
        let square=fixture.video("square-pixels.mp4");let metadata=fixture.state.probe(&square).unwrap();assert_eq!((metadata.width,metadata.height),(160,90));assert!((metadata.display_aspect_ratio.unwrap()-16.0/9.0).abs()<1e-9);
    }

    fn register(fixture: &Fixture, source: &Path) -> String {
        let media = fixture.media(source);
        let id = media.id.clone();
        fixture.state.sessions.lock().unwrap().insert(
            id.clone(),
            Arc::new(Session {
                remote:None,
                source: source.into(),
                source_info: media.clone(),
                sequence: None,
                source_start_time: 0.0,
                needs_compatible: AtomicBool::new(false),
                fingerprint: "test".into(),
                playback: Mutex::new(Playback {
                    media,
                    start_time: 0.0,
                }),
                conversion: Mutex::new(()),
                frames: Mutex::new(Vec::new()),
            }),
        );
        id
    }

    #[test]
    fn closing_the_final_remote_alias_cancels_download_even_with_a_pending_worker_reference(){
        let Some(fixture)=Fixture::new() else{return;};let source=fixture.video("remote-lease.mp4");let id=register(&fixture,&source);
        {let mut sessions=fixture.state.sessions.lock().unwrap();Arc::get_mut(sessions.get_mut(&id).unwrap()).unwrap().remote=Some(crate::remote_streams::pending_lease());}
        let retained=fixture.state.retain_media(&id).unwrap();
        let pending_worker=fixture.state.session(&id).unwrap();
        fixture.state.release_media(&id).unwrap();assert!(!pending_worker.remote.as_ref().unwrap().is_cancelled());
        fixture.state.release_media(&retained.id).unwrap();assert!(pending_worker.remote.as_ref().unwrap().is_cancelled());
        assert!(pending_worker.original(None).is_err());
    }

    #[test]
    fn retained_comparison_handle_survives_original_tab_release_without_reprobing() {
        let Some(fixture) = Fixture::new() else { return; };
        let source = fixture.video("comparison-handle.mp4");
        let original = register(&fixture, &source);
        let retained = fixture.state.retain_media(&original).unwrap();
        assert_ne!(retained.id, original);
        assert!(Arc::ptr_eq(&fixture.state.session(&original).unwrap(), &fixture.state.session(&retained.id).unwrap()));
        fixture.state.release_media(&original).unwrap();
        assert!(fixture.state.session(&original).is_err());
        assert_eq!(fixture.state.session(&retained.id).unwrap().source, source);
        fixture.state.release_media(&retained.id).unwrap();
        assert!(fixture.state.session(&retained.id).is_err());
    }

    #[test]
    fn steps_actual_vfr_timestamps_in_both_directions() {
        let frames = [0.0, 0.04, 0.12, 0.14, 0.3];
        assert!((choose_frame(&frames, 0.121, 1, 1.0, 30.0).unwrap() - 0.141).abs() < 0.00001);
        assert!((choose_frame(&frames, 0.121, -1, 1.0, 30.0).unwrap() - 0.041).abs() < 0.00001);
    }

    #[test]
    fn clamps_first_and_last_frames() {
        let frames = [0.0, 0.04, 0.08];
        assert!(choose_frame(&frames, 0.0, -1, 0.12, 25.0).unwrap() < 0.04);
        assert!(choose_frame(&frames, 0.1, 1, 0.12, 25.0).unwrap() < 0.12);
        assert!(choose_frame(&[], 0.0, 1, 1.0, 30.0).is_err());
    }

    #[test]
    fn actual_cfr_and_vfr_frame_steps_and_id_validation() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        assert!(fixture.state.session("not-selected").is_err());
        let source = fixture.video("無音 CFR.mp4");
        let metadata = fixture.state.probe(&source).unwrap();
        assert_eq!((metadata.width, metadata.height), (160, 90));
        assert!(!metadata.has_audio);
        let id = register(&fixture, &source);
        assert!((fixture.state.step_frame(&id, 0.121, 1).unwrap() - 0.161).abs() < 0.0001);
        assert!((fixture.state.step_frame(&id, 0.121, -1).unwrap() - 0.081).abs() < 0.0001);
        assert!(fixture.state.step_frame(&id, f64::NAN, 1).is_err());
        assert!(fixture.state.step_frame(&id, 0.0, 0).is_err());
        let vfr = fixture.vfr();
        let id = register(&fixture, &vfr);
        assert!((fixture.state.step_frame(&id, 0.161, -1).unwrap() - 0.041).abs() < 0.0001);
        let mut time = 0.001;
        for expected in [0.041, 0.161, 0.281, 0.481, 0.801] {
            time = fixture.state.step_frame(&id, time, 1).unwrap();
            assert!(
                (time - expected).abs() < 0.0001,
                "Expected {expected}, got {time}"
            );
        }
        assert!((fixture.state.step_frames(&id,0.001,3,0.0,1.0,None).unwrap()-0.281).abs()<0.0001);
        assert!((fixture.state.step_frames(&id,0.801,-3,0.0,1.0,None).unwrap()-0.161).abs()<0.0001);
        assert!((fixture.state.step_frames(&id,0.161,100,0.1,0.5,None).unwrap()-0.481).abs()<0.0001);
        assert!((fixture.state.step_frames(&id,0.481,-100,0.1,0.5,None).unwrap()-0.161).abs()<0.0001);
        assert!((fixture.state.step_frames(&id,0.801,-1,0.1,0.5,None).unwrap()-0.281).abs()<0.0001);
        assert!(fixture.state.step_frames(&id,0.001,0,0.0,1.0,None).is_err());
        let cancelled=crate::cancellation::Cancellation::default();cancelled.cancel();
        assert!(fixture.state.step_frames(&id,0.001,3,0.0,1.0,Some(&cancelled)).is_err());
    }

    #[test]
    fn actual_avi_conversion_and_short_demo_metadata() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.path("source.avi");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=25:d=1",
            "-c:v",
            "mpeg4",
            "-q:v",
            "5",
        ]);
        args.push(source.as_os_str().into());
        fixture.ffmpeg(args);
        let before = fs::read(&source).unwrap();
        let original = fixture.state.probe(&source).unwrap();
        assert_eq!(original.codec, "mpeg4");
        let output = fixture.path("playback.mp4");
        fixture
            .state
            .processes
            .run(
                &fixture.state.ffmpeg,
                &conversion_arguments(&source, &output, 0),
                Duration::from_secs(30),
                None,
            )
            .unwrap();
        let converted = fixture.state.probe(&output).unwrap();
        assert_eq!(converted.codec, "h264");
        assert!(!converted.has_audio);
        assert!((converted.duration - original.duration).abs() < 0.05);
        assert_eq!(before, fs::read(&source).unwrap());
        let demo = fixture.path("demo.mp4");
        fixture
            .state
            .processes
            .run(
                &fixture.state.ffmpeg,
                &demo_arguments(&demo, 0.4),
                Duration::from_secs(30),
                None,
            )
            .unwrap();
        let metadata = fixture.state.probe(&demo).unwrap();
        assert_eq!((metadata.width, metadata.height), (1280, 720));
        assert!(metadata.has_audio);
        assert!((metadata.duration - 0.4).abs() < 0.05);
    }

    #[test]
    fn thumbnails_and_quality_proxies_preserve_source_and_restore_original() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.path("quality-source.mp4");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=1280x720:r=25:d=0.4",
            "-c:v",
            "libx264",
        ]);
        args.push(source.as_os_str().into());
        fixture.ffmpeg(args);
        let before = fs::read(&source).unwrap();
        let id = register(&fixture, &source);
        let original = fixture.state.apply_quality(&id, 1080, false, None).unwrap();
        assert_eq!(
            original.height, 720,
            "A quality preset must not upscale a smaller source"
        );
        assert!(!original.converted);
        let proxy = fixture.state.apply_quality(&id, 480, false, None).unwrap();
        assert_eq!(proxy.height, 480);
        assert!(proxy.converted && proxy.width % 2 == 0);
        assert!((proxy.duration - original.duration).abs() < 0.05);
        assert_eq!(
            fixture
                .state
                .apply_quality(&id, 480, false, None)
                .unwrap()
                .playback_path,
            proxy.playback_path
        );
        let restored = fixture.state.apply_quality(&id, 0, false, None).unwrap();
        assert_eq!(restored.playback_path, original.playback_path);
        assert!(!restored.converted);
        let quarter = fixture.state.apply_quality(&id, 180, false, None).unwrap();
        assert_eq!(quarter.height, 180);
        let odd = fixture.state.apply_quality(&id, 45, false, None).unwrap();
        assert_eq!(odd.height, 44, "H264 fallback rounds odd preview heights down to even pixels");
        assert!(fixture.state.apply_quality(&id, 4321, false, None).is_err());
        let compatible = fixture.state.apply_quality(&id, 0, true, None).unwrap();
        assert!(compatible.converted);
        assert_eq!(compatible.height, 720);
        assert_eq!(
            fixture
                .state
                .apply_quality(&id, 0, false, None)
                .unwrap()
                .playback_path,
            compatible.playback_path
        );
        let thumbnail = fixture.state.thumbnail_file(&id, 0.121).unwrap();
        assert_eq!(fixture.probe(&thumbnail)["streams"][0]["width"], 240);
        assert_eq!(
            fixture.state.thumbnail_file(&id, 0.122).unwrap(),
            thumbnail,
            "Same actual frame should share its cached JPEG"
        );
        assert!(fixture.state.thumbnail_file(&id, f64::NAN).is_err());
        assert_eq!(before, fs::read(&source).unwrap());
    }
}

#[cfg(test)]
mod thumbnail_tests {
    use crate::{cancellation::Cancellation, test_support::Fixture};
    use std::{
        fs,
        path::PathBuf,
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };

    #[test]
    fn cached_hover_returns_while_an_unrelated_decoder_owns_the_generation_lock() {
        let Some(fixture)=Fixture::new() else{return};
        let source=fixture.video("hover-cache.mp4");let media=fixture.state.register_source(&source).unwrap();
        let started=Instant::now();let path=fixture.state.thumbnail_file(&media.media.id,0.5).unwrap();let first=started.elapsed();
        let generation=fixture.state.thumbnail_generation.lock().unwrap();let (send,receive)=mpsc::channel();
        thread::scope(|scope|{
            scope.spawn(||{let started=Instant::now();send.send((fixture.state.thumbnail_file(&media.media.id,0.5),started.elapsed())).unwrap();});
            let received=receive.recv_timeout(Duration::from_secs(1));drop(generation);
            let (cached,elapsed)=received.expect("A disk-cache hit waited for another preview decoder");
            assert_eq!(cached.unwrap(),path);eprintln!("Fixture thumbnail first={first:?}, cached={elapsed:?}");
        });
    }

    #[test]
    fn hover_uses_ffmpeg_without_frame_probe_and_bounds_its_cache() {
        let Some(mut fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.video("hover-source.mp4");
        let original = fs::read(&source).unwrap();
        let session = fixture.state.register_source(&source).unwrap();
        fixture.state.ffprobe = "Z:\\FRAME-no-frame-probe.exe".into();
        let preview = fixture
            .state
            .thumbnail_file(&session.media.id, 0.5)
            .unwrap();
        assert!(fs::metadata(&preview).unwrap().len() > 0);
        assert!(fixture
            .state
            .thumbnail_file(&session.media.id, session.media.duration)
            .unwrap()
            .is_file());
        assert_eq!(original, fs::read(&source).unwrap());
        let cancelled = Cancellation::default();
        cancelled.cancel();
        assert!(fixture
            .state
            .thumbnail_file_cancellable(&session.media.id, 1., Some(&cancelled))
            .unwrap_err()
            .to_lowercase()
            .contains("cancel"));
        let unrelated = fixture.state.cache_directory().join("quality-keep.mp4");
        fs::write(&unrelated, b"untouched").unwrap();
        for n in 0..200 {
            fs::write(
                fixture
                    .state
                    .cache_directory()
                    .join(format!("thumb-quota-{n:03}.jpg")),
                b"cache",
            )
            .unwrap();
        }
        fixture.state.prune_thumbnail_cache(&preview);
        let count = fs::read_dir(fixture.state.cache_directory())
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().starts_with("thumb-"))
            .count();
        assert!(count <= 192);
        assert!(preview.is_file());
        assert_eq!(fs::read(unrelated).unwrap(), b"untouched");
    }

    #[test]
    fn obsolete_hover_waiter_cancels_while_another_generation_owns_the_lock() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.video("hover-wait.mp4");
        let session = fixture.state.register_source(&source).unwrap();
        let _generation = fixture.state.thumbnail_generation.lock().unwrap();
        let token = Cancellation::default();
        let (done, result) = mpsc::channel();
        thread::scope(|scope| {
            let state = &fixture.state;
            let id = &session.media.id;
            let token_ref = &token;
            scope.spawn(move || {
                let _ = done.send(state.thumbnail_file_cancellable(id, 0.5, Some(token_ref)));
            });
            thread::sleep(Duration::from_millis(50));
            let start = Instant::now();
            token.cancel();
            assert!(result
                .recv_timeout(Duration::from_secs(2))
                .unwrap()
                .unwrap_err()
                .to_lowercase()
                .contains("cancel"));
            assert!(start.elapsed() < Duration::from_secs(1));
        });
    }

    #[test]
    fn real_large_source_generates_only_one_bounded_hover_frame() {
        let Some(source) = std::env::var_os("FRAME_TEST_THUMBNAIL_SOURCE").map(PathBuf::from)
        else {
            return;
        };
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let before = fs::metadata(&source).unwrap();
        let session = fixture.state.register_source(&source).unwrap();
        let start = Instant::now();
        let preview = fixture
            .state
            .thumbnail_file(&session.media.id, 1.5)
            .unwrap();
        let elapsed = start.elapsed();
        let cached_start=Instant::now();assert_eq!(fixture.state.thumbnail_file(&session.media.id,1.5).unwrap(),preview);let cached=cached_start.elapsed();
        let mut moving=Vec::new();for time in [2.0_f64,2.5,3.0]{let started=Instant::now();fixture.state.thumbnail_file(&session.media.id,time.min(session.media.duration)).unwrap();moving.push(started.elapsed());}
        assert!(fs::metadata(&preview).unwrap().len() > 0);
        assert!(
            elapsed < Duration::from_secs(5),
            "One-frame hover took{elapsed:?}"
        );
        let after = fs::metadata(&source).unwrap();
        assert_eq!(before.len(), after.len());
        assert_eq!(before.modified().unwrap(), after.modified().unwrap());
        eprintln!("Actual ProRes240px first={elapsed:?}, cached={cached:?}, moving={moving:?}");
    }
}
