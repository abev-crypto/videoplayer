//! Still-image export always writes a separate, flattened 8-bit image.
use crate::{
    cancellation::Cancellation,
    exports::ensure_not_source,
    image_files,
    media::{display_path, Session},
};
use image::{codecs::jpeg::JpegEncoder, DynamicImage, ImageFormat};
use serde::Deserialize;
use std::io::{BufWriter, Write};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Png,
    Jpeg,
    Webp,
    Bmp,
    Tga,
}

#[derive(Deserialize)]
pub struct Options {
    width: u32,
    height: u32,
    format: Format,
    quality: u8,
}

impl Options {
    fn extension(&self) -> &'static str {
        match self.format {
            Format::Png => "png",
            Format::Jpeg => "jpg",
            Format::Webp => "webp",
            Format::Bmp => "bmp",
            Format::Tga => "tga",
        }
    }
    fn validate(&self) -> Result<(), String> {
        let max = if matches!(self.format, Format::Webp) {
            16383
        } else {
            32768
        };
        if !(1..=max).contains(&self.width)
            || !(1..=max).contains(&self.height)
            || u64::from(self.width) * u64::from(self.height) > 64 * 1024 * 1024
            || !(1..=100).contains(&self.quality)
        {
            return Err("Choose a smaller image size or a valid quality.".into());
        }
        Ok(())
    }
}

pub fn save(
    app: &AppHandle,
    session: &Session,
    options: Options,
    cancel: &Cancellation,
) -> Result<Option<String>, String> {
    cancel.check()?;
    if !session.source_info.still_image {
        return Err("Open a still image first.".into());
    }
    options.validate()?;
    let source = &session.source;
    let ext = options.extension();
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let name = format!("{stem}_{}x{}.{ext}", options.width, options.height);
    let mut picker = app
        .dialog()
        .file()
        .set_title("Save image as")
        .set_file_name(name)
        .add_filter(
            ext.to_uppercase(),
            if ext == "jpg" {
                &["jpg", "jpeg"]
            } else {
                std::slice::from_ref(&ext)
            },
        );
    if let Some(window) = app.get_webview_window("main") {
        picker = picker.set_parent(&window);
    }
    if let Some(folder) = source.parent() {
        picker = picker.set_directory(display_path(folder));
    }
    let Some(file) = picker.blocking_save_file() else {
        return Ok(None);
    };
    let mut destination = file.into_path().map_err(|e| e.to_string())?;
    if destination.extension().is_none() {
        destination.set_extension(ext);
    }
    let actual = destination
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if !actual.eq_ignore_ascii_case(ext) && !(ext == "jpg" && actual.eq_ignore_ascii_case("jpeg")) {
        return Err(format!("Choose a file name ending in .{ext}."));
    }
    ensure_not_source(&destination, source)?;
    cancel.check()?;
    let mut rgba = image_files::rgba(source, Some((options.width, options.height)))?;
    cancel.check()?;
    let mut temporary =
        tempfile::NamedTempFile::new_in(destination.parent().ok_or("Invalid save folder.")?)
            .map_err(|e| e.to_string())?;
    {
        let mut out = BufWriter::new(temporary.as_file_mut());
        match options.format {
            Format::Jpeg => {
                // Composite transparency onto white before discarding alpha.
                for p in rgba.pixels_mut() {
                    let a = u16::from(p[3]);
                    for c in &mut p.0[..3] {
                        *c = (255 - ((255 - u16::from(*c)) * a + 127) / 255) as u8;
                    }
                }
                let rgb = DynamicImage::ImageRgba8(rgba).into_rgb8();
                JpegEncoder::new_with_quality(&mut out, options.quality).encode_image(&rgb)
            }
            format => rgba.write_to(
                &mut out,
                match format {
                    Format::Png => ImageFormat::Png,
                    Format::Webp => ImageFormat::WebP,
                    Format::Bmp => ImageFormat::Bmp,
                    Format::Tga => ImageFormat::Tga,
                    Format::Jpeg => unreachable!(),
                },
            ),
        }
        .map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())?;
    }
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    cancel.check()?;
    temporary
        .persist(&destination)
        .map_err(|e| e.error.to_string())?;
    Ok(Some(display_path(&destination)))
}
