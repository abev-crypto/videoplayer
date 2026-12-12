use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Marker {
    pub id: String,
    pub time: f64,
    pub text: String,
    pub color: String,
    pub resolved: bool,
    #[serde(
        default = "marker_kind",
        deserialize_with = "read_marker_kind",
        serialize_with = "write_marker_kind"
    )]
    pub kind: String,
}

fn marker_kind() -> String {
    "marker".into()
}
fn read_marker_kind<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let value = String::deserialize(deserializer)?;
    Ok(if value == "chapter" {
        "marker".into()
    } else {
        value
    })
}
fn write_marker_kind<S: serde::Serializer>(value: &str, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(if value == "chapter" { "marker" } else { value })
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub time: f64,
    pub duration: f64,
    pub x: f64,
    pub y: f64,
    pub text: String,
    pub color: String,
    pub font_size: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub points: Vec<AnnotationPoint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_width: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AnnotationPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LoopRange {
    pub start: Option<f64>,
    pub end: Option<f64>,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

impl Default for LoopRange {
    fn default() -> Self {
        Self {
            start: None,
            end: None,
            enabled: false,
            mode: Some("all".into()),
        }
    }
}

impl LoopRange {
    pub fn loop_mode(&self) -> &str {
        match self.mode.as_deref() {
            Some(mode) => mode,
            None if matches!((self.start, self.end), (Some(start), Some(end)) if start.is_finite() && end.is_finite() && start >= 0.0 && start < end) => {
                "range"
            }
            None => "all",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Review {
    pub version: u8,
    pub markers: Vec<Marker>,
    pub r#loop: LoopRange,
    #[serde(default)]
    pub annotations: Vec<Annotation>,
}

impl Default for Review {
    fn default() -> Self {
        Self {
            version: 1,
            markers: Vec::new(),
            r#loop: LoopRange::default(),
            annotations: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub playback_path: String,
    pub size: u64,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_aspect_ratio: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_details: Option<FileDetails>,
    pub fps: f64,
    pub codec: String,
    pub src_url: String,
    pub converted: bool,
    pub has_audio: bool,
    pub can_probe: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub still_image: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence: Option<SequenceMetadata>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct FileDetails {
    #[serde(skip_serializing_if="Option::is_none")]
    pub created_at: Option<u64>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub modified_at: Option<u64>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub recorded_at: Option<String>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub frame_rate: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceMetadata {
    pub frame_count: usize,
    pub fps: f64,
    pub start_number: u64,
    pub end_number: u64,
    pub gap_count: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceGroup {
    pub id: String,
    pub name: String,
    pub frame_count: usize,
    pub start_number: u64,
    pub end_number: u64,
    pub gap_count: u64,
    pub fps: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceInspection {
    pub id: String,
    pub groups: Vec<SequenceGroup>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggested_group_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SequenceFrame {
    pub index: usize,
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub name: String,
    pub number: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSession {
    pub media: MediaInfo,
    pub review: Review,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_fps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<f64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionProgress {
    pub media_id: String,
    pub progress: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportKind {
    Png,
    Gif,
    Mp4,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub media_id: String,
    pub kind: ExportKind,
    pub time: f64,
    pub start: Option<f64>,
    pub end: Option<f64>,
    pub crop: Option<Crop>,
    #[serde(default)]
    pub annotations: Vec<Annotation>,
}
