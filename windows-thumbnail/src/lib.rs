mod bitmap;
mod decode;
mod mov_stream;
mod stream_input;

use sha2::{Digest, Sha256};
use std::{
    ffi::{c_void, OsString},
    fs,
    io::{BufRead, BufReader, Seek, Write},
    os::windows::ffi::OsStringExt,
    path::PathBuf,
    sync::{
        atomic::{AtomicIsize, AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use windows::{
    core::{implement, Error, IUnknown, Interface, Ref, Result, BOOL, GUID, HRESULT, PCWSTR},
    Win32::{
        Foundation::{
            CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_FAIL, E_INVALIDARG, E_POINTER,
        },
        Graphics::Gdi::HBITMAP,
        System::Com::{
            CoTaskMemFree, IClassFactory, IClassFactory_Impl, IStream, STATFLAG_DEFAULT, STATSTG,
            STREAM_SEEK_SET, STATFLAG_NONAME,
        },
        UI::Shell::{
            IThumbnailProvider, IThumbnailProvider_Impl,
            PropertiesSystem::{
                IInitializeWithFile, IInitializeWithFile_Impl, IInitializeWithStream,
                IInitializeWithStream_Impl,
            },
            WTSAT_ARGB, WTSAT_RGB, WTS_ALPHATYPE,
        },
    },
};

pub const CLSID: GUID = GUID::from_u128(0x67a06c3e_2ac9_4e59_9f06_1f1c76b28001);
pub const CLSID_TEXT: &str = "{67A06C3E-2AC9-4E59-9F06-1F1C76B28001}";
pub const IMAGE_CLSID: GUID = GUID::from_u128(0x276228e2_4c63_477c_abc8_63be70cfcc1a);
pub const IMAGE_CLSID_TEXT: &str = "{276228E2-4C63-477C-ABC8-63BE70CFCC1A}";
static OBJECTS: AtomicIsize = AtomicIsize::new(0);
static LOCKS: AtomicIsize = AtomicIsize::new(0);
static NEXT: AtomicU64 = AtomicU64::new(0);

enum Input {
    File(PathBuf),
    Stream(IStream),
}
struct ResolvedInput {
    path: PathBuf,
    content_key: Option<String>,
    temporary: bool,
    reusable: bool,
}
#[derive(Clone, Copy, PartialEq, Eq)]
struct Revision { length:u64, modified:u128 }
struct PreparedInput {
    source:Input,
    resolved:Option<(Revision,ResolvedInput)>,
}
impl Drop for ResolvedInput {
    fn drop(&mut self) {
        if self.temporary {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn error(message: impl AsRef<str>) -> Error {
    Error::new(E_FAIL, message)
}

impl Input {
    fn revision(&self)->Result<Revision> {
        match self {
            Self::File(path)=>{
                let metadata=path.metadata().map_err(|reason|error(reason.to_string()))?;
                Ok(Revision {length:metadata.len(),modified:metadata.modified().ok().and_then(|time|time.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0,|time|time.as_nanos())})
            }
            Self::Stream(stream)=>{
                let mut stat=STATSTG::default();unsafe{stream.Stat(&mut stat,STATFLAG_NONAME)?;}
                Ok(Revision {length:stat.cbSize,modified:(u128::from(stat.mtime.dwHighDateTime)<<32)|u128::from(stat.mtime.dwLowDateTime)})
            }
        }
    }
    fn resolve(&self) -> Result<ResolvedInput> {
        if let Self::File(path) = self {
            return Ok(ResolvedInput {
                path: path.clone(),
                content_key: None,
                temporary: false,
                reusable: true,
            });
        }
        let Self::Stream(stream) = self else {
            unreachable!()
        };
        let mut stat = STATSTG::default();
        unsafe {
            stream.Stat(&mut stat, STATFLAG_DEFAULT)?;
        }
        if !stat.pwcsName.is_null() {
            let name = unsafe { OsString::from_wide(stat.pwcsName.as_wide()) };
            unsafe {
                CoTaskMemFree(Some(stat.pwcsName.0.cast()));
            }
            let path = PathBuf::from(name);
            if path.is_absolute()
                && path
                    .metadata()
                    .is_ok_and(|metadata| metadata.is_file() && metadata.len() == stat.cbSize)
            {
                return Ok(ResolvedInput {
                    path,
                    content_key: None,
                    temporary: false,
                    reusable: true,
                });
            }
        }
        // Shell streams commonly expose only a basename, even for a local file.
        // Read MOV indexes and one sync sample without copying a large source.
        let excerpt = mov_stream::excerpt(&mut stream_input::StreamReader(stream), stat.cbSize);
        if stat.cbSize > 512 * 1024 * 1024 && excerpt.is_err() {
            return Err(error(format!("The stream has no usable file path and cannot be thumbnailed within its copy limit.\n{}", excerpt.unwrap_err())));
        }
        let directory = decode::directory().map_err(|reason| error(reason.to_string()))?;
        let mut input = ResolvedInput {
            path: directory.join(format!(
                "input-{}-{}.media",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )),
            content_key: None,
            temporary: true,
            reusable: false,
        };
        if let Ok(bytes) = excerpt {
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&input.path)
                .and_then(|mut file| file.write_all(&bytes))
                .map_err(|reason| error(reason.to_string()))?;
            input.content_key = Some(format!("{:x}", Sha256::digest(&bytes)));
            input.reusable = true;
            return Ok(input);
        }
        unsafe {
            stream.Seek(0, STREAM_SEEK_SET, None)?;
        }
        let mut destination = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&input.path)
            .map_err(|reason| error(reason.to_string()))?;
        let start = Instant::now();
        let mut length = 0u64;
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 65536];
        loop {
            if start.elapsed() > Duration::from_secs(4) {
                return Err(error("Thumbnail stream copying timed out."));
            }
            let mut read = 0;
            unsafe {
                stream
                    .Read(
                        buffer.as_mut_ptr().cast(),
                        buffer.len() as u32,
                        Some(&mut read),
                    )
                    .ok()?;
            }
            if read == 0 {
                break;
            }
            length += u64::from(read);
            if length > 512 * 1024 * 1024 {
                return Err(error("Thumbnail stream exceeds the copy limit."));
            }
            destination
                .write_all(&buffer[..read as usize])
                .map_err(|reason| error(reason.to_string()))?;
            hash.update(&buffer[..read as usize]);
        }
        drop(destination);
        input.content_key = Some(format!("{:x}", hash.finalize()));
        Ok(input)
    }
}

// The shell creates this Apartment server on its own thread; the retained stream
// must not acquire an implicit free-threaded marshaler.
#[implement(
    IThumbnailProvider,
    IInitializeWithStream,
    IInitializeWithFile,
    Agile = false
)]
struct Provider {
    image: bool,
    input: Mutex<Option<PreparedInput>>,
}
impl Provider {
    fn new(image: bool) -> Self {
        OBJECTS.fetch_add(1, Ordering::Relaxed);
        Self {
            image,
            input: Mutex::new(None),
        }
    }
}

fn image_pixels(
    mut reader: impl BufRead + Seek,
    format: Option<videotape_image_codecs::Format>,
    size: u32,
) -> Result<bitmap::Pixels> {
    let format = match format {
        Some(format) => format,
        None => videotape_image_codecs::detect(&mut reader)
            .map_err(|reason| error(reason.to_string()))?
            .ok_or_else(|| error("This stream is not a supported image."))?,
    };
    let image = videotape_image_codecs::thumbnail(reader, format, size).map_err(error)?;
    let (width, height) = image.dimensions();
    let mut bgra = image.into_raw();
    for pixel in bgra.chunks_exact_mut(4) {
        let alpha = u16::from(pixel[3]);
        pixel.swap(0, 2);
        for channel in &mut pixel[..3] {
            *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
        }
    }
    Ok(bitmap::Pixels { width, height, bgra })
}
impl Drop for Provider {
    fn drop(&mut self) {
        OBJECTS.fetch_sub(1, Ordering::Relaxed);
    }
}

impl IInitializeWithStream_Impl for Provider_Impl {
    fn Initialize(&self, stream: Ref<IStream>, _: u32) -> Result<()> {
        let mut input = self
            .input
            .lock()
            .map_err(|_| error("Provider state is unavailable."))?;
        if input.is_some() {
            return Err(Error::from_hresult(E_FAIL));
        }
        *input = Some(PreparedInput{source:Input::Stream(stream.ok()?.clone()),resolved:None});
        Ok(())
    }
}
impl IInitializeWithFile_Impl for Provider_Impl {
    fn Initialize(&self, path: &PCWSTR, _: u32) -> Result<()> {
        if path.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        let path = PathBuf::from(unsafe { OsString::from_wide(path.as_wide()) });
        if !path.is_absolute() || !path.is_file() {
            return Err(Error::from_hresult(E_INVALIDARG));
        }
        let mut input = self
            .input
            .lock()
            .map_err(|_| error("Provider state is unavailable."))?;
        if input.is_some() {
            return Err(Error::from_hresult(E_FAIL));
        }
        *input = Some(PreparedInput{source:Input::File(path),resolved:None});
        Ok(())
    }
}
impl IThumbnailProvider_Impl for Provider_Impl {
    fn GetThumbnail(
        &self,
        size: u32,
        bitmap: *mut HBITMAP,
        alpha: *mut WTS_ALPHATYPE,
    ) -> Result<()> {
        if bitmap.is_null() || alpha.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        unsafe {
            *bitmap = HBITMAP::default();
            *alpha = WTSAT_RGB;
        }
        if size == 0 {
            return Err(Error::from_hresult(E_INVALIDARG));
        }
        // cx is an upper bounding box, not an exact required bitmap size.
        // Current Explorer requests 1280 even for smaller UI thumbnails; keep
        // our decoder/allocation cap without rejecting valid larger requests.
        let size = size.min(1024);
        let mut input = self
            .input
            .lock()
            .map_err(|_| error("Provider state is unavailable."))?;
        let input = input.as_mut().ok_or_else(|| error("The provider has not been initialized."))?;
        if self.image {
            let pixels = match &input.source {
                Input::File(path) => {
                    let reader = BufReader::new(fs::File::open(path).map_err(|reason| error(reason.to_string()))?);
                    image_pixels(reader, videotape_image_codecs::format(path), size)?
                }
                Input::Stream(stream) => {
                    let mut reader = BufReader::new(stream_input::StreamReader(stream));
                    reader.rewind().map_err(|reason| error(reason.to_string()))?;
                    image_pixels(reader, None, size)?
                }
            };
            let has_alpha = pixels.bgra.chunks_exact(4).any(|pixel| pixel[3] != 255);
            let result = bitmap::create(&pixels)?;
            unsafe {
                *bitmap = result;
                if has_alpha { *alpha = WTSAT_ARGB; }
            }
            return Ok(());
        }
        let revision=input.source.revision()?;
        let mut transient=None;
        if input.resolved.as_ref().is_none_or(|(saved,_)|*saved!=revision) {
            input.resolved=None;
            let resolved=input.source.resolve()?;
            // Retain only paths and bounded MOV excerpts. The larger generic
            // stream-copy fallback still releases its temporary file per call.
            if resolved.reusable {input.resolved=Some((revision,resolved));}
            else {transient=Some(resolved);}
        }
        let input=input.resolved.as_ref().map(|(_,resolved)|resolved).or(transient.as_ref()).unwrap();
        let bytes =
            decode::thumbnail(&input.path, input.content_key.as_deref(), size).map_err(error)?;
        let pixels = bitmap::parse(&bytes, size).map_err(error)?;
        let image = bitmap::create(&pixels)?;
        unsafe {
            *bitmap = image;
        }
        Ok(())
    }
}

#[implement(IClassFactory, Agile = false)]
struct Factory { image: bool }
impl Factory {
    fn new(image: bool) -> Self {
        OBJECTS.fetch_add(1, Ordering::Relaxed);
        Self { image }
    }
}
impl Drop for Factory {
    fn drop(&mut self) {
        OBJECTS.fetch_sub(1, Ordering::Relaxed);
    }
}
impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<IUnknown>,
        iid: *const GUID,
        output: *mut *mut c_void,
    ) -> Result<()> {
        if !outer.is_null() {
            return Err(Error::from_hresult(CLASS_E_NOAGGREGATION));
        }
        if iid.is_null() || output.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        unsafe {
            *output = std::ptr::null_mut();
        }
        let provider: IThumbnailProvider = Provider::new(self.image).into();
        unsafe { provider.query(iid, output).ok() }
    }
    fn LockServer(&self, lock: BOOL) -> Result<()> {
        LOCKS.fetch_add(if lock.as_bool() { 1 } else { -1 }, Ordering::Relaxed);
        Ok(())
    }
}

