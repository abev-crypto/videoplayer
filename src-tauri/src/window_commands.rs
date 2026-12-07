//! Serialized native window presentation. UI state follows the actual completed operation.
use crate::window_state::WindowState;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowAction { ToggleFullscreen, ExitFullscreen, ToggleMaximize, Restore }

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presentation { maximized: bool, fullscreen: bool }

trait WindowTarget {
    fn presentation(&self) -> Result<Presentation, String>;
    fn set_fullscreen(&self, value: bool) -> Result<(), String>;
    fn set_maximized(&self, value: bool) -> Result<(), String>;
}
impl WindowTarget for WebviewWindow {
    fn presentation(&self) -> Result<Presentation, String> {
        Ok(Presentation { maximized: self.is_maximized().map_err(|e|e.to_string())?, fullscreen: self.is_fullscreen().map_err(|e|e.to_string())? })
    }
    fn set_fullscreen(&self, value: bool) -> Result<(), String> { WebviewWindow::set_fullscreen(self,value).map_err(|e|e.to_string()) }
    fn set_maximized(&self, value: bool) -> Result<(), String> {
        if value { self.maximize() } else { self.unmaximize() }.map_err(|e|e.to_string())
    }
}
fn apply_action(target: &impl WindowTarget, action: WindowAction) -> Result<Presentation, String> {
    let state = target.presentation()?;
    match action {
        WindowAction::ToggleFullscreen => target.set_fullscreen(!state.fullscreen)?,
        WindowAction::ExitFullscreen => { if state.fullscreen { target.set_fullscreen(false)?; } }
        WindowAction::ToggleMaximize | WindowAction::Restore => {
            if state.fullscreen { target.set_fullscreen(false)?; }
            // Fullscreen exit restores its prior maximization. Read that actual
            // state before the next operation, rather than using a fullscreen snapshot.
            let restored = target.presentation()?;
            if restored.fullscreen { return Err("The window is still leaving fullscreen. Try the action again.".into()); }
            target.set_maximized(matches!(action, WindowAction::ToggleMaximize) && !restored.maximized)?;
        }
    }
    target.presentation()
}

struct TransitionGuard(Arc<WindowState>);
impl Drop for TransitionGuard { fn drop(&mut self) { self.0.set_window_transitioning(false); } }

pub async fn transition(app: AppHandle, settings: Arc<WindowState>, action: WindowAction) -> Result<Presentation, String> {
    let _operation = settings.window_operations.lock().await;
    settings.set_window_transitioning(true);
    let transition = TransitionGuard(settings.clone());
    let (sender, receiver) = std::sync::mpsc::channel();
    let ui = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            let window = ui.get_webview_window("main").ok_or("The player window is closed.")?;
            let state = apply_action(&window, action)?;
            ui.emit("player-window-presentation", state).map_err(|e|e.to_string())?;
            Ok(state)
        })();
        let _ = sender.send(result);
    }).map_err(|e|e.to_string())?;
    let result = tauri::async_runtime::spawn_blocking(move || receiver.recv().map_err(|_|"The player window closed during its presentation change.".to_owned())?)
        .await.map_err(|e|e.to_string())?;
    drop(transition);
    if result.is_ok() { if let Some(window)=app.get_webview_window("main") { settings.capture(&window.as_ref().window()); } }
    result
}

#[tauri::command]
pub async fn player_window_action(app: AppHandle, settings: State<'_, Arc<WindowState>>, action: WindowAction) -> Result<Presentation, String> {
    transition(app, settings.inner().clone(), action).await
}

