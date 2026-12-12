//! Scoped Windows registration. Never writes UserChoice or extension defaults.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

fn extensions() -> impl Iterator<Item = &'static str> {
    crate::video_files::SUPPORTED_EXTENSIONS.iter().copied().chain(crate::image_files::extensions())
}

fn selected_extensions(csv:&str)->Result<Vec<String>,String>{
    if csv.len()>512{return Err("The file type selection is too long.".into());}
    let values:Vec<_>=csv.split(',').map(str::trim).filter(|s|!s.is_empty()).map(|s|s.to_ascii_lowercase()).collect();
    if values.iter().any(|value| !extensions().any(|extension| extension == value)){return Err("The file type selection contains an unsupported extension.".into());}
    Ok(extensions().filter(|extension| values.iter().any(|value| value == extension)).map(str::to_owned).collect())
}

fn image_thumbnail_formats(csv: Option<&str>) -> Result<Vec<&'static str>, String> {
    let formats = videotape_image_codecs::EXTENSIONS;
    let Some(csv) = csv else { return Ok(formats.to_vec()); };
    let selected = selected_extensions(csv)?;
    if selected.is_empty() || selected.iter().any(|value| !formats.contains(&value.as_str())) {
        return Err("Choose a supported fast image thumbnail format.".into());
    }
    Ok(formats.iter().copied().filter(|ext| selected.iter().any(|value| value == ext)).collect())
}

#[derive(Deserialize)]
struct ProviderManifest {
    file: String,
    sha256: String,
}

fn provider_filename(value: &str) -> bool {
    value == "frame_thumbnail_provider.dll"
        || value
            .strip_prefix("frame_thumbnail_provider-")
            .and_then(|value| value.strip_suffix(".dll"))
            .is_some_and(|hash| {
                hash.len() == 16
                    && hash
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
}

fn resolve_provider(directory: &Path) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let folder = directory.join("Explorer");
    let manifest = folder.join("provider.json");
    if !manifest.exists() {
        return Ok(directory.join("frame_thumbnail_provider.dll"));
    }
    if manifest
        .metadata()
        .map_err(|error| error.to_string())?
        .len()
        > 4096
    {
        return Err("The Explorer provider manifest is too large.".into());
    }
    let bytes = std::fs::read(&manifest).map_err(|error| error.to_string())?;
    let manifest: ProviderManifest =
        serde_json::from_slice(&bytes).map_err(|_| "The Explorer provider manifest is invalid.")?;
    if manifest.sha256.len() != 64
        || !manifest
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        || manifest.file != format!("frame_thumbnail_provider-{}.dll", &manifest.sha256[..16])
        || !provider_filename(&manifest.file)
    {
        return Err("The Explorer provider filename/hash is invalid.".into());
    }
    let path = folder.join(manifest.file);
    if path
        .canonicalize()
        .map_err(|error| error.to_string())?
        .parent()
        != Some(
            folder
                .canonicalize()
                .map_err(|error| error.to_string())?
                .as_path(),
        )
    {
        return Err("The Explorer provider is outside its installation directory.".into());
    }
    if path.metadata().map_err(|error| error.to_string())?.len() > 4 * 1024 * 1024 {
        return Err("The Explorer provider is too large.".into());
    }
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    if format!("{:x}", Sha256::digest(bytes)) != manifest.sha256 {
        return Err("The Explorer provider does not match its installed manifest.".into());
    }
    Ok(path)
}

fn previous_provider_is_owned(previous: &Path, current: &Path) -> bool {
    previous != current
        && previous.parent() == current.parent()
        && previous
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(provider_filename)
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellIntegrationStatus {
    pub registered: bool,
    pub thumbnail_provider_installed: bool,
    pub ffmpeg_available: bool,
    pub file_types: Vec<String>,
    pub thumbnail_handlers: Vec<String>,
    pub preserved_handlers: Vec<String>,
}

fn installed_paths() -> Result<(PathBuf, PathBuf), String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let directory = executable
        .parent()
        .ok_or("The application location is unavailable.")?;
    let dll = resolve_provider(directory)?;
    Ok((executable, dll))
}

/// Installer entry points run before GUI creation and the single-instance plugin.
pub fn handle_cli() -> Option<i32> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    let register = arguments.iter().any(|arg| arg == "--register-shell");
    let unregister = arguments.iter().any(|arg| arg == "--unregister-shell");
    let images_on = arguments.iter().any(|arg| arg == "--register-image-thumbnails");
    let images_off = arguments.iter().any(|arg| arg == "--unregister-image-thumbnails");
    if images_on || images_off {
        let formats = arguments.iter().filter_map(|arg| arg.to_str()).find_map(|arg| arg.strip_prefix("--image-types="));
        let result = image_thumbnail_formats(formats).and_then(|formats| {
            if images_off { platform::restore_image_thumbnails(None, &formats) }
            else { installed_paths().and_then(|(exe, dll)| platform::register_image_thumbnails(&exe, &dll, &formats)) }
        });
        return Some(match result {
            Ok(()) => 0,
            Err(error) => { eprintln!("Videotape image thumbnails: {error}"); 1 }
        });
    }
    let machine_register = arguments
        .iter()
        .any(|arg| arg == "--register-machine-shell");
    let machine_unregister = arguments
        .iter()
        .any(|arg| arg == "--unregister-machine-shell");
    if !register && !unregister && !machine_register && !machine_unregister {
        return None;
    }
    let result = if machine_unregister || unregister {
        std::env::current_exe()
            .map_err(|error| error.to_string())
            .and_then(|executable| {
                platform::restore_image_thumbnails(Some(&executable), videotape_image_codecs::EXTENSIONS)?;
                (if machine_unregister {
                    platform::unregister_machine(&executable)
                } else {
                    platform::unregister(&executable)
                })
                .map(|_| ShellIntegrationStatus::default())
            })
    } else {
        installed_paths().and_then(|(executable, dll)| {
            if machine_register {
                match arguments.iter().filter_map(|a|a.to_str()).find_map(|a|a.strip_prefix("--file-types=")) {
                    Some(csv)=>platform::register_machine_selected(&executable,&dll,&selected_extensions(csv)?),
                    None=>platform::register_machine(&executable,&dll),
                }
            } else {
                platform::register(&executable, &dll)
            }
        })
    };
    Some(match result {
        Ok(status) => {
            println!("{}", serde_json::to_string(&status).unwrap_or_default());
            0
        }
        Err(error) => {
            eprintln!("Videotape Windows integration: {error}");
            1
        }
    })
}

