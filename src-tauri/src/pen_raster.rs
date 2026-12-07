//! Bounded annotation-layer rendering, preserving the review's text/pen stacking order.
use crate::{annotations, media::AppState, model::Annotation, processes::arguments, unique_id};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tiny_skia::{FillRule, LineCap, LineJoin, Paint, PathBuilder, Pixmap, Stroke, Transform};

const MAX_SURFACE_BYTES: u64 = 128 * 1024 * 1024;
pub struct Overlay {
    pub path: PathBuf,
    temporary: PathBuf,
}
impl Drop for Overlay {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_file(&self.temporary);
    }
}

fn draw(pixmap: &mut Pixmap, value: &Annotation) -> Result<(), String> {
    let color = &value.color;
    let channel = |offset| {
        u8::from_str_radix(&color[offset..offset + 2], 16)
            .map_err(|_| "Invalid pen color.".to_string())
    };
    let mut paint = Paint::default();
    paint.set_color_rgba8(channel(1)?, channel(3)?, channel(5)?, 255);
    paint.anti_alias = true;
    let width = pixmap.width() as f32;
    let height = pixmap.height() as f32;
    let stroke_width = value.stroke_width.unwrap_or(0.005) as f32 * height;
    let mut path = PathBuilder::new();
    if value.points.len() == 1 {
        let point = &value.points[0];
        path.push_circle(
            point.x as f32 * width,
            point.y as f32 * height,
            stroke_width / 2.,
        );
        if let Some(path) = path.finish() {
            pixmap.fill_path(
                &path,
                &paint,
                FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
    } else {
        for (index, point) in value.points.iter().enumerate() {
            let (x, y) = (point.x as f32 * width, point.y as f32 * height);
            if index == 0 {
                path.move_to(x, y);
            } else {
                path.line_to(x, y);
            }
        }
        if let Some(path) = path.finish() {
            pixmap.stroke_path(
                &path,
                &paint,
                &Stroke {
                    width: stroke_width,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Default::default()
                },
                Transform::identity(),
                None,
            );
        }
    }
    Ok(())
}

pub fn prepare(
    state: &AppState,
    values: &[Annotation],
    time: f64,
    width: u32,
    height: u32,
    duration: f64,
    directory: &Path,
    cancellation: Option<&crate::cancellation::Cancellation>,
) -> Result<Option<Overlay>, String> {
    crate::cancellation::check(cancellation)?;
    annotations::validate(values, duration)?;
    let time = if duration.is_finite() && time >= duration {
        (duration - 0.001).max(0.0)
    } else {
        time
    };
    let active: Vec<_> = values
        .iter()
        .filter(|value| value.time <= time && time < value.time + value.duration)
        .collect();
    if !active
        .iter()
        .any(|value| value.kind.as_deref() == Some("pen"))
    {
        return Ok(None);
    }
    if width == 0
        || height == 0
        || !u64::from(width)
            .checked_mul(u64::from(height))
            .and_then(|pixels| pixels.checked_mul(4))
            .is_some_and(|bytes| bytes <= MAX_SURFACE_BYTES)
    {
        return Err("The original image is too large for the bounded annotation renderer (128MiB). Export without annotations or choose a smaller source.".into());
    }
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let overlay = Overlay {
        path: directory.join(format!(".frame-pen-{}.png", unique_id())),
        temporary: directory.join(format!(".frame-pen-pass-{}.png", unique_id())),
    };
    let mut pixmap =
        Pixmap::new(width, height).ok_or("Could not allocate the annotation layer.")?;
    let mut index = 0;
    while index < active.len() {
        crate::cancellation::check(cancellation)?;
        if active[index].kind.as_deref() == Some("pen") {
            draw(&mut pixmap, active[index])?;
            index += 1;
            continue;
        }
        let start = index;
        while index < active.len() && active[index].kind.is_none() {
            index += 1;
        }
        let text: Vec<_> = active[start..index]
            .iter()
            .map(|value| (*value).clone())
            .collect();
        let prepared = annotations::prepare(&text, time, width, height, duration, directory)?;
        pixmap
            .save_png(&overlay.path)
            .map_err(|error| error.to_string())?;
        // One text group is composited onto the current transparent layer. Grouping
        // avoids per-letter processes and keeps only one raster surface in Rust.
        let mut args = arguments(&[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-threads",
            "1",
            "-filter_threads",
            "1",
            "-i",
        ]);
        args.push(overlay.path.as_os_str().into());
        args.extend(arguments(&[
            "-vf",
            &prepared.filters.join(","),
            "-frames:v",
            "1",
            "-pix_fmt",
            "rgba",
            "-threads",
            "1",
        ]));
        args.push(overlay.temporary.as_os_str().into());
        state
            .processes
            .run_cancellable(&state.ffmpeg, &args, Duration::ZERO, None, cancellation)
            .map_err(|error| format!("Could not render annotation text.\n{}", error.message))?;
        drop(pixmap);
        pixmap = Pixmap::load_png(&overlay.temporary).map_err(|error| error.to_string())?;
        let _ = fs::remove_file(&overlay.temporary);
    }
    crate::cancellation::check(cancellation)?;
    pixmap
        .save_png(&overlay.path)
        .map_err(|error| error.to_string())?;
    Ok(Some(overlay))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_strokes_and_single_point_use_normalized_height() {
        let mut value = crate::annotations::tests::annotation();
        value.kind = Some("pen".into());
        value.text.clear();
        value.stroke_width = Some(0.05);
        value.points = vec![
            crate::model::AnnotationPoint { x: 0.25, y: 0.5 },
            crate::model::AnnotationPoint { x: 0.75, y: 0.5 },
        ];
        let mut pixmap = Pixmap::new(200, 100).unwrap();
        draw(&mut pixmap, &value).unwrap();
        assert_eq!(pixmap.pixel(100, 50).unwrap().alpha(), 255);
        assert_eq!(pixmap.pixel(100, 55).unwrap().alpha(), 0);
        assert!(
            pixmap.pixel(48, 50).unwrap().alpha() > 0,
            "round endpoint extends by half the stroke width"
        );
        value.points.truncate(1);
        let mut dot = Pixmap::new(200, 100).unwrap();
        draw(&mut dot, &value).unwrap();
        assert_eq!(dot.pixel(50, 50).unwrap().alpha(), 255);
    }
}
