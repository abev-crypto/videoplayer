use crate::reviews::atomic_write;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::{mpsc, Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}},
    thread,
    time::Duration,
};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow, Window, WindowEvent};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy)]
pub struct MonitorArea {
    pub rect: Rect,
    pub scale: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Placement {
    normal: Rect,
    scale: f64,
    maximized: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    version: u8,
    window: Option<Placement>,
    #[serde(default)]
    always_on_top: bool,
    #[serde(default, deserialize_with = "read_ui")]
    ui: UiPreferences,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct UiPreferences {
    pub controls_style: String,
    pub fullscreen_controls_style: String,
    pub allow_motion: bool,
    pub chrome_animation: String,
    pub smooth_zoom: bool,
    pub video_info_enabled: bool,
    pub video_info_fields: Vec<String>,
    pub floating_position: FloatingPosition,
    pub accent: String,
    pub bars_visibility: String,
    pub simple_bars_visibility: String,
    pub fullscreen_bars_visibility: String,
    pub visual_effects: bool,
    pub window_opacity: f64,
    pub hud_idle_opacity: f64,
    pub video_check_dimming: f64,
    pub video_check_border_color: String,
    pub open_position: String,
    pub short_video_seconds: u32,
    pub loop_short_videos: bool,
    pub time_display: String,
    pub snap_step: String,
    pub timeline_auto_scroll: String,
    pub hud_positions: BTreeMap<String, FloatingPosition>,
    pub shortcut_bindings:BTreeMap<String,Option<String>>,
}
#[derive(Clone, Debug, Serialize)]
pub struct UiPreferencesSnapshot {
    pub revision: u64,
    pub preferences: UiPreferences,
}
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct UiPreferencesPatch {
    controls_style: Option<String>, floating_position: Option<FloatingPosition>, accent: Option<String>,
    fullscreen_controls_style: Option<String>, allow_motion: Option<bool>, chrome_animation: Option<String>, smooth_zoom: Option<bool>,
    video_info_enabled: Option<bool>, video_info_fields: Option<Vec<String>>,
    bars_visibility: Option<String>, simple_bars_visibility:Option<String>, fullscreen_bars_visibility: Option<String>, visual_effects: Option<bool>,
    open_position: Option<String>, short_video_seconds: Option<u32>, loop_short_videos: Option<bool>,
    window_opacity: Option<f64>, hud_idle_opacity: Option<f64>, time_display: Option<String>, snap_step: Option<String>,
    video_check_dimming: Option<f64>, video_check_border_color: Option<String>,
    timeline_auto_scroll: Option<String>,
    hud_positions: Option<BTreeMap<String,FloatingPosition>>, hud_updates: Option<BTreeMap<String,FloatingPosition>>,
    shortcut_bindings:Option<BTreeMap<String,Option<String>>>,shortcut_updates:Option<BTreeMap<String,Option<String>>>,
}
impl UiPreferencesPatch {
    fn apply(self, target: &mut UiPreferences) {
        macro_rules! field { ($name:ident) => { if let Some(value)=self.$name { target.$name=value; } }; }
        field!(controls_style); field!(floating_position); field!(accent); field!(bars_visibility); field!(simple_bars_visibility);
        field!(fullscreen_controls_style); field!(allow_motion); field!(chrome_animation); field!(smooth_zoom); field!(video_info_enabled); field!(video_info_fields);
        field!(fullscreen_bars_visibility); field!(visual_effects); field!(window_opacity); field!(hud_idle_opacity);
        field!(video_check_dimming); field!(video_check_border_color);
        field!(open_position); field!(short_video_seconds); field!(loop_short_videos);
        field!(time_display); field!(snap_step); field!(timeline_auto_scroll); field!(hud_positions);field!(shortcut_bindings);
        if let Some(updates)=self.hud_updates { target.hud_positions.extend(updates); }
        if let Some(updates)=self.shortcut_updates { target.shortcut_bindings.extend(updates); }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct FloatingPosition {
    pub x: f64,
    pub y: f64,
}
fn read_ui<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<UiPreferences, D::Error> {
    let mut value = serde_json::Value::deserialize(deserializer)?;
    if value.get("fullscreenControlsStyle").is_none() {
        let style=value.get("controlsStyle").cloned().unwrap_or(serde_json::json!("classic"));
        if let Some(fields)=value.as_object_mut(){fields.insert("fullscreenControlsStyle".into(),style);}
    }
    Ok(serde_json::from_value::<UiPreferences>(value)
        .ok()
        .filter(|value| value.validate().is_ok())
        .unwrap_or_default())
}
impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            controls_style: "classic".into(),
            fullscreen_controls_style: "classic".into(), allow_motion: false, chrome_animation: "slide".into(), smooth_zoom: false,
            video_info_enabled: false, video_info_fields: vec!["name".into(),"created".into(),"fps".into()],
            floating_position: FloatingPosition { x: 0.5, y: 1.0 },
            accent: "#bddeb0".into(),
            bars_visibility: "always".into(),
            simple_bars_visibility:"hover".into(),
            fullscreen_bars_visibility: "hover".into(),
            visual_effects: true,
            window_opacity: 1.,
            hud_idle_opacity: 0.6,
            video_check_dimming: 0.25,
            video_check_border_color: "#e3a4b4".into(),
            open_position: "resume".into(), short_video_seconds: 30, loop_short_videos: false,
            time_display: "timecode".into(),
            snap_step: "frame".into(),
            timeline_auto_scroll: "page".into(),
            hud_positions: BTreeMap::new(),
            shortcut_bindings:BTreeMap::new(),
        }
    }
}
fn is_hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

impl UiPreferences {
    fn validate(&self) -> Result<(), String> {
        if !crate::shortcut_bindings::validate(&self.shortcut_bindings){return Err("Shortcut conflict: a key is already assigned, reserved, or invalid.".into());}
        if !["classic", "floating"].contains(&self.controls_style.as_str())
            || !["classic", "floating"].contains(&self.fullscreen_controls_style.as_str())
            || !["none", "slide", "fade"].contains(&self.chrome_animation.as_str())
            || self.video_info_fields.len()>8
            || self.video_info_fields.iter().enumerate().any(|(index,field)| !["name","created","recorded","fps","resolution","codec","duration","size"].contains(&field.as_str()) || self.video_info_fields[..index].contains(field))
            || !self.floating_position.x.is_finite()
            || !self.floating_position.y.is_finite()
            || !(0.0..=1.0).contains(&self.floating_position.x)
            || !(0.0..=1.0).contains(&self.floating_position.y)
            || !is_hex_color(&self.accent)
            || !(0.0..=1.0).contains(&self.video_check_dimming)
            || !is_hex_color(&self.video_check_border_color)
            || !["always", "hover"].contains(&self.bars_visibility.as_str())
            || !["always", "hover"].contains(&self.simple_bars_visibility.as_str())
            || !["always", "hover"].contains(&self.fullscreen_bars_visibility.as_str())
            || !self.window_opacity.is_finite() || !(0.4..=1.).contains(&self.window_opacity)
            || !self.hud_idle_opacity.is_finite() || !(0.15..=1.).contains(&self.hud_idle_opacity)
            || !["resume", "start", "byLength"].contains(&self.open_position.as_str())
            || !(1..=3600).contains(&self.short_video_seconds)
            || !["timecode", "frames"].contains(&self.time_display.as_str())
            || !["frame", "second", "tenth", "off"].contains(&self.snap_step.as_str())
            || !["page", "follow"].contains(&self.timeline_auto_scroll.as_str())
            || self.hud_positions.len() > 20
            || self.hud_positions.iter().any(|(id, point)| ![
                "controls", "comparison", "adjustments", "annotations", "notes", "viewport", "crop", "grid",
                "volume", "tools", "help", "export", "sequence", "time", "settings", "comparison-controls", "comparison-controls-tertiary", "comparison-controls-quaternary", "comparison-details", "video-info",
            ].contains(&id.as_str()) || !point.x.is_finite() || !point.y.is_finite()
                || !(0.0..=1.0).contains(&point.x) || !(0.0..=1.0).contains(&point.y))
        {
            return Err("The interface settings are invalid.".into());
        }
        Ok(())
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: 1,
            window: None,
            always_on_top: false,
            ui: UiPreferences::default(),
        }
    }
}

