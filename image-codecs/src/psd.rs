//! Read a Photoshop preview without allocating layer data or full-size channel planes.
use super::{fit, samples, validate};
use image::{DynamicImage, ImageFormat, RgbImage};
use std::io::{self, BufRead, Cursor, Read, Seek, SeekFrom};

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Invalid or unsupported Photoshop preview",
    )
}

fn bytes<const N: usize>(input: &mut impl Read) -> io::Result<[u8; N]> {
    let mut data = [0; N];
    input.read_exact(&mut data)?;
    Ok(data)
}
fn word(input: &mut impl Read) -> io::Result<u16> {
    Ok(u16::from_be_bytes(bytes(input)?))
}
fn length(input: &mut impl Read) -> io::Result<u64> {
    Ok(u32::from_be_bytes(bytes(input)?) as u64)
}

struct Header {
    size: (u32, u32),
    channels: u16,
    depth: u16,
    mode: u16,
}

fn header(input: &mut impl Read) -> io::Result<Header> {
    if bytes::<12>(input)? != *b"8BPS\0\x01\0\0\0\0\0\0" {
        return Err(invalid());
    }
    let channels = word(input)?;
    let height = length(input)? as u32;
    let width = length(input)? as u32;
    if !(1..=56).contains(&channels)
        || !(1..=30000).contains(&width)
        || !(1..=30000).contains(&height)
    {
        return Err(invalid());
    }
    Ok(Header {
        size: (width, height),
        channels,
        depth: word(input)?,
        mode: word(input)?,
    })
}

pub fn dimensions(mut input: impl Read) -> Result<(u32, u32), String> {
    header(&mut input)
        .map(|h| h.size)
        .map_err(|e| e.to_string())
}

// Image resources have even-padded Pascal names and even-padded payloads.
// Seek over metadata (including ICC/XMP) and stop at the first usable thumbnail.
fn embedded(input: &mut (impl BufRead + Seek), end: u64, edge: u32) -> io::Result<DynamicImage> {
    for _ in 0..4096 {
        if input.stream_position()? + 12 > end || bytes::<4>(input)? != *b"8BIM" {
            break;
        }
        let id = word(input)?;
        let name = bytes::<1>(input)?[0] as i64;
        input.seek_relative(name | 1)?;
        let size = length(input)?;
        let next = input.stream_position()? + size + (size & 1);
        if next > end {
            break;
        }
        if matches!(id, 1033 | 1036) && (29..=8_388_608).contains(&size) && length(input)? == 1 {
            input.seek_relative(24)?;
            let mut data = vec![0; size as usize - 28];
            input.read_exact(&mut data)?;
            let mut jpeg = super::reader(Cursor::new(data), ImageFormat::Jpeg);
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(2048);
            limits.max_image_height = Some(2048);
            limits.max_alloc = Some(32 * 1024 * 1024);
            jpeg.limits(limits);
            if let Ok(mut picture) = jpeg.decode() {
                if id == 1033 {
                    let mut rgb = picture.into_rgb8();
                    for pixel in rgb.pixels_mut() {
                        pixel.0.swap(0, 2);
                    }
                    picture = DynamicImage::ImageRgb8(rgb);
                }
                let size = (picture.width(), picture.height());
                let (w, h) = fit(size, edge);
                return Ok(if (w, h) == size {
                    picture
                } else {
                    picture.thumbnail_exact(w, h)
                });
            }
        }
        input.seek(SeekFrom::Start(next))?;
    }
    Err(invalid())
}

fn unpack(mut packed: &[u8], mut row: &mut [u8]) -> io::Result<()> {
    while !row.is_empty() {
        let tag = bytes::<1>(&mut packed)?[0] as usize;
        if tag == 128 {
            continue;
        }
        let count = if tag < 128 { tag + 1 } else { 257 - tag };
        let (part, rest) = row.split_at_mut_checked(count).ok_or_else(invalid)?;
        if tag < 128 {
            packed.read_exact(part)?;
        } else {
            part.fill(bytes::<1>(&mut packed)?[0]);
        }
        row = rest;
    }
    Ok(())
}

