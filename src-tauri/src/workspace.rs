//! Detached reference windows. Only the native folder picker grants an Explorer root.
use crate::{
    commands::blocking,
    exports, image_files,
    media::{display_path, AppState},
    model::{ExportKind, ExportRequest},
    screenshot_settings::ScreenshotName,
    unique_id, video_files,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Default, Serialize, Deserialize)]
struct Config {
    root: Option<PathBuf>,
    recursive: bool,
}
pub struct Scope {
    path: PathBuf,
    config: Mutex<Config>,
}
impl Scope {
    pub fn new(directory: &Path) -> Self {
        let path = directory.join("explorer-scope.json");
        let config = fs::read(&path)
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or_default();
        Self {
            path,
            config: Mutex::new(config),
        }
    }
    fn get(&self) -> Result<Config, String> {
        self.config
            .lock()
            .map(|v| v.clone())
            .map_err(|_| "Cannot read Explorer scope.".into())
    }
}
fn canonical(path: &Path) -> Result<PathBuf, String> {
    path.canonicalize().map_err(|e| e.to_string())
}
impl Config {
    fn folder(&self) -> Result<&Path, String> {
        let root = self
            .root
            .as_deref()
            .ok_or("Choose a folder in Explorer first.")?;
        if canonical(root)? != root || !root.is_dir() {
            return Err("Choose the Explorer folder again.".into());
        }
        Ok(root)
    }
    fn file(&self, path: &str) -> Result<PathBuf, String> {
        let path = canonical(Path::new(path))?;
        let root = self.folder()?;
        if !path.starts_with(root)
            || (!self.recursive && path.parent() != Some(root))
            || !path.is_file()
            || !(image_files::supported(&path) || video_files::supported(&path))
        {
            return Err("File outside the current Explorer scope.".into());
        }
        Ok(path)
    }
}

