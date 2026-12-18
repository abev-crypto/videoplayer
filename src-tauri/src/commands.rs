use crate::{
    exports,
    media::AppState,
    model::{ExportRequest, MediaInfo, MediaSession, Review},
    reviews,
};
use std::{path::Path, sync::Arc};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

pub(crate) async fn blocking<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_recent_files(history: State<'_, Arc<crate::recent_files::RecentFiles>>) -> Result<Vec<crate::recent_files::RecentFile>, String> {
    let history = history.inner().clone(); blocking(move || history.list()).await
}
#[tauri::command]
pub async fn remember_recent(state: State<'_, Arc<AppState>>, history: State<'_, Arc<crate::recent_files::RecentFiles>>, id: String) -> Result<Vec<crate::recent_files::RecentFile>, String> {
    // Capture the already authorized source before a later tab switch can release it.
    let session=state.session(&id)?;
    if crate::remote_sources::is_url(&session.source_info.path){return history.list();}
    let source = session.source.clone();
    let sequence = if session.source_info.still_image { Some(false) } else { session.sequence.as_ref().map(|_| true) };
    let history = history.inner().clone(); blocking(move || history.remember(&source, sequence)).await
}
#[tauri::command]
pub async fn clear_recent_files(history: State<'_, Arc<crate::recent_files::RecentFiles>>) -> Result<(), String> {
    let history = history.inner().clone(); blocking(move || history.clear()).await
}

#[tauri::command]
pub async fn open_media(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    operation_id: Option<String>,
    sequence_images: Option<bool>,
) -> Result<Option<MediaSession>, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        let formats = crate::video_files::SUPPORTED_EXTENSIONS.iter()
            .copied()
            .chain(crate::image_files::extensions())
            .collect::<Vec<_>>();
        let images = crate::image_files::extensions().collect::<Vec<_>>();
        let selected = app
            .dialog()
            .file()
            .set_title(if sequence_images.unwrap_or(false) { "Open comparison source" } else { "Open video or image" })
            .add_filter("Videos and images", &formats)
            .add_filter("Video", crate::video_files::SUPPORTED_EXTENSIONS)
            .add_filter("Images", &images)
            .blocking_pick_file();
        selected
            .map(|file| {
                let path = file.into_path().map_err(|error| error.to_string())?;
                if sequence_images.unwrap_or(false) && crate::image_sequences::supported(&path) {
                    let inspection = state.image_sequences.inspect_cancellable(&path, Some(operation.token()))?
                        .ok_or("The selected image sequence was not found.")?;
                    let group = inspection.suggested_group_id.as_deref().ok_or("The selected image sequence was not found.")?;
                    let result = state.open_sequence(&app, &inspection.id, group, None)?;
                    return state.accept_loaded(result, Some(operation.token()));
                }
                state.open_cancellable(&app, &path, Some(operation.token()))
            })
            .transpose()
    })
    .await
}

#[tauri::command]
pub async fn open_path(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
    operation_id: Option<String>,
    use_browser_session: Option<bool>,
) -> Result<MediaSession, String> {
    if path.is_empty() || path.len() > 32_000 {
        return Err("The video path is invalid.".into());
    }
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        if crate::remote_sources::is_url(&path){state.open_url_with_browser(&app,&path,operation_id.as_deref(),Some(operation.token()),if use_browser_session.unwrap_or(false){Some(state.browser_session.get()?)}else{None})}else{state.open_cancellable(&app, Path::new(&path), Some(operation.token()))}
    }).await
}

#[tauri::command]
pub async fn initial_media(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    incoming: State<'_, Arc<crate::file_open::IncomingFiles>>,
    operation_id: Option<String>,
) -> Result<Option<MediaSession>, String> {
    let source = incoming.initial();
    if let Some(path) = source.as_ref().filter(|path| Path::new(path).is_dir()) {
        use tauri::Emitter;
        incoming.enqueue(&[path.clone()]);
        let _ = app.emit("open-media", vec![path.clone()]);
        return Ok(None);
    }
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        source
            .map(|source| state.open_cancellable(&app, Path::new(&source), Some(operation.token())))
            .transpose()
    })
    .await
}

#[tauri::command]
pub async fn inspect_sequence(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: Option<String>,
    operation_id: Option<String>,
    folder_only: Option<bool>,
) -> Result<Option<crate::model::SequenceInspection>, String> {
    if path.as_deref().is_some_and(crate::remote_sources::is_url){return Ok(None);}
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        let selected = if let Some(path) = path {
            Some(std::path::PathBuf::from(path))
        } else {
            app.dialog()
                .file()
                .set_title("Open image sequence")
                .add_filter("PNG and JPEG images", crate::image_sequences::EXTENSIONS)
                .blocking_pick_file()
                .map(|file| file.into_path().map_err(|error| error.to_string()))
                .transpose()?
        };
        selected
            .filter(|path| !folder_only.unwrap_or(false) || path.is_dir())
            .map(|path| state.image_sequences.inspect_cancellable(&path, Some(operation.token())))
            .transpose()
            .map(Option::flatten)
    })
    .await
}

