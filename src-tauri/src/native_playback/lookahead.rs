//! One decoded still, shared with the compositor's decoder when navigation
//! catches up. A different foreground file never waits for speculative I/O.
use super::images::decode;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::SystemTime,
};

type Texture = (u32, u32, Vec<u8>);
struct Preview {
    path: PathBuf,
    modified: SystemTime,
    size: u64,
    pixels: Arc<Mutex<Option<Texture>>>,
}

static NEXT: Mutex<Option<Preview>> = Mutex::new(None);
static DECODING: Mutex<()> = Mutex::new(());

pub(crate) fn prepare(path: Option<PathBuf>) {
    let Some(path) = path else {
        if let Ok(mut slot) = NEXT.lock() {
            *slot = None;
        }
        return;
    };
    // A new hint never queues behind a slow decode. The normal display
    // path remains available even if a hinted file is corrupt or missing.
    let Ok(_worker) = DECODING.try_lock() else {
        return;
    };
    let Ok(file) = path.metadata() else { return };
    let Ok(modified) = file.modified() else {
        return;
    };
    let size = file.len();
    let pixels = Arc::new(Mutex::new(None));
    let Ok(mut result) = pixels.lock() else {
        return;
    };
    {
        let Ok(mut slot) = NEXT.lock() else { return };
        if slot
            .as_ref()
            .is_some_and(|p| p.path == path && p.size == size && p.modified == modified)
        {
            return;
        }
        *slot = Some(Preview {
            path: path.clone(),
            modified,
            size,
            pixels: pixels.clone(),
        });
    }
    // The same display-size limit as a normal upload (at most 64 MiB).
    *result = decode(&path).ok();
}

fn take(path: &Path) -> Option<Texture> {
    let preview = {
        let mut slot = NEXT.lock().ok()?;
        if slot.as_ref()?.path != path {
            return None;
        }
        slot.take()?
    };
    let mut pixels = preview.pixels.lock().ok()?;
    let file = path.metadata().ok()?;
    if preview.size != file.len() || preview.modified != file.modified().ok()? {
        return None;
    }
    pixels.take()
}

pub(super) fn load(path: &Path) -> Result<Texture, String> {
    match take(path) {
        Some(texture) => Ok(texture),
        None => decode(path),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_matching_unchanged_files_consume_a_hint() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("preview.png");
        image::RgbaImage::new(12, 6).save(&path).unwrap();
        prepare(Some(path.clone()));
        assert!(take(&folder.path().join("other.png")).is_none());
        assert_eq!(take(&path).unwrap().2.len(), 12 * 6 * 8);
        assert!(take(&path).is_none());
        prepare(Some(path.clone()));
        std::fs::write(&path, b"changed").unwrap();
        assert!(take(&path).is_none());
        prepare(Some(path.clone()));
        assert!(take(&path).is_none());
    }
}
