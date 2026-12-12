use flate2::{write::ZlibEncoder, Compression};
use std::io::{Cursor, Write};
use videotape_image_codecs::{decode, detect, dimensions, thumbnail, Format};

fn psd(mode: u16, depth: u16, channels: u16, compression: u16, data: &[u8]) -> Vec<u8> {
    let mut output = b"8BPS\0\x01\0\0\0\0\0\0".to_vec();
    for word in [
        channels,
        0,
        1,
        0,
        2,
        depth,
        mode,
        0,
        0,
        0,
        0,
        0,
        0,
        compression,
    ] {
        output.extend_from_slice(&word.to_be_bytes());
    }
    if compression >= 2 {
        let mut encoder = ZlibEncoder::new(output, Compression::fast());
        encoder.write_all(data).unwrap();
        return encoder.finish().unwrap();
    }
    output.extend_from_slice(data);
    output
}

#[test]
fn planar_pixels_and_zip_prediction() {
    for (compression, data) in [
        (0, [220, 5, 45, 65, 0, 255]),
        (2, [220, 5, 45, 65, 0, 255]),
        (3, [220, 41, 45, 20, 0, 255]),
    ] {
        let mut input = Cursor::new(psd(3, 8, 3, compression, &data));
        assert_eq!(detect(&mut input).unwrap(), Some(Format::Psd));
        assert_eq!(dimensions(input.clone(), Format::Psd).unwrap(), (2, 1));
        let pixels = decode(input, Format::Psd, |size| size).unwrap().into_rgb8();
        assert_eq!(pixels.into_raw(), [220, 45, 0, 5, 65, 255]);
    }
}

#[test]
fn rle_literals_repeats_and_malformed_runs() {
    let mut input = psd(3, 8, 3, 1, &[0, 3, 0, 2, 0, 2, 1, 15, 29, 255, 22, 255, 48]);
    let thumb = thumbnail(Cursor::new(&input), Format::Psd, 1).unwrap();
    assert_eq!(thumb.into_raw(), [29, 22, 48, 255]);
    input.pop();
    assert!(thumbnail(Cursor::new(input), Format::Psd, 1).is_err());
    let oversized = psd(1, 8, 1, 1, &[0, 2, 129, 1]);
    assert!(thumbnail(Cursor::new(oversized), Format::Psd, 1).is_err());
}

#[test]
fn grayscale_16bit_and_inverted_cmyk() {
    let gray = psd(1, 16, 1, 3, &[128, 255, 0, 1]);
    let pixels = thumbnail(Cursor::new(gray), Format::Psd, 2).unwrap();
    assert_eq!(pixels.into_raw(), [128, 128, 128, 255, 129, 129, 129, 255]);
    let cmyk = psd(4, 8, 4, 0, &[255, 0, 0, 255, 0, 0, 128, 255]);
    let pixels = thumbnail(Cursor::new(cmyk), Format::Psd, 2).unwrap();
    assert_eq!(pixels.into_raw(), [128, 0, 0, 255, 0, 255, 0, 255]);
}
