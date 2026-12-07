//! Filename-only discovery and bounded, lazy image metadata for image sequences.
//! Pixels remain in the WebView's explicitly bounded decoded-frame cache.
use crate::{
    media::display_path,
    model::{SequenceFrame, SequenceGroup, SequenceInspection, SequenceMetadata},
    reviews::atomic_write,
    unique_id,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, File},
    io::{BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::UNIX_EPOCH,
};

pub const EXTENSIONS: &[&str] = &["png", "jpg", "jpeg"];
const MAX_FILES: usize = 100_000;
const HEADER_CACHE_LIMIT: usize = 128;
const HEADER_READ_LIMIT: u64 = 1024 * 1024;
const MAX_SAFE_NUMBER: u64 = 9_007_199_254_740_991;

pub fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| EXTENSIONS.contains(&value.to_ascii_lowercase().as_str()))
}

pub fn validate_fps(fps: f64) -> Result<f64, String> {
    if !fps.is_finite() || !(0.1..=240.0).contains(&fps) {
        return Err("Sequence FPS must be between 0.1 and 240.".into());
    }
    Ok(fps)
}

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
struct GroupKey {
    prefix: String,
    suffix: String,
    extension: String,
    numbered: bool,
}

fn split_name(path: &Path) -> Result<(GroupKey, u64), String> {
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or("The image filename is invalid.")?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = stem.as_bytes();
    let Some(last) = bytes.iter().rposition(u8::is_ascii_digit) else {
        return Ok((
            GroupKey {
                prefix: stem.to_lowercase(),
                suffix: String::new(),
                extension,
                numbered: false,
            },
            0,
        ));
    };
    let end = last + 1;
    let mut start = last;
    while start > 0 && bytes[start - 1].is_ascii_digit() {
        start -= 1;
    }
    let number = stem[start..end]
        .parse::<u64>()
        .ok()
        .filter(|number| *number <= MAX_SAFE_NUMBER)
        .ok_or_else(|| format!("The frame number in {} is too large.", path.display()))?;
    Ok((
        GroupKey {
            prefix: stem[..start].to_lowercase(),
            suffix: stem[end..].to_lowercase(),
            extension,
            numbered: true,
        },
        number,
    ))
}

#[derive(Clone)]
struct Group {
    info: SequenceGroup,
    directory: PathBuf,
    files: Vec<PathBuf>,
    numbers: Vec<u64>,
    fingerprint: String,
}

struct Inspection {
    id: String,
    groups: Vec<Arc<Group>>,
    file_count: usize,
}

#[derive(Clone)]
struct Header {
    path: PathBuf,
    length: u64,
    modified: u128,
    dimensions: (u32, u32),
}

#[derive(Serialize, Deserialize)]
struct Preferences {
    version: u8,
    fps: f64,
}

pub struct ImageSequences {
    directory: PathBuf,
    inspections: Mutex<VecDeque<Inspection>>,
    headers: Mutex<VecDeque<Header>>,
    settings: Mutex<()>,
}

pub struct ImageSequence {
    group: Arc<Group>,
    fps: Mutex<f64>,
    previous_fps: f64,
}

