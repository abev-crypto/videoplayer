use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Slot {
    Primary,
    Secondary,
    Tertiary,
    Quaternary,
}
impl Slot {
    pub const ALL:[Self;4]=[Self::Primary,Self::Secondary,Self::Tertiary,Self::Quaternary];
    pub fn index(self) -> usize {
        match self {
            Self::Primary => 0,
            Self::Secondary => 1,
            Self::Tertiary=>2,Self::Quaternary=>3,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
impl Rect {
    pub fn valid(self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|v| v.is_finite())
            && self.width >= 0.0
            && self.height >= 0.0
            && self.width <= 100_000.0
            && self.height <= 100_000.0
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ComparisonMode {
    Single,
    Split,
    Overlay,
    Wipe,
    Difference,
}

/// Paths here have already been resolved from scoped source IDs by native_commands.
#[derive(Clone, Debug)]
pub struct ResolvedPlane {
    pub slot: Slot,
    pub request_id: u64,
    pub image_rect: Rect,
    pub clip_rect: Rect,
    pub image_path: Option<PathBuf>,
    pub max_height: Option<u32>,
}

#[derive(Clone, Debug)]
pub struct ResolvedScene {
    pub scene_id: u64,
    pub viewport: Rect,
    pub scale: f64,
    pub planes: Vec<ResolvedPlane>,
    pub mode: ComparisonMode,
    pub opacity: f64,
    pub wipe: f64,
    pub flip_x: bool,
    pub monochrome: bool,
    pub letterbox: bool,
    pub solo: Option<Slot>,
    pub glass: Option<Glass>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Glass {
    pub regions: Vec<Rect>,
    pub radius: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneState {
    pub scene_id: u64,
    pub ready: bool,
    pub error: Option<String>,
}
impl ResolvedScene {
    pub fn validate(&self) -> Result<(), String> {
        if !self.viewport.valid()
            || !self.scale.is_finite()
            || !(0.1..=8.0).contains(&self.scale)
            || self.planes.len() > 4
            || !self.opacity.is_finite()
            || !(0.0..=1.0).contains(&self.opacity)
            || !self.wipe.is_finite()
            || !(0.0..=1.0).contains(&self.wipe)
            || self
                .planes
                .iter()
                .any(|p| !p.image_rect.valid() || !p.clip_rect.valid())
            || self.planes.iter().map(|p|p.slot).collect::<std::collections::HashSet<_>>().len()!=self.planes.len()
            || self.planes.len()>2 && !matches!(self.mode,ComparisonMode::Split|ComparisonMode::Single)
            || self.solo.is_some_and(|slot| !self.planes.iter().any(|plane| plane.slot == slot))
            || self.glass.as_ref().is_some_and(|glass| {
                glass.regions.len() > 32
                    || !glass.radius.is_finite()
                    || !(1.0..=32.0).contains(&glass.radius)
                    || glass.regions.iter().any(|rect| !rect.valid())
            })
        {
            return Err("The native picture layout is invalid.".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub struct ResolvedLoad {
    pub network:Option<crate::remote_streams::Network>,
    pub performance: crate::performance::Preferences,
    pub slot: Slot,
    pub media_id: String,
    pub request_id: u64,
    pub path: PathBuf,
    pub duration: f64,
    pub fps: f64,
    pub time: f64,
    pub paused: bool,
    pub muted: bool,
    pub codec: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ControlAction {
    Pause,
    Seek,
    Step,
    Speed,
    Volume,
    Mute,
    Loop,
    Direction,
    Range,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Control {
    pub slot: Slot,
    pub request_id: u64,
    pub command_id: u64,
    pub action: ControlAction,
    pub value: Option<f64>,
    pub enabled: Option<bool>,
    pub start: Option<f64>,
    pub end: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub buffered:Option<super::buffer::Buffered>,
    pub slot: Slot,
    pub media_id: String,
    pub request_id: u64,
    pub time: f64,
    pub duration: f64,
    pub fps: f64,
    pub playing: bool,
    pub settling: bool,
    pub buffering: bool,
    pub ended: bool,
    pub ready: bool,
    pub error: Option<String>,
    pub revision: u64,
    pub ack_id: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_nonfinite_layout_and_repeated_slots() {
        let mut scene = ResolvedScene {
            scene_id: 1,
            viewport: Rect {
                x: 0.,
                y: 0.,
                width: 900.,
                height: 600.,
            },
            scale: 1.,
            planes: vec![],
            mode: ComparisonMode::Single,
            opacity: 0.5,
            wipe: 0.5,
            flip_x: false, monochrome:false, letterbox:false, solo: None,
            glass: None,
        };
        assert!(scene.validate().is_ok());
        scene.viewport.width = f64::INFINITY;
        assert!(scene.validate().is_err());
        scene.viewport.width = 900.;
        let plane = ResolvedPlane {
            slot: Slot::Primary,
            request_id: 1,
            image_rect: scene.viewport,
            clip_rect: scene.viewport,
            image_path: None,
            max_height: None,
        };
        scene.planes = vec![plane.clone(), plane];
        assert!(scene.validate().is_err());
    }
}
