//! Desktop bridge: resolve scoped media IDs here; decoding and drawing live in native_playback.
use crate::{
    media::AppState,
    native_playback::{types::*, NativeRuntime},
};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct NativeBackend {
    runtime: Option<Arc<NativeRuntime>>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct Capabilities {
    available: bool,
    error: Option<String>,
}

impl NativeBackend {
    pub fn initialize(app: &AppHandle) -> Self {
        let result = (|| {
            let window = app
                .get_webview_window("main")
                .ok_or("The player window is unavailable.")?;
            let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
            let mut candidates = Vec::new();
            if let Some(directory) = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(PathBuf::from))
            {
                candidates.push(directory.join("mpv").join("libmpv-2.dll"));
            }
            if let Ok(directory) = app.path().resource_dir() {
                candidates.push(directory.join("mpv").join("libmpv-2.dll"));
            }
            let library = candidates
                .into_iter()
                .find(|path| path.is_file())
                .ok_or("The local native playback engine is not installed.")?;
            let emitter = app.clone();
            let callback = Arc::new(move |state: PlaybackState| {
                let _ = emitter.emit("native-playback-state", state);
            });
            let runtime = NativeRuntime::new(parent, library, callback)?;
            let emitter = app.clone();
            runtime.set_scene_emitter(Arc::new(move |scene| {
                let _ = emitter.emit("native-scene-state", scene);
            }));
            Ok(Arc::new(runtime))
        })();
        match result {
            Ok(runtime) => Self {
                runtime: Some(runtime),
                error: None,
            },
            Err(error) => Self {
                runtime: None,
                error: Some(error),
            },
        }
    }

    pub fn available(&self)->bool{self.runtime.is_some()}
    fn runtime(&self) -> Result<Arc<NativeRuntime>, String> {
        self.runtime.clone().ok_or_else(|| {
            self.error
                .clone()
                .unwrap_or("Native playback is unavailable.".into())
        })
    }
    pub fn close(&self) {
        if let Some(runtime) = &self.runtime {
            runtime.close();
        }
    }
}

#[tauri::command]
pub fn native_capabilities(backend: State<'_, NativeBackend>) -> Capabilities {
    Capabilities {
        available: backend.runtime.is_some(),
        error: backend.error.clone(),
    }
}

