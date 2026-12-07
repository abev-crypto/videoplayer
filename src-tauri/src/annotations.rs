use crate::{model::Annotation, unique_id};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

pub fn validate(values: &[Annotation], duration: f64) -> Result<(), String> {
    if values.len() > 500 {
        return Err("There are too many video annotations.".into());
    }
    let maximum_duration = if duration.is_finite() && duration > 0.0 {
        duration.max(86_400.0)
    } else {
        86_400.0
    };
    let mut ids = HashSet::new();
    let mut total_points = 0;
    for value in values {
        let pen = value.kind.as_deref() == Some("pen");
        total_points += value.points.len();
        if value.kind.is_some() && !pen
            || total_points > 64_000
            || (pen
                && (value.points.is_empty()
                    || value.points.len() > 2048
                    || value.points.iter().any(|point| {
                        !point.x.is_finite()
                            || !point.y.is_finite()
                            || !(0.0..=1.0).contains(&point.x)
                            || !(0.0..=1.0).contains(&point.y)
                    })
                    || !value.stroke_width.is_some_and(|width| {
                        width.is_finite() && (0.0005..=0.05).contains(&width)
                    })))
            || (!pen && (!value.points.is_empty() || value.stroke_width.is_some()))
        {
            return Err(
                "A pen annotation has invalid points or width, or exceeds the drawing limit."
                    .into(),
            );
        }
        let color = value.color.as_bytes();
        if value.id.is_empty()
            || value.id.len() > 128
            || !ids.insert(&value.id)
            || !value.time.is_finite()
            || value.time < 0.0
            || (duration > 0.0 && value.time > duration + 0.01)
            || !value.duration.is_finite()
            || value.duration <= 0.0
            || value.duration > maximum_duration
            || !(value.time + value.duration).is_finite()
            || !value.x.is_finite()
            || !(0.0..=1.0).contains(&value.x)
            || !value.y.is_finite()
            || !(0.0..=1.0).contains(&value.y)
            || !value.font_size.is_finite()
            || !(0.005..=0.25).contains(&value.font_size)
            || (!pen && value.text.trim().is_empty())
            || value.text.chars().count() > 2_000
            || value.text.contains('\0')
            || color.len() != 7
            || color[0] != b'#'
            || !color[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return Err(
                "An annotation has an invalid timestamp, position, text size or color.".into(),
            );
        }
    }
    Ok(())
}

pub struct AnnotationFilters {
    pub filters: Vec<String>,
    files: Vec<PathBuf>,
}

impl Drop for AnnotationFilters {
    fn drop(&mut self) {
        for file in &self.files {
            let _ = fs::remove_file(file);
        }
    }
}

fn font_file() -> Result<PathBuf, String> {
    let windows = std::env::var_os("WINDIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let candidates = [
        windows.join("Fonts/YuGothR.ttc"),
        windows.join("Fonts/meiryo.ttc"),
        PathBuf::from("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
        PathBuf::from("/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc"),
    ];
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "A system font required for Japanese text export could not be found.".into())
}

// FFmpeg parses filter graphs, then option values. Escape both layers without a shell.
fn filter_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    let mut option = String::new();
    for character in text.chars() {
        if [':', '\'', '\\'].contains(&character) {
            option.push('\\');
        }
        option.push(character);
    }
    let mut filter = String::new();
    for character in option.chars() {
        if ['\\', '\'', '[', ']', ',', ';'].contains(&character) {
            filter.push('\\');
        }
        filter.push(character);
    }
    filter
}

