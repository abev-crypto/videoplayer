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
}

pub fn siblings(source: &Path) -> Result<Vec<VideoFile>, String> {
    let parent = source.parent().ok_or("The video folder is unavailable.")?;
    let mut videos = Vec::new();
    for entry in fs::read_dir(parent).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_file()
        {
            continue;
        }
        let path = entry.path();
        if path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                SUPPORTED_EXTENSIONS
                    .iter()
                    .any(|supported| supported.eq_ignore_ascii_case(extension))
            })
        {
            videos.push(VideoFile {
                path: display_path(&path),
                name: entry.file_name().to_string_lossy().to_string(),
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
    }
}