#[tauri::command]
pub async fn inspect_sequence_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    operation_id: Option<String>,
) -> Result<Option<crate::model::SequenceInspection>, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        app.dialog()
            .file()
            .set_title("Open image sequence folder")
            .blocking_pick_folder()
            .map(|file| {
                file.into_path()
                    .map_err(|error| error.to_string())
                    .and_then(|path| state.image_sequences.inspect_cancellable(&path, Some(operation.token())))
            })
            .transpose()
            .map(Option::flatten)
    })
    .await
}

#[tauri::command]
pub async fn open_sequence(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    inspection_id: String,
    group_id: String,
    fps: Option<f64>,
    operation_id: Option<String>,
) -> Result<MediaSession, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        let result = state.open_sequence(&app, &inspection_id, &group_id, fps)?;
        state.accept_loaded(result, Some(operation.token()))
    }).await
}

#[tauri::command]
pub async fn sequence_frame(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    index: usize,
) -> Result<crate::model::SequenceFrame, String> {
    let state = state.inner().clone();
    blocking(move || state.sequence_frame(&app, &id, index)).await
}

#[tauri::command]
pub async fn set_sequence_fps(
    state: State<'_, Arc<AppState>>,
    id: String,
    fps: f64,
) -> Result<MediaInfo, String> {
    let state = state.inner().clone();
    blocking(move || state.set_sequence_fps(&id, fps)).await
}

#[tauri::command]
pub fn release_sequence(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.release_sequence(&id)
}

#[tauri::command]
pub fn release_media(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> { state.release_media(&id) }

#[tauri::command]
pub fn retain_media(state: State<'_, Arc<AppState>>, id: String) -> Result<MediaInfo, String> { state.retain_media(&id) }

#[tauri::command]
pub fn cancel_operation(state: State<'_, Arc<AppState>>, operation_id: String) -> Result<(), String> { state.operations.cancel(&operation_id) }

#[tauri::command]
pub async fn check_video(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    operation_id: String,
) -> Result<crate::video_check::Report, String> {
    use tauri::Emitter;

    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(Some(&operation_id))?;
        let session = state.session(&id)?;
        if session.source_info.still_image || session.sequence.is_some() || crate::remote_sources::is_url(&session.source_info.path) {
            return Err("Choose a local video file to check.".into());
        }
        let duration = session.source_info.duration;
        crate::video_check::scan(
            &state.processes,
            &state.ffmpeg,
            &session.source,
            session.source_start_time,
            operation.token(),
            move |time| {
                if duration.is_finite() && duration > 0. {
                    let _ = app.emit("conversion-progress", crate::model::ConversionProgress {
                        media_id: operation_id.clone(), progress: (time / duration).clamp(0., 0.99),
                    });
                }
            },
        )
    }).await
}

#[tauri::command]
pub fn take_pending_files(
    incoming: State<'_, Arc<crate::file_open::IncomingFiles>>,
) -> Vec<String> {
    incoming.take()
}

#[tauri::command]
pub async fn get_position(state: State<'_, Arc<AppState>>, id: String) -> Result<f64, String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        let duration = if session.sequence.is_some() {
            session
                .playback
                .lock()
                .map_err(|_| "Could not read sequence state.")?
                .media
                .duration
        } else {
            session.source_info.duration
        };
        state.positions.get(&session.fingerprint, duration)
    })
    .await
}

#[tauri::command]
pub async fn get_source_view(state: State<'_, Arc<AppState>>, id: String) -> Result<crate::source_views::SourceViewSnapshot,String> {
    let key=state.session(&id)?.fingerprint.clone();
    let state=state.inner().clone();
    blocking(move || Ok(crate::source_views::SourceViewSnapshot{view:state.source_views.get(&key)?,key})).await
}

#[tauri::command]
pub async fn save_source_view(state: State<'_, Arc<AppState>>, key: String, view: crate::source_views::SourceView) -> Result<(),String> {
    let state=state.inner().clone();
    blocking(move || state.source_views.save(&key,view)).await
}