pub struct WindowState {
    path: PathBuf,
    settings: Mutex<Settings>,
    writes: Mutex<()>,
    changed: mpsc::Sender<()>,
    ui_revision: AtomicU64,
    opacity_layered_owned: Mutex<bool>,
    applied_appearance: Mutex<Option<(bool,f64)>>,
    applied_settings_effects: Mutex<Option<bool>>,
    pub(crate) window_operations: tauri::async_runtime::Mutex<()>,
    window_transitioning: AtomicBool,
}

impl WindowState {
    pub fn new(path: PathBuf) -> Arc<Self> {
        let settings = fs::metadata(&path)
            .ok()
            .filter(|metadata| metadata.len() < 16_000)
            .and_then(|_| fs::read(&path).ok())
            .and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok())
            .filter(|value| value.version == 1)
            .map(|mut value| {
                if value.ui.validate().is_err() {
                    value.ui = UiPreferences::default();
                }
                value
            })
            .unwrap_or_default();
        let (changed, receiver) = mpsc::channel();
        let result = Arc::new(Self {
            path,
            settings: Mutex::new(settings),
            writes: Mutex::new(()),
            changed,
            ui_revision: AtomicU64::new(0),
            opacity_layered_owned: Mutex::new(false),
            applied_appearance: Mutex::new(None),
            applied_settings_effects: Mutex::new(None),
            window_operations: tauri::async_runtime::Mutex::new(()),
            window_transitioning: AtomicBool::new(false),
        });
        let weak = Arc::downgrade(&result);
        // One writer thread coalesces move/resize bursts without creating one task per event.
        thread::spawn(move || {
            while receiver.recv().is_ok() {
                let disconnected = loop {
                    match receiver.recv_timeout(Duration::from_millis(350)) {
                        Ok(()) => {}
                        Err(mpsc::RecvTimeoutError::Timeout) => break false,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break true,
                    }
                };
                if let Some(state) = weak.upgrade() {
                    if let Err(error) = state.persist() {
                        eprintln!("Window settings could not be saved: {error}");
                    }
                }
                if disconnected {
                    break;
                }
            }
        });
        result
    }

    pub fn restore(&self, window: &WebviewWindow) -> Result<(), String> {
        let settings = self
            .settings
            .lock()
            .map_err(|_| "Could not read window settings.")?
            .clone();
        let monitors = areas(&window.as_ref().window())?;
        if let Some(saved) = settings.window.filter(|value| {
            value.scale.is_finite()
                && value.scale > 0.0
                && value.normal.width > 0
                && value.normal.height > 0
        }) {
            let (normal, scale) = clamp_to_monitors(saved.normal, saved.scale, &monitors);
            let outer = window.outer_size().map_err(|error| error.to_string())?;
            let inner = window.inner_size().map_err(|error| error.to_string())?;
            let current_scale = window.scale_factor().unwrap_or(1.0);
            let frame_width = (f64::from(outer.width.saturating_sub(inner.width)) * scale
                / current_scale)
                .round() as u32;
            let frame_height = (f64::from(outer.height.saturating_sub(inner.height)) * scale
                / current_scale)
                .round() as u32;
            window
                .set_position(PhysicalPosition::new(normal.x, normal.y))
                .map_err(|error| error.to_string())?;
            window
                .set_size(PhysicalSize::new(
                    normal.width.saturating_sub(frame_width).max(1),
                    normal.height.saturating_sub(frame_height).max(1),
                ))
                .map_err(|error| error.to_string())?;
            if saved.maximized {
                window.maximize().map_err(|error| error.to_string())?;
            }
        }
        window
            .set_always_on_top(settings.always_on_top)
            .map_err(|error| error.to_string())?;
        self.apply_appearance(window,&settings.ui)?;
        window.show().map_err(|error| error.to_string())
    }

    /// Called only on the owning window thread, without holding the settings mutex.
    pub fn apply_visual_effects(window: &WebviewWindow, enabled: bool) -> Result<(), String> {
        #[cfg(windows)] {
            use tauri::window::{Color, Effect, EffectsBuilder};
            let effects = enabled.then(|| EffectsBuilder::new().effect(Effect::Acrylic).color(Color(22, 26, 31, 155)).build());
            window.set_effects(effects).map_err(|error| format!("Windows backdrop could not change: {error}"))?;
        }
        #[cfg(not(windows))] let _ = (window, enabled);
        Ok(())
    }

    pub fn event(&self, window: &Window, event: &WindowEvent) {
        match event {
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. } => {
                self.capture(window);
                let _ = self.changed.send(());
            }
            WindowEvent::CloseRequested { .. } => {
                self.capture(window);
                let _ = self.persist();
            }
            _ => {}
        }
    }

    pub fn capture(&self, window: &Window) {
        if self.window_transitioning.load(Ordering::Acquire) || window.is_fullscreen().unwrap_or(false) {
            return;
        }
        if let Ok(Some((normal, maximized))) = normal_placement(window) {
            if normal.width == 0 || normal.height == 0 {
                return;
            }
            let scale = window.scale_factor().unwrap_or(1.0);
            if let Ok(mut settings) = self.settings.lock() {
                settings.window = Some(Placement {
                    normal,
                    scale,
                    maximized,
                });
            }
        }
    }

    pub(crate) fn set_window_transitioning(&self, transitioning: bool) {
        self.window_transitioning.store(transitioning, Ordering::Release);
    }
    pub(crate) fn window_transitioning(&self) -> bool {
        self.window_transitioning.load(Ordering::Acquire)
    }

    pub fn persist(&self) -> Result<(), String> {
        let _write = self
            .writes
            .lock()
            .map_err(|_| "Could not save window settings.")?;
        let settings = self
            .settings
            .lock()
            .map_err(|_| "Could not read window settings.")?
            .clone();
        atomic_write(
            &self.path,
            &serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?,
        )
    }

    pub fn set_always_on_top(&self, window: &WebviewWindow, enabled: bool) -> Result<bool, String> {
        window
            .set_always_on_top(enabled)
            .map_err(|error| error.to_string())?;
        self.settings
            .lock()
            .map_err(|_| "Could not save window settings.")?
            .always_on_top = enabled;
        self.persist()?;
        Ok(enabled)
    }
    pub fn ui_preferences(&self) -> Result<UiPreferences, String> {
        Ok(self
            .settings
            .lock()
            .map_err(|_| "Could not read interface settings.")?
            .ui
            .clone())
    }
    pub fn set_ui_preferences(&self, preferences: UiPreferences) -> Result<UiPreferences, String> {
        preferences.validate()?;
        {
            let mut settings=self.settings.lock().map_err(|_| "Could not save interface settings.")?;
            settings.ui = preferences.clone();
            self.ui_revision.fetch_add(1, Ordering::SeqCst);
        }
        self.persist()?;
        Ok(preferences)
    }
    pub fn ui_snapshot(&self) -> Result<UiPreferencesSnapshot,String> {
        let settings=self.settings.lock().map_err(|_|"Could not read interface settings.")?;
        Ok(UiPreferencesSnapshot{revision:self.ui_revision.load(Ordering::SeqCst), preferences:settings.ui.clone()})
    }
    pub fn patch_ui_preferences(&self, patch:UiPreferencesPatch)->Result<UiPreferencesSnapshot,String> {
        let snapshot={
            let mut settings=self.settings.lock().map_err(|_|"Could not save interface settings.")?;
            let mut preferences=settings.ui.clone(); patch.apply(&mut preferences); preferences.validate()?;
            settings.ui=preferences.clone();
            UiPreferencesSnapshot{revision:self.ui_revision.fetch_add(1,Ordering::SeqCst)+1,preferences}
        };
        self.persist()?; Ok(snapshot)
    }
    pub fn apply_opacity(&self, window:&WebviewWindow, opacity:f64)->Result<(),String> {
        #[cfg(windows)] {
            use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW,SetWindowLongPtrW,SetLayeredWindowAttributes,GWL_EXSTYLE,WS_EX_LAYERED,LWA_ALPHA};
            let hwnd=window.hwnd().map_err(|e|e.to_string())?.0;
            let mut owned=self.opacity_layered_owned.lock().map_err(|_|"Could not update window opacity.")?;
            unsafe {
                let style=GetWindowLongPtrW(hwnd,GWL_EXSTYLE);
                if opacity>=1. && *owned { SetWindowLongPtrW(hwnd,GWL_EXSTYLE,style & !(WS_EX_LAYERED as isize)); *owned=false; }
                else if opacity<1. || style & WS_EX_LAYERED as isize != 0 {
                    if style & WS_EX_LAYERED as isize == 0 { SetWindowLongPtrW(hwnd,GWL_EXSTYLE,style | WS_EX_LAYERED as isize); *owned=true; }
                    if SetLayeredWindowAttributes(hwnd,0,(opacity*255.).round() as u8,LWA_ALPHA)==0 { return Err(format!("Could not change window opacity: {}",std::io::Error::last_os_error())); }
                }
            }
        }
        #[cfg(not(windows))] let _=(window,opacity);
        Ok(())
    }
    pub fn apply_appearance(&self,window:&WebviewWindow,preferences:&UiPreferences)->Result<(),String> {
        let mut applied=self.applied_appearance.lock().map_err(|_|"Could not update window appearance.")?;
        if applied.as_ref().is_none_or(|v|v.0!=preferences.visual_effects) { Self::apply_visual_effects(window,preferences.visual_effects)?; }
        if applied.as_ref().is_none_or(|v|v.1!=preferences.window_opacity) { self.apply_opacity(window,preferences.window_opacity)?; }
        *applied=Some((preferences.visual_effects,preferences.window_opacity));Ok(())
    }
    /// Settings shares the backdrop, never the player's whole-window opacity.
    pub fn apply_settings_appearance(&self,window:&WebviewWindow,preferences:&UiPreferences,recreated:bool)->Result<(),String> {
        let mut applied=self.applied_settings_effects.lock().map_err(|_|"Could not update settings appearance.")?;
        if recreated || *applied!=Some(preferences.visual_effects) {
            Self::apply_visual_effects(window,preferences.visual_effects)?;
            // WebView2 accepts fully transparent or opaque backgrounds; the CSS
            // surface supplies the readable tint above the native Acrylic.
            let color=if preferences.visual_effects {tauri::window::Color(0,0,0,0)} else {tauri::window::Color(20,25,30,255)};
            window.set_background_color(Some(color)).map_err(|e|e.to_string())?;
            *applied=Some(preferences.visual_effects);
        }
        Ok(())
    }
}

