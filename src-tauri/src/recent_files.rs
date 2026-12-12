//! Bounded path-only history. No decoder/session identifiers survive an open.
use crate::reviews::atomic_write;
use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};

const LIMIT: usize = 30;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub name: String,
    pub opened_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence: Option<bool>,
}
pub struct RecentFiles { path: PathBuf, files: Mutex<Vec<RecentFile>> }
fn key(path: &str) -> String { path.replace('/', "\\").to_lowercase() }
fn normalized(files: Vec<RecentFile>) -> Vec<RecentFile> {
    let mut seen = std::collections::HashSet::new();
    files.into_iter().map(|mut file| {
        if file.sequence.is_none() && crate::image_sequences::supported(Path::new(&file.path)) {
            file.sequence = Some(true);
        }
        file
    }).filter(|file| !file.path.is_empty() && file.path.len() <= 32768
        && !file.name.is_empty() && seen.insert((key(&file.path), file.sequence))).take(LIMIT).collect()
}
impl RecentFiles {
    pub fn new(path: PathBuf) -> Arc<Self> {
        let files = fs::metadata(&path).ok().filter(|m| m.len() <= 1_100_000)
            .and_then(|_| fs::read(&path).ok()).and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Arc::new(Self { path, files: Mutex::new(normalized(files)) })
    }
    pub fn list(&self) -> Result<Vec<RecentFile>, String> {
        Ok(self.files.lock().map_err(|_| "Could not read recent files.")?.clone())
    }
    pub fn remember(&self, path: &Path, sequence: Option<bool>) -> Result<Vec<RecentFile>, String> {
        let mut files = self.files.lock().map_err(|_| "Could not save recent files.")?;
        let path_text = path.to_string_lossy().into_owned();
        let entry = RecentFile { name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(), path: path_text, sequence,
            opened_at: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64 };
        let next = normalized(std::iter::once(entry).chain(files.iter().cloned()).collect());
        atomic_write(&self.path, &serde_json::to_vec(&next).map_err(|e| e.to_string())?)?;
        *files = next;
        Ok(files.clone())
    }
    pub fn clear(&self) -> Result<(), String> {
        let mut files = self.files.lock().map_err(|_| "Could not clear recent files.")?;
        atomic_write(&self.path, b"[]")?;
        files.clear(); Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recent_paths_are_case_deduplicated_bounded_and_persist_without_sessions() {
        let path = std::env::temp_dir().join(format!("frame-recent-{}.json", crate::unique_id()));
        let history = RecentFiles::new(path.clone());
        for index in 0..35 { history.remember(Path::new(&format!("C:/clips/{index}.mov")), None).unwrap(); }
        assert_eq!(history.list().unwrap().len(), 30);
        history.remember(Path::new("c:/CLIPS/34.mov"), None).unwrap();
        assert_eq!(history.list().unwrap().len(), 30);
        assert_eq!(history.list().unwrap()[0].path, "c:/CLIPS/34.mov");
        assert_eq!(RecentFiles::new(path.clone()).list().unwrap(), history.list().unwrap());
        assert!(!fs::read_to_string(&path).unwrap().contains("mediaId"));
        history.clear().unwrap(); assert!(RecentFiles::new(path.clone()).list().unwrap().is_empty());
        fs::write(&path, b"invalid JSON").unwrap(); assert!(RecentFiles::new(path.clone()).list().unwrap().is_empty());
        let _ = fs::remove_file(path);
    }
}