impl ImageSequence {
    pub fn metadata(&self) -> Result<SequenceMetadata, String> {
        Ok(SequenceMetadata {
            frame_count: self.group.files.len(),
            fps: *self
                .fps
                .lock()
                .map_err(|_| "Could not read sequence FPS.")?,
            start_number: self.group.info.start_number,
            end_number: self.group.info.end_number,
            gap_count: self.group.info.gap_count,
        })
    }
    pub fn fingerprint(&self) -> &str {
        &self.group.fingerprint
    }
    /// Existing reviews and resume files use the FPS saved before this open.
    pub fn review_fps(&self) -> f64 {
        self.previous_fps
    }
    pub fn name(&self) -> &str {
        &self.group.info.name
    }
    pub fn first_path(&self) -> &Path {
        &self.group.files[0]
    }
    pub fn files(&self) -> &[PathBuf] {
        &self.group.files
    }
    pub fn index_at(&self, time: f64) -> Result<usize, String> {
        let info = self.metadata()?;
        if !time.is_finite() || time < 0.0 || time > info.frame_count as f64 / info.fps + 0.001 {
            return Err("The sequence timestamp is invalid.".into());
        }
        Ok(((time * info.fps + 1e-7).floor() as usize).min(info.frame_count - 1))
    }
    pub fn step(&self, time: f64, direction: i8) -> Result<f64, String> {
        if ![-1, 1].contains(&direction) {
            return Err("The frame-step request is invalid.".into());
        }
        let info = self.metadata()?;
        let index = self.index_at(time)?;
        let next = if direction < 0 {
            index.saturating_sub(1)
        } else {
            (index + 1).min(info.frame_count - 1)
        };
        Ok(next as f64 / info.fps)
    }
    fn path(&self, index: usize) -> Result<PathBuf, String> {
        let path = self
            .group
            .files
            .get(index)
            .ok_or("The sequence frame index is outside this sequence.")?;
        let metadata = fs::symlink_metadata(path).map_err(|error| {
            format!("Could not open sequence frame {}.\n{error}", path.display())
        })?;
        if !metadata.file_type().is_file() {
            return Err(
                "The sequence frame is no longer a regular image file. Reopen the sequence.".into(),
            );
        }
        let canonical = path.canonicalize().map_err(|error| error.to_string())?;
        if canonical.parent() != Some(self.group.directory.as_path()) {
            return Err(
                "The sequence frame has moved outside the selected folder. Reopen the sequence."
                    .into(),
            );
        }
        Ok(canonical)
    }
}