fn areas(window: &Window) -> Result<Vec<MonitorArea>, String> {
    Ok(window
        .available_monitors()
        .map_err(|error| error.to_string())?
        .iter()
        .map(|monitor| {
            let area = monitor.work_area();
            MonitorArea {
                rect: Rect {
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                },
                scale: monitor.scale_factor(),
            }
        })
        .collect())
}

fn overlap(a: Rect, b: Rect) -> i64 {
    let width = (i64::from(a.x) + i64::from(a.width)).min(i64::from(b.x) + i64::from(b.width))
        - i64::from(a.x.max(b.x));
    let height = (i64::from(a.y) + i64::from(a.height)).min(i64::from(b.y) + i64::from(b.height))
        - i64::from(a.y.max(b.y));
    width.max(0) * height.max(0)
}

pub fn clamp_to_monitors(saved: Rect, saved_scale: f64, monitors: &[MonitorArea]) -> (Rect, f64) {
    let Some(monitor) = monitors
        .iter()
        .max_by_key(|monitor| overlap(saved, monitor.rect))
    else {
        return (saved, saved_scale);
    };
    let scale = if monitor.scale.is_finite() && monitor.scale > 0.0 {
        monitor.scale
    } else {
        1.0
    };
    let ratio = scale
        / if saved_scale.is_finite() && saved_scale > 0.0 {
            saved_scale
        } else {
            1.0
        };
    let width = ((f64::from(saved.width) * ratio).round() as u32)
        .max((760.0 * scale).round() as u32)
        .min(monitor.rect.width.max(1));
    let height = ((f64::from(saved.height) * ratio).round() as u32)
        .max((420.0 * scale).round() as u32)
        .min(monitor.rect.height.max(1));
    let maximum_x = (i64::from(monitor.rect.x) + i64::from(monitor.rect.width - width))
        .min(i64::from(i32::MAX)) as i32;
    let maximum_y = (i64::from(monitor.rect.y) + i64::from(monitor.rect.height - height))
        .min(i64::from(i32::MAX)) as i32;
    (
        Rect {
            x: saved.x.clamp(monitor.rect.x, maximum_x),
            y: saved.y.clamp(monitor.rect.y, maximum_y),
            width,
            height,
        },
        scale,
    )
}

