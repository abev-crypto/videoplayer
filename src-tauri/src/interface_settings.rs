//! Shared settings commands and the separately hosted, decoder-free settings UI.
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use crate::window_state::{WindowState, UiPreferencesPatch, UiPreferencesSnapshot};

async fn apply_and_publish(app:AppHandle, settings:Arc<WindowState>,settings_created:bool)->Result<(),String> {
    let (sender,receiver)=std::sync::mpsc::channel();
    let ui_app=app.clone();
    app.run_on_main_thread(move||{
        let result=(||{
            // Read on the UI thread: an older request cannot apply stale appearance.
            let snapshot=settings.ui_snapshot()?;
            if let Some(window)=ui_app.get_webview_window("main") {
                settings.apply_appearance(&window,&snapshot.preferences)?;
            }
            if let Some(window)=ui_app.get_webview_window("settings") {
                settings.apply_settings_appearance(&window,&snapshot.preferences,settings_created)?;
            }
            ui_app.emit("interface-preferences-changed",snapshot).map_err(|e|e.to_string())
        })();
        let _=sender.send(result);
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||receiver.recv().map_err(|_|"The settings window closed before applying the change.".to_owned())?)
        .await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub fn get_ui_preferences_snapshot(settings:State<'_,Arc<WindowState>>)->Result<UiPreferencesSnapshot,String> { settings.ui_snapshot() }

#[tauri::command]
pub async fn patch_ui_preferences(app:AppHandle,settings:State<'_,Arc<WindowState>>,patch:UiPreferencesPatch)->Result<UiPreferencesSnapshot,String> {
    let state=settings.inner().clone();
    let worker=state.clone();
    let snapshot=tauri::async_runtime::spawn_blocking(move||worker.patch_ui_preferences(patch)).await.map_err(|e|e.to_string())??;
    apply_and_publish(app,state,false).await?;
    Ok(snapshot)
}

pub async fn publish_replaced_preferences(app:AppHandle,settings:Arc<WindowState>)->Result<(),String> { apply_and_publish(app,settings,false).await }

#[tauri::command]
pub async fn recover_ui_preferences(app:AppHandle,settings:State<'_,Arc<WindowState>>)->Result<UiPreferencesSnapshot,String>{
    let patch:UiPreferencesPatch=serde_json::from_value(serde_json::json!({"windowOpacity":1.,"hudIdleOpacity":1.,"controlsStyle":"classic","fullscreenControlsStyle":"classic","barsVisibility":"always","simpleBarsVisibility":"hover","fullscreenBarsVisibility":"hover","hudPositions":{},"floatingPosition":{"x":0.5,"y":1.}})).map_err(|e|e.to_string())?;
    let state=settings.inner().clone();let worker=state.clone();
    let snapshot=tauri::async_runtime::spawn_blocking(move||worker.patch_ui_preferences(patch)).await.map_err(|e|e.to_string())??;
    apply_and_publish(app.clone(),state.clone(),false).await?;
    crate::window_commands::transition(app.clone(),state,crate::window_commands::WindowAction::ExitFullscreen).await?;
    let notify=app.clone();app.run_on_main_thread(move||{if let Some(window)=notify.get_webview_window("main"){let _=window.show();}let _=notify.emit("interface-recovery",true);}).map_err(|e|e.to_string())?;
    Ok(snapshot)
}

#[tauri::command]
pub fn settings_window_is_open(app:AppHandle)->bool { app.get_webview_window("settings").is_some() }

#[tauri::command]
pub async fn open_settings(app:AppHandle,section:Option<String>)->Result<(),String> {
    let section=section.filter(|s|["appearance","controls","shortcuts"].contains(&s.as_str())).unwrap_or_else(||"appearance".into());
    if let Some(window)=app.get_webview_window("settings") {
        window.show().map_err(|e|e.to_string())?;window.unminimize().map_err(|e|e.to_string())?;
        window.set_focus().map_err(|e|e.to_string())?;
        let _=window.emit("settings-section",section);
        return Ok(());
    }
    let window=WebviewWindowBuilder::new(&app,"settings",WebviewUrl::App("index.html".into()))
        .title("Videotape · Settings").inner_size(700.,650.).min_inner_size(580.,440.)
        .decorations(false).resizable(true).visible(false).transparent(true).background_color(tauri::window::Color(0,0,0,0))
        .initialization_script(format!("window.__VIDEOTAPE_SETTINGS_SECTION__={};",serde_json::to_string(&section).unwrap()))
        .build().map_err(|e|e.to_string())?;
    let settings=app.state::<Arc<WindowState>>().inner().clone();
    apply_and_publish(app.clone(),settings,true).await?;
    let event_app=app.clone();
    window.on_window_event(move|event|{
        if matches!(event,WindowEvent::Destroyed) { let _=event_app.emit("settings-window-state",false); }
    });
    window.show().map_err(|e|e.to_string())?;window.set_focus().map_err(|e|e.to_string())?;
    app.emit("settings-window-state",true).map_err(|e|e.to_string())
}