impl ImageSequences {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            inspections: Mutex::new(VecDeque::new()),
            headers: Mutex::new(VecDeque::new()),
            settings: Mutex::new(()),
        }
    }

    #[cfg(test)]
    pub fn inspect(&self, path: &Path) -> Result<Option<SequenceInspection>, String> {
        self.inspect_cancellable(path, None)
    }
    pub fn inspect_cancellable(&self, path: &Path, cancellation: Option<&crate::cancellation::Cancellation>) -> Result<Option<SequenceInspection>, String> {
        crate::cancellation::check(cancellation)?;
        if !path.is_dir() && !supported(path) {
            return Ok(None);
        }
        let selected = path
            .canonicalize()
            .map_err(|error| format!("Could not open the image sequence.\n{error}"))?;
        let directory = if selected.is_dir() {
            selected.clone()
        } else {
            selected
                .parent()
                .ok_or("The image folder is unavailable.")?
                .to_path_buf()
        };
        let selected_key = if selected.is_file() {
            Some(split_name(&selected)?.0)
        } else {
            None
        };
        let mut discovered: BTreeMap<GroupKey, Vec<(u64, PathBuf)>> = BTreeMap::new();
        let mut count = 0;
        for entry in fs::read_dir(&directory).map_err(|error| error.to_string())? {
            crate::cancellation::check(cancellation)?;
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            if !supported(&path)
                || !entry
                    .file_type()
                    .map_err(|error| error.to_string())?
                    .is_file()
            {
                continue;
            }
            let (key, number) = split_name(&path)?;
            if selected_key
                .as_ref()
                .is_some_and(|selected| *selected != key)
            {
                continue;
            }
            count += 1;
            if count > MAX_FILES {
                return Err("This folder contains more than 100,000 images. Choose a smaller sequence folder.".into());
            }
            discovered.entry(key).or_default().push((number, path));
        }
        let mut groups = Vec::new();
        let mut suggested_group_id = None;
        for (key, mut entries) in discovered {
            crate::cancellation::check(cancellation)?;
            entries.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
            for pair in entries.windows(2) {
                if pair[0].0 == pair[1].0 {
                    return Err(format!("Ambiguous sequence: {} and {} have the same frame number. Rename or move one of these files.", pair[0].1.file_name().unwrap_or_default().to_string_lossy(), pair[1].1.file_name().unwrap_or_default().to_string_lossy()));
                }
            }
            let numbers: Vec<_> = entries.iter().map(|entry| entry.0).collect();
            let start_number = numbers[0];
            let end_number = numbers[numbers.len() - 1];
            let gap_count = end_number - start_number + 1 - numbers.len() as u64;
            let files: Vec<_> = entries.into_iter().map(|entry| entry.1).collect();
            let name = format!(
                "{} ({} frame{})",
                files[0].file_name().unwrap_or_default().to_string_lossy(),
                files.len(),
                if files.len() == 1 { "" } else { "s" }
            );
            let fingerprint = format!(
                "{:x}",
                Sha256::digest(
                    format!(
                        "sequence\0{}\0{}\0{}\0{}\0{}",
                        directory.display(),
                        key.prefix,
                        key.suffix,
                        key.extension,
                        key.numbered
                    )
                    .as_bytes()
                )
            );
            let info = SequenceGroup {
                id: unique_id(),
                name,
                frame_count: files.len(),
                start_number,
                end_number,
                gap_count,
                fps: self.load_fps(&fingerprint),
            };
            if selected.is_file() && files.contains(&selected) {
                suggested_group_id = Some(info.id.clone());
            }
            groups.push(Arc::new(Group {
                info,
                directory: directory.clone(),
                files,
                numbers,
                fingerprint,
            }));
        }
        if groups.is_empty() {
            return Err("No PNG or JPEG images were found in this folder.".into());
        }
        let result = SequenceInspection {
            id: unique_id(),
            groups: groups.iter().map(|group| group.info.clone()).collect(),
            suggested_group_id,
        };
        let mut inspections = self
            .inspections
            .lock()
            .map_err(|_| "Could not read image sequence selections.")?;
        while inspections.len() >= 4
            || inspections
                .iter()
                .map(|item| item.file_count)
                .sum::<usize>()
                + count
                > MAX_FILES
        {
            if inspections.pop_front().is_none() {
                break;
            }
        }
        crate::cancellation::check(cancellation)?;
        inspections.push_back(Inspection {
            id: result.id.clone(),
            groups,
            file_count: count,
        });
        Ok(Some(result))
    }

    pub fn open(
        &self,
        inspection_id: &str,
        group_id: &str,
        fps: Option<f64>,
    ) -> Result<Arc<ImageSequence>, String> {
        let mut inspections = self
            .inspections
            .lock()
            .map_err(|_| "Could not read image sequence selections.")?;
        let index = inspections
            .iter()
            .position(|item| item.id == inspection_id)
            .ok_or("The image sequence selection expired. Choose the folder again.")?;
        let group = inspections[index]
            .groups
            .iter()
            .find(|group| group.info.id == group_id)
            .cloned()
            .ok_or("Choose one of the inspected image sequences.")?;
        let previous_fps = self.load_fps(&group.fingerprint);
        let fps = validate_fps(fps.unwrap_or(previous_fps))?;
        inspections.remove(index);
        drop(inspections);
        let sequence = Arc::new(ImageSequence {
            group,
            fps: Mutex::new(fps),
            previous_fps,
        });
        self.dimensions(&sequence.path(0)?)?;
        self.save_fps(&sequence, fps)?;
        Ok(sequence)
    }

    fn load_fps(&self, fingerprint: &str) -> f64 {
        let path = self.directory.join(format!("{fingerprint}.json"));
        if !fs::metadata(&path).is_ok_and(|metadata| metadata.len() <= 1024) {
            return 24.0;
        }
        fs::read(path)
            .ok()
            .filter(|bytes| bytes.len() <= 1024)
            .and_then(|bytes| serde_json::from_slice::<Preferences>(&bytes).ok())
            .filter(|value| value.version == 1 && validate_fps(value.fps).is_ok())
            .map(|value| value.fps)
            .unwrap_or(24.0)
    }

    pub fn save_fps(&self, sequence: &ImageSequence, fps: f64) -> Result<(), String> {
        let fps = validate_fps(fps)?;
        let _settings = self
            .settings
            .lock()
            .map_err(|_| "Could not save sequence settings.")?;
        atomic_write(
            &self
                .directory
                .join(format!("{}.json", sequence.fingerprint())),
            &serde_json::to_vec(&Preferences { version: 1, fps })
                .map_err(|error| error.to_string())?,
        )?;
        *sequence
            .fps
            .lock()
            .map_err(|_| "Could not update sequence FPS.")? = fps;
        Ok(())
    }

    pub fn frame(&self, sequence: &ImageSequence, index: usize) -> Result<SequenceFrame, String> {
        let path = sequence.path(index)?;
        let (width, height) = self.dimensions(&path)?;
        Ok(SequenceFrame {
            index,
            path: display_path(&path),
            width,
            height,
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            number: sequence.group.numbers[index],
        })
    }

    fn dimensions(&self, path: &Path) -> Result<(u32, u32), String> {
        let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
        let modified = metadata
            .modified()
            .ok()
            .and_then(|stamp| stamp.duration_since(UNIX_EPOCH).ok())
            .map(|stamp| stamp.as_nanos())
            .unwrap_or(0);
        let mut headers = self
            .headers
            .lock()
            .map_err(|_| "Could not read image frame metadata.")?;
        if let Some(index) = headers.iter().position(|entry| entry.path == path) {
            let entry = headers.remove(index).unwrap();
            if entry.length == metadata.len() && entry.modified == modified {
                let value = entry.dimensions;
                headers.push_back(entry);
                return Ok(value);
            }
        }
        let dimensions = image_dimensions(path)
            .map_err(|error| format!("Could not read image {}.\n{error}", path.display()))?;
        if headers.len() >= HEADER_CACHE_LIMIT {
            headers.pop_front();
        }
        headers.push_back(Header {
            path: path.to_path_buf(),
            length: metadata.len(),
            modified,
            dimensions,
        });
        Ok(dimensions)
    }
}

