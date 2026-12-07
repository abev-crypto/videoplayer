use crate::reviews::atomic_write;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

#[derive(Serialize, Deserialize)]
struct SavedPosition {
    version: u8,
    time: f64,
}

pub struct PlaybackPositions {
    directory: PathBuf,
    access: Mutex<()>,
}

impl PlaybackPositions {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            access: Mutex::new(()),
        }
    }

    fn path(&self, fingerprint: &str) -> Result<PathBuf, String> {
        if fingerprint.is_empty()
            || fingerprint.len() > 128
            || !fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Err("The media identity is invalid.".into());
        }
        Ok(self.directory.join(format!("{fingerprint}.json")))
    }

    pub fn get(&self, fingerprint: &str, duration: f64) -> Result<f64, String> {
        let _access = self
            .access
            .lock()
            .map_err(|_| "Could not access playback positions.")?;
        let path = self.path(fingerprint)?;
        let value = match fs::read(&path) {
            Ok(bytes) if bytes.len() <= 1024 => {
                serde_json::from_slice::<SavedPosition>(&bytes).ok()
            }
            Ok(_) => None,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        Ok(value
            .filter(|value| value.version == 1 && value.time.is_finite() && value.time >= 0.0)
            .map(|value| {
                if duration > 0.0 {
                    value.time.min(duration)
                } else {
                    value.time
                }
            })
            .unwrap_or(0.0))
    }

    pub fn save(&self, fingerprint: &str, time: f64, duration: f64) -> Result<(), String> {
        if !time.is_finite() || time < 0.0 || (duration > 0.0 && time > duration + 0.01) {
            return Err("The playback position is outside the video.".into());
        }
        let _access = self
            .access
            .lock()
            .map_err(|_| "Could not access playback positions.")?;
        let contents = serde_json::to_vec(&SavedPosition {
            version: 1,
            time: if duration > 0.0 {
                time.min(duration)
            } else {
                time
            },
        })
        .map_err(|error| error.to_string())?;
        atomic_write(&self.path(fingerprint)?, &contents)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;

    #[test]
    fn independent_resume_files_are_validated_and_roundtrip() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let store = PlaybackPositions::new(fixture.path("positions"));
        assert_eq!(store.get("abc123", 10.0).unwrap(), 0.0);
        store.save("abc123", 4.125, 10.0).unwrap();
        assert_eq!(store.get("abc123", 10.0).unwrap(), 4.125);
        assert_eq!(store.get("abc123", 3.0).unwrap(), 3.0);
        for invalid in [f64::NAN, f64::INFINITY, -1.0, 11.0] {
            assert!(store.save("abc123", invalid, 10.0).is_err());
        }
        assert!(store.get("../../review", 10.0).is_err());
        fs::write(fixture.path("positions/abc123.json"), b"broken json").unwrap();
        assert_eq!(store.get("abc123", 10.0).unwrap(), 0.0);
        assert!(!fixture.path("reviews").exists());
    }
}