#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    view: String,
    dock: Option<bool>,
) -> Result<(), String> {
    let (title, width, height) = match view.as_str() {
        "canvas" => ("Canvas", 850., 640.),
        "explorer" => ("Explorer", 540., 680.),
        _ => return Err("Unknown workspace.".into()),
    };
    if dock == Some(true) {
        if let Some(window) = app.get_webview_window(&view) {
            window.close().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if let Some(window) = app.get_webview_window(&view) {
        window.unminimize().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    let mut builder = WebviewWindowBuilder::new(&app, &view, WebviewUrl::App("index.html".into()))
        .title(format!("Videotape · {title}"))
        .inner_size(width, height)
        .min_inner_size(380., 300.)
        .background_color(tauri::window::Color(16, 18, 21, 255));
    if let Some(monitor) = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
    {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let w = width.min(area.size.width as f64 / scale * 0.56);
        let h = height.min(area.size.height as f64 / scale * 0.84);
        let left = if view == "explorer" {
            12.
        } else {
            area.size.width as f64 / scale - w - 24.
        };
        builder = builder.inner_size(w, h).position(
            area.position.x as f64 / scale + left,
            area.position.y as f64 / scale + 24.,
        );
    }
    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize)]
pub struct Entry {
    path: String,
    name: String,
    folder: String,
    image: bool,
}
#[derive(Serialize)]
pub struct Listing {
    root: Option<String>,
    recursive: bool,
    entries: Vec<Entry>,
    limited: bool,
    skipped: usize,
}

fn regular(meta: &fs::Metadata) -> bool {
    // Do not descend through Windows junctions or symbolic links.
    meta.file_attributes() & 0x400 == 0
}
fn scan(config: &Config) -> Result<Listing, String> {
    let mut listing = Listing {
        root: config.root.as_deref().map(display_path),
        recursive: config.recursive,
        entries: vec![],
        limited: false,
        skipped: 0,
    };
    if config.root.is_none() {
        return Ok(listing);
    }
    let root = config.folder()?;
    let mut queue = VecDeque::from([root.to_owned()]);
    let mut remaining = 50000;
    'folders: while let Some(dir) = queue.pop_front() {
        if canonical(&dir).ok().as_deref() != Some(&dir) {
            listing.skipped += 1;
            continue;
        }
        let items = match fs::read_dir(&dir) {
            Ok(items) => items,
            Err(e) if dir == root => return Err(e.to_string()),
            Err(_) => {
                listing.skipped += 1;
                continue;
            }
        };
        for item in items {
            if remaining == 0 || listing.entries.len() >= 3000 {
                listing.limited = true;
                break 'folders;
            }
            remaining -= 1;
            let Ok(item) = item else {
                listing.skipped += 1;
                continue;
            };
            let Ok(meta) = item.metadata() else {
                listing.skipped += 1;
                continue;
            };
            if !regular(&meta) {
                continue;
            }
            let path = item.path();
            if config.recursive && meta.is_dir() {
                queue.push_back(path);
                continue;
            }
            let image = image_files::supported(&path);
            if meta.is_file() && (image || video_files::supported(&path)) {
                listing.entries.push(Entry {
                    path: display_path(&path),
                    name: item.file_name().to_string_lossy().into_owned(),
                    folder: dir
                        .strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                    image,
                });
            }
        }
    }
    Ok(listing)
}

#[tauri::command]
pub async fn explorer_scan(
    app: AppHandle,
    pick: bool,
    recursive: Option<bool>,
) -> Result<Listing, String> {
    blocking(move || {
        let scope = app.state::<Scope>();
        let mut config = scope.get()?;
        if pick {
            if let Some(folder) = app
                .dialog()
                .file()
                .set_title("Choose Explorer scope and frame destination")
                .blocking_pick_folder()
            {
                config.root = Some(canonical(&folder.into_path().map_err(|e| e.to_string())?)?);
            }
        }
        if let Some(value) = recursive {
            config.recursive = value
        }
        let listing = scan(&config)?;
        if pick || recursive.is_some() {
            let mut current = scope
                .config
                .lock()
                .map_err(|_| "Cannot save Explorer scope.")?;
            crate::reviews::atomic_write(
                &scope.path,
                &serde_json::to_vec(&config).map_err(|e| e.to_string())?,
            )?;
            *current = config;
        }
        Ok(listing)
    })
    .await
}

#[tauri::command]
pub async fn explorer_thumbnail(app: AppHandle, path: String) -> Result<String, String> {
    blocking(move || {
        let path = app.state::<Scope>().get()?.file(&path)?;
        let meta = path.metadata().map_err(|e| e.to_string())?;
        app.state::<Arc<AppState>>()
            .file_preview(&app, path, meta, &Default::default())
    })
    .await
}

fn board(state: &AppState) -> Result<PathBuf, String> {
    let path = state.directory.join("canvas");
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    if !regular(&path.symlink_metadata().map_err(|e| e.to_string())?) {
        return Err("Invalid Canvas folder.".into());
    }
    Ok(path)
}
#[tauri::command]
pub async fn canvas_files(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(move || {
        let dir = board(&app.state::<Arc<AppState>>())?;
        let mut files = vec![];
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
            let path = entry.path();
            if !entry.metadata().is_ok_and(|m| m.is_file() && regular(&m))
                || !entry.file_name().to_string_lossy().starts_with("ref-")
                || !image_files::supported(&path)
            {
                continue;
            }
            app.asset_protocol_scope()
                .allow_file(&path)
                .map_err(|e| e.to_string())?;
            files.push(display_path(&path))
        }
        files.sort();
        Ok(files)
    })
    .await
}

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Point {
    x: f64,
    y: f64,
}
#[derive(Clone, Serialize)]
struct Update {
    path: String,
    point: Option<Point>,
}