fn exif_orientation(bytes: &[u8]) -> Option<u16> {
    let tiff = bytes.strip_prefix(b"Exif\0\0")?;
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |offset: usize| {
        let value: [u8; 2] = tiff.get(offset..offset.checked_add(2)?)?.try_into().ok()?;
        Some(if little {
            u16::from_le_bytes(value)
        } else {
            u16::from_be_bytes(value)
        })
    };
    let long = |offset: usize| {
        let value: [u8; 4] = tiff.get(offset..offset.checked_add(4)?)?.try_into().ok()?;
        Some(if little {
            u32::from_le_bytes(value)
        } else {
            u32::from_be_bytes(value)
        })
    };
    if short(2)? != 42 {
        return None;
    }
    let directory = usize::try_from(long(4)?).ok()?;
    let count = usize::from(short(directory)?);
    for index in 0..count {
        let entry = directory
            .checked_add(2)?
            .checked_add(index.checked_mul(12)?)?;
        if short(entry)? == 0x112 && short(entry + 2)? == 3 && long(entry + 4)? == 1 {
            return short(entry + 8).filter(|value| (1..=8).contains(value));
        }
    }
    None
}

fn image_dimensions(path: &Path) -> Result<(u32, u32), String> {
    let mut input = BufReader::new(File::open(path).map_err(|error| error.to_string())?);
    let mut signature = [0u8; 8];
    input
        .read_exact(&mut signature)
        .map_err(|_| "The image header is incomplete.")?;
    let dimensions = if signature == *b"\x89PNG\r\n\x1a\n" {
        let mut header = [0u8; 16];
        input
            .read_exact(&mut header)
            .map_err(|_| "The PNG header is incomplete.")?;
        if &header[4..8] != b"IHDR" || u32::from_be_bytes(header[..4].try_into().unwrap()) != 13 {
            return Err("The PNG header is invalid.".into());
        }
        (
            u32::from_be_bytes(header[8..12].try_into().unwrap()),
            u32::from_be_bytes(header[12..16].try_into().unwrap()),
        )
    } else if signature[..2] == [0xff, 0xd8] {
        input
            .seek(SeekFrom::Start(2))
            .map_err(|error| error.to_string())?;
        let mut orientation = 1;
        loop {
            if input.stream_position().map_err(|error| error.to_string())? > HEADER_READ_LIMIT {
                return Err("The JPEG header exceeds the supported metadata limit.".into());
            }
            let mut byte = [0];
            input
                .read_exact(&mut byte)
                .map_err(|_| "The JPEG header is incomplete.")?;
            if byte[0] != 0xff {
                return Err("The JPEG marker is invalid.".into());
            }
            let mut prefix_length = 0;
            while byte[0] == 0xff {
                prefix_length += 1;
                if prefix_length > HEADER_READ_LIMIT {
                    return Err("The JPEG header exceeds the supported metadata limit.".into());
                }
                input
                    .read_exact(&mut byte)
                    .map_err(|_| "The JPEG header is incomplete.")?;
            }
            let marker = byte[0];
            if marker == 0xda || marker == 0xd9 {
                return Err("The JPEG image dimensions are missing.".into());
            }
            if marker == 1 || (0xd0..=0xd8).contains(&marker) {
                continue;
            }
            let mut size = [0; 2];
            input
                .read_exact(&mut size)
                .map_err(|_| "The JPEG header is incomplete.")?;
            let size = u16::from_be_bytes(size);
            if size < 2 {
                return Err("The JPEG segment is invalid.".into());
            }
            if [
                0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
            ]
            .contains(&marker)
            {
                if size < 7 {
                    return Err("The JPEG frame header is invalid.".into());
                }
                let mut frame = [0; 5];
                input
                    .read_exact(&mut frame)
                    .map_err(|_| "The JPEG frame header is incomplete.")?;
                let mut dimensions = (
                    u16::from_be_bytes([frame[3], frame[4]]) as u32,
                    u16::from_be_bytes([frame[1], frame[2]]) as u32,
                );
                if (5..=8).contains(&orientation) {
                    std::mem::swap(&mut dimensions.0, &mut dimensions.1);
                }
                break dimensions;
            }
            if marker == 0xe1 {
                let mut metadata = vec![0; usize::from(size - 2)];
                input
                    .read_exact(&mut metadata)
                    .map_err(|_| "The JPEG metadata is incomplete.")?;
                orientation = exif_orientation(&metadata).unwrap_or(orientation);
                continue;
            }
            input
                .seek(SeekFrom::Current(i64::from(size) - 2))
                .map_err(|error| error.to_string())?;
        }
    } else {
        return Err("Only PNG and JPEG image sequences are supported.".into());
    };
    if dimensions.0 == 0 || dimensions.1 == 0 || dimensions.0 > 100_000 || dimensions.1 > 100_000 {
        return Err("The image dimensions are invalid or too large.".into());
    }
    Ok(dimensions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{media::AppState, model::Review};

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("frame-sequence-{}", unique_id()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn path(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
        fn png(&self, name: &str, width: u32, height: u32) -> PathBuf {
            let path = self.path(name);
            let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            bytes.extend(width.to_be_bytes());
            bytes.extend(height.to_be_bytes());
            fs::write(&path, bytes).unwrap();
            path
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn numeric_groups_preserve_suffixes_skip_gaps_and_do_not_recurse() {
        let folder = Folder::new();
        for number in [1, 2, 10] {
            folder.png(&format!("景色{number}_left.PNG"), 320, 180);
        }
        folder.png("別0001.png", 20, 30);
        folder.png("poster.png", 10, 10);
        fs::create_dir(folder.path("nested")).unwrap();
        fs::write(folder.path("nested/景色3_left.PNG"), b"not read").unwrap();
        let store = ImageSequences::new(folder.path("settings"));
        let inspection = store.inspect(&folder.0).unwrap().unwrap();
        assert_eq!(inspection.groups.len(), 3);
        let group = inspection
            .groups
            .iter()
            .find(|group| group.frame_count == 3)
            .unwrap();
        assert_eq!(
            (group.start_number, group.end_number, group.gap_count),
            (1, 10, 7)
        );
        let sequence = store.open(&inspection.id, &group.id, Some(25.0)).unwrap();
        assert_eq!(store.frame(&sequence, 2).unwrap().number, 10);
        assert_eq!(sequence.index_at(0.12).unwrap(), 2);
        assert_eq!(sequence.step(0.04, 1).unwrap(), 0.08);
        assert_eq!(sequence.step(0.0, -1).unwrap(), 0.0);
        assert_eq!(sequence.step(0.12, 1).unwrap(), 0.08);
        assert!(store.frame(&sequence, 3).is_err());
        assert!(sequence.index_at(f64::NAN).is_err());
    }

    #[test]
    fn duplicate_numbers_are_explicit_and_file_selection_ignores_other_groups() {
        let folder = Folder::new();
        folder.png("shot1.png", 10, 10);
        folder.png("shot01.png", 10, 10);
        let selected = folder.png("other0001.png", 30, 20);
        let store = ImageSequences::new(folder.path("settings"));
        assert!(store
            .inspect(&folder.0)
            .unwrap_err()
            .contains("same frame number"));
        let inspection = store.inspect(&selected).unwrap().unwrap();
        assert_eq!(inspection.groups.len(), 1);
        assert_eq!(
            inspection.suggested_group_id,
            Some(inspection.groups[0].id.clone())
        );
        assert!(store.inspect(&folder.path("movie.mp4")).unwrap().is_none());
        assert!(store.open("arbitrary-path", "group", None).is_err());
        assert!(store.open(&inspection.id, "arbitrary-path", None).is_err());
    }

    #[test]
    fn lazy_headers_have_lru_bounds_and_changed_files_invalidate_metadata() {
        let folder = Folder::new();
        for number in 0..140 {
            folder.png(&format!("frame{number:04}.png"), 100 + number, 80);
        }
        fs::write(
            folder.path("frame0140.png"),
            b"deliberately broken unread frame",
        )
        .unwrap();
        let store = ImageSequences::new(folder.path("settings"));
        let inspection = store.inspect(&folder.0).unwrap().unwrap();
        assert!(store.headers.lock().unwrap().is_empty());
        let sequence = store
            .open(&inspection.id, &inspection.groups[0].id, None)
            .unwrap();
        assert_eq!(store.headers.lock().unwrap().len(), 1);
        for index in 0..140 {
            assert_eq!(
                store.frame(&sequence, index).unwrap().width,
                100 + index as u32
            );
        }
        assert_eq!(store.headers.lock().unwrap().len(), HEADER_CACHE_LIMIT);
        assert!(store.frame(&sequence, 140).is_err());
        let path = folder.png("frame0000.png", 400, 200);
        let mut bytes = fs::read(&path).unwrap();
        bytes.push(0);
        fs::write(&path, bytes).unwrap();
        assert_eq!(store.frame(&sequence, 0).unwrap().width, 400);
        assert_eq!(store.headers.lock().unwrap().len(), HEADER_CACHE_LIMIT);
        assert!(folder.path("settings").is_dir());
        assert!(!folder.path("media-cache").exists());
    }

    #[test]
    fn fps_preferences_reviews_positions_and_release_have_separate_lifetimes() {
        let folder = Folder::new();
        let first = folder.png("render001.png", 20, 10);
        folder.png("render002.png", 20, 10);
        let state = AppState::new(folder.path("app"));
        let inspection = state.image_sequences.inspect(&first).unwrap().unwrap();
        let opened = state
            .register_sequence(&inspection.id, &inspection.groups[0].id, Some(30.0))
            .unwrap();
        assert_eq!(opened.media.sequence.as_ref().unwrap().frame_count, 2);
        let session = state.session(&opened.media.id).unwrap();
        state
            .save_review(&opened.media.id, &Review::default())
            .unwrap();
        state
            .positions
            .save(&session.fingerprint, 1.0 / 30.0, opened.media.duration)
            .unwrap();
        let changed = state.set_sequence_fps(&opened.media.id, 60.0).unwrap();
        assert_eq!(changed.duration, 2.0 / 60.0);
        for bad in [f64::NAN, -1.0, 0.0, 241.0] {
            assert!(state.set_sequence_fps(&opened.media.id, bad).is_err());
        }
        state.release_sequence(&opened.media.id).unwrap();
        assert!(state.session(&opened.media.id).is_err());
        let inspected = state.image_sequences.inspect(&first).unwrap().unwrap();
        assert_eq!(inspected.groups[0].fps, 60.0);
        let reopened = state
            .register_sequence(&inspected.id, &inspected.groups[0].id, None)
            .unwrap();
        assert_eq!(reopened.media.fps, 60.0);
        let next = state.session(&reopened.media.id).unwrap();
        assert_eq!(next.fingerprint, session.fingerprint);
        assert!(state.review_path(&next).is_file());
        assert!(folder
            .path(&format!("app/playback-positions/{}.json", next.fingerprint))
            .is_file());
        assert!(folder
            .path(&format!("app/sequence-settings/{}.json", next.fingerprint))
            .is_file());
    }

    #[test]
    fn explicit_fps_reopen_keeps_last_frame_review_and_old_timebase_resume() {
        let folder = Folder::new();
        for index in 0..24 {
            folder.png(&format!("shot{index:03}.png"), 20, 10);
        }
        let state = AppState::new(folder.path("app"));
        let first = folder.path("shot000.png");
        let inspection = state.image_sequences.inspect(&first).unwrap().unwrap();
        let opened = state
            .register_sequence(&inspection.id, &inspection.groups[0].id, Some(24.0))
            .unwrap();
        let last_frame = 23.0 / 24.0;
        let mut review = Review::default();
        review.markers.push(crate::model::Marker {
            id: "last".into(),
            time: last_frame,
            text: "Last frame comment".into(),
            color: "amber".into(),
            resolved: false,
            kind: "marker".into(),
        });
        state.save_review(&opened.media.id, &review).unwrap();
        let fingerprint = state.session(&opened.media.id).unwrap().fingerprint.clone();
        state
            .positions
            .save(&fingerprint, last_frame, opened.media.duration)
            .unwrap();
        state.release_sequence(&opened.media.id).unwrap();
        let inspection = state.image_sequences.inspect(&first).unwrap().unwrap();
        let changed = state
            .register_sequence(&inspection.id, &inspection.groups[0].id, Some(60.0))
            .unwrap();
        assert_eq!(changed.media.fps, 60.0);
        assert_eq!(changed.media.duration, 0.4);
        assert_eq!(changed.review_fps, Some(24.0));
        assert_eq!(
            changed.review.markers.len(),
            1,
            "Old notes must be validated in their saved timebase before the frontend retimes them."
        );
        assert_eq!(changed.review.markers[0].time, last_frame);
        assert_eq!(
            changed.position,
            Some(last_frame),
            "Resume must not be clamped to the shorter new duration before retiming."
        );
        let json = serde_json::to_value(&changed).unwrap();
        assert_eq!(json["reviewFps"], 24.0);
    }

    #[test]
    fn jpeg_dimensions_and_inspection_cache_are_bounded() {
        let folder = Folder::new();
        let jpeg = folder.path("photo001.jpeg");
        fs::write(
            &jpeg,
            [
                0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 7, 8, 0, 90, 0, 160,
            ],
        )
        .unwrap();
        assert_eq!(image_dimensions(&jpeg).unwrap(), (160, 90));
        let exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut rotated = vec![0xff, 0xd8, 0xff, 0xe1];
        rotated.extend(((exif.len() + 2) as u16).to_be_bytes());
        rotated.extend(exif);
        rotated.extend([0xff, 0xc0, 0, 7, 8, 0, 90, 0, 160]);
        fs::write(folder.path("rotated001.jpg"), rotated).unwrap();
        assert_eq!(
            image_dimensions(&folder.path("rotated001.jpg")).unwrap(),
            (90, 160)
        );
        let store = ImageSequences::new(folder.path("settings"));
        let first = store.inspect(&jpeg).unwrap().unwrap();
        for _ in 0..5 {
            store.inspect(&jpeg).unwrap();
        }
        assert_eq!(store.inspections.lock().unwrap().len(), 4);
        assert!(store.open(&first.id, &first.groups[0].id, None).is_err());
        let file = File::create(folder.path("oversized.jpeg")).unwrap();
        drop(file);
        let mut bytes = vec![0xff, 0xd8];
        for _ in 0..20 {
            bytes.extend([0xff, 0xe0, 0xff, 0xff]);
            bytes.resize(bytes.len() + 65_533, 0);
        }
        fs::write(folder.path("oversized.jpeg"), bytes).unwrap();
        assert!(image_dimensions(&folder.path("oversized.jpeg"))
            .unwrap_err()
            .contains("metadata limit"));
    }
}