#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(
    class: *const GUID,
    iid: *const GUID,
    output: *mut *mut c_void,
) -> HRESULT {
    if class.is_null() || iid.is_null() || output.is_null() {
        return E_POINTER;
    }
    unsafe {
        *output = std::ptr::null_mut();
    }
    let class = unsafe { *class };
    if class != CLSID && class != IMAGE_CLSID {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    let factory: IClassFactory = Factory::new(class == IMAGE_CLSID).into();
    unsafe { factory.query(iid, output) }
}

#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    HRESULT(
        if OBJECTS.load(Ordering::Acquire) == 0 && LOCKS.load(Ordering::Acquire) == 0 {
            0
        } else {
            1
        },
    )
}

#[cfg(test)]
mod input_tests {
    use super::*;
    #[test]
    fn file_revision_changes_and_resolved_file_does_not_own_the_original() {
        let path=std::env::temp_dir().join(format!("videotape-input-revision-{}-{}",std::process::id(),NEXT.fetch_add(1,Ordering::Relaxed)));
        fs::write(&path,b"one").unwrap();
        let source=Input::File(path.clone());let first=source.revision().unwrap();
        let prepared=source.resolve().unwrap();assert!(prepared.reusable);assert!(!prepared.temporary);
        fs::write(&path,b"a different length").unwrap();assert!(source.revision().unwrap()!=first);
        drop(prepared);assert!(path.is_file());fs::remove_file(path).unwrap();
    }
}