// A captured pointer can end over another window or monitor. Hit-test the actual
// top-level HWND, not just overlapping bounding boxes, before writing any file.
fn drop_at(
    window: &WebviewWindow,
    at: Point,
    dock_target: Option<&str>,
) -> Result<(&'static str, Point), String> {
    use windows_sys::Win32::{
        Foundation::POINT,
        UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT},
    };
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let point = POINT {
        x: origin.x.saturating_add(at.x.round() as i32),
        y: origin.y.saturating_add(at.y.round() as i32),
    };
    let hit = unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) };
    // The DOM hit test is meaningful only when the main window is on top.
    // Retain client coordinates so Canvas can subtract its docked board origin.
    if window.label() == "main" && window.hwnd().map_err(|e| e.to_string())?.0 == hit {
        if let Some(label) = ["explorer", "canvas"]
            .into_iter()
            .find(|name| Some(*name) == dock_target)
        {
            let scale = window.scale_factor().map_err(|e| e.to_string())?;
            return Ok((
                label,
                Point {
                    x: at.x / scale,
                    y: at.y / scale,
                },
            ));
        }
    }
    for label in ["explorer", "canvas"] {
        let Some(target) = window.app_handle().get_webview_window(label) else {
            continue;
        };
        if target.hwnd().map_err(|e| e.to_string())?.0 != hit {
            continue;
        }
        let pos = target.inner_position().map_err(|e| e.to_string())?;
        let size = target.inner_size().map_err(|e| e.to_string())?;
        let (x, y) = (point.x - pos.x, point.y - pos.y);
        if x >= 0 && y >= 0 && (x as u32) < size.width && (y as u32) < size.height {
            let scale = target.scale_factor().map_err(|e| e.to_string())?;
            return Ok((
                label,
                Point {
                    x: x as f64 / scale,
                    y: y as f64 / scale,
                },
            ));
        }
    }
    Err("Drop over the Videotape Canvas or Explorer window.".into())
}

fn capture(
    state: &AppState,
    request: &ExportRequest,
    folder: Option<&Path>,
    token: &crate::cancellation::Cancellation,
) -> Result<PathBuf, String> {
    if let Some(dir) = folder {
        let session = state.session(&request.media_id)?;
        let stem: String = session
            .source
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .chars()
            .filter(|c| !matches!(c, '{' | '}'))
            .take(100)
            .collect();
        let name = ScreenshotName {
            template: format!("{stem}_{:09}ms.png", (request.time * 1000.).round() as u64),
            counter_digits: 3,
        };
        return exports::save_screenshot_to_folder_cancellable(
            state,
            request,
            &name,
            dir,
            Some(token),
        );
    }
    if matches!(request.kind, ExportKind::Mp4) {
        return Err("Canvas supports PNG and GIF.".into());
    }
    let (_, source, media) = exports::selected_source(state, request, Some(token))?;
    if media.still_image && matches!(request.kind, ExportKind::Png) {
        return import_image(state, &source);
    }
    let plan = exports::validate_export(request, &media)?;
    let path = board(state)?.join(format!("ref-{}.{}", unique_id(), plan.extension));
    exports::write_export_cancellable(state, &source, request, plan, &path, Some(token))?;
    Ok(path)
}

fn announce(
    app: AppHandle,
    label: &str,
    path: PathBuf,
    point: Option<Point>,
) -> Result<String, String> {
    let path = display_path(&path);
    // The player owns placement. Both embedded and detached panels listen here.
    app.emit(
        &format!("workspace-{label}-updated"),
        Update {
            path: path.clone(),
            point,
        },
    )
    .map_err(|e| e.to_string())?;
    Ok(path)
}
#[tauri::command]
pub async fn workspace_capture(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    request: ExportRequest,
    operation_id: Option<String>,
    point: Option<Point>,
    dock_target: Option<String>,
) -> Result<String, String> {
    let (label, point) = match point {
        Some(at) => {
            let (label, p) = drop_at(&window, at, dock_target.as_deref())?;
            (label, Some(p))
        }
        None => ("canvas", None),
    };
    let app = window.app_handle().clone();
    let config = app.state::<Scope>().get()?;
    let state = state.inner().clone();
    let path = blocking(move || {
        let operation = state.operations.begin(operation_id.as_deref())?;
        let folder = if label == "explorer" {
            Some(config.folder()?)
        } else {
            None
        };
        capture(&state, &request, folder, operation.token())
    })
    .await?;
    announce(app, label, path, point)
}

