use sha2::{Digest, Sha256};
use std::{
    env,
    ffi::OsString,
    fs,
    io::Read,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    sync::Mutex,
    thread,
    time::{Duration, Instant, UNIX_EPOCH},
};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::HMODULE,
        System::LibraryLoader::{
            GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
            GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        },
        System::{Com::CoTaskMemFree, Environment::ExpandEnvironmentStringsW},
        UI::Shell::{FOLDERID_LocalAppDataLow, SHGetKnownFolderPath, KF_FLAG_DEFAULT},
    },
};
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};

const MAX_OUTPUT: usize = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(12);
static NEXT_CACHE_FILE: AtomicU64 = AtomicU64::new(0);
// One cold decoder per Shell surrogate prevents a folder's requests from
// competing for HDD seeks and spawning many FFmpeg processes. Cache hits bypass it.
static GENERATION: Mutex<()> = Mutex::new(());

pub fn directory() -> std::io::Result<PathBuf> {
    let folder = unsafe { SHGetKnownFolderPath(&FOLDERID_LocalAppDataLow, KF_FLAG_DEFAULT, None) }
        .map_err(std::io::Error::other)?;
    let path = unsafe { folder.to_string() }.map_err(std::io::Error::other);
    unsafe {
        CoTaskMemFree(Some(folder.0.cast()));
    }
    let directory = PathBuf::from(path?).join("FRAME").join("ThumbnailCache");
    fs::create_dir_all(&directory)?;
    Ok(directory)
}

pub fn ffmpeg() -> Option<PathBuf> {
    if let Some(path) = packaged_ffmpeg() {
        return Some(path);
    }
    let configured: Option<String> = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\FRAME\ShellIntegration")
        .ok()
        .and_then(|key| key.get_value("FfmpegPath").ok());
    configured
        .map(PathBuf::from)
        .filter(|path| path.is_file())
        .or_else(|| {
            env::var_os("FRAME_FFMPEG_PATH")
                .map(PathBuf::from)
                .filter(|path| path.is_file())
        })
        .or_else(|| {
            env::var_os("PATH")
                .into_iter()
                .flat_map(|paths| env::split_paths(&paths).collect::<Vec<_>>())
                .map(|path| path.join("ffmpeg.exe"))
                .find(|path| path.is_file())
        })
        .or_else(installed_ffmpeg)
}

/// Resolve relative to this provider module, never the Explorer host executable.
/// The unified package stores one shared tool copy beside the Explorer directory.
fn packaged_ffmpeg() -> Option<PathBuf> {
    let mut module = HMODULE::default();
    unsafe {
        GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            PCWSTR(ffmpeg as *const () as *const u16),
            &mut module,
        )
        .ok()?;
        let mut filename = vec![0u16; 32768];
        let length = GetModuleFileNameW(Some(module), &mut filename) as usize;
        if length == 0 || length >= filename.len() {
            return None;
        }
        let module = PathBuf::from(OsString::from_wide(&filename[..length]));
        let path = module.parent()?.parent()?.join("tools").join("ffmpeg.exe");
        path.is_file().then_some(path)
    }
}

/// Explorer can outlive a decoder installation or update. Read the installed
/// user/system PATH as a fallback, without changing Explorer's environment and
/// without storing one user's executable path in machine-wide configuration.
fn installed_ffmpeg() -> Option<PathBuf> {
    let locations = [
        (HKEY_CURRENT_USER, r"Environment"),
        (
            HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ),
    ];
    locations
        .into_iter()
        .filter_map(|(hive, key)| {
            RegKey::predef(hive)
                .open_subkey(key)
                .ok()?
                .get_value::<OsString, _>("Path")
                .ok()
        })
        .filter_map(|value| {
            let source: Vec<_> = value.encode_wide().chain(Some(0)).collect();
            let needed = unsafe { ExpandEnvironmentStringsW(PCWSTR(source.as_ptr()), None) };
            if needed == 0 || needed > 32768 {
                return None;
            }
            let mut expanded = vec![0; needed as usize];
            let written =
                unsafe { ExpandEnvironmentStringsW(PCWSTR(source.as_ptr()), Some(&mut expanded)) };
            if written == 0 || written > needed {
                return None;
            }
            Some(OsString::from_wide(
                &expanded[..written.saturating_sub(1) as usize],
            ))
        })
        .flat_map(|paths| env::split_paths(&paths).collect::<Vec<_>>())
        .map(|path| path.join("ffmpeg.exe"))
        .find(|path| path.is_file())
}

