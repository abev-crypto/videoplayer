mod annotations;
mod pen_raster;
mod cancellation;
#[cfg(test)]
mod cancellation_tests;
mod commands;
mod exports;
mod file_open;
mod image_files;
mod image_export;
mod image_sequences;
mod media;
mod performance;
mod remote_sources;
mod remote_streams;
mod browser_sessions;
mod media_drop;
mod media_tools;
mod model;
mod native_commands;
mod native_playback;
mod playback_positions;
mod processes;
mod process_job;
mod reverse;
mod recent_files;
mod reviews;
mod shell_integration;
mod taskbar;
#[cfg(test)]
mod test_support;
mod video_files;
mod video_check;
mod waveform;
mod window_state;
mod window_commands;
mod interface_settings;
mod source_views;
mod shortcut_bindings;
mod screenshot_settings;
mod interaction_preferences;
mod updates;
mod workspace;

use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn unique_id() -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{stamp:x}-{:x}", NEXT_ID.fetch_add(1, Ordering::Relaxed))
}

pub fn run() {
    if let Some(code) = shell_integration::handle_cli() {
        std::process::exit(code);
    }
    let working_directory = std::env::current_dir().unwrap_or_default();
    let incoming = Arc::new(file_open::IncomingFiles::new(file_open::launch_paths(
        &std::env::args().collect::<Vec<_>>(),
        &working_directory,
    )));
    let forwarded = incoming.clone();
    let app = tauri::Builder::default()
        .manage(incoming)
        .manage(updates::Updates::default())
        .plugin(tauri_plugin_single_instance::init(
            move |app, arguments, directory| {
                let paths = file_open::launch_paths(&arguments, std::path::Path::new(&directory));
                forwarded.enqueue(&paths);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                if !paths.is_empty() {
                    let _ = app.emit("open-media", paths);
                }
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            updates::clean_installer_cache(app.handle());
            app.manage(media_drop::Registry::new());
            let directory = app.path().app_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            app.manage(workspace::Scope::new(&directory));
            app.manage(recent_files::RecentFiles::new(directory.join("recent-files.json")));
            app.manage(Arc::new(media::AppState::new(directory)));
            let settings = window_state::WindowState::new(
                app.path().app_config_dir()?.join("window-settings.json"),
            );
            app.manage(settings.clone());
            app.manage(interaction_preferences::InteractionPreferencesStore::new(app.path().app_config_dir()?.join("interaction-settings.json")));
            if let Some(window) = app.get_webview_window("main") {
                settings.restore(&window).map_err(std::io::Error::other)?;
                if let Err(error) = taskbar::install(&window) { eprintln!("{error}"); }
            }
            app.manage(native_commands::NativeBackend::initialize(app.handle()));
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label()=="main" { if let Some(settings) = window.try_state::<Arc<window_state::WindowState>>() {
                settings.event(window, event);
            } }
            if window.label()=="main" && matches!(event,tauri::WindowEvent::Destroyed) {
                window.state::<media_drop::Registry>().close();
                for label in ["settings", "canvas", "explorer"] {
                    if let Some(child) = window.app_handle().get_webview_window(label) { let _ = child.close(); }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            workspace::open_workspace,
            workspace::explorer_scan,
            workspace::explorer_thumbnail,
            workspace::workspace_capture,
            workspace::canvas_files,
            workspace::canvas_import,
            commands::open_media,
            media_drop::install_media_drop,
            performance::get_performance_preferences,
            performance::patch_performance_preferences,
            commands::get_recent_files,
            commands::remember_recent,
            commands::clear_recent_files,
            commands::open_path,
            browser_sessions::get_browser_session,
            browser_sessions::set_browser_session,
            commands::inspect_sequence,
            commands::inspect_sequence_folder,
            commands::open_sequence,
            commands::sequence_frame,
            commands::set_sequence_fps,
            commands::release_sequence,
            commands::release_media,
            commands::retain_media,
            commands::get_source_view,
            commands::save_source_view,
            commands::cancel_operation,
            commands::initial_media,
            commands::take_pending_files,
            commands::get_position,
            commands::save_position,
            commands::waveform,
            commands::check_video,
            commands::prepare_reverse,
            commands::list_sibling_videos,
            commands::sibling_thumbnail,
            commands::prepare_next_image,
            commands::pick_slide_images,
            commands::reveal_media,
            commands::copy_frame,
            commands::save_image,
            media_drop::drag_image,
            commands::get_always_on_top,
            commands::set_always_on_top,
            commands::get_ui_preferences,
            commands::set_ui_preferences,
            updates::check_for_update,
            updates::download_update,
            updates::launch_update,
            window_commands::player_window_action,
            window_commands::drag_player_window,
            interface_settings::get_ui_preferences_snapshot,
            interface_settings::patch_ui_preferences,
            interface_settings::recover_ui_preferences,
            interface_settings::open_settings,
            interface_settings::settings_window_is_open,
            taskbar::update_taskbar_controls,
            shell_integration::register_file_types,
            shell_integration::unregister_file_types,
            shell_integration::set_image_thumbnail_provider,
            shell_integration::open_default_apps,
            shell_integration::shell_integration_status,
            commands::make_demo,
            commands::prepare_playback,
            commands::set_quality,
            commands::thumbnail,
            commands::step_frame,
            commands::step_frames,
            interaction_preferences::get_interaction_preferences,
            interaction_preferences::patch_interaction_preferences,
            screenshot_settings::get_screenshot_preferences,
            screenshot_settings::set_screenshot_preferences,
            screenshot_settings::pick_screenshot_folder,
            screenshot_settings::screenshot_context,
            screenshot_settings::save_screenshot,
            commands::save_review,
            commands::export_review,
            commands::import_review,
            commands::export_media,
            native_commands::native_capabilities,
            native_commands::native_diagnostics,
            native_commands::native_load,
            native_commands::native_control,
            native_commands::native_scene,
            native_commands::native_release,
            native_commands::native_shutdown,
        ])
        .build(tauri::generate_context!())
        .expect("Videotape could not start");
    app.run(|handle, event| {
        if matches!(
            event,
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
        ) {
            if let Some(settings) = handle.try_state::<Arc<window_state::WindowState>>() {
                if let Some(window) = handle.get_webview_window("main") {
                    settings.capture(&window.as_ref().window());
                }
                let _ = settings.persist();
            }
            handle.state::<media_drop::Registry>().close();
            handle.state::<Arc<media::AppState>>().operations.close();
            handle.state::<Arc<media::AppState>>().remote_sources.streams.cancel();
            handle.state::<Arc<media::AppState>>().processes.close();
            if let Some(backend) = handle.try_state::<native_commands::NativeBackend>() { backend.close(); }
        }
    });
}