#[tauri::command]
pub async fn canvas_import(app: AppHandle, path: String) -> Result<(), String> {
    let handle = app.clone();
    let saved = blocking(move || {
        let source = handle.state::<Scope>().get()?.file(&path)?;
        import_image(&handle.state::<Arc<AppState>>(), &source)
    })
    .await?;
    announce(app, "canvas", saved, None).map(|_| ())
}

fn import_image(state: &AppState, source: &Path) -> Result<PathBuf, String> {
    if !image_files::supported(source) {
        return Err("Open the video to pin a frame or GIF.".into());
    }
    let dir = board(state)?;
    let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    let ext = source
        .extension()
        .unwrap()
        .to_string_lossy()
        .to_ascii_lowercase();
    let ext = if matches!(
        ext.as_str(),
        "gif" | "png" | "jpg" | "jpeg" | "webp" | "bmp"
    ) {
        std::io::copy(
            &mut fs::File::open(source).map_err(|e| e.to_string())?,
            &mut temp,
        )
        .map_err(|e| e.to_string())?;
        ext
    } else {
        image_files::rgba(source, None)?
            .write_to(&mut temp, image::ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        "png".into()
    };
    let path = dir.join(format!("ref-{}.{ext}", unique_id()));
    temp.persist_noclobber(&path).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explorer_is_bounded_by_the_picked_root_and_depth() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("scope");
        fs::create_dir_all(root.join("child")).unwrap();
        for file in [
            "scope/clip.mov",
            "scope/child/test.jpg",
            "outside.png",
            "scope/ignore.txt",
        ] {
            fs::write(dir.path().join(file), b"sample").unwrap();
        }
        let mut config = Config {
            root: Some(root.canonicalize().unwrap()),
            recursive: false,
        };
        assert_eq!(scan(&config).unwrap().entries.len(), 1);
        let nested = display_path(&root.join("child/test.jpg"));
        assert!(config.file(&nested).is_err());
        config.recursive = true;
        assert_eq!(scan(&config).unwrap().entries.len(), 2);
        assert!(config.file(&nested).is_ok());
        assert!(config
            .file(&display_path(&root.join("../outside.png")))
            .is_err());
        assert!(config
            .file(&display_path(&root.join("ignore.txt")))
            .is_err());
    }
    #[test]
    fn captures_real_frames_and_looping_gif_without_overwriting() {
        let Some(fixture) = crate::test_support::Fixture::new() else {
            return;
        };
        let file = fixture.video("test.mp4");
        let original = fs::read(&file).unwrap();
        let session = fixture.state.register_source(&file).unwrap();
        let mut request = ExportRequest {
            media_id: session.media.id,
            kind: ExportKind::Png,
            time: 0.36,
            start: Some(0.2),
            end: Some(1.2),
            crop: None,
            annotations: vec![],
        };
        let save = |req: &ExportRequest, folder: Option<&Path>| {
            capture(&fixture.state, req, folder, &Default::default())
        };
        let png = save(&request, None).unwrap();
        let dest = Some(fixture.directory.as_path());
        let first = save(&request, dest).unwrap();
        assert_eq!(fs::read(&first).unwrap(), fs::read(&png).unwrap());
        assert_eq!(image::image_dimensions(&png).unwrap(), (160, 90));
        fs::write(&first, b"keep").unwrap();
        assert_ne!(save(&request, dest).unwrap(), first);
        assert_eq!(fs::read(first).unwrap(), b"keep");
        request.kind = ExportKind::Gif;
        let gif = save(&request, None).unwrap();
        let bytes = fs::read(&gif).unwrap();
        assert!(bytes.windows(11).any(|w| w == b"NETSCAPE2.0"));
        assert!(
            fixture.probe(&gif)["streams"][0]["nb_frames"]
                .as_str()
                .unwrap()
                .parse::<usize>()
                .unwrap()
                > 1
        );
        assert!(save(&request, dest).is_err());
        request.end = None;
        assert!(save(&request, None).is_err());
        assert_eq!(fs::read(file).unwrap(), original);
    }
}