// A PSD stores the flattened image after the layer/mask section. Work one row
// at a time and only unpack sampled rows for thumbnails of large RLE documents.
fn composite(
    input: &mut (impl BufRead + Seek),
    header: &Header,
    (w, h): (u32, u32),
) -> io::Result<DynamicImage> {
    let planes = match header.mode {
        1 => 1,
        3 => 3,
        4 => 4,
        _ => return Err(invalid()),
    };
    if header.channels < planes || !matches!(header.depth, 8 | 16) {
        return Err(invalid());
    }
    let layers = length(input)?;
    input.seek_relative(layers as i64)?;
    let compression = word(input)?;
    if compression > 3 {
        return Err(invalid());
    }
    let (width, height) = header.size;
    let stride = (header.depth / 8) as usize;
    let mut row = vec![0u8; width as usize * stride];
    let mut packed = Vec::new();
    let mut counts = Vec::new();
    if compression == 1 {
        counts.resize(height as usize * header.channels as usize * 2, 0);
        input.read_exact(&mut counts)?;
    }
    // ZIP streams are sequential. Bound the work for very large compressed files.
    enum Source<R: Read> {
        Direct(R),
        Zip(flate2::read::ZlibDecoder<std::io::Take<R>>),
    }
    let mut source = if compression >= 2 {
        if row.len() as u64 * u64::from(height) * u64::from(planes) > super::MAX_BYTES {
            return Err(invalid());
        }
        Source::Zip(flate2::read::ZlibDecoder::new(input.take(super::MAX_BYTES)))
    } else {
        Source::Direct(input)
    };
    let rows = samples(height, h);
    let columns: Vec<_> = (0..w)
        .map(|x| ((2 * x + 1) * width / (2 * w)) as usize * stride)
        .collect();
    let mut rgb = RgbImage::new(w, h);
    for plane in 0..planes as usize {
        for (y, &out) in rows.iter().enumerate() {
            match &mut source {
                Source::Zip(zip) => {
                    zip.read_exact(&mut row)?;
                    if out.is_some() && compression == 3 {
                        if stride == 1 {
                            for i in 1..row.len() {
                                row[i] = row[i].wrapping_add(row[i - 1]);
                            }
                        } else {
                            let mut total = 0u16;
                            for sample in row.chunks_exact_mut(2) {
                                total =
                                    total.wrapping_add(u16::from_be_bytes([sample[0], sample[1]]));
                                sample.copy_from_slice(&total.to_be_bytes());
                            }
                        }
                    }
                }
                Source::Direct(input) if compression == 1 => {
                    let index = 2 * (plane * height as usize + y);
                    let count = u16::from_be_bytes([counts[index], counts[index + 1]]) as usize;
                    if out.is_none() {
                        input.seek_relative(count as i64)?;
                        continue;
                    }
                    packed.resize(count, 0);
                    input.read_exact(&mut packed)?;
                    unpack(&packed, &mut row)?;
                }
                Source::Direct(input) if out.is_none() => {
                    input.seek_relative(row.len() as i64)?;
                    continue;
                }
                Source::Direct(input) => input.read_exact(&mut row)?,
            }
            let Some(y) = out else { continue };
            for (pixel, &x) in rgb
                .rows_mut()
                .nth(y as usize)
                .ok_or_else(invalid)?
                .zip(&columns)
            {
                let value = row[x];
                if planes == 1 {
                    pixel.0.fill(value);
                } else if plane == 3 {
                    // Photoshop stores inverted CMYK samples.
                    for channel in &mut pixel.0 {
                        *channel = ((u16::from(*channel) * u16::from(value) + 127) / 255) as u8;
                    }
                } else {
                    pixel.0[plane] = value;
                }
            }
        }
    }
    Ok(DynamicImage::ImageRgb8(rgb))
}

pub fn decode(
    mut input: impl BufRead + Seek,
    target: impl FnOnce((u32, u32)) -> (u32, u32),
    thumbnail: bool,
) -> Result<DynamicImage, String> {
    let header = header(&mut input).map_err(|e| e.to_string())?;
    let (w, h) = target(header.size);
    validate((w, h), u64::from(w) * u64::from(h) * 8)?;
    if w > header.size.0 || h > header.size.1 {
        return Err(invalid().to_string());
    }
    let mut read = || -> io::Result<DynamicImage> {
        let colors = length(&mut input)?;
        input.seek_relative(colors as i64)?;
        let resources = length(&mut input)?;
        let start = input.stream_position()?;
        let end = start + resources;
        if thumbnail {
            if let Ok(preview) = embedded(&mut input, end, w.max(h)) {
                return Ok(preview);
            }
        }
        input.seek(SeekFrom::Start(end))?;
        match composite(&mut input, &header, (w, h)) {
            Err(_) if !thumbnail => {
                input.seek(SeekFrom::Start(start))?;
                embedded(&mut input, end, w.max(h))
            }
            result => result,
        }
    };
    read().map_err(|e| {
        format!("Cannot read PSD preview. Save with Maximize Compatibility enabled. {e}")
    })
}
