//! Windows-independent readers shared by the player and its isolated Shell DLL.
use exr::prelude::{read, ReadChannels, ReadLayers, Text};
use image::{DynamicImage, ImageReader, Limits, Rgba, RgbaImage};
use image::ImageFormat;
mod psd;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Format {
    Image(ImageFormat),
    Psd,
}
use std::io::{BufRead, Read, Seek, SeekFrom};
use std::path::Path;

pub const EXTENSIONS: &[&str] = &["exr", "tga", "psd", "dds", "hdr", "qoi", "pnm", "pbm", "pgm", "ppm", "pam"];
const MAX_DIMENSION: u32 = 32768;
const MAX_BYTES: u64 = 256 * 1024 * 1024;

pub fn format(path: &Path) -> Option<Format> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "psd" => return Some(Format::Psd),
        "exr" => Some(ImageFormat::OpenExr),
        "tga" => Some(ImageFormat::Tga),
        "dds" => Some(ImageFormat::Dds),
        "hdr" => Some(ImageFormat::Hdr),
        "qoi" => Some(ImageFormat::Qoi),
        "pnm" | "pbm" | "pgm" | "ppm" | "pam" => Some(ImageFormat::Pnm),
        _ => None,
    }.map(Format::Image)
}

pub fn detect(input: &mut (impl BufRead + Seek)) -> std::io::Result<Option<Format>> {
    let mut prefix = Vec::with_capacity(18);
    input.take(18).read_to_end(&mut prefix)?;
    input.rewind()?;
    if prefix.starts_with(b"8BPS\0\x01") { return Ok(Some(Format::Psd)); }
    if let Ok(format) = image::guess_format(&prefix) {
        return Ok(matches!(format, ImageFormat::OpenExr | ImageFormat::Dds | ImageFormat::Hdr
            | ImageFormat::Qoi | ImageFormat::Pnm).then_some(Format::Image(format)));
    }
    // TGA 1.0 has no signature, so validate its header before passing an
    // anonymous Shell stream to the decoder. The image class serves only these formats.
    if prefix.len() == 18 && prefix[1] <= 1 && matches!(prefix[2], 1..=3 | 9..=11)
        && (prefix[12] != 0 || prefix[13] != 0) && (prefix[14] != 0 || prefix[15] != 0)
        && matches!(prefix[16], 8 | 15 | 16 | 24 | 32) && prefix[17] & 0xc0 == 0
    {
        return Ok(Some(Format::Image(ImageFormat::Tga)));
    }
    Ok(None)
}

