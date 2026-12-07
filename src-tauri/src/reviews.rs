use crate::{annotations, model::Review, unique_id};
use std::{collections::HashSet, fs, io::Write, path::Path};

pub fn validate(review: &Review, duration: f64) -> Result<(), String> {
    let time_valid =
        |time: f64| time.is_finite() && time >= 0.0 && (duration <= 0.0 || time <= duration + 0.01);
    let invalid = || "This is not a valid Videotape review file.".to_string();
    if review.version != 1 || review.markers.len() > 10_000 {
        return Err(invalid());
    }
    let mut ids = HashSet::new();
    for marker in &review.markers {
        if marker.id.is_empty()
            || ["__in", "__out"].contains(&marker.id.as_str())
            || marker.id.len() > 128
            || !ids.insert(&marker.id)
            || !time_valid(marker.time)
            || marker.text.len() > 40_000
            || !["lime", "blue", "amber", "rose"].contains(&marker.color.as_str())
            || !["marker", "chapter"].contains(&marker.kind.as_str())
        {
            return Err(invalid());
        }
    }
    let range = &review.r#loop;
    if !["all", "range"].contains(&range.loop_mode())
        || range.start.is_some_and(|time| !time_valid(time))
        || range.end.is_some_and(|time| !time_valid(time))
        || matches!((range.start, range.end), (Some(start), Some(end)) if start >= end)
        || (range.enabled
            && range.loop_mode() == "range"
            && (range.start.is_none() || range.end.is_none()))
    {
        return Err(invalid());
    }
    annotations::validate(&review.annotations, duration)
}

