//! Local still images share the Windows decoder with the D3D compositor.
use std::{fs::File, io::BufReader, os::windows::ffi::OsStrExt, path::Path};
use videotape_image_codecs as codecs;
use windows::{
    core::{w, Interface, PCWSTR},
    Win32::{
        Foundation::{E_INVALIDARG, GENERIC_READ, RPC_E_CHANGED_MODE},
        Graphics::Imaging::*,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
            StructuredStorage::{PropVariantClear, PROPVARIANT},
        },
    },
};

pub const EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "bmp", "gif", "tif", "tiff", "webp"];

pub fn extensions() -> impl Iterator<Item = &'static str> {
    EXTENSIONS.iter().chain(codecs::EXTENSIONS).copied()
}

pub fn supported(path: &Path) -> bool {
    path.extension().and_then(|value| value.to_str()).is_some_and(|value| {
        extensions().any(|extension| extension.eq_ignore_ascii_case(value))
    })
}

fn open(path: &Path) -> Result<BufReader<File>, String> {
    File::open(path).map(BufReader::new).map_err(|error| error.to_string())
}

struct Apartment(bool);
impl Apartment {
    fn enter() -> windows::core::Result<Self> {
        match unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) } {
            result if result.is_ok() => Ok(Self(true)),
            RPC_E_CHANGED_MODE => Ok(Self(false)),
            error => Err(error.into()),
        }
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

fn with_source<T>(
    path: &Path,
    read: impl FnOnce(&IWICImagingFactory, IWICBitmapSource, (u32, u32)) -> windows::core::Result<T>,
) -> Result<T, String> {
    let attempt = || unsafe {
        let _apartment = Apartment::enter()?;
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let wide: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let decoder = factory.CreateDecoderFromFilename(
            PCWSTR(wide.as_ptr()), None, GENERIC_READ, WICDecodeMetadataCacheOnDemand,
        )?;
        let frame = decoder.GetFrame(0)?;
        let mut source: IWICBitmapSource = frame.cast()?;
        let mut size = (0, 0);
        source.GetSize(&mut size.0, &mut size.1)?;
        if size.0 == 0 || size.1 == 0 || size.0 > 32768 || size.1 > 32768 {
            return Err(windows::core::Error::from_hresult(E_INVALIDARG));
        }
        let mut orientation = 1;
        if let Ok(metadata) = frame.GetMetadataQueryReader() {
            for query in [w!("/app1/ifd/{ushort=274}"), w!("/ifd/{ushort=274}"), w!("/eXIf/ifd/{ushort=274}")] {
                let mut value = PROPVARIANT::default();
                let found = metadata.GetMetadataByName(query, &mut value).is_ok()
                    && value.Anonymous.Anonymous.vt.0 == 18;
                if found {
                    orientation = value.Anonymous.Anonymous.Anonymous.uiVal;
                }
                let _ = PropVariantClear(&mut value);
                if found { break; }
            }
        }
        let transform = match orientation {
            2 => WICBitmapTransformFlipHorizontal,
            3 => WICBitmapTransformRotate180,
            4 => WICBitmapTransformFlipVertical,
            5 => WICBitmapTransformOptions(WICBitmapTransformRotate90.0 | WICBitmapTransformFlipHorizontal.0),
            6 => WICBitmapTransformRotate90,
            7 => WICBitmapTransformOptions(WICBitmapTransformRotate270.0 | WICBitmapTransformFlipHorizontal.0),
            8 => WICBitmapTransformRotate270,
            _ => WICBitmapTransformRotate0,
        };
        if transform != WICBitmapTransformRotate0 {
            let rotator = factory.CreateBitmapFlipRotator()?;
            rotator.Initialize(&source, transform)?;
            source = rotator.cast()?;
            source.GetSize(&mut size.0, &mut size.1)?;
        }
        read(&factory, source, size)
    };
    attempt().map_err(|error| format!("Could not read image '{}': {error}", crate::media::display_path(path)))
}

pub fn dimensions(path: &Path) -> Result<(u32, u32), String> {
    if let Some(format) = codecs::format(path) {
        return codecs::dimensions(open(path)?, format);
    }
    with_source(path, |_, _, size| Ok(size))
}

