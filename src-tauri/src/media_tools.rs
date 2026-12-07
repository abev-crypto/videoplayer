//! Shared app-local tool discovery. Explicit developer overrides retain their
//! existing meaning; installed users never need to change PATH.
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

fn resolve(name: &str, explicit: Option<OsString>, directory: Option<&Path>) -> PathBuf {
    if let Some(value) = explicit.filter(|value| !value.is_empty()) {
        return value.into();
    }
    if let Some(directory) = directory {
        let filename = if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.into()
        };
        let bundled = directory.join("tools").join(filename);
        if bundled.is_file() {
            return bundled;
        }
    }
    // Source checkouts may still use separately installed development tools.
    PathBuf::from(name)
}

pub fn find(name: &str, override_env: &str) -> PathBuf {
    let executable = std::env::current_exe().ok();
    resolve(
        name,
        std::env::var_os(override_env),
        executable.as_deref().and_then(Path::parent),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installed_tools_work_without_path_and_explicit_override_remains_authoritative() {
        let directory = std::env::temp_dir().join(format!("frame-tools-{}", crate::unique_id()));
        std::fs::create_dir_all(directory.join("tools")).unwrap();
        let executable = directory.join("tools").join(if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        });
        std::fs::write(&executable, b"fixture").unwrap();
        assert_eq!(resolve("ffmpeg", None, Some(&directory)), executable);
        let explicit = directory.join("custom encoder.exe");
        assert_eq!(
            resolve(
                "ffmpeg",
                Some(explicit.as_os_str().into()),
                Some(&directory)
            ),
            explicit
        );
        assert_eq!(
            resolve("ffprobe", None, Some(&directory)),
            PathBuf::from("ffprobe")
        );
        std::fs::remove_dir_all(directory).unwrap();
    }
}