#[tauri::command]
pub async fn native_diagnostics(backend:State<'_,NativeBackend>,slot:Slot)->Result<serde_json::Value,String>{
    let runtime=backend.runtime()?;tauri::async_runtime::spawn_blocking(move||runtime.diagnostics(slot)).await.map_err(|e|e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadRequest {
    slot: Slot,
    media_id: String,
    request_id: u64,
    time: f64,
    paused: bool,
    muted: bool,
    #[serde(default)]
    reverse: bool,
    operation_id: Option<String>,
}

fn validate_request_id(value: u64) -> Result<(), String> {
    if value == 0 || value > 9_007_199_254_740_991 {
        return Err("The native playback request is invalid.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn native_load(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    backend: State<'_, NativeBackend>,
    request: LoadRequest,
) -> Result<(), String> {
    validate_request_id(request.request_id)?;
    if !request.time.is_finite() || request.time < 0.0 {
        return Err("The native playback position is invalid.".into());
    }
    let runtime = backend.runtime()?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let operation = state.operations.begin(request.operation_id.as_deref())?;
        operation.token().check()?;
        let session = state.session(&request.media_id)?;
        if session.sequence.is_some() {
            return Err("Image sequences use the sequence transport.".into());
        }
        let playback = session
            .playback
            .lock()
            .map_err(|_| "Could not read playback metadata.")?;
        let mut media = playback.media.clone();
        drop(playback);
        let mut path = PathBuf::from(&media.playback_path);
        if request.reverse {
            let emitter = app.clone();
            let media_id = request.media_id.clone();
            let reverse = state.reverse.prepare_cancellable(
                &state,
                &request.media_id,
                Box::new(move |progress| {
                    let _ = emitter.emit(
                        "conversion-progress",
                        crate::model::ConversionProgress {
                            media_id: media_id.clone(),
                            progress,
                        },
                    );
                }),
                Some(operation.token()),
            )?;
            path = PathBuf::from(reverse.path);
            media.duration = reverse.duration;
            media.fps = reverse.fps;
            media.width = reverse.width;
            media.height = reverse.height;
            media.codec = "h264".into();
        }
        let mut network=None;
        if !request.reverse && !media.converted {
            if let Some(lease)=&session.remote {
                if let Some(record)=lease.0.ready(){path=record.path;}else{path=PathBuf::from(&lease.0.network.video);network=Some(lease.0.network.clone());}
            }
        }
        if network.is_none() && !path.is_file() {
            return Err("The selected playback file is unavailable. Reopen it to continue.".into());
        }
        operation.token().check()?;
        runtime.load(ResolvedLoad {
            network,
            performance: state.performance.get()?.preferences,
            slot: request.slot,
            media_id: request.media_id,
            request_id: request.request_id,
            path,
            duration: media.duration,
            fps: media.fps,
            codec: media.codec,
            width: media.width,
            height: media.height,
            time: request.time.min(media.duration.max(0.0)),
            paused: request.paused,
            muted: request.muted,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn native_control(
    backend: State<'_, NativeBackend>,
    request: Control,
) -> Result<(), String> {
    validate_request_id(request.request_id)?;
    validate_request_id(request.command_id)?;
    if [request.value, request.start, request.end]
        .into_iter()
        .flatten()
        .any(|n| !n.is_finite())
    {
        return Err("The native playback control is invalid.".into());
    }
    backend.runtime()?.control(request)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRequest {
    media_id: String,
    index: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaneRequest {
    slot: Slot,
    request_id: u64,
    image_rect: Rect,
    clip_rect: Rect,
    image: Option<ImageRequest>,
    max_height: Option<u32>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneRequest {
    scene_id: u64,
    viewport: Rect,
    scale: f64,
    planes: Vec<PlaneRequest>,
    mode: ComparisonMode,
    opacity: f64,
    wipe: f64,
    #[serde(default)]
    flip_x: bool,
    #[serde(default)]
    monochrome: bool,
    #[serde(default)]
    letterbox: bool,
    #[serde(default)]
    solo: Option<Slot>,
    glass: Option<Glass>,
}

#[tauri::command]
pub async fn native_scene(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    backend: State<'_, NativeBackend>,
    request: SceneRequest,
) -> Result<(), String> {
    let state = state.inner().clone();
    let scene = tauri::async_runtime::spawn_blocking(move || resolve_scene(&state, request))
        .await
        .map_err(|error| error.to_string())??;
    let runtime = backend.runtime()?;
    let Some(scene)=runtime.update_scene(scene)? else { return Ok(()); };
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = sender.send(runtime.scene(scene));
    })
    .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        receiver.recv().map_err(|error| error.to_string())?
    })
    .await
    .map_err(|error| error.to_string())?
}
fn resolve_scene(state: &AppState, request: SceneRequest) -> Result<ResolvedScene, String> {
    validate_request_id(request.scene_id)?;
    if request.planes.len() > 4 {
        return Err("Only two picture planes can be shown.".into());
    }
    let mut planes = Vec::with_capacity(request.planes.len());
    for plane in request.planes {
        let image_path = if let Some(image) = plane.image {
            let session = state.session(&image.media_id)?;
            if session.source_info.still_image && image.index == 0 {
                Some(session.source.clone())
            } else {
                let sequence = session.sequence.as_ref().ok_or("Invalid image frame.")?;
                Some(PathBuf::from(state.image_sequences.frame(sequence, image.index)?.path))
            }
        } else {
            validate_request_id(plane.request_id)?;
            None
        };
        if plane.max_height.is_some_and(|height| height > 4320) {
            return Err("The preview resolution is invalid.".into());
        }
        planes.push(ResolvedPlane {
            slot: plane.slot,
            request_id: plane.request_id,
            image_rect: plane.image_rect,
            clip_rect: plane.clip_rect,
            image_path,
            max_height: plane.max_height,
        });
    }
    let scene = ResolvedScene {
        scene_id: request.scene_id,
        viewport: request.viewport,
        scale: request.scale,
        planes,
        mode: request.mode,
        opacity: request.opacity,
        wipe: request.wipe,
        flip_x: request.flip_x,
        monochrome: request.monochrome,
        letterbox: request.letterbox,
        solo: request.solo,
        glass: request.glass,
    };
    scene.validate()?;
    Ok(scene)
}

#[tauri::command]
pub async fn native_release(
    backend: State<'_, NativeBackend>,
    slot: Slot,
    request_id: u64,
) -> Result<(), String> {
    validate_request_id(request_id)?;
    backend.runtime()?.release(slot, request_id)
}

#[tauri::command]
pub async fn native_shutdown(
    app: AppHandle,
    backend: State<'_, NativeBackend>,
    state:State<'_,Arc<AppState>>,
) -> Result<(), String> {
    let state=state.inner().clone();state.remote_sources.streams.cancel();
    let runtime = backend.runtime.clone();
    if let Some(runtime) = &runtime {
        runtime.request_stop();
    }
    let joining = runtime.clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.remote_sources.streams.close();
        if let Some(runtime) = joining {
            runtime.finish_close();
        }
    })
    .await
    .map_err(|error| error.to_string())?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        if let Some(runtime) = runtime {
            runtime.destroy_surface();
        }
        let _ = sender.send(());
    })
    .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv().map_err(|error| error.to_string()))
        .await
        .map_err(|error| error.to_string())?
}