fn pixels(
    path: &Path,
    target: impl FnOnce((u32, u32)) -> (u32, u32),
    format: &windows::core::GUID,
    bytes_per_pixel: u32,
) -> Result<(u32, u32, Vec<u8>), String> {
    with_source(path, |factory, mut source, original| unsafe {
        let (width, height) = target(original);
        if u64::from(width) * u64::from(height) * u64::from(bytes_per_pixel) > 256 * 1024 * 1024 {
            return Err(windows::core::Error::from_hresult(E_INVALIDARG));
        }
        if (width, height) != original {
            let scaler = factory.CreateBitmapScaler()?;
            scaler.Initialize(&source, width, height, WICBitmapInterpolationModeFant)?;
            source = scaler.cast()?;
        }
        let converter = factory.CreateFormatConverter()?;
        converter.Initialize(&source, format, WICBitmapDitherTypeNone, None, 0., WICBitmapPaletteTypeCustom)?;
        let stride = width * bytes_per_pixel;
        let mut pixels = vec![0; stride as usize * height as usize];
        converter.CopyPixels(std::ptr::null(), stride, &mut pixels)?;
        Ok((width, height, pixels))
    })
}

/// Straight-alpha pixels, independent of the display texture, viewport, and zoom.
pub fn rgba(path: &Path, size: Option<(u32, u32)>) -> Result<image::RgbaImage, String> {
    if let Some(format) = codecs::format(path) {
        let decoded = codecs::decode(open(path)?, format, |original| {
            // Very large layered documents can sample directly into a smaller preview.
            if let Some((w, h)) = size {
                if u64::from(original.0) * u64::from(original.1) > 16_777_216 {
                    return (w.min(original.0), h.min(original.1));
                }
            }
            original
        })?;
        let mut pixels = decoded.into_rgba8();
        if let Some((w, h)) = size.filter(|&s| s != pixels.dimensions()) {
            if u64::from(pixels.width()) * u64::from(h) > 32 * 1024 * 1024 {
                return Err("The intermediate image is too large. Choose a smaller size.".into());
            }
            // Filter associated colors so invisible RGB does not bleed into edges.
            for p in pixels.pixels_mut() {
                let a = u16::from(p[3]);
                for c in &mut p.0[..3] { *c = ((u16::from(*c) * a + 127) / 255) as u8; }
            }
            pixels = image::imageops::resize(&pixels, w, h, image::imageops::FilterType::Lanczos3);
            for p in pixels.pixels_mut() {
                let a = u16::from(p[3]);
                if a == 0 { continue; }
                for c in &mut p.0[..3] { *c = ((u16::from(*c) * 255 + a / 2) / a).min(255) as u8; }
            }
        }
        return Ok(pixels);
    }
    let (w, h, data) = pixels(path, |original| size.unwrap_or(original), &GUID_WICPixelFormat32bppRGBA, 4)?;
    image::RgbaImage::from_raw(w, h, data).ok_or_else(|| "Invalid image dimensions.".into())
}

pub fn texture(
    path: &Path,
    target: impl FnOnce((u32, u32)) -> (u32, u32),
) -> Result<(u32, u32, Vec<u8>), String> {
    if let Some(format) = codecs::format(path) {
        let image = codecs::decode(open(path)?, format, target)?.into_rgba16();
        let mut pixels = Vec::with_capacity(image.len() * 2);
        for pixel in image.pixels() {
            let alpha = u32::from(pixel.0[3]);
            for channel in &pixel.0[..3] {
                let premultiplied = (u32::from(*channel) * alpha + 32767) / 65535;
                pixels.extend_from_slice(&(premultiplied as u16).to_le_bytes());
            }
            pixels.extend_from_slice(&pixel.0[3].to_le_bytes());
        }
        return Ok((image.width(), image.height(), pixels));
    }
    pixels(path, target, &GUID_WICPixelFormat64bppPRGBA, 8)
}

pub fn thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    const EDGE: u32 = 192;
    let (width, height, pixels) = if let Some(format) = codecs::format(path) {
        let image = codecs::thumbnail(open(path)?, format, EDGE)?;
        let (width, height) = image.dimensions();
        let mut pixels = image.into_raw();
        for pixel in pixels.chunks_exact_mut(4) {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel[..3] {
                *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
            }
        }
        (width, height, pixels)
    } else {
        pixels(path, |size| codecs::fit(size, EDGE), &GUID_WICPixelFormat32bppPRGBA, 4)?
    };
    let pixmap = tiny_skia::IntSize::from_wh(width, height)
        .and_then(|size| tiny_skia::Pixmap::from_vec(pixels, size))
        .ok_or("Invalid image thumbnail dimensions.")?;
    pixmap.encode_png().map_err(|error| error.to_string())
}