#[tauri::command]
pub async fn save_position(
    state: State<'_, Arc<AppState>>,
    id: String,
    time: f64,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        let playback = session
            .playback
            .lock()
            .map_err(|_| "Could not read the media state.")?;
        let duration = if session.sequence.is_some() {
            playback.media.duration
        } else {
            session.source_info.duration
        };
        let playable_duration = duration.max(playback.media.duration);
        if !time.is_finite()
            || time < 0.0
            || (playable_duration > 0.0 && time > playable_duration + 0.01)
        {
            return Err("The playback position is outside the video.".into());
        }
        state.positions.save(
            &session.fingerprint,
            if duration > 0.0 {
                time.min(duration)
            } else {
                time
            },
            duration,
        )
    })
    .await
}

#[tauri::command]
pub async fn waveform(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<crate::waveform::Waveform, String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        state.waveforms.get(
            &state.processes,
            &state.ffmpeg,
            &session.original(None)?,
            &session.fingerprint,
            session.source_info.duration,
            session.source_info.has_audio,
        )
    })
    .await
}

#[tauri::command]
pub async fn prepare_reverse(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    operation_id: Option<String>,
) -> Result<crate::reverse::ReversePlayback, String> {
    use tauri::{Emitter, Manager};
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        if state.session(&id)?.sequence.is_some() {
            return Err("Image sequences reverse directly without a video preview.".into());
        }
        let emit_app = app.clone();
        let media_id = id.clone();
        let result = state.reverse.prepare_cancellable(
            &state,
            &id,
            Box::new(move |progress| {
                let _ = emit_app.emit(
                    "conversion-progress",
                    crate::model::ConversionProgress {
                        media_id: media_id.clone(),
                        progress,
                    },
                );
            }), Some(operation.token()),
        )?;
        app.asset_protocol_scope()
            .allow_file(&result.path)
            .map_err(|error| error.to_string())?;
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn list_sibling_videos(
    state: State<'_, Arc<AppState>>,
    id: String,
    mixed: Option<bool>,
) -> Result<Vec<crate::video_files::VideoFile>, String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        if session.sequence.is_some() || crate::remote_sources::is_url(&session.source_info.path) {
            return Ok(Vec::new());
        }
        if mixed.unwrap_or(false) { crate::video_files::list(&session.source, true) }
        else { crate::video_files::siblings(&session.source) }
    })
    .await
}

#[tauri::command]
pub async fn prepare_next_image(
    state: State<'_, Arc<AppState>>, id: String, name: Option<String>,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || {
        let path = if let Some(name) = name {
            let (path, _) = state.sibling_file(&id, &name)?;
            if !crate::image_files::supported(&path) { return Err("Expected a still image.".into()); }
            Some(path)
        } else { None };
        crate::native_playback::lookahead::prepare(path);
        Ok(())
    }).await
}

#[tauri::command]
pub async fn sibling_thumbnail(
    app: AppHandle, state: State<'_, Arc<AppState>>, id: String, name: String, operation_id: String,
) -> Result<String, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(Some(&operation_id))?;
        state.sibling_thumbnail(&app, &id, &name, operation.token())
    }).await
}

#[tauri::command]
pub async fn pick_slide_images(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(move || {
        let formats = crate::image_files::extensions().collect::<Vec<_>>();
        app.dialog().file().set_title("Choose slideshow images").add_filter("Images", &formats)
            .blocking_pick_files().unwrap_or_default().into_iter().map(|file| {
                let path = file.into_path().map_err(|error| error.to_string())?;
                if !crate::image_files::supported(&path) { return Err("Choose only still images.".into()); }
                Ok(crate::media::display_path(&path))
            }).collect()
    }).await
}

#[tauri::command]
pub async fn save_image(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    options: crate::image_export::Options,
    operation_id: Option<String>,
) -> Result<Option<String>, String> {
    let session = state.session(&id)?;
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        crate::image_export::save(&app, &session, options, operation.token())
    }).await
}

#[tauri::command]
pub async fn copy_frame(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request: ExportRequest,
    operation_id: Option<String>,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        exports::copy_frame(&state, &app, request, Some(operation.token()))
    }).await
}

#[tauri::command]
pub async fn reveal_media(state:State<'_,Arc<AppState>>,id:String)->Result<(),String>{
    let state=state.inner().clone();
    blocking(move||{
        let source=state.session(&id)?.original(None)?;
        #[cfg(windows)] {
            use std::os::windows::process::CommandExt;
            std::process::Command::new("explorer.exe").arg(format!("/select,{}",source.to_string_lossy()))
                .creation_flags(0x08000000).spawn().map_err(|e|format!("Could not show this file in Explorer: {e}"))?;
        }
        #[cfg(not(windows))] let _=source;
        Ok(())
    }).await
}

