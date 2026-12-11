use reqwest::{Client, StatusCode, Url};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tempfile::NamedTempFile;

const LATEST_RELEASE: &str = "https://api.github.com/repos/abev-crypto/videoplayer/releases/latest";
const DOWNLOAD_BASE: &str = "https://github.com/abev-crypto/videoplayer/releases/download/";
const INSTALLER_LIMIT: u64 = 1024 * 1024 * 1024;
const INSTALLER_FILE: &str = "Videotape-update.exe";
const PARTIAL_PREFIX: &str = "Videotape-download-";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    state: String,
    size: u64,
    digest: Option<String>,
}

struct Installer {
    version: Version,
    url: Url,
    size: u64,
    digest: String,
}

#[derive(Default)]
pub struct Updates {
    offered: Mutex<Option<Installer>>,
    downloaded: Mutex<Option<NamedTempFile>>,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateCheck {
    Current { version: String },
    Later,
    Accepted { version: String },
}

fn select_installer(release: Release, current: &Version) -> Option<Installer> {
    if release.draft || release.prerelease {
        return None;
    }
    release
        .assets
        .into_iter()
        .filter_map(|asset| {
            // CI drafts may be published under a build tag. The installer name
            // carries the app version even when the tag is a workflow run ID.
            let version = asset
                .name
                .strip_prefix("Videotape-")?
                .strip_suffix("-x64-setup.exe")?
                .parse::<Version>()
                .ok()?;
            if version <= *current || !version.pre.is_empty() || !version.build.is_empty() {
                return None;
            }
            let mut url = Url::parse(DOWNLOAD_BASE).ok()?;
            url.path_segments_mut()
                .ok()?
                .pop_if_empty()
                .extend([release.tag_name.as_str(), asset.name.as_str()]);
            if url.as_str() != asset.browser_download_url
                || asset.state != "uploaded"
                || !(1..=INSTALLER_LIMIT).contains(&asset.size)
            {
                return None;
            }
            let digest = asset.digest.as_deref()?.strip_prefix("sha256:")?;
            if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return None;
            }
            Some(Installer {
                version,
                url,
                size: asset.size,
                digest: digest.to_ascii_lowercase(),
            })
        })
        .max_by(|a, b| a.version.cmp(&b.version))
}

fn client() -> Result<Client, reqwest::Error> {
    Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(20))
        .user_agent(format!("Videotape/{}", env!("CARGO_PKG_VERSION")))
        .build()
}

async fn latest_installer(current: &Version) -> Result<Option<Installer>, reqwest::Error> {
    let response = client()?
        .get(LATEST_RELEASE)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .timeout(Duration::from_secs(12))
        .send()
        .await?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let release = response.error_for_status()?.json().await?;
    Ok(select_installer(release, current))
}

fn require_player(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" && cfg!(all(windows, target_arch = "x86_64")) {
        Ok(())
    } else {
        Err("Windows x64 updates are available from the main player window.".into())
    }
}

pub fn clean_installer_cache(app: &AppHandle) {
    let Ok(cache) = app.path().app_cache_dir() else {
        return;
    };
    let Ok(entries) = fs::read_dir(cache.join("updates")) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == INSTALLER_FILE || (name.starts_with(PARTIAL_PREFIX) && name.ends_with(".part")) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    window: WebviewWindow,
    updates: State<'_, Updates>,
) -> Result<UpdateCheck, String> {
    require_player(&window)?;
    let current = &app.package_info().version;
    let installer = latest_installer(current)
        .await
        .map_err(|error| format!("Could not check GitHub for updates. {error}"))?;
    let Some(installer) = installer else {
        return Ok(UpdateCheck::Current {
            version: current.to_string(),
        });
    };
    let version = installer.version.to_string();
    let dialog = app
        .dialog()
        .message(format!(
            "Videotape {version} is available. You’re using {current}.\n\nDownload the update and close Videotape to start the Windows installer?"
        ))
        .title("Videotape update")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancelCustom("Update".into(), "Later".into()));
    let accepted = tauri::async_runtime::spawn_blocking(move || dialog.blocking_show())
        .await
        .map_err(|error| error.to_string())?;
    if !accepted {
        return Ok(UpdateCheck::Later);
    }
    *updates.offered.lock().map_err(|error| error.to_string())? = Some(installer);
    Ok(UpdateCheck::Accepted { version })
}