#[tauri::command]
pub async fn register_file_types(app: tauri::AppHandle) -> Result<ShellIntegrationStatus, String> {
    use tauri::Manager;
    let (executable, beside_app) = installed_paths()?;
    let resource = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?;
    let resource = resolve_provider(&resource)?;
    let dll = if resource.is_file() {
        resource
    } else {
        beside_app
    };
    tauri::async_runtime::spawn_blocking(move || platform::register(&executable, &dll))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn unregister_file_types() -> Result<(), String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || platform::unregister(&executable))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_image_thumbnail_provider(enabled: bool, formats: Option<String>) -> Result<(), String> {
    let formats = image_thumbnail_formats(formats.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        if enabled {
            let (executable, dll) = installed_paths()?;
            platform::register_image_thumbnails(&executable, &dll, &formats)
        } else {
            platform::restore_image_thumbnails(None, &formats)
        }
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn shell_integration_status() -> Result<ShellIntegrationStatus, String> {
    platform::status()
}

#[tauri::command]
pub fn open_default_apps() -> Result<(), String> {
    platform::open_settings()
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    use std::path::Path;
    fn unsupported<T>() -> Result<T, String> {
        Err("Windows integration is only available on Windows.".into())
    }
    pub fn register(_: &Path, _: &Path) -> Result<ShellIntegrationStatus, String> {
        unsupported()
    }
    pub fn unregister(_: &Path) -> Result<(), String> {
        unsupported()
    }
    pub fn register_machine(_: &Path, _: &Path) -> Result<ShellIntegrationStatus, String> {
        unsupported()
    }
    pub fn unregister_machine(_: &Path) -> Result<(), String> {
        unsupported()
    }
    pub fn register_image_thumbnails(_: &Path, _: &Path, _: &[&str]) -> Result<(), String> { unsupported() }
    pub fn restore_image_thumbnails(_: Option<&Path>, _: &[&str]) -> Result<(), String> { unsupported() }
    pub fn register_machine_selected(_: &Path,_:&Path,_:&[String])->Result<ShellIntegrationStatus,String>{unsupported()}
    pub fn status() -> Result<ShellIntegrationStatus, String> {
        unsupported()
    }
    pub fn open_settings() -> Result<(), String> {
        unsupported()
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{env, ffi::c_void, path::Path};
    use winreg::{enums::*, RegKey, RegValue};

    const OWNER: &str = "local.frame.reviewplayer";
    const STATE: &str = r"Software\FRAME\ShellIntegration";
    const CAPABILITIES: &str = r"Software\FRAME\Capabilities";
    const CLSID: &str = "{67A06C3E-2AC9-4E59-9F06-1F1C76B28001}";
    const IMAGE_CLSID: &str = "{276228E2-4C63-477C-ABC8-63BE70CFCC1A}";
    const IMAGE_STATE: &str = r"Software\FRAME\ImageThumbnailIntegration";
    const THUMBNAIL: &str = "{E357FCCD-A995-4576-B01F-234630154E96}";
    const WINDOWS_VIDEO_THUMBNAIL: &str = "{9DBD2C50-62AD-11D0-B806-00C04FD706EC}";
    const PREVIOUS_THUMBNAILS: &str = "PreviousThumbnailHandlers";
    const PORTABLE_PROGID_PREFIX: &str = "FRAME.Video.";
    const INSTALLED_PROGID_PREFIX: &str = "FRAME.Installed.Video.";

    fn class_name(extension: &str, machine: bool) -> String {
        format!("{}{extension}", if machine { INSTALLED_PROGID_PREFIX } else { PORTABLE_PROGID_PREFIX })
    }

    #[link(name = "shlwapi")]
    extern "system" {
        fn AssocQueryStringW(
            flags: u32,
            kind: u32,
            association: *const u16,
            extra: *const u16,
            output: *mut u16,
            count: *mut u32,
        ) -> i32;
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(event: i32, flags: u32, first: *const c_void, second: *const c_void);
        fn ShellExecuteW(
            window: *mut c_void,
            operation: *const u16,
            file: *const u16,
            arguments: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, destination: *const u16, flags: u32) -> i32;
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(Some(0)).collect()
    }
    fn text(path: &Path) -> String {
        path.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string()
    }
    fn write_string(root: &RegKey, path: &str, name: &str, value: &str) -> Result<(), String> {
        root.create_subkey(path)
            .and_then(|(key, _)| key.set_value(name, &value))
            .map_err(|error| error.to_string())
    }
    fn read_string(root: &RegKey, path: &str, name: &str) -> Option<String> {
        root.open_subkey(path)
            .ok()
            .and_then(|key| key.get_value::<String, _>(name).ok())
            .filter(|value| !value.is_empty())
    }
    fn ffmpeg() -> Option<PathBuf> {
        let tool = crate::media_tools::find("ffmpeg", "FRAME_FFMPEG_PATH");
        if tool.is_file() {
            return Some(tool);
        }
        env::var_os("PATH")
            .into_iter()
            .flat_map(|paths| env::split_paths(&paths).collect::<Vec<_>>())
            .map(|path| path.join("ffmpeg.exe"))
            .find(|path| path.is_file())
    }
    fn ensure_owned(root: &RegKey, path: &str, legacy: bool) -> Result<(), String> {
        match root.open_subkey(path) {
            Ok(_)
                if read_string(root, path, "FRAME.Owner").as_deref() == Some(OWNER)
                    || (legacy && read_string(root, path, "FRAME.Owner").is_none()) =>
            {
                Ok(())
            }
            Ok(_) => Err(format!(
                "A registration not owned by Videotape occupies {path}. Nothing will be overwritten."
            )),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!(
                "The registration ownership could not be checked: {error}"
            )),
        }
    }
    fn notify() {
        unsafe {
            SHChangeNotify(0x08000000, 0, std::ptr::null(), std::ptr::null());
        }
    }

    fn image_handler(extension: &str) -> String {
        format!(r"Software\Classes\.{extension}\shellex\{THUMBNAIL}")
    }

    fn use_image_handler(root: &RegKey, extension: &str) -> Result<(), String> {
        let handler = image_handler(extension);
        if read_string(root, &handler, "").is_some_and(|value| value.eq_ignore_ascii_case(IMAGE_CLSID)) {
            return Ok(());
        }
        // Save the raw scoped value. A missing user value can inherit a
        // machine-level provider, so restoring it means removing the override.
        let prior = root.open_subkey(&handler).ok().and_then(|key| key.get_raw_value("").ok());
        let (backup, _) = root.create_subkey(format!(r"{IMAGE_STATE}\Previous\{extension}"))
            .map_err(|error| error.to_string())?;
        if let Some(value) = prior {
            backup.set_raw_value("Provider", &value).map_err(|error| error.to_string())?;
        } else if backup.get_raw_value("Provider").is_ok() {
            backup.delete_value("Provider").map_err(|error| error.to_string())?;
        }
        write_string(root, &handler, "", IMAGE_CLSID)
    }

    fn restore_image_handler(root: &RegKey, extension: &str) -> Result<(), String> {
        let handler = image_handler(extension);
        if read_string(root, &handler, "").is_none_or(|value| !value.eq_ignore_ascii_case(IMAGE_CLSID)) {
            return Ok(());
        }
        let key = root.open_subkey_with_flags(&handler, KEY_SET_VALUE).map_err(|error| error.to_string())?;
        let prior = root.open_subkey(format!(r"{IMAGE_STATE}\Previous\{extension}"))
            .ok().and_then(|backup| backup.get_raw_value("Provider").ok());
        if let Some(value) = prior { key.set_raw_value("", &value) } else { key.delete_value("") }
            .map_err(|error| error.to_string())?;
        drop(key);
        remove_empty(root, &handler);
        remove_empty(root, &format!(r"Software\Classes\.{extension}\shellex"));
        remove_empty(root, &format!(r"Software\Classes\.{extension}"));
        Ok(())
    }

    pub fn register_image_thumbnails(executable: &Path, dll: &Path, formats: &[&str]) -> Result<(), String> {
        if !dll.is_file() {
            return Err("The fast image thumbnail provider is missing. Install a build with its Explorer component.".into());
        }
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let class = format!(r"Software\Classes\CLSID\{IMAGE_CLSID}");
        ensure_owned(&root, IMAGE_STATE, false)?;
        ensure_owned(&root, &class, false)?;
        write_string(&root, IMAGE_STATE, "FRAME.Owner", OWNER)?;
        write_string(&root, IMAGE_STATE, "Executable", &text(executable))?;
        write_string(&root, &class, "FRAME.Owner", OWNER)?;
        write_string(&root, &class, "", "Videotape Image Thumbnail Provider")?;
        let server = format!(r"{class}\InprocServer32");
        write_string(&root, &server, "", &text(dll))?;
        write_string(&root, &server, "ThreadingModel", "Apartment")?;
        for extension in formats {
            use_image_handler(&root, extension)?;
        }
        notify();
        Ok(())
    }

    pub fn restore_image_thumbnails(executable: Option<&Path>, formats: &[&str]) -> Result<(), String> {
        let root = RegKey::predef(HKEY_CURRENT_USER);
        if read_string(&root, IMAGE_STATE, "FRAME.Owner").as_deref() != Some(OWNER) {
            return Ok(());
        }
        if let Some(executable) = executable {
            if read_string(&root, IMAGE_STATE, "Executable")
                .is_none_or(|saved| !saved.eq_ignore_ascii_case(&text(executable))) {
                return Ok(());
            }
        }
        for extension in formats {
            restore_image_handler(&root, extension)?;
            let previous = format!(r"{IMAGE_STATE}\Previous\{extension}");
            if root.open_subkey(&previous).is_ok() {
                root.delete_subkey_all(previous).map_err(|error| error.to_string())?;
            }
        }
        if !videotape_image_codecs::EXTENSIONS.iter().any(|extension|
            read_string(&root, &image_handler(extension), "").is_some_and(|value| value.eq_ignore_ascii_case(IMAGE_CLSID))) {
            remove_owned_tree(&root, &format!(r"Software\Classes\CLSID\{IMAGE_CLSID}"));
            root.delete_subkey_all(IMAGE_STATE).map_err(|error| error.to_string())?;
        }
        notify();
        Ok(())
    }

    fn existing_provider(extension: &str) -> Option<String> {
        let association = wide(extension);
        let extra = wide(THUMBNAIL);
        let mut result = [0u16; 1024];
        let mut count = result.len() as u32;
        let status = unsafe {
            AssocQueryStringW(
                0,
                16,
                association.as_ptr(),
                extra.as_ptr(),
                result.as_mut_ptr(),
                &mut count,
            )
        };
        if status >= 0 && count > 1 {
            return Some(String::from_utf16_lossy(
                &result[..(count as usize).saturating_sub(1).min(result.len())],
            ));
        }
        let classes = RegKey::predef(HKEY_CLASSES_ROOT);
        let mut paths = vec![
            format!(r"{extension}\shellex\{THUMBNAIL}"),
            format!(r"SystemFileAssociations\{extension}\shellex\{THUMBNAIL}"),
        ];
        if let Some(progid) = read_string(&classes, extension, "") {
            paths.push(format!(r"{progid}\shellex\{THUMBNAIL}"));
        }
        if let Some(perceived) = read_string(&classes, extension, "PerceivedType") {
            paths.push(format!(
                r"SystemFileAssociations\{perceived}\shellex\{THUMBNAIL}"
            ));
        }
        paths
            .into_iter()
            .find_map(|path| read_string(&classes, &path, ""))
    }

    fn replace_windows_mov(extension: &str, existing: Option<&str>) -> bool {
        extension.eq_ignore_ascii_case("mov")
            && existing.is_some_and(|provider| provider.eq_ignore_ascii_case(WINDOWS_VIDEO_THUMBNAIL))
    }
    fn owned_handler(extension: &str, existing: Option<&str>, available: bool) -> bool {
        available && (existing.is_none_or(|provider| provider.eq_ignore_ascii_case(CLSID))
            || replace_windows_mov(extension, existing))
    }
    /// Save only the value in our registration scope. If the effective stock
    /// handler comes from the other hive, deleting our override restores it.
    fn save_previous_thumbnail(root: &RegKey, state: &str, handler: &str, suffix: &str) -> Result<(), String> {
        let backup = format!(r"{state}\{PREVIOUS_THUMBNAILS}\{suffix}");
        let previous = root.open_subkey(handler).ok().and_then(|key| key.get_value::<String, _>("").ok());
        // A foreign same-scope provider must never be overwritten through a
        // different effective association (for example a per-user override).
        if previous.as_deref().is_some_and(|value| !value.eq_ignore_ascii_case(WINDOWS_VIDEO_THUMBNAIL) && !value.eq_ignore_ascii_case(CLSID)) {
            return Err("The MOV thumbnail registration changed; its provider was preserved.".into());
        }
        if root.open_subkey(&backup).ok().and_then(|key| key.get_value::<u32, _>("HadProvider").ok()).is_some_and(|value| value <= 1)
            || previous.as_deref().is_some_and(|value| value.eq_ignore_ascii_case(CLSID)) { return Ok(()); }
        let (key, _) = root.create_subkey(&backup).map_err(|error| error.to_string())?;
        let had_previous = u32::from(previous.is_some());
        if let Some(previous) = previous { key.set_value("Provider", &previous).map_err(|error| error.to_string())?; }
        key.set_value("HadProvider", &had_previous).map_err(|error| error.to_string())
    }
    fn restore_previous_thumbnail(root: &RegKey, state: &str, handler: &str, suffix: &str) -> Result<(), String> {
        if read_string(root, handler, "").is_none_or(|value| !value.eq_ignore_ascii_case(CLSID)) { return Ok(()); }
        let backup = format!(r"{state}\{PREVIOUS_THUMBNAILS}\{suffix}");
        if let Ok(key) = root.open_subkey(backup) {
            if key.get_value::<u32, _>("HadProvider").ok() == Some(1) {
                if let Ok(previous) = key.get_value::<String, _>("Provider") {
                    if previous.eq_ignore_ascii_case(WINDOWS_VIDEO_THUMBNAIL) {
                        return write_string(root, handler, "", &previous);
                    }
                }
            }
        }
        remove_value_if(root, handler, "", CLSID); Ok(())
    }
    fn claim_thumbnail_handler(root: &RegKey, state: &str, extension: &str, handler: &str, effective: Option<&str>, available: bool) -> Result<bool, String> {
        let scoped = read_string(root, handler, "");
        if !owned_handler(extension, effective, available) || !owned_handler(extension, scoped.as_deref(), available) { return Ok(false); }
        // The effective association may be inherited from the other hive;
        // backup always describes the exact scoped value we will overwrite.
        if extension.eq_ignore_ascii_case("mov") {
            save_previous_thumbnail(root, state, handler, ".mov")?;
        }
        write_string(root, handler, "", CLSID)?; Ok(true)
    }

    fn machine_provider() -> Option<PathBuf> {
        let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
        let class = format!(r"Software\Classes\CLSID\{CLSID}");
        if read_string(&machine, &class, "FRAME.Owner").as_deref() != Some(OWNER)
            || read_string(&machine, &class, "FRAME.Scope").as_deref() != Some("machine")
        {
            return None;
        }
        read_string(&machine, &format!(r"{class}\InprocServer32"), "")
            .map(PathBuf::from)
            .filter(|path| path.is_file())
    }

    pub fn register(executable: &Path, dll: &Path) -> Result<ShellIntegrationStatus, String> {
        register_scope(executable, dll, false,None)
    }
    pub fn register_machine(
        executable: &Path,
        dll: &Path,
    ) -> Result<ShellIntegrationStatus, String> {
        register_scope(executable, dll, true,None)
    }
    pub fn register_machine_selected(executable:&Path,dll:&Path,selected:&[String])->Result<ShellIntegrationStatus,String>{register_scope(executable,dll,true,Some(selected))}
    fn register_scope(
        executable: &Path,
        dll: &Path,
        machine: bool,
        selected:Option<&[String]>,
    ) -> Result<ShellIntegrationStatus, String> {
        if !executable.is_file() {
            return Err("The Videotape executable could not be found.".into());
        }
        let user = RegKey::predef(if machine {
            HKEY_LOCAL_MACHINE
        } else {
            HKEY_CURRENT_USER
        });
        let legacy = read_string(&user, STATE, "Owner").as_deref() == Some(OWNER);
        let retained=read_string(&user,STATE,"FileTypeSelection").and_then(|csv|super::selected_extensions(&csv).ok());
        let selected=selected.map(|v|v.to_vec()).or(retained).unwrap_or_else(||super::extensions().map(str::to_owned).collect());
        let application_name = executable
            .file_name()
            .ok_or("The application executable has no filename.")?
            .to_string_lossy();
        for path in [
            STATE.to_string(),
            CAPABILITIES.to_string(),
            format!(r"Software\Classes\Applications\{application_name}"),
            format!(r"Software\Classes\CLSID\{CLSID}"),
        ] {
            ensure_owned(
                &user,
                &path,
                legacy && (path == STATE || path == CAPABILITIES),
            )?;
        }
        for extension in super::extensions() {
            ensure_owned(
                &user,
                &format!(r"Software\Classes\{}", class_name(extension, machine)),
                false,
            )?;
        }
        if read_string(&user, r"Software\RegisteredApplications", "FRAME")
            .is_some_and(|value| value != CAPABILITIES)
        {
            return Err("Another application's Videotape registration will be preserved.".into());
        }
        let installed_machine = if machine { None } else { machine_provider() };
        let dll = installed_machine.as_deref().unwrap_or(dll);
        let executable_text = text(executable);
        let dll_text = text(dll);
        let dll_available = dll.is_file();
        if machine && !dll_available {
            return Err("The packaged Explorer provider is missing.".into());
        }
        let previous_provider = if machine {
            read_string(
                &user,
                &format!(r"Software\Classes\CLSID\{CLSID}\InprocServer32"),
                "",
            )
            .map(PathBuf::from)
        } else {
            None
        };
        let engine = if machine {
            executable
                .parent()
                .map(|parent| parent.join("tools/ffmpeg.exe"))
                .filter(|path| path.is_file())
        } else {
            ffmpeg()
        };
        if machine && engine.is_none() {
            return Err("The packaged FFmpeg runtime is missing.".into());
        }
        // Resolve existing associations before adding any FRAME class or extension entries.
        let providers: Vec<_> = super::extensions()
            .map(|extension| existing_provider(&format!(".{extension}")))
            .collect();
        write_string(&user, STATE, "Executable", &executable_text)?;
        write_string(&user, STATE, "Owner", OWNER)?;
        write_string(&user, STATE, "FRAME.Owner", OWNER)?;
        write_string(&user, CAPABILITIES, "FRAME.Owner", OWNER)?;
        write_string(&user, STATE, "ProviderPath", &dll_text)?;
        if let Some(engine) = &engine {
            write_string(&user, STATE, "FfmpegPath", &text(engine))?;
        }
        write_string(&user, CAPABILITIES, "ApplicationName", "Videotape")?;
        write_string(
            &user,
            CAPABILITIES,
            "ApplicationDescription",
            "Local image viewing and video review with frame stepping, markers, annotations and comparison.",
        )?;
        write_string(
            &user,
            CAPABILITIES,
            "ApplicationIcon",
            &format!("\"{executable_text}\",0"),
        )?;
        write_string(
            &user,
            r"Software\RegisteredApplications",
            "FRAME",
            CAPABILITIES,
        )?;
        let application_name = executable
            .file_name()
            .ok_or("The Videotape executable name is unavailable.")?
            .to_string_lossy();
        let application = format!(r"Software\Classes\Applications\{application_name}");
        write_string(&user, &application, "FriendlyAppName", "Videotape")?;
        write_string(&user, &application, "FRAME.Owner", OWNER)?;
        write_string(
            &user,
            &format!(r"{application}\shell\open\command"),
            "",
            &format!("\"{executable_text}\" \"%1\""),
        )?;
        if installed_machine.is_some() {
            // Keep the independently installed Program Files component usable
            // after the player is moved or uninstalled. Only our own user class
            // may be removed; the machine component is managed separately.
            remove_owned_tree(&user, &format!(r"Software\Classes\CLSID\{CLSID}"));
        } else if dll_available {
            let class = format!(r"Software\Classes\CLSID\{CLSID}");
            write_string(&user, &class, "", "Videotape Video Thumbnail Provider")?;
            write_string(&user, &class, "FRAME.Owner", OWNER)?;
            if machine {
                write_string(&user, &class, "FRAME.Scope", "machine")?;
            }
            write_string(&user, &format!(r"{class}\InprocServer32"), "", &dll_text)?;
            write_string(
                &user,
                &format!(r"{class}\InprocServer32"),
                "ThreadingModel",
                "Apartment",
            )?;
            // Do not set DisableProcessIsolation: Windows hosts this stream provider separately.
        }
        let mut thumbnail_handlers = Vec::new();
        let mut preserved_handlers = Vec::new();
        for (extension, provider) in super::extensions().zip(providers.iter()) {
            let is_image = crate::image_files::extensions().any(|image| image == extension);
            let media = if is_image { "image" } else { "video" };
            let suffix = format!(".{extension}");
            let progid = class_name(extension, machine);
            let class = format!(r"Software\Classes\{progid}");
            write_string(
                &user,
                &class,
                "",
                &format!("Videotape {} {media}", extension.to_uppercase()),
            )?;
            write_string(&user, &class, "FRAME.Owner", OWNER)?;
            write_string(
                &user,
                &format!(r"{class}\DefaultIcon"),
                "",
                &format!("\"{executable_text}\",0"),
            )?;
            write_string(
                &user,
                &format!(r"{class}\shell\open\command"),
                "",
                &format!("\"{executable_text}\" \"%1\""),
            )?;
            sync_file_type_choice(&user,CAPABILITIES,&application,&suffix,&progid,selected.iter().any(|value|value==extension))?;
            let handler = format!(r"Software\Classes\{suffix}\shellex\{THUMBNAIL}");
            if !is_image && claim_thumbnail_handler(&user, STATE, extension, &handler, provider.as_deref(), dll_available)? {
                write_string(&user, &format!(r"{class}\shellex\{THUMBNAIL}"), "", CLSID)?;
                thumbnail_handlers.push(suffix);
            } else if let Some(provider) = provider {
                // Preserve the current provider even if the user later chooses Videotape as default.
                write_string(
                    &user,
                    &format!(r"{class}\shellex\{THUMBNAIL}"),
                    "",
                    provider,
                )?;
                preserved_handlers.push(suffix);
            }
        }
        let (state, _) = user
            .create_subkey(STATE)
            .map_err(|error| error.to_string())?;
        state
            .set_value("ThumbnailExtensions", &thumbnail_handlers)
            .map_err(|error| error.to_string())?;
        state
            .set_value("PreservedExtensions", &preserved_handlers)
            .map_err(|error| error.to_string())?;
        state.set_value("FileTypeSelection",&selected.join(",")).map_err(|e|e.to_string())?;
        notify();
        // Only a previously owned, path-matched class can supply this filename.
        // Versioned DLLs permit updating while an old isolated host still uses it.
        if let Some(previous) =
            previous_provider.filter(|path| previous_provider_is_owned(path, dll))
        {
            if std::fs::remove_file(&previous).is_err() && previous.is_file() {
                unsafe {
                    MoveFileExW(wide(&text(&previous)).as_ptr(), std::ptr::null(), 4);
                }
            }
        }
        Ok(ShellIntegrationStatus {
            registered: true,
            thumbnail_provider_installed: dll_available,
            ffmpeg_available: engine.is_some(),
            file_types: selected
                .iter()
                .map(|extension| format!(".{extension}"))
                .collect(),
            thumbnail_handlers,
            preserved_handlers,
        })
    }

    fn sync_file_type_choice(root:&RegKey,capabilities:&str,application:&str,suffix:&str,progid:&str,selected:bool)->Result<(),String>{
            if selected {
            write_string(
                root,
                &format!(r"{capabilities}\FileAssociations"),
                &suffix,
                &progid,
            )?;
            write_string(
                root,
                &format!(r"{application}\SupportedTypes"),
                &suffix,
                "",
            )?;
            let (open_with, _) = root
                .create_subkey(format!(r"Software\Classes\{suffix}\OpenWithProgids"))
                .map_err(|error| error.to_string())?;
            open_with
                .set_raw_value(
                    &progid,
                    &RegValue {
                        bytes: Vec::new().into(),
                        vtype: REG_NONE,
                    },
                )
                .map_err(|error| error.to_string())?;
            } else {
                remove_value_if(root,&format!(r"{capabilities}\FileAssociations"),&suffix,&progid);
                remove_value_if(root,&format!(r"{application}\SupportedTypes"),&suffix,"");
                let key=format!(r"Software\Classes\{suffix}\OpenWithProgids");
                if let Ok(key)=root.open_subkey_with_flags(&key,KEY_READ|KEY_WRITE){
                    if key.get_raw_value(&progid).is_ok_and(|v|v.vtype==REG_NONE&&v.bytes.is_empty()){let _=key.delete_value(&progid);}
                }
            }
        Ok(())
    }

    fn remove_value_if(root: &RegKey, path: &str, name: &str, expected: &str) {
        if root.open_subkey(path).and_then(|key|key.get_value::<String,_>(name)).ok().is_some_and(|value| value.eq_ignore_ascii_case(expected)) {
            if let Ok(key) = root.open_subkey_with_flags(path, KEY_READ | KEY_WRITE) {
                let _ = key.delete_value(name);
            }
        }
    }
    fn remove_empty(root: &RegKey, path: &str) {
        if let Ok(key) = root.open_subkey(path) {
            if key.enum_keys().next().is_none() && key.enum_values().next().is_none() {
                let _ = root.delete_subkey(path);
            }
        }
    }
    fn remove_owned_tree(root: &RegKey, path: &str) {
        if read_string(root, path, "FRAME.Owner").as_deref() == Some(OWNER) {
            let _ = root.delete_subkey_all(path);
        }
    }

    pub fn unregister(executable: &Path) -> Result<(), String> {
        unregister_scope(executable, false)
    }
    pub fn unregister_machine(executable: &Path) -> Result<(), String> {
        unregister_scope(executable, true)
    }
    fn unregister_scope(executable: &Path, machine: bool) -> Result<(), String> {
        let user = RegKey::predef(if machine {
            HKEY_LOCAL_MACHINE
        } else {
            HKEY_CURRENT_USER
        });
        let registered = read_string(&user, STATE, "Executable");
        if registered.is_none_or(|path| !path.eq_ignore_ascii_case(&text(executable))) {
            return Ok(());
        }
        if read_string(&user, STATE, "Owner").as_deref() != Some(OWNER)
            && read_string(&user, STATE, "FRAME.Owner").as_deref() != Some(OWNER)
        {
            return Err(
                "The Windows registration is no longer owned by Videotape; it was preserved.".into(),
            );
        }
        for extension in super::extensions() {
            let suffix = format!(".{extension}");
            let progid = class_name(extension, machine);
            let handler = format!(r"Software\Classes\{suffix}\shellex\{THUMBNAIL}");
            if !crate::image_files::extensions().any(|image| image == extension) {
                restore_previous_thumbnail(&user, STATE, &handler, &suffix)?;
                remove_empty(&user, &handler);
                remove_empty(&user, &format!(r"Software\Classes\{suffix}\shellex"));
            }
            let open_with = format!(r"Software\Classes\{suffix}\OpenWithProgids");
            if read_string(&user,&format!(r"Software\Classes\{progid}"),"FRAME.Owner").as_deref()==Some(OWNER) {
                if let Ok(key) = user.open_subkey_with_flags(&open_with, KEY_READ | KEY_WRITE) {
                    if key.get_raw_value(&progid).is_ok_and(|v|v.vtype==REG_NONE&&v.bytes.is_empty()){let _=key.delete_value(&progid);}
                }
            }
            remove_empty(&user, &open_with);
            remove_empty(&user, &format!(r"Software\Classes\{suffix}"));
            remove_owned_tree(&user, &format!(r"Software\Classes\{progid}"));
        }
        if let Some(name) = executable.file_name() {
            remove_owned_tree(
                &user,
                &format!(r"Software\Classes\Applications\{}", name.to_string_lossy()),
            );
        }
        let class = format!(r"Software\Classes\CLSID\{CLSID}");
        if read_string(&user, &format!(r"{class}\InprocServer32"), "")
            == read_string(&user, STATE, "ProviderPath")
        {
            remove_owned_tree(&user, &class);
        }
        remove_value_if(
            &user,
            r"Software\RegisteredApplications",
            "FRAME",
            CAPABILITIES,
        );
        if read_string(&user, CAPABILITIES, "FRAME.Owner").is_none_or(|value| value == OWNER) {
            let _ = user.delete_subkey_all(CAPABILITIES);
        }
        let _ = user.delete_subkey_all(STATE);
        remove_empty(&user, r"Software\FRAME");
        notify();
        Ok(())
    }

    pub fn status() -> Result<ShellIntegrationStatus, String> {
        let user = RegKey::predef(
            if read_string(&RegKey::predef(HKEY_CURRENT_USER), STATE, "Executable").is_some() {
                HKEY_CURRENT_USER
            } else {
                HKEY_LOCAL_MACHINE
            },
        );
        let state = user.open_subkey(STATE).ok();
        let read_list = |name| {
            state
                .as_ref()
                .and_then(|key| key.get_value::<Vec<String>, _>(name).ok())
                .unwrap_or_default()
        };
        Ok(ShellIntegrationStatus {
            registered: read_string(&user, r"Software\RegisteredApplications", "FRAME").as_deref()
                == Some(CAPABILITIES),
            thumbnail_provider_installed: machine_provider().is_some()
                || read_string(
                    &user,
                    &format!(r"Software\Classes\CLSID\{CLSID}\InprocServer32"),
                    "",
                )
                .is_some_and(|path| Path::new(&path).is_file()),
            ffmpeg_available: read_string(&user, STATE, "FfmpegPath")
                .is_some_and(|path| Path::new(&path).is_file())
                || ffmpeg().is_some(),
            file_types: if state.is_some() { read_string(&user,STATE,"FileTypeSelection").and_then(|csv|super::selected_extensions(&csv).ok()).unwrap_or_else(||super::extensions().map(str::to_owned).collect()).iter().map(|e|format!(".{e}")).collect() } else {Vec::new()},
            thumbnail_handlers: read_list("ThumbnailExtensions"),
            preserved_handlers: read_list("PreservedExtensions"),
        })
    }

    pub fn open_settings() -> Result<(), String> {
        let operation = wide("open");
        let machine = read_string(
            &RegKey::predef(HKEY_LOCAL_MACHINE),
            CAPABILITIES,
            "FRAME.Owner",
        )
        .as_deref()
            == Some(OWNER);
        let uri = wide(if machine {
            "ms-settings:defaultapps?registeredAppMachine=FRAME"
        } else {
            "ms-settings:defaultapps?registeredAppUser=FRAME"
        });
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                uri.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result <= 32 {
            Err("Windows Default Apps settings could not be opened.".into())
        } else {
            Ok(())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn selected_formats_change_only_our_choices_and_preserve_thumbnails_and_foreign_entries(){
            assert_eq!(super::super::selected_extensions("mov,MP4,mov").unwrap(),vec!["mp4","mov"]);
            assert_eq!(super::super::selected_extensions("PNG,jpeg,MOV,PNG").unwrap(),vec!["mov","png","jpeg"]);
            assert!(super::super::selected_extensions("mp4,exe").is_err());
            assert!(super::super::selected_extensions("").unwrap().is_empty());
            let user=RegKey::predef(HKEY_CURRENT_USER);let path=format!(r"Software\Videotape-Selection-Test-{}",crate::unique_id());
            struct Cleanup<'a>(&'a RegKey,String);impl Drop for Cleanup<'_>{fn drop(&mut self){let _=self.0.delete_subkey_all(&self.1);}}
            let _cleanup=Cleanup(&user,path.clone());let(root,_)=user.create_subkey(path).unwrap();
            let open=r"Software\Classes\.mp4\OpenWithProgids";
            write_string(&root,open,"another-app","foreign").unwrap();
            write_string(&root,r"Software\Classes\.mp4\shellex\thumbnail","","another-thumbnail").unwrap();
            sync_file_type_choice(&root,"capabilities","application",".mp4","FRAME.Video.mp4",true).unwrap();
            assert_eq!(read_string(&root,r"capabilities\FileAssociations",".mp4").as_deref(),Some("FRAME.Video.mp4"));
            sync_file_type_choice(&root,"capabilities","application",".mp4","FRAME.Video.mp4",false).unwrap();
            assert!(read_string(&root,r"capabilities\FileAssociations",".mp4").is_none());
            assert!(root.open_subkey(r"application\SupportedTypes").unwrap().get_raw_value(".mp4").is_err());
            assert!(root.open_subkey(open).unwrap().get_raw_value("FRAME.Video.mp4").is_err());
            assert_eq!(read_string(&root,open,"another-app").as_deref(),Some("foreign"));
            assert_eq!(read_string(&root,r"Software\Classes\.mp4\shellex\thumbnail","").as_deref(),Some("another-thumbnail"));
        }
        #[test]
        fn preserves_existing_providers_and_requires_the_built_dll() {
            assert!(!owned_handler("mov", Some("{ANOTHER-PROVIDER}"), true));
            assert!(!owned_handler("mov", None, false));
            assert!(owned_handler("mov", None, true));
            assert!(owned_handler("mov", Some(CLSID), true));
            assert!(owned_handler("mov", Some(WINDOWS_VIDEO_THUMBNAIL), true));
            assert!(!owned_handler("mp4", Some(WINDOWS_VIDEO_THUMBNAIL), true));
            assert!(!owned_handler("mov", Some(WINDOWS_VIDEO_THUMBNAIL), false));
        }
        #[test]
        fn mov_stock_provider_backup_is_stable_and_restore_preserves_later_changes() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let path = format!(r"Software\FRAME-Thumbnail-Policy-Test-{}", crate::unique_id());
            struct Cleanup<'a>(&'a RegKey, String);
            impl Drop for Cleanup<'_> { fn drop(&mut self) { let _ = self.0.delete_subkey_all(&self.1); } }
            let _cleanup = Cleanup(&user, path.clone());
            let (root, _) = user.create_subkey(&path).unwrap();
            let handler = r"classes\.mov\thumbnail";
            let previous = WINDOWS_VIDEO_THUMBNAIL.to_ascii_lowercase();
            write_string(&root, handler, "", &previous).unwrap();
            save_previous_thumbnail(&root, "state", handler, ".mov").unwrap();
            write_string(&root, handler, "", CLSID).unwrap();
            save_previous_thumbnail(&root, "state", handler, ".mov").unwrap();
            restore_previous_thumbnail(&root, "state", handler, ".mov").unwrap();
            assert_eq!(read_string(&root, handler, ""), Some(previous));
            write_string(&root, handler, "", "another-provider").unwrap();
            assert!(save_previous_thumbnail(&root, "state", handler, ".mov").is_err());
            restore_previous_thumbnail(&root, "state", handler, ".mov").unwrap();
            assert_eq!(read_string(&root, handler, "").as_deref(), Some("another-provider"));
            let inherited = r"inherited\.mov\thumbnail";
            save_previous_thumbnail(&root, "inherited-state", inherited, ".mov").unwrap();
            write_string(&root, inherited, "", CLSID).unwrap();
            restore_previous_thumbnail(&root, "inherited-state", inherited, ".mov").unwrap();
            assert_eq!(read_string(&root, inherited, ""), None);
            assert!(save_previous_thumbnail(&root, "foreign-state", handler, ".mov").is_err());
            assert_eq!(read_string(&root, handler, "").as_deref(), Some("another-provider"));
        }
        #[test]
        fn mixed_scope_mov_claim_backs_up_scoped_stock_even_when_effective_handler_is_ours() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let path = format!(r"Software\FRAME-Thumbnail-Mixed-Scope-Test-{}", crate::unique_id());
            struct Cleanup<'a>(&'a RegKey, String);
            impl Drop for Cleanup<'_> { fn drop(&mut self) { let _ = self.0.delete_subkey_all(&self.1); } }
            let _cleanup = Cleanup(&user, path.clone());
            let (root, _) = user.create_subkey(path).unwrap();
            let handler = r"classes\.mov\thumbnail";
            write_string(&root, handler, "", WINDOWS_VIDEO_THUMBNAIL).unwrap();
            assert!(claim_thumbnail_handler(&root, "state", "mov", handler, Some(CLSID), true).unwrap());
            assert_eq!(read_string(&root, handler, "").as_deref(), Some(CLSID));
            restore_previous_thumbnail(&root, "state", handler, ".mov").unwrap();
            assert_eq!(read_string(&root, handler, "").as_deref(), Some(WINDOWS_VIDEO_THUMBNAIL));
            write_string(&root, handler, "", "another-provider").unwrap();
            assert!(!claim_thumbnail_handler(&root, "state", "mov", handler, Some(CLSID), true).unwrap());
            assert_eq!(read_string(&root, handler, "").as_deref(), Some("another-provider"));
        }
        #[test]
        fn cleanup_removes_only_matching_values_from_a_private_key() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let path = format!(r"Software\FRAME-Test-{}", std::process::id());
            write_string(&user, &path, "Foreign", "another app").unwrap();
            write_string(&user, &path, "Owned", CLSID).unwrap();
            remove_value_if(&user, &path, "Foreign", CLSID);
            remove_value_if(&user, &path, "Owned", CLSID);
            assert_eq!(
                read_string(&user, &path, "Foreign").as_deref(),
                Some("another app")
            );
            assert_eq!(read_string(&user, &path, "Owned"), None);
            user.delete_subkey_all(&path).unwrap();
        }
        #[test]
        fn foreign_owned_keys_are_preserved_even_during_legacy_migration() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let path = format!(r"Software\FRAME-Ownership-Test-{}", std::process::id());
            assert!(ensure_owned(&user, &path, false).is_ok());
            write_string(&user, &path, "FRAME.Owner", "another-app").unwrap();
            assert!(ensure_owned(&user, &path, false).is_err());
            assert!(ensure_owned(&user, &path, true).is_err());
            assert_eq!(
                read_string(&user, &path, "FRAME.Owner").as_deref(),
                Some("another-app")
            );
            write_string(&user, &path, "FRAME.Owner", OWNER).unwrap();
            assert!(ensure_owned(&user, &path, false).is_ok());
            user.delete_subkey_all(path).unwrap();
        }
        #[test]
        fn provider_manifest_rejects_traversal_bad_hash_and_unknown_names() {
            use sha2::{Digest, Sha256};
            let root =
                std::env::temp_dir().join(format!("FRAME-Provider-Test-{}", crate::unique_id()));
            let folder = root.join("Explorer");
            std::fs::create_dir_all(&folder).unwrap();
            let digest = format!("{:x}", Sha256::digest(b"provider-test"));
            let file = format!("frame_thumbnail_provider-{}.dll", &digest[..16]);
            std::fs::write(folder.join(&file), b"provider-test").unwrap();
            let write = |name: &str, hash: &str| {
                std::fs::write(
                    folder.join("provider.json"),
                    serde_json::to_vec(&serde_json::json!({"file":name,"sha256":hash})).unwrap(),
                )
                .unwrap()
            };
            write(&file, &digest);
            assert_eq!(resolve_provider(&root).unwrap(), folder.join(&file));
            for name in [
                "../foreign.dll",
                "frame_thumbnail_provider.dll",
                "other.dll",
            ] {
                write(name, &digest);
                assert!(resolve_provider(&root).is_err());
            }
            write(&file, "0");
            assert!(resolve_provider(&root).is_err());
            write(&file, &digest);
            std::fs::write(folder.join(&file), b"changed").unwrap();
            assert!(resolve_provider(&root).is_err());
            std::fs::remove_dir_all(root).unwrap();
        }
        #[test]
        fn previous_provider_cleanup_is_scoped_to_an_old_owned_filename_in_same_folder() {
            let root = Path::new(r"C:\FRAME-Test\Explorer");
            let current = root.join("frame_thumbnail_provider-1234567890abcdef.dll");
            assert!(previous_provider_is_owned(
                &root.join("frame_thumbnail_provider.dll"),
                &current
            ));
            assert!(previous_provider_is_owned(
                &root.join("frame_thumbnail_provider-abcdef0123456789.dll"),
                &current
            ));
            assert!(!previous_provider_is_owned(&current, &current));
            assert!(!previous_provider_is_owned(
                &root.join("another-provider.dll"),
                &current
            ));
            assert!(!previous_provider_is_owned(
                Path::new(r"C:\Another-App\frame_thumbnail_provider.dll"),
                &current
            ));
            assert!(!previous_provider_is_owned(
                &root.join("frame_thumbnail_provider-INVALID.dll"),
                &current
            ));
        }
        #[test]
        fn installed_class_cleanup_keeps_the_portable_class_and_command() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let root = format!(r"Software\FRAME-Scope-Test-{}", crate::unique_id());
            let portable = format!(r"{root}\{}", class_name("mp4", false));
            let installed = format!(r"{root}\{}", class_name("mp4", true));
            assert_ne!(portable, installed);
            for (path, command) in [(&portable, "portable.exe"), (&installed, "installed.exe")] {
                write_string(&user, path, "FRAME.Owner", OWNER).unwrap();
                write_string(&user, &format!(r"{path}\shell\open\command"), "", command).unwrap();
            }
            remove_owned_tree(&user, &installed);
            assert_eq!(read_string(&user, &format!(r"{portable}\shell\open\command"), "").as_deref(), Some("portable.exe"));
            assert!(user.open_subkey(&installed).is_err());
            user.delete_subkey_all(root).unwrap();
        }
    }
}
