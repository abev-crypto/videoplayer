use crate::media::display_path;
use serde::Serialize;
use std::{fs, path::Path};

pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "mpeg", "mpg", "wmv", "mts", "m2ts", "flv", "ogv",
    "ts", "mxf", "vob", "3gp", "3g2",
];

#[derive(Serialize)]
pub struct VideoFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified: u64,
    pub image: bool,
}

pub fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| {
            SUPPORTED_EXTENSIONS
                .iter()
                .any(|value| value.eq_ignore_ascii_case(ext))
        })
}

pub fn siblings(source: &Path) -> Result<Vec<VideoFile>, String> {
    list(source, false)
}

pub fn list(source: &Path, mixed: bool) -> Result<Vec<VideoFile>, String> {
    let parent = source.parent().ok_or("The media folder is unavailable.")?;
    let images = crate::image_files::supported(source);
    let mut videos = Vec::new();
    for entry in fs::read_dir(parent).map_err(|error| error.to_string())? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        let image = crate::image_files::supported(&path);
        if (mixed || image == images) && (image || supported(&path)) {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            videos.push(VideoFile {
                path: display_path(&path),
                name: entry.file_name().to_string_lossy().to_string(),
                size: metadata.len(),
                modified: metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |duration| duration.as_millis() as u64),
                image,
            });
        }
    }
    Ok(videos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;
    #[test]
    fn lists_only_video_files_from_the_selected_files_immediate_folder_without_probing() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        for name in ["clip2.mp4", "clip10.MOV", "notes.json", "picture.jpg"] {
            fs::write(fixture.path(name), b"not decoded").unwrap();
        }
        fs::create_dir(fixture.path("nested.mp4")).unwrap();
        fs::write(fixture.path("nested.mp4/hidden.mp4"), b"not listed").unwrap();
        let videos = siblings(&fixture.path("clip2.mp4")).unwrap();
        assert_eq!(videos.len(), 2);
        assert!(videos.iter().any(|file| file.name == "clip2.mp4"));
        assert!(videos.iter().any(|file| file.name == "clip10.MOV"));
        assert!(videos
            .iter()
            .all(|file| Path::new(&file.path).parent() == Some(fixture.directory.as_path())));
        let images = siblings(&fixture.path("picture.jpg")).unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].name, "picture.jpg");
        let mixed = list(&fixture.path("picture.jpg"), true).unwrap();
        assert_eq!(mixed.len(), 3);
        assert_eq!(mixed.iter().filter(|file| file.image).count(), 1);
        assert!(mixed
            .iter()
            .all(|file| file.size == 11 && file.modified > 0));
    }
}