pub fn thumbnail(source: &Path, content_key: Option<&str>, size: u32) -> Result<Vec<u8>, String> {
    let engine = ffmpeg().ok_or("FFmpeg is not installed or configured.")?;
    let metadata = source.metadata().map_err(|error| error.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|time| time.as_nanos())
        .unwrap_or_default();
    let mut hash = Sha256::new();
    hash.update(b"FRAME-thumbnail-v4");
    hash.update(size.to_le_bytes());
    if let Some(key) = content_key {
        hash.update(key.as_bytes());
    } else {
        hash.update(source.as_os_str().to_string_lossy().as_bytes());
        hash.update(metadata.len().to_le_bytes());
        hash.update(modified.to_le_bytes());
    }
    hash.update(engine.as_os_str().to_string_lossy().as_bytes());
    let directory = directory().map_err(|error| error.to_string())?;
    let destination = directory.join(format!("{:x}.bmp", hash.finalize()));
    if let Ok(bytes) = fs::read(&destination) {
        if bytes.len() <= MAX_OUTPUT && crate::bitmap::parse(&bytes, size).is_ok() {
            return Ok(bytes);
        }
    }
    let _generation = GENERATION.lock().map_err(|_| "Thumbnail generation is unavailable.")?;
    // Another request for this identity may have completed while we waited.
    if let Ok(bytes) = fs::read(&destination) {
        if bytes.len() <= MAX_OUTPUT && crate::bitmap::parse(&bytes, size).is_ok() { return Ok(bytes); }
    }
    // Match the existing stream-excerpt path: one indexed keyframe, rather than
    // reading/decoding thirty full-resolution frames for every folder item.
    let filter = format!("scale={size}:{size}:force_original_aspect_ratio=decrease:reset_sar=1:flags=bilinear,format=bgra");
    let mut child = Command::new(&engine)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-max_alloc",
            "67108864",
            "-threads",
            "2",
            "-skip_frame",
            "nokey",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(source)
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-filter_threads",
            "1",
            "-vf",
            &filter,
            "-frames:v",
            "1",
            "-c:v",
            "bmp",
            "-pix_fmt",
            "bgra",
            "-f",
            "image2pipe",
            "pipe:1",
        ])
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let output = child
        .stdout
        .take()
        .ok_or("Could not capture thumbnail output.")?;
    let errors = child
        .stderr
        .take()
        .ok_or("Could not capture decoder errors.")?;
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        output
            .take(MAX_OUTPUT as u64 + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let diagnostics = thread::spawn(move || {
        let mut bytes = Vec::new();
        errors.take(65536).read_to_end(&mut bytes).map(|_| bytes)
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if start.elapsed() < TIMEOUT => thread::sleep(Duration::from_millis(20)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err("Thumbnail decoding timed out.".to_string());
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(error.to_string());
            }
        }
    };
    let bytes = reader
        .join()
        .map_err(|_| "Could not read thumbnail output.")?
        .map_err(|error| error.to_string())?;
    let diagnostic = diagnostics
        .join()
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    if !status?.success() || bytes.len() > MAX_OUTPUT {
        return Err(format!(
            "Thumbnail decoding failed: {}",
            String::from_utf8_lossy(&diagnostic)
        ));
    }
    crate::bitmap::parse(&bytes, size)?;
    // Publish complete files only. Interrupted decodes cannot leave a partial
    // bitmap which every subsequent Explorer request would have to regenerate.
    let temporary = directory.join(format!(
        "cache-{}-{}.tmp",
        std::process::id(),
        NEXT_CACHE_FILE.fetch_add(1, Ordering::Relaxed)
    ));
    if fs::write(&temporary, &bytes).is_ok() {
        if destination.is_file() {
            let _ = fs::remove_file(&destination);
        }
        let _ = fs::rename(&temporary, &destination);
    }
    let _ = fs::remove_file(temporary);
    trim(&directory);
    Ok(bytes)
}

fn trim(directory: &Path) {
    let mut files: Vec<_> = fs::read_dir(directory)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name();
            let name = name.to_str()?;
            if name.len() != 68
                || !name.ends_with(".bmp")
                || !name[..64].bytes().all(|byte| byte.is_ascii_hexdigit())
            {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            Some((entry.path(), metadata.modified().ok(), metadata.len()))
        })
        .collect();
    files.sort_by_key(|(_, time, _)| *time);
    let mut bytes: u64 = files.iter().map(|(_, _, length)| length).sum();
    let mut count = files.len();
    for (path, _, length) in files {
        if count <= 128 && bytes <= 64 * 1024 * 1024 {
            break;
        }
        if fs::remove_file(path).is_ok() {
            count -= 1;
            bytes = bytes.saturating_sub(length);
        }
    }
}