pub fn prepare(
    values: &[Annotation],
    time: f64,
    width: u32,
    height: u32,
    source_duration: f64,
    directory: &Path,
) -> Result<AnnotationFilters, String> {
    validate(values, source_duration)?;
    let time = if source_duration.is_finite() && time >= source_duration {
        (source_duration - 0.001).max(0.0)
    } else {
        time
    };
    let active: Vec<_> = values
        .iter()
        .filter(|value| {
            value.kind.is_none() && value.time <= time && time < value.time + value.duration
        })
        .collect();
    let mut result = AnnotationFilters {
        filters: Vec::new(),
        files: Vec::new(),
    };
    if active.is_empty() {
        return Ok(result);
    }
    if width == 0 || height == 0 {
        return Err("Could not read the video dimensions required for annotation export.".into());
    }
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let font = filter_path(&font_file()?);
    for value in active {
        let filename = directory.join(format!(".frame-annotation-{}.txt", unique_id()));
        fs::write(&filename, value.text.as_bytes()).map_err(|error| error.to_string())?;
        result.files.push(filename.clone());
        let size = (value.font_size * f64::from(height)).round().max(1.0) as u32;
        let x = (value.x * f64::from(width)).round() as u32;
        let y = (value.y * f64::from(height)).round() as u32;
        result.filters.push(format!("drawtext=fontfile={font}:textfile={}:expansion=none:fontsize={size}:fontcolor=0x{}:x={x}:y={y}:borderw={}:bordercolor=black@0.7",
            filter_path(&filename), &value.color[1..], (f64::from(size) * 0.07).round().max(1.0) as u32));
    }
    Ok(result)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    pub fn annotation() -> Annotation {
        Annotation {
            id: "a".into(),
            time: 0.0,
            duration: 2.0,
            x: 0.1,
            y: 0.1,
            text: "日本語コメント 100%: [確認]".into(),
            color: "#ffdd22".into(),
            font_size: 0.15,
            ..Default::default()
        }
    }

    #[test]
    fn validates_annotation_payload_and_active_intervals() {
        let mut value = annotation();
        assert!(validate(&[value.clone()], 3.0).is_ok());
        value.color = "red:text=bad".into();
        assert!(validate(&[value.clone()], 3.0).is_err());
        value = annotation();
        value.x = f64::NAN;
        assert!(validate(&[value], 3.0).is_err());
        let value = annotation();
        assert!(validate(&[value.clone(), value.clone()], 3.0).is_err());
        assert!(prepare(&[value], 3.0, 640, 360, 3.0, Path::new("unused"))
            .unwrap()
            .filters
            .is_empty());
    }
    #[test]
    fn resized_multiline_text_exports_canonical_source_position_and_font_size() {
        let directory = std::env::temp_dir().join(format!("videotape-annotation-resize-{}", unique_id()));
        let mut value = annotation();
        value.text = "日本語\nLine".into();
        value.x = 0.25;
        value.y = 0.4;
        value.font_size = 0.075;
        let prepared = prepare(&[value.clone()], 0.0, 640, 360, 3.0, &directory).unwrap();
        assert_eq!(prepared.filters.len(), 1);
        assert!(prepared.filters[0].contains(":fontsize=27:"));
        assert!(prepared.filters[0].contains(":x=160:y=144:"));
        assert_eq!(fs::read_to_string(&prepared.files[0]).unwrap(), value.text);
        drop(prepared);
        fs::remove_dir(&directory).unwrap();
    }
    #[test]
    fn pen_payloads_bound_strokes_and_total_points() {
        let mut value = annotation();
        value.kind = Some("pen".into());
        value.text.clear();
        value.stroke_width = Some(0.005);
        value.points = vec![crate::model::AnnotationPoint { x: 0.5, y: 0.5 }];
        assert!(validate(&[value.clone()], 3.0).is_ok());
        value.points[0].x = f64::NAN;
        assert!(validate(&[value.clone()], 3.0).is_err());
        value.points[0].x = 0.5;
        value.points = vec![value.points[0].clone(); 2049];
        assert!(validate(&[value.clone()], 3.0).is_err());
        value.points.pop();
        let values: Vec<_> = (0..32)
            .map(|index| {
                let mut next = value.clone();
                next.id = index.to_string();
                next
            })
            .collect();
        assert!(validate(&values, 3.0).is_err());
    }

    #[test]
    fn retimed_annotations_on_long_sequences_validate_and_prepare_for_export() {
        let mut value = annotation();
        value.time = 100.0;
        value.duration = 1_000.0;
        assert!(validate(&[value.clone()], 100_000.0 / 24.0).is_ok());
        value.time *= 24.0 / 0.1;
        value.duration *= 24.0 / 0.1;
        let source_duration = 100_000.0 / 0.1;
        assert!(validate(&[value.clone()], source_duration).is_ok());
        assert!(prepare(
            &[value.clone()],
            0.0,
            640,
            360,
            source_duration,
            Path::new("unused")
        )
        .unwrap()
        .filters
        .is_empty());
        value.duration = source_duration + 1.0;
        assert!(validate(&[value.clone()], source_duration).is_err());
        value.time = 0.0;
        value.duration = 86_401.0;
        for duration in [0.0, 10.0, f64::INFINITY, f64::NAN] {
            assert!(validate(&[value.clone()], duration).is_err());
        }
    }
}