pub fn atomic_write(destination: &Path, contents: &[u8]) -> Result<(), String> {
    let parent = destination
        .parent()
        .ok_or("The save location is invalid.")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let temporary = parent.join(format!(".frame-{}.tmp", unique_id()));
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|error| error.to_string())?;
        file.write_all(contents)
            .map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        fs::rename(&temporary, destination).map_err(|error| error.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn load(path: &Path, duration: f64) -> Review {
    read(path, duration).unwrap_or_default()
}

pub fn read(path: &Path, duration: f64) -> Result<Review, String> {
    let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
    if metadata.len() > 16 * 1024 * 1024 {
        return Err("The review file is too large.".into());
    }
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let review =
        serde_json::from_str(&contents).map_err(|_| "The review file format is invalid.")?;
    validate(&review, duration)?;
    Ok(review)
}

/// Dialog and dropped files use the same format, size, version and time bounds.
pub fn read_import(path: &Path, duration: f64) -> Result<Review, String> {
    if !path.extension().and_then(|value| value.to_str()).is_some_and(|value| value.eq_ignore_ascii_case("json")) {
        return Err("Choose a review JSON file.".into());
    }
    read(path, duration)
}

pub fn save(path: &Path, review: &Review, duration: f64) -> Result<(), String> {
    validate(review, duration)?;
    let contents = serde_json::to_vec_pretty(review).map_err(|error| error.to_string())?;
    atomic_write(path, &contents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{LoopRange, Marker};
    #[test]
    fn dropped_review_and_dialog_import_share_version_extension_and_source_bounds() {
        let directory = std::env::temp_dir().join(format!("frame-import-{}", unique_id()));
        fs::create_dir(&directory).unwrap();
        let json = directory.join("review.JSON");
        let text = directory.join("review.txt");
        let mut review = Review::default();
        review.markers.push(Marker { id: "m".into(), time: 2., text: "Original".into(), color: "amber".into(), resolved: false, kind: "marker".into() });
        let bytes = serde_json::to_vec(&review).unwrap();
        fs::write(&json, &bytes).unwrap(); fs::write(&text, &bytes).unwrap();
        assert_eq!(read_import(&json, 3.).unwrap().markers[0].text, "Original");
        assert!(read_import(&text, 3.).is_err());
        assert!(read_import(&json, 1.).is_err());
        review.version = 2;
        fs::write(&json, serde_json::to_vec(&review).unwrap()).unwrap();
        assert!(read_import(&json, 3.).is_err());
        fs::remove_file(&json).unwrap(); fs::remove_file(&text).unwrap(); fs::remove_dir(&directory).unwrap();
    }
    #[test]
    fn legacy_chapters_migrate_on_read_and_write_without_losing_data() {
        let old = r#"{"version":1,"markers":[{"id":"legacy","time":2.5,"text":"第1章","color":"blue","resolved":false,"kind":"chapter"}],"loop":{"start":null,"end":null,"enabled":false}}"#;
        let mut review: Review = serde_json::from_str(old).unwrap();
        assert_eq!(review.markers[0].kind, "marker");
        assert_eq!(review.markers[0].time, 2.5);
        assert_eq!(review.markers[0].text, "第1章");
        review.markers[0].kind = "chapter".into();
        let path = std::env::temp_dir().join(format!("frame-migration-{}.json", unique_id()));
        save(&path, &review, 10.).unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved["markers"][0]["kind"], "marker");
        assert_eq!(read(&path, 10.).unwrap().markers[0].text, "第1章");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn validates_bounds_and_unique_markers() {
        let mut review = Review::default();
        review.markers.push(Marker {
            id: "a".into(),
            time: 1.0,
            text: "確認".into(),
            color: "lime".into(),
            resolved: false,
            kind: "marker".into(),
        });
        assert!(validate(&review, 2.0).is_ok());
        review.markers.push(review.markers[0].clone());
        assert!(validate(&review, 2.0).is_err());
        review.markers.pop();
        review.markers[0].time = f64::NAN;
        assert!(validate(&review, 2.0).is_err());
    }

    #[test]
    fn enabled_loop_requires_ordered_endpoints() {
        let mut review = Review::default();
        review.r#loop = LoopRange {
            start: Some(1.0),
            end: None,
            enabled: true,
            mode: Some("range".into()),
        };
        assert!(validate(&review, 10.0).is_err());
        review.r#loop.end = Some(2.0);
        assert!(validate(&review, 10.0).is_ok());
        review.r#loop.end = Some(1.0);
        assert!(validate(&review, 10.0).is_err());
    }

    #[test]
    fn older_review_files_restore_and_legacy_chapters_migrate_on_roundtrip() {
        let old = r#"{"version":1,"markers":[{"id":"a","time":1,"text":"既存コメント","color":"lime","resolved":false}],"loop":{"start":null,"end":null,"enabled":false}}"#;
        let mut review: Review = serde_json::from_str(old).unwrap();
        assert_eq!(review.markers[0].kind, "marker");
        assert!(review.annotations.is_empty());
        assert_eq!(review.r#loop.loop_mode(), "all");
        validate(&review, 10.0).unwrap();
        review.markers[0].kind = "chapter".into();
        let restored: Review =
            serde_json::from_slice(&serde_json::to_vec(&review).unwrap()).unwrap();
        assert_eq!(restored.markers[0].kind, "marker");
    }

    #[test]
    fn whole_file_loop_is_independent_of_optional_io_boundaries() {
        let mut review = Review::default();
        review.r#loop.enabled = true;
        assert_eq!(review.r#loop.loop_mode(), "all");
        assert!(validate(&review, 10.0).is_ok());
        review.r#loop.start = Some(2.0);
        assert!(validate(&review, 10.0).is_ok());
        review.r#loop.mode = Some("range".into());
        assert!(validate(&review, 10.0).is_err());
        review.r#loop.end = Some(4.0);
        assert!(validate(&review, 10.0).is_ok());
        review.r#loop.mode = Some("unknown".into());
        assert!(validate(&review, 10.0).is_err());
    }

    #[test]
    fn legacy_bounded_loop_restores_range_mode_and_synthetic_ids_are_reserved() {
        let old = r#"{"version":1,"markers":[],"loop":{"start":2,"end":4,"enabled":true}}"#;
        let review: Review = serde_json::from_str(old).unwrap();
        assert_eq!(review.r#loop.loop_mode(), "range");
        assert!(validate(&review, 10.0).is_ok());
        let old_all =
            r#"{"version":1,"markers":[],"loop":{"start":null,"end":null,"enabled":true}}"#;
        let mut review: Review = serde_json::from_str(old_all).unwrap();
        assert_eq!(review.r#loop.loop_mode(), "all");
        assert!(validate(&review, 10.0).is_ok());
        review.markers.push(Marker {
            id: "__in".into(),
            time: 1.0,
            text: String::new(),
            color: "lime".into(),
            resolved: false,
            kind: "marker".into(),
        });
        assert!(validate(&review, 10.0).is_err());
    }
}