async fn download(installer: Installer, directory: &Path) -> Result<NamedTempFile, String> {
    let error = |reason: &dyn std::fmt::Display| {
        format!("Could not download the Videotape update. {reason}")
    };
    fs::create_dir_all(directory).map_err(|reason| error(&reason))?;
    let mut response = client()
        .map_err(|reason| error(&reason))?
        .get(installer.url)
        .timeout(Duration::from_secs(30 * 60))
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|reason| error(&reason.without_url()))?;
    let mut file = tempfile::Builder::new()
        .prefix(PARTIAL_PREFIX)
        .suffix(".part")
        .tempfile_in(directory)
        .map_err(|reason| error(&reason))?;
    let mut hash = Sha256::new();
    let mut received = 0;
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|reason| error(&reason.without_url()))?
    {
        received += bytes.len() as u64;
        if received > installer.size {
            return Err("The update download exceeded the published installer size.".into());
        }
        file.write_all(&bytes).map_err(|reason| error(&reason))?;
        hash.update(bytes);
    }
    if received != installer.size || format!("{:x}", hash.finalize()) != installer.digest {
        return Err("The update download did not match the published installer checksum.".into());
    }
    file.flush().map_err(|reason| error(&reason))?;
    Ok(file)
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    window: WebviewWindow,
    updates: State<'_, Updates>,
) -> Result<(), String> {
    require_player(&window)?;
    let installer = updates
        .offered
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .ok_or("No update was accepted.")?;
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("updates");
    let downloaded = download(installer, &directory).await?;
    *updates
        .downloaded
        .lock()
        .map_err(|error| error.to_string())? = Some(downloaded);
    Ok(())
}

#[tauri::command]
pub async fn launch_update(
    window: WebviewWindow,
    updates: State<'_, Updates>,
) -> Result<(), String> {
    require_player(&window)?;
    let downloaded = updates
        .downloaded
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .ok_or("No verified update is ready to install.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let installer = downloaded.path().with_file_name(INSTALLER_FILE);
        downloaded
            .persist(&installer)
            .map_err(|error| format!("Could not save the update installer. {}", error.error))?;
        let result = start_installer(&window, &installer);
        if result.is_err() {
            let _ = fs::remove_file(&installer);
        }
        result
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(windows)]
fn start_installer(window: &WebviewWindow, installer: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::HWND,
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };
    let owner = window.hwnd().map_err(|error| error.to_string())?;
    let file: Vec<u16> = installer.as_os_str().encode_wide().chain(Some(0)).collect();
    // The interactive installer waits for the user's Install click while the
    // player finishes its normal shutdown.
    let result = unsafe {
        ShellExecuteW(
            Some(HWND(owner.0)),
            w!("runas"),
            PCWSTR(file.as_ptr()),
            w!("/UPDATE"),
            None,
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize <= 32 {
        return Err("Windows did not start the Videotape installer.".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn start_installer(_: &WebviewWindow, _: &Path) -> Result<(), String> {
    Err("The Videotape installer requires Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD_TAG: &str = "windows-build-48345457326-1";

    fn asset(version: &str) -> Asset {
        let name = format!("Videotape-{version}-x64-setup.exe");
        Asset {
            browser_download_url: format!("{DOWNLOAD_BASE}{BUILD_TAG}/{name}"),
            name,
            state: "uploaded".into(),
            size: 154_477_495,
            digest: Some(format!("sha256:{}", "a".repeat(64))),
        }
    }

    fn release(assets: Vec<Asset>) -> Release {
        Release {
            tag_name: BUILD_TAG.into(),
            draft: false,
            prerelease: false,
            assets,
        }
    }

    #[test]
    fn compares_packaged_versions_numerically_using_the_ci_asset_name() {
        let current = Version::new(1, 9, 0);
        let candidate = release(vec![
            asset("1.9.0"),
            asset("1.10.1"),
            asset("1.8.0"),
            asset("1.11.0-beta.1"),
        ]);
        let installer = select_installer(candidate, &current).unwrap();
        assert_eq!(installer.version, Version::new(1, 10, 1));
        assert!(select_installer(release(vec![asset("1.10.1")]), &installer.version).is_none());
    }

    #[test]
    fn requires_a_published_stable_release_and_uploaded_asset_with_a_digest() {
        let current = Version::new(1, 10, 1);
        let mut candidate = release(vec![asset("1.11.0")]);
        candidate.draft = true;
        assert!(select_installer(candidate, &current).is_none());

        let mut candidate = release(vec![asset("1.11.0")]);
        candidate.prerelease = true;
        assert!(select_installer(candidate, &current).is_none());

        let mut missing_digest = asset("1.11.0");
        missing_digest.digest = None;
        let mut foreign = asset("1.11.0");
        foreign.browser_download_url = "https://example.org/installer.exe".into();
        let mut incomplete = asset("1.11.0");
        incomplete.state = "new".into();
        assert!(
            select_installer(release(vec![missing_digest, foreign, incomplete]), &current)
                .is_none()
        );
    }
}