#[cfg(windows)]
fn normal_placement(window: &Window) -> Result<Option<(Rect, bool)>, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowPlacement, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, WINDOWPLACEMENT,
        WPF_RESTORETOMAXIMIZED,
    };
    let mut placement: WINDOWPLACEMENT = unsafe { std::mem::zeroed() };
    placement.length = std::mem::size_of::<WINDOWPLACEMENT>() as u32;
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    if unsafe { GetWindowPlacement(hwnd.0 as _, &mut placement) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let normal = placement.rcNormalPosition;
    let mut rect = Rect {
        x: normal.left,
        y: normal.top,
        width: (normal.right - normal.left).max(0) as u32,
        height: (normal.bottom - normal.top).max(0) as u32,
    };
    // WINDOWPLACEMENT stores workspace coordinates; Tauri positions use screen coordinates.
    if let Ok(monitors) = window.available_monitors() {
        if let Some(monitor) = monitors.iter().max_by_key(|monitor| {
            let area = monitor.work_area();
            overlap(
                rect,
                Rect {
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                },
            )
        }) {
            rect.x += monitor.work_area().position.x - monitor.position().x;
            rect.y += monitor.work_area().position.y - monitor.position().y;
        }
    }
    let maximized = placement.showCmd == SW_SHOWMAXIMIZED as u32
        || (placement.showCmd == SW_SHOWMINIMIZED as u32
            && placement.flags & WPF_RESTORETOMAXIMIZED != 0);
    Ok(Some((rect, maximized)))
}