#[tauri::command]
pub async fn drag_player_window(window: WebviewWindow, settings: State<'_, Arc<WindowState>>) -> Result<bool, String> {
    let main = drag_owner(window.label())?;
    // A request made during a transition must be ignored, not queued until a
    // different window state makes that stale pointer action draggable again.
    // Settings owns its own HWND and must remain movable while the player is fullscreen.
    let _operation = if main {
        let Ok(operation)=settings.window_operations.try_lock() else{return Ok(false)};
        if settings.window_transitioning(){return Ok(false)}
        Some(operation)
    } else { None };
    let (sender, receiver) = std::sync::mpsc::channel();
    let app = window.app_handle().clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            if window.is_fullscreen().map_err(|e|e.to_string())? { return Ok(false); }
            window.start_dragging().map_err(|e|e.to_string())?;
            Ok(true)
        })();
        let _=sender.send(result);
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv().map_err(|_|"The player window closed before moving.".to_owned())?)
        .await.map_err(|e|e.to_string())?
}
fn drag_owner(label:&str)->Result<bool,String>{
    match label {"main"=>Ok(true),"settings"=>Ok(false),_=>Err("This window does not support dragging.".into())}
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    struct Target { state: Cell<Presentation>, previous_maximized: Cell<bool>, calls: RefCell<Vec<String>>, defer_exit: bool }
    impl Target { fn new(maximized: bool) -> Self { Self { state:Cell::new(Presentation { maximized, fullscreen:false }), previous_maximized:Cell::new(maximized),calls:RefCell::new(vec![]),defer_exit:false } } }
    impl WindowTarget for Target {
        fn presentation(&self)->Result<Presentation,String>{Ok(self.state.get())}
        fn set_fullscreen(&self,value:bool)->Result<(),String>{
            self.calls.borrow_mut().push(format!("fullscreen:{value}"));
            let mut state=self.state.get();
            if value { self.previous_maximized.set(state.maximized);state.maximized=false; }
            else { if self.defer_exit{return Ok(());} state.maximized=self.previous_maximized.get(); }
            state.fullscreen=value;self.state.set(state);Ok(())
        }
        fn set_maximized(&self,value:bool)->Result<(),String>{assert!(!self.state.get().fullscreen);self.calls.borrow_mut().push(format!("maximized:{value}"));let mut state=self.state.get();state.maximized=value;self.state.set(state);Ok(())}
    }
    #[test]
    fn fullscreen_exit_restores_normal_or_maximized_before_an_explicit_window_action() {
        for maximized in [false,true] {
            let target=Target::new(maximized);
            apply_action(&target,WindowAction::ToggleFullscreen).unwrap();
            assert!(target.state.get().fullscreen);
            let restored=apply_action(&target,WindowAction::ExitFullscreen).unwrap();
            assert_eq!(restored,Presentation { maximized,fullscreen:false });
            apply_action(&target,WindowAction::ToggleFullscreen).unwrap();
            let changed=apply_action(&target,WindowAction::ToggleMaximize).unwrap();
            assert_eq!(changed,Presentation { maximized:!maximized,fullscreen:false });
            assert_eq!(&target.calls.borrow()[3..],&["fullscreen:false",&format!("maximized:{}",!maximized)]);
            apply_action(&target,WindowAction::ToggleFullscreen).unwrap();
            assert_eq!(apply_action(&target,WindowAction::Restore).unwrap(),Presentation { maximized:false,fullscreen:false });
        }
    }
    #[test]
    fn incomplete_fullscreen_exit_never_starts_a_maximize_or_restore() {
        for action in [WindowAction::ToggleMaximize,WindowAction::Restore] {
            let mut target=Target::new(false);apply_action(&target,WindowAction::ToggleFullscreen).unwrap();target.defer_exit=true;
            assert!(apply_action(&target,action).is_err());assert_eq!(&*target.calls.borrow(),&["fullscreen:true","fullscreen:false"]);
        }
    }
    #[test]
    fn dragging_is_scoped_to_the_requesting_player_or_settings_window() {
        assert_eq!(drag_owner("main"),Ok(true));assert_eq!(drag_owner("settings"),Ok(false));
        for label in ["","other","main-2","MAIN"]{assert!(drag_owner(label).is_err());}
    }
}
