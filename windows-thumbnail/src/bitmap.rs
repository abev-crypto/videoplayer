use windows::{
    core::{Error, Result},
    Win32::{
        Foundation::E_FAIL,
        Graphics::Gdi::{
            CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
            HBITMAP, HGDIOBJ,
        },
    },
};

pub struct Pixels {
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

fn invalid() -> String {
    "FFmpeg did not produce a bounded 32-bit bitmap.".into()
}

/** FFmpeg's BGRA BMP output is parsed explicitly; no decoder runs inside Explorer. */
pub fn parse(bytes: &[u8], maximum: u32) -> std::result::Result<Pixels, String> {
    if bytes.len() < 54 || &bytes[..2] != b"BM" {
        return Err(invalid());
    }
    let read = |offset: usize| u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
    let offset = read(10) as usize;
    let header = read(14) as usize;
    let width = read(18) as i32;
    let signed_height = read(22) as i32;
    let height = signed_height.unsigned_abs();
    let planes = u16::from_le_bytes(bytes[26..28].try_into().unwrap());
    let bits = u16::from_le_bytes(bytes[28..30].try_into().unwrap());
    let compression = read(30);
    if header < 40
        || width <= 0
        || width as u32 > maximum
        || height == 0
        || height > maximum
        || planes != 1
        || bits != 32
        || ![0, 3].contains(&compression)
        || offset < 14 + header
    {
        return Err(invalid());
    }
    if compression == 3 {
        if bytes.len() < 66
            || offset < 66
            || read(54) != 0x00ff0000
            || read(58) != 0x0000ff00
            || read(62) != 0x000000ff
        {
            return Err(invalid());
        }
    }
    let stride = width as usize * 4;
    let length = stride.checked_mul(height as usize).ok_or_else(invalid)?;
    if offset
        .checked_add(length)
        .is_none_or(|end| end > bytes.len())
    {
        return Err(invalid());
    }
    let mut bgra = Vec::with_capacity(length);
    for row in 0..height as usize {
        let input_row = if signed_height > 0 {
            height as usize - row - 1
        } else {
            row
        };
        bgra.extend_from_slice(
            &bytes[offset + input_row * stride..offset + (input_row + 1) * stride],
        );
    }
    Ok(Pixels {
        width: width as u32,
        height,
        bgra,
    })
}

pub fn create(pixels: &Pixels) -> Result<HBITMAP> {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: pixels.width as i32,
            biHeight: -(pixels.height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            biSizeImage: pixels.bgra.len() as u32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    let bitmap = unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)? };
    if bits.is_null() {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
        }
        return Err(Error::from_hresult(E_FAIL));
    }
    unsafe {
        std::ptr::copy_nonoverlapping(pixels.bgra.as_ptr(), bits.cast::<u8>(), pixels.bgra.len());
    }
    Ok(bitmap)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn bmp(width: i32, height: i32) -> Vec<u8> {
        let mut bytes =
            vec![0; 54 + width.unsigned_abs() as usize * height.unsigned_abs() as usize * 4];
        bytes[..2].copy_from_slice(b"BM");
        bytes[10..14].copy_from_slice(&54u32.to_le_bytes());
        bytes[14..18].copy_from_slice(&40u32.to_le_bytes());
        bytes[18..22].copy_from_slice(&width.to_le_bytes());
        bytes[22..26].copy_from_slice(&height.to_le_bytes());
        bytes[26..28].copy_from_slice(&1u16.to_le_bytes());
        bytes[28..30].copy_from_slice(&32u16.to_le_bytes());
        bytes
    }
    #[test]
    fn validates_shape_and_flips_bottom_up_rows() {
        let mut bytes = bmp(2, 2);
        bytes[54] = 1;
        bytes[62] = 2;
        let pixels = parse(&bytes, 256).unwrap();
        assert_eq!((pixels.width, pixels.height), (2, 2));
        assert_eq!(pixels.bgra[0], 2);
        bytes.truncate(60);
        assert!(parse(&bytes, 256).is_err());
        assert!(parse(&bmp(2, -2), 1).is_err());
        assert!(parse(&vec![0; 54], 256).is_err());
    }
}