#[cfg(not(windows))]
fn normal_placement(window: &Window) -> Result<Option<(Rect, bool)>, String> {
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return Ok(None);
    }
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    Ok(Some((
        Rect {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        },
        false,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_interface_settings_default_new_fields_and_reject_unbounded_huds() {
        let legacy = serde_json::json!({"controlsStyle":"floating","floatingPosition":{"x":0.2,"y":0.4},"accent":"#8ebbed"});
        let mut prefs: UiPreferences = serde_json::from_value(legacy).unwrap();
        assert_eq!(prefs.bars_visibility,"always"); assert!(prefs.visual_effects);
        assert!(!prefs.allow_motion);
        assert_eq!(prefs.simple_bars_visibility,"hover"); assert_eq!(prefs.fullscreen_bars_visibility,"hover"); assert_eq!(prefs.window_opacity,1.);
        assert_eq!(prefs.time_display,"timecode"); assert_eq!(prefs.snap_step,"frame"); assert_eq!(prefs.hud_idle_opacity,0.6);
        assert_eq!(prefs.timeline_auto_scroll, "page");
        assert_eq!(prefs.video_check_dimming, 0.25);
        assert_eq!(prefs.video_check_border_color, "#e3a4b4");
        prefs.hud_positions.insert("comparison".into(),FloatingPosition{x:0.2,y:1.0});
        for id in ["comparison-controls-tertiary","comparison-controls-quaternary"]{prefs.hud_positions.insert(id.into(),FloatingPosition{x:0.4,y:0.6});}
        assert!(prefs.validate().is_ok());
        prefs.hud_positions.insert("arbitrary".into(),FloatingPosition{x:0.0,y:0.0});
        assert!(prefs.validate().is_err()); prefs.hud_positions.remove("arbitrary");
        prefs.hud_positions.get_mut("comparison").unwrap().x=f64::NAN;
        assert!(prefs.validate().is_err());
    }
    #[test]
    fn concurrent_window_patches_merge_independent_fields_and_hud_ids_and_persist() {
        let path = std::env::temp_dir().join(format!("frame-concurrent-preferences-{}.json", crate::unique_id()));
        let state = WindowState::new(path.clone());
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let first_state = state.clone();
        let first_barrier = barrier.clone();
        let first = thread::spawn(move || {
            first_barrier.wait();
            first_state.patch_ui_preferences(serde_json::from_value(serde_json::json!({
                "accent":"#8ebbed", "allowMotion":true, "timelineAutoScroll":"follow", "videoCheckBorderColor":"#5dcdef", "hudUpdates":{"notes":{"x":0.2,"y":0.3}},"shortcutUpdates":{"play":"P"}
            })).unwrap()).unwrap()
        });
        let second_state = state.clone();
        let second = thread::spawn(move || {
            barrier.wait();
            second_state.patch_ui_preferences(serde_json::from_value(serde_json::json!({
                "windowOpacity":0.65,"hudIdleOpacity":0.25, "videoCheckDimming":0.55, "fullscreenBarsVisibility":"always", "hudUpdates":{"comparison-controls":{"x":0.6,"y":0.7},"comparison-details":{"x":0.2,"y":0.1}},"shortcutUpdates":{"reverse":"Alt+R"}
            })).unwrap()).unwrap()
        });
        let first = first.join().unwrap();
        let second = second.join().unwrap();
        assert_ne!(first.revision, second.revision);
        let latest = state.ui_snapshot().unwrap();
        assert_eq!(latest.revision, 2);
        assert_eq!(latest.preferences.accent, "#8ebbed");
        assert!(latest.preferences.allow_motion);
        assert_eq!(latest.preferences.timeline_auto_scroll, "follow");
        assert_eq!(latest.preferences.window_opacity, 0.65);
        assert_eq!(latest.preferences.hud_idle_opacity,0.25);
        assert_eq!(latest.preferences.video_check_dimming, 0.55);
        assert_eq!(latest.preferences.video_check_border_color, "#5dcdef");
        assert_eq!(latest.preferences.fullscreen_bars_visibility, "always");
        assert_eq!(latest.preferences.shortcut_bindings["play"].as_deref(),Some("P"));
        assert_eq!(latest.preferences.shortcut_bindings["reverse"].as_deref(),Some("Alt+R"));
        assert_eq!(latest.preferences.hud_positions["notes"], FloatingPosition{x:0.2,y:0.3});
        assert_eq!(latest.preferences.hud_positions["comparison-controls"], FloatingPosition{x:0.6,y:0.7});
        assert_eq!(WindowState::new(path.clone()).ui_preferences().unwrap(), latest.preferences);
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn invalid_patch_does_not_publish_a_revision_or_mutate_other_preferences() {
        let path = std::env::temp_dir().join(format!("frame-invalid-patch-{}.json", crate::unique_id()));
        let state = WindowState::new(path.clone());
        state.patch_ui_preferences(serde_json::from_value(serde_json::json!({"accent":"#8ebbed","windowOpacity":0.6})).unwrap()).unwrap();
        let before = state.ui_snapshot().unwrap();
        assert!(state.patch_ui_preferences(serde_json::from_value(serde_json::json!({"windowOpacity":0.1,"accent":"#e3a4b4"})).unwrap()).is_err());
        for value in [-0.1,0.0,0.14,1.01] { assert!(state.patch_ui_preferences(serde_json::from_value(serde_json::json!({"hudIdleOpacity":value})).unwrap()).is_err()); }
        for value in [-0.01, 1.01] { assert!(state.patch_ui_preferences(serde_json::from_value(serde_json::json!({"videoCheckDimming":value})).unwrap()).is_err()); }
        assert!(state.patch_ui_preferences(serde_json::from_value(serde_json::json!({"videoCheckBorderColor":"#00XXFF","videoCheckDimming":0.5})).unwrap()).is_err());
        assert_eq!(state.ui_snapshot().unwrap().revision, before.revision);
        assert_eq!(state.ui_preferences().unwrap(), before.preferences);
        assert!(serde_json::from_value::<UiPreferencesPatch>(serde_json::json!({"unknownSetting":true})).is_err());
        assert_eq!(WindowState::new(path.clone()).ui_preferences().unwrap(), before.preferences);
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn interface_preferences_persist_and_invalid_ui_preserves_window_settings() {
        let path =
            std::env::temp_dir().join(format!("frame-preferences-{}.json", crate::unique_id()));
        let state = WindowState::new(path.clone());
        let mut prefs = UiPreferences::default();
        prefs.controls_style = "floating".into();
        prefs.floating_position = FloatingPosition { x: 0.2, y: 0.4 };
        prefs.accent = "#8ebbed".into();
        prefs.bars_visibility = "hover".into();
        prefs.visual_effects = false;
        prefs.time_display = "frames".into();
        prefs.snap_step = "tenth".into();
        prefs.hud_positions.insert("notes".into(),FloatingPosition{x:0.1,y:0.7});
        state.set_ui_preferences(prefs.clone()).unwrap();
        assert_eq!(
            WindowState::new(path.clone()).ui_preferences().unwrap(),
            prefs
        );
        let mut invalid = prefs.clone();
        invalid.floating_position.x = 2.;
        assert!(state.set_ui_preferences(invalid).is_err());
        assert_eq!(state.ui_preferences().unwrap(), prefs);
        let mut saved = serde_json::to_value(Settings::default()).unwrap();
        saved["alwaysOnTop"] = serde_json::Value::Bool(true);
        saved["ui"] = serde_json::json!({"controlsStyle":"floating","floatingPosition":{"x":"invalid","y":0.5},"accent":"#8ebbed"});
        fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
        let restored = WindowState::new(path.clone());
        assert!(restored.settings.lock().unwrap().always_on_top);
        assert_eq!(restored.ui_preferences().unwrap(), UiPreferences::default());
        let _ = fs::remove_file(path);
    }
    #[test]
    fn restores_removed_monitor_windows_inside_a_work_area_and_preserves_valid_positions() {
        let monitors = [MonitorArea {
            rect: Rect {
                x: 0,
                y: 40,
                width: 1920,
                height: 1040,
            },
            scale: 1.0,
        }];
        let saved = Rect {
            x: 2500,
            y: -200,
            width: 1280,
            height: 800,
        };
        let (restored, _) = clamp_to_monitors(saved, 1.0, &monitors);
        assert_eq!(
            restored,
            Rect {
                x: 640,
                y: 40,
                width: 1280,
                height: 800
            }
        );
        let valid = Rect {
            x: 200,
            y: 200,
            width: 1000,
            height: 600,
        };
        assert_eq!(clamp_to_monitors(valid, 1.0, &monitors).0, valid);
    }
    #[test]
    fn restore_scales_for_dpi_and_clamps_oversized_windows_and_negative_monitors() {
        let monitors = [MonitorArea {
            rect: Rect {
                x: -1280,
                y: 0,
                width: 1280,
                height: 720,
            },
            scale: 1.5,
        }];
        let (restored, scale) = clamp_to_monitors(
            Rect {
                x: -1200,
                y: 100,
                width: 2000,
                height: 1000,
            },
            1.0,
            &monitors,
        );
        assert_eq!(scale, 1.5);
        assert_eq!(
            restored,
            Rect {
                x: -1280,
                y: 0,
                width: 1280,
                height: 720
            }
        );
    }
}
