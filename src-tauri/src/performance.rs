//! Controlled cache budgets, separate from decoder/driver/process working memory.
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, State};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    pub mode: String,
    pub cache_mi_b: usize,
    pub ahead_seconds: usize,
    pub decoder_threads: usize,
    pub show_buffered: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        serde_json::from_str::<serde_json::Value>(include_str!(
            "../../src/shared/performanceDefaults.json"
        ))
        .and_then(|v| serde_json::from_value(v["preferences"].clone()))
        .unwrap()
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Allocation {
    pub packet_mi_b: usize,
    pub reverse_mi_b: usize,
    pub sequence_mi_b: usize,
    pub thumbnail_mi_b: usize,
}
impl Preferences {
    pub fn allocation(&self) -> Allocation {
        // Fixed reservations let four slots load independently without oversubscribing.
        // A slot uses video OR sequence resources; the sum is still below the budget.
        Allocation {
            packet_mi_b: self.cache_mi_b / 16,
            reverse_mi_b: self.cache_mi_b / 8,
            sequence_mi_b: self.cache_mi_b / 64,
            thumbnail_mi_b: self.cache_mi_b / 128,
        }
    }
    fn valid(&self) -> bool {
        ["auto", "manual"].contains(&self.mode.as_str())
            && (512..=16384).contains(&self.cache_mi_b)
            && self.ahead_seconds <= 30
            && self.decoder_threads <= 64
    }
}
#[derive(Clone, Serialize)]
pub struct Snapshot {
    pub preferences: Preferences,
    pub allocation: Allocation,
    pub revision: u64,
}
pub struct Store {
    path: PathBuf,
    current: Mutex<(Preferences, u64)>,
}
impl Store {
    pub fn new(path: PathBuf) -> Self {
        let prefs = fs::metadata(&path)
            .ok()
            .filter(|m| m.len() < 4096)
            .and_then(|_| fs::read(&path).ok())
            .and_then(|bytes| serde_json::from_slice::<Preferences>(&bytes).ok())
            .filter(Preferences::valid)
            .unwrap_or_default();
        Self {
            path,
            current: Mutex::new((prefs, 0)),
        }
    }
    pub fn get(&self) -> Result<Snapshot, String> {
        let current = self
            .current
            .lock()
            .map_err(|_| "Could not read performance settings.")?;
        Ok(Snapshot {
            preferences: current.0.clone(),
            allocation: current.0.allocation(),
            revision: current.1,
        })
    }
    pub fn patch(&self, patch: serde_json::Value) -> Result<Snapshot, String> {
        let mut current = self
            .current
            .lock()
            .map_err(|_| "Could not save performance settings.")?;
        let fields = patch.as_object().ok_or("Invalid performance settings.")?;
        let mut value = serde_json::to_value(&current.0).map_err(|e| e.to_string())?;
        for (key, field) in fields {
            value[key] = field.clone();
        }
        let next: Preferences =
            serde_json::from_value(value).map_err(|_| "Invalid performance settings.")?;
        if !next.valid() {
            return Err("Performance settings are outside their allowed bounds.".into());
        }
        if next != current.0 {
            crate::reviews::atomic_write(
                &self.path,
                &serde_json::to_vec(&next).map_err(|e| e.to_string())?,
            )?;
            current.0 = next;
            current.1 += 1;
        }
        Ok(Snapshot {
            preferences: current.0.clone(),
            allocation: current.0.allocation(),
            revision: current.1,
        })
    }
}
#[tauri::command]
pub fn get_performance_preferences(
    state: State<'_, std::sync::Arc<crate::media::AppState>>,
) -> Result<Snapshot, String> {
    state.performance.get()
}
#[tauri::command]
pub fn patch_performance_preferences(
    app: AppHandle,
    state: State<'_, std::sync::Arc<crate::media::AppState>>,
    patch: serde_json::Value,
) -> Result<Snapshot, String> {
    let next = state.performance.patch(patch)?;
    let _ = app.emit("performance-preferences-changed", &next);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn budgets_are_shared_bounded_and_persisted() {
        let path =
            std::env::temp_dir().join(format!("videotape-performance-{}.json", crate::unique_id()));
        let store = Store::new(path.clone());
        for budget in [512, 1024, 4096, 16384] {
            let s = store.patch(serde_json::json!({"cacheMiB":budget})).unwrap();
            let a = s.allocation;
            assert!(
                4 * (a.packet_mi_b + a.reverse_mi_b + a.sequence_mi_b) + a.thumbnail_mi_b <= budget
            );
        }
        store
            .patch(serde_json::json!({"mode":"manual","aheadSeconds":12,"decoderThreads":8}))
            .unwrap();
        store
            .patch(serde_json::json!({"showBuffered":false}))
            .unwrap();
        assert_eq!(
            Store::new(path.clone()).get().unwrap().preferences,
            store.get().unwrap().preferences
        );
        for patch in [
            serde_json::json!({"cacheMiB":511}),
            serde_json::json!({"decoderThreads":65}),
            serde_json::json!({"unknown":true}),
        ] {
            assert!(store.patch(patch).is_err());
        }
        std::fs::remove_file(path).unwrap();
    }
}