#[tauri::command]
pub fn get_always_on_top(app: AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    app.get_webview_window("main")
        .ok_or("The player window is unavailable.")?
        .is_always_on_top()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_ui_preferences(settings:State<'_,Arc<crate::window_state::WindowState>>)->Result<crate::window_state::UiPreferences,String> {settings.ui_preferences()}
#[tauri::command]
pub async fn set_ui_preferences(app: AppHandle, settings:State<'_,Arc<crate::window_state::WindowState>>,preferences:crate::window_state::UiPreferences)->Result<crate::window_state::UiPreferences,String> {
    let settings=settings.inner().clone();
    let worker=settings.clone();
    let value = blocking(move||worker.set_ui_preferences(preferences)).await?;
    crate::interface_settings::publish_replaced_preferences(app,settings).await?;
    Ok(value)
}

#[tauri::command]
pub fn set_always_on_top(
    app: AppHandle,
    settings: State<'_, Arc<crate::window_state::WindowState>>,
    enabled: bool,
) -> Result<bool, String> {
    use tauri::Manager;
    let window = app
        .get_webview_window("main")
        .ok_or("The player window is unavailable.")?;
    let value=settings.set_always_on_top(&window, enabled)?;
    use tauri::Emitter;
    app.emit("always-on-top-changed",value).map_err(|error|error.to_string())?;
    Ok(value)
}

#[tauri::command]
pub async fn make_demo(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    operation_id: Option<String>,
) -> Result<MediaSession, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        state.make_demo_cancellable(&app, Some(operation.token()))
    }).await
}

#[tauri::command]
pub async fn prepare_playback(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    operation_id: Option<String>,
) -> Result<MediaInfo, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        let mut media = state.prepare_playback_cancellable(&app, &id, Some(operation.token()))?;
        media.id = id;
        Ok(media)
    }).await
}

#[tauri::command]
pub async fn step_frame(
    state: State<'_, Arc<AppState>>,
    id: String,
    time: f64,
    direction: i8,
) -> Result<f64, String> {
    let state = state.inner().clone();
    blocking(move || state.step_frame(&id, time, direction)).await
}

#[tauri::command]
pub async fn step_frames(state:State<'_,Arc<AppState>>,id:String,time:f64,count:i32,start:f64,end:f64,operation_id:Option<String>)->Result<f64,String>{
    let state=state.inner().clone();blocking(move||{let operation=state.operations.begin(operation_id.as_deref())?;state.step_frames(&id,time,count,start,end,Some(operation.token()))}).await
}

#[tauri::command]
pub async fn set_quality(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    height: u32,
    operation_id: Option<String>,
) -> Result<MediaInfo, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        let mut media = state.set_quality_cancellable(&app, &id, height, Some(operation.token()))?;
        media.id = id;
        Ok(media)
    }).await
}

#[tauri::command]
pub async fn thumbnail(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    time: f64,
    operation_id: Option<String>,
) -> Result<String, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        state.thumbnail_cancellable(&app, &id, time, Some(operation.token()))
    }).await
}

#[tauri::command]
pub async fn save_review(
    state: State<'_, Arc<AppState>>,
    id: String,
    review: Review,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || state.save_review(&id, &review)).await
}

#[tauri::command]
pub async fn export_review(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    review: Review,
) -> Result<bool, String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        let media = session
            .playback
            .lock()
            .map_err(|_| "Could not read the video state.")?
            .media
            .clone();
        reviews::validate(&review, media.duration)?;
        let stem = Path::new(&media.name)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy();
        let suggested = format!("{stem}.frame.json");
        let selected = app
            .dialog()
            .file()
            .set_title("Export review notes")
            .set_file_name(&suggested)
            .add_filter("Videotape review notes", &["json"])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let mut destination = selected.into_path().map_err(|error| error.to_string())?;
        if destination.extension().is_none() {
            destination.set_extension("json");
        }
        exports::ensure_not_session_source(&destination, &session)?;
        reviews::save(&destination, &review, media.duration)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn import_review(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    path: Option<String>,
) -> Result<Option<Review>, String> {
    let state = state.inner().clone();
    blocking(move || {
        let session = state.session(&id)?;
        let duration = session
            .playback
            .lock()
            .map_err(|_| "Could not read the video state.")?
            .media
            .duration;
        let source = if let Some(path) = path {
            std::path::PathBuf::from(path)
        } else {
            let selected = app
                .dialog()
                .file()
                .set_title("Import review notes")
                .add_filter("Videotape review notes", &["json"])
                .blocking_pick_file();
            let Some(selected) = selected else { return Ok(None); };
            selected.into_path().map_err(|error| error.to_string())?
        };
        Ok(Some(reviews::read_import(&source, duration)?))
    })
    .await
}

#[tauri::command]
pub async fn export_media(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request: ExportRequest,
    operation_id: Option<String>,
) -> Result<Option<String>, String> {
    let state = state.inner().clone();
    blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        exports::export_media(&state, &app, request, Some(operation.token()))
    }).await
}