fn reader<R: BufRead + Seek>(input: R, format: ImageFormat) -> ImageReader<R> {
    let mut reader = ImageReader::with_format(input, format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(MAX_BYTES);
    reader.limits(limits);
    reader
}

pub fn dimensions(input: impl BufRead + Seek, format: Format) -> Result<(u32, u32), String> {
    let Format::Image(format) = format else { return psd::dimensions(input); };
    if format == ImageFormat::OpenExr { return exr_source(input).map(|(_, view)| view.size); }
    let size = reader(input, format).into_dimensions().map_err(|error| error.to_string())?;
    validate(size, 0)?;
    Ok(size)
}

struct ExrView {
    size: (u32, u32),
    offset: (i64, i64),
}

fn exr_source<R: BufRead + Seek>(input: R) -> Result<(exr::block::reader::Reader<R>, ExrView), String> {
    let reader = exr::block::read(input, false).map_err(|error| error.to_string())?;
    let header = reader.headers().iter().find(|header| {
        !header.deep && ["R", "G", "B"].iter().all(|name|
            header.channels.find_index_of_channel(&Text::from(*name)).is_some())
    }).ok_or("The EXR has no flat RGB layer.")?;
    let display = header.shared_attributes.display_window;
    let size = (display.size.0 as u32, display.size.1 as u32);
    let data_size = (header.layer_size.0 as u32, header.layer_size.1 as u32);
    validate(size, 0)?;
    validate(data_size, 0)?;
    validate(data_size, header.max_block_byte_size() as u64)?;
    let origin = header.own_attributes.layer_position;
    let offset = (i64::from(origin.0) - i64::from(display.position.0), i64::from(origin.1) - i64::from(display.position.1));
    Ok((reader, ExrView { size, offset }))
}

fn samples(source: u32, target: u32) -> Vec<Option<u32>> {
    let mut coordinates = vec![None; source as usize];
    for output in 0..target {
        let input = ((2 * u64::from(output) + 1) * u64::from(source) / (2 * u64::from(target))) as usize;
        coordinates[input] = Some(output);
    }
    coordinates
}

fn decode_exr(
    input: impl BufRead + Seek,
    target: impl FnOnce((u32, u32)) -> (u32, u32),
) -> Result<DynamicImage, String> {
    type ExrPixels = image::ImageBuffer<Rgba<u16>, Vec<u16>>;
    let (reader, view) = exr_source(input)?;
    let (width, height) = target(view.size);
    validate((width, height), u64::from(width) * u64::from(height) * 8)?;
    if width > view.size.0 || height > view.size.1 {
        return Err("The EXR preview cannot exceed its display window.".into());
    }
    let columns = samples(view.size.0, width);
    let rows = samples(view.size.1, height);
    let picture = read().no_deep_data().largest_resolution_level().rgba_channels(
        move |_, _| ExrPixels::new(width, height),
        move |pixels: &mut ExrPixels, position, (r, g, b, a): (f32, f32, f32, f32)| {
            let x = position.0 as i64 + view.offset.0;
            let y = position.1 as i64 + view.offset.1;
            let (Some(Some(x)), Some(Some(y))) = (columns.get(x as usize), rows.get(y as usize)) else { return };
            let alpha = a.clamp(0.0, 1.0);
            // Standard EXR RGB is associated in linear light. Store straight
            // display-encoded RGB so the GPU/Shell can premultiply it for blending.
            let color = |value| if alpha > 0.0 { (linear_to_srgb(value / alpha) * 65535.0).round() as u16 } else { 0 };
            pixels.put_pixel(*x, *y, Rgba([color(r), color(g), color(b), (alpha * 65535.0).round() as u16]));
        },
    ).first_valid_layer().all_attributes().non_parallel().from_chunks(reader)
        .map_err(|error| error.to_string())?;
    Ok(DynamicImage::ImageRgba16(picture.layer_data.channel_data.pixels))
}

fn validate((width, height): (u32, u32), decoded_bytes: u64) -> Result<(), String> {
    if width == 0 || height == 0 || width > MAX_DIMENSION || height > MAX_DIMENSION || decoded_bytes > MAX_BYTES {
        return Err("The image exceeds the decoder's size limit.".into());
    }
    Ok(())
}

// EXR/Radiance RGB is scene-linear. Use a linear-to-sRGB preview with clip
// at reference white. Alpha remains linear, and callers blend premultiplied pixels.
fn linear_to_srgb(linear: f32) -> f32 {
    let linear = linear.clamp(0.0, 1.0);
    if linear <= 0.0031308 { linear * 12.92 } else { 1.055 * linear.powf(1. / 2.4) - 0.055 }
}

pub fn decode(
    mut input: impl BufRead + Seek,
    format: Format,
    target: impl FnOnce((u32, u32)) -> (u32, u32),
) -> Result<DynamicImage, String> {
    let Format::Image(format) = format else { return psd::decode(input, target, false); };
    if format == ImageFormat::OpenExr { return decode_exr(input, target); }
    let reader = reader(&mut input, format);
    // Check decoded byte size even when a specific codec treats max_alloc as advisory.
    use image::ImageDecoder;
    let decoder = reader.into_decoder().map_err(|error| error.to_string())?;
    let size = decoder.dimensions();
    validate(size, decoder.total_bytes())?;
    let (width, height) = target(size);
    validate((width, height), u64::from(width) * u64::from(height) * 16)?;
    let decoded = DynamicImage::from_decoder(decoder).map_err(|error| error.to_string())?;
    let mut picture = if (width, height) == size { decoded } else { decoded.thumbnail_exact(width, height) };
    if let Some(rgb) = picture.as_mut_rgb32f() {
        for pixel in rgb.pixels_mut() {
            pixel.0.iter_mut().for_each(|value| *value = linear_to_srgb(*value));
        }
    }
    Ok(picture)
}

pub fn fit((width, height): (u32, u32), edge: u32) -> (u32, u32) {
    let longest = width.max(height);
    if longest <= edge { return (width, height); }
    ((width * edge / longest).max(1), (height * edge / longest).max(1))
}

pub fn thumbnail(mut input: impl BufRead + Seek, format: Format, edge: u32) -> Result<RgbaImage, String> {
    if format == Format::Psd {
        return psd::decode(input, |size| fit(size, edge), true).map(DynamicImage::into_rgba8);
    }
    if format == Format::Image(ImageFormat::OpenExr) {
        let metadata = exr::meta::MetaData::read_from_buffered(&mut input, false).map_err(|error| error.to_string())?;
        if let Some(preview) = metadata.headers.iter().find_map(|header| header.own_attributes.preview.as_ref()) {
            let (width, height) = (preview.size.0 as u32, preview.size.1 as u32);
            if width.max(height) >= edge && validate((width, height), preview.pixel_data.len() as u64).is_ok() {
                let bytes = preview.pixel_data.iter().map(|&byte| byte as u8).collect();
                if let Some(pixels) = RgbaImage::from_raw(width, height, bytes) {
                    let (w, h) = fit((width, height), edge);
                    return Ok(if (w, h) == (width, height) { pixels } else { image::imageops::thumbnail(&pixels, w, h) });
                }
            }
        }
        input.seek(SeekFrom::Start(0)).map_err(|error| error.to_string())?;
    }
    decode(input, format, |size| fit(size, edge)).map(|image| image.into_rgba8())
}
