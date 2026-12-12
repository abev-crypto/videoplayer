//! Native acceptance tool: real DLL COM interfaces and the Windows Shell image factory.
use frame_thumbnail_provider::{CLSID, CLSID_TEXT, IMAGE_CLSID, IMAGE_CLSID_TEXT};
use std::{
    collections::HashSet,
    env,
    ffi::{c_void, OsStr},
    fs,
    mem::size_of,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    time::Instant,
};
use windows::{
    core::{s, Interface, GUID, HRESULT, PCWSTR},
    Win32::{
        Foundation::{FreeLibrary, HMODULE, SIZE},
        Graphics::Gdi::{
            CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IClassFactory,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STATFLAG_DEFAULT, STATSTG,
                STGM_READ, STGM_SHARE_DENY_NONE, STGM_SHARE_EXCLUSIVE,
                STREAM_SEEK_SET, STREAM_SEEK_CUR,
            },
            LibraryLoader::{GetProcAddress, LoadLibraryW},
        },
        UI::Shell::{
            AssocQueryStringW, BHID_Stream, BHID_ThumbnailHandler, IShellItem,
            IShellItemImageFactory, IThumbnailProvider, IThumbnailCache, ISharedBitmap, LocalThumbnailCache,
            PropertiesSystem::{IInitializeWithFile, IInitializeWithStream},
            SHChangeNotify, SHCreateItemFromParsingName, SHCreateStreamOnFileEx, ASSOCF_NONE,
            ASSOCSTR_SHELLEXTENSION, SHCNE_ASSOCCHANGED, SHCNF_FLUSH, SIIGBF_THUMBNAILONLY,
            WTSAT_RGB, WTS_FORCEEXTRACTION, WTS_INCACHEONLY,
        },
    },
};
use winreg::{enums::*, RegKey, RegValue};

const THUMBNAIL: &str = "{E357FCCD-A995-4576-B01F-234630154E96}";
const STATE: &str = r"Software\FRAME\ShellIntegration";
fn wide(path: impl AsRef<OsStr>) -> Vec<u16> {
    path.as_ref().encode_wide().chain(Some(0)).collect()
}
struct Com;
impl Drop for Com {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}
struct Library(HMODULE);
impl Drop for Library {
    fn drop(&mut self) {
        unsafe {
            let _ = FreeLibrary(self.0);
        }
    }
}

struct Registration {
    extension: String,
    progid: String,
    owns_class: bool,
    previous_engine: Option<RegValue<'static>>,
    state_existed: bool,
}
impl Registration {
    fn new(dll: &Path, engine: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let class = format!(r"Software\Classes\CLSID\{CLSID_TEXT}");
        let registered: Option<String> = user
            .open_subkey(format!(r"{class}\InprocServer32"))
            .ok()
            .and_then(|key| key.get_value("").ok());
        let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
        let machine_registered = machine.open_subkey(&class).ok().is_some_and(|key| {
            key.get_value::<String, _>("FRAME.Owner").ok().as_deref()
                == Some("local.frame.reviewplayer")
                && key.get_value::<String, _>("FRAME.Scope").ok().as_deref() == Some("machine")
                && key
                    .open_subkey("InprocServer32")
                    .ok()
                    .and_then(|server| server.get_value::<String, _>("").ok())
                    .is_some_and(|path| Path::new(&path) == dll && dll.is_file())
        });
        if registered
            .as_ref()
            .is_some_and(|path| Path::new(path) != dll)
        {
            return Err("Another installed FRAME thumbnail provider is already registered; leave it intact and verify that DLL instead.".into());
        }
        let extension = format!(".framethumb-verify-{}", std::process::id());
        let progid = format!("FRAME.ThumbnailVerification.{}", std::process::id());
        if user
            .open_subkey(format!(r"Software\Classes\{extension}"))
            .is_ok()
        {
            return Err("The private verification extension already exists.".into());
        }
        let state_existed = user.open_subkey(STATE).is_ok();
        let (state, _) = user.create_subkey(STATE)?;
        let previous_engine = state.get_raw_value("FfmpegPath").ok();
        let registration = Self {
            extension,
            progid,
            owns_class: registered.is_none() && !machine_registered,
            previous_engine,
            state_existed,
        };
        state.set_value("FfmpegPath", &engine.to_string_lossy().to_string())?;
        if registration.owns_class {
            let (class_key, _) = user.create_subkey(&class)?;
            class_key.set_value("", &"FRAME Video Thumbnail Provider")?;
            let (key, _) = user.create_subkey(format!(r"{class}\InprocServer32"))?;
            key.set_value("", &dll.to_string_lossy().to_string())?;
            key.set_value("ThreadingModel", &"Apartment")?;
        }
        let (extension, _) =
            user.create_subkey(format!(r"Software\Classes\{}", registration.extension))?;
        extension.set_value("", &registration.progid)?;
        extension.set_value("PerceivedType", &"video")?;
        for prefix in [&registration.extension, &registration.progid] {
            let (key, _) =
                user.create_subkey(format!(r"Software\Classes\{prefix}\shellex\{THUMBNAIL}"))?;
            key.set_value("", &CLSID_TEXT)?;
        }
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_FLUSH, None, None);
        }
        Ok(registration)
    }
}
impl Drop for Registration {
    fn drop(&mut self) {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let _ = user.delete_subkey_all(format!(r"Software\Classes\{}", self.extension));
        let _ = user.delete_subkey_all(format!(r"Software\Classes\{}", self.progid));
        if self.owns_class {
            let _ = user.delete_subkey_all(format!(r"Software\Classes\CLSID\{CLSID_TEXT}"));
        }
        if let Ok(state) = user.open_subkey_with_flags(STATE, KEY_READ | KEY_WRITE) {
            if let Some(value) = &self.previous_engine {
                let _ = state.set_raw_value("FfmpegPath", value);
            } else {
                let _ = state.delete_value("FfmpegPath");
            }
            if !self.state_existed
                && state.enum_keys().next().is_none()
                && state.enum_values().next().is_none()
            {
                let _ = user.delete_subkey(STATE);
            }
        }
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_FLUSH, None, None);
        }
    }
}

fn pixels(bitmap: HBITMAP) -> Result<(u32, u32, Vec<u8>), Box<dyn std::error::Error>> {
    let mut description = BITMAP::default();
    if unsafe {
        GetObjectW(
            HGDIOBJ(bitmap.0),
            size_of::<BITMAP>() as i32,
            Some((&mut description as *mut BITMAP).cast()),
        )
    } == 0
    {
        return Err("GetObjectW failed.".into());
    }
    let width = description.bmWidth as u32;
    let height = description.bmHeight.unsigned_abs();
    if width == 0 || height == 0 || width > 1024 || height > 1024 {
        return Err("Unexpected thumbnail dimensions.".into());
    }
    let mut data = vec![0u8; width as usize * height as usize * 4];
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let dc = unsafe { CreateCompatibleDC(None) };
    let rows = unsafe {
        GetDIBits(
            dc,
            bitmap,
            0,
            height,
            Some(data.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        )
    };
    unsafe {
        let _ = DeleteDC(dc);
        let _ = DeleteObject(HGDIOBJ(bitmap.0));
    }
    if rows != height as i32 {
        return Err("GetDIBits failed.".into());
    }
    Ok((width, height, data))
}

fn verify_pixels(
    label: &str,
    bitmap: HBITMAP,
    output: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let (width, height, data) = pixels(bitmap)?;
    let colors: HashSet<_> = data
        .chunks_exact(4)
        .map(|pixel| [pixel[0], pixel[1], pixel[2]])
        .collect();
    if colors.len() < 16 {
        return Err(format!(
            "{label}: expected actual video content, found {} colors.",
            colors.len()
        )
        .into());
    }
    let mut bmp = vec![0u8; 54];
    bmp[..2].copy_from_slice(b"BM");
    bmp[2..6].copy_from_slice(&(54u32 + data.len() as u32).to_le_bytes());
    bmp[10..14].copy_from_slice(&54u32.to_le_bytes());
    bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
    bmp[18..22].copy_from_slice(&(width as i32).to_le_bytes());
    bmp[22..26].copy_from_slice(&(-(height as i32)).to_le_bytes());
    bmp[26..28].copy_from_slice(&1u16.to_le_bytes());
    bmp[28..30].copy_from_slice(&32u16.to_le_bytes());
    bmp.extend_from_slice(&data);
    fs::write(output, bmp)?;
    println!(
        "PASS {label}: {width}x{height}, {} distinct colors",
        colors.len()
    );
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let arguments: Vec<_> = env::args_os().skip(1).collect();
    if arguments.len() < 3 {
        return Err("Usage: verify DLL FFMPEG VIDEO...".into());
    }
    let dll = PathBuf::from(&arguments[0]);
    let engine = PathBuf::from(&arguments[1]);
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
    }
    let _com = Com;
    let library = Library(unsafe { LoadLibraryW(PCWSTR(wide(&dll).as_ptr()))? });
    type ClassObject =
        unsafe extern "system" fn(*const GUID, *const GUID, *mut *mut c_void) -> HRESULT;
    let function: ClassObject = unsafe {
        std::mem::transmute(
            GetProcAddress(library.0, s!("DllGetClassObject"))
                .ok_or("The DLL COM export is missing.")?,
        )
    };
    let mut pointer = std::ptr::null_mut();
    let verify_image = env::var_os("FRAME_VERIFY_IMAGE").is_some();
    let class = if verify_image { IMAGE_CLSID } else { CLSID };
    unsafe {
        function(&class, &IClassFactory::IID, &mut pointer).ok()?;
    }
    let factory = unsafe { IClassFactory::from_raw(pointer) };
    let output = env::var_os("FRAME_VERIFY_OUTPUT_DIR")
        .map(PathBuf::from)
        .or_else(|| dll.parent().map(Path::to_path_buf))
        .ok_or("The output directory is unavailable.")?;
    let requested_size = env::var("FRAME_VERIFY_SIZE")
        .ok()
        .map(|value| value.parse::<u32>())
        .transpose()?
        .unwrap_or(128);
    if env::var_os("FRAME_VERIFY_SOURCE_ONLY").is_none() {
    for (index, filename) in arguments[2..].iter().enumerate() {
        let filename = PathBuf::from(filename);
        let original = fs::metadata(&filename)?;
        let modes: &[&str] = if env::var_os("FRAME_VERIFY_FILE_ONLY").is_some() {
            &["file"]
        } else if env::var_os("FRAME_VERIFY_STREAM_ONLY").is_some() {
            &["shell-stream", "stream"]
        } else {
            &["exclusive-stream", "stream", "shell-stream", "file"]
        };
        for &mode in modes {
            let provider: IThumbnailProvider = unsafe { factory.CreateInstance(None)? };
            let mut retained_stream=None;
            if mode != "file" {
                let initializer: IInitializeWithStream = provider.cast()?;
                let stream = if mode == "shell-stream" {
                    let item: IShellItem = unsafe {
                        SHCreateItemFromParsingName(PCWSTR(wide(&filename).as_ptr()), None)?
                    };
                    unsafe { item.BindToHandler(None, &BHID_Stream)? }
                } else {
                    unsafe {
                        SHCreateStreamOnFileEx(
                            PCWSTR(wide(&filename).as_ptr()),
                            (STGM_READ
                                | if mode == "exclusive-stream" {
                                    STGM_SHARE_EXCLUSIVE
                                } else {
                                    STGM_SHARE_DENY_NONE
                                })
                            .0,
                            0,
                            false,
                            None,
                        )?
                    }
                };
                let mut stat = STATSTG::default();
                unsafe {
                    stream.Stat(&mut stat, STATFLAG_DEFAULT)?;
                }
                let name = if stat.pwcsName.is_null() {
                    None
                } else {
                    let name = unsafe { stat.pwcsName.to_string()? };
                    unsafe {
                        CoTaskMemFree(Some(stat.pwcsName.0.cast()));
                    }
                    Some(name)
                };
                println!("INFO {mode} stream size={}, name={name:?}", stat.cbSize);
                unsafe {
                    initializer.Initialize(&stream, 0)?;
                }
                retained_stream=Some(stream);
            } else {
                let initializer: IInitializeWithFile = provider.cast()?;
                unsafe {
                    initializer.Initialize(PCWSTR(wide(&filename).as_ptr()), 0)?;
                }
            }
            let mut bitmap = HBITMAP::default();
            let mut alpha = WTSAT_RGB;
            let started = Instant::now();
            unsafe {
                provider.GetThumbnail(requested_size, &mut bitmap, &mut alpha)?;
            }
            println!(
                "INFO {mode} thumbnail completed in{}ms",
                started.elapsed().as_millis()
            );
            verify_pixels(
                &format!("DLL {mode} {}", filename.display()),
                bitmap,
                &output.join(format!("direct-{index}-{mode}.bmp")),
            )?;
            let mut cached = HBITMAP::default();
            let cached_started = Instant::now();
            unsafe { provider.GetThumbnail(requested_size, &mut cached, &mut alpha)?; }
            println!("INFO {mode} repeat thumbnail completed in{}ms", cached_started.elapsed().as_millis());
            verify_pixels(&format!("DLL cached {mode} {}",filename.display()), cached,
                &output.join(format!("cached-{index}-{mode}.bmp")))?;
            if let Some(stream)=retained_stream {
                // A new bitmap size must reuse the bounded prepared input.
                // Leave the caller's stream at a sentinel position so another
                // index/sample read is observable without a mock decoder.
                unsafe {stream.Seek(1,STREAM_SEEK_SET,None)?;}
                let mut alternate=HBITMAP::default();let started=Instant::now();
                unsafe {provider.GetThumbnail(requested_size.saturating_add(1),&mut alternate,&mut alpha)?;}
                println!("INFO {mode} alternate-size thumbnail completed in{}ms",started.elapsed().as_millis());
                let mut position=0;unsafe{stream.Seek(0,STREAM_SEEK_CUR,Some(&mut position))?;}
                println!("INFO {mode} prepared stream reused: {}",position==1);
                if env::var_os("FRAME_VERIFY_REUSE_REQUIRED").is_some() && position!=1 {return Err("The prepared thumbnail stream was read again for a new size.".into());}
                verify_pixels(&format!("DLL alternate size {mode} {}",filename.display()),alternate,&output.join(format!("alternate-{index}-{mode}.bmp")))?;
            }
            if index == 0 && mode == "file" {
                for requested in [1280, u32::MAX] {
                    let mut large = HBITMAP::default();
                    unsafe {
                        provider.GetThumbnail(requested, &mut large, &mut alpha)?;
                    }
                    verify_pixels(
                        &format!("Bounded Shell request {requested}"),
                        large,
                        &output.join(format!("request-{requested}.bmp")),
                    )?;
                }
                let mut invalid = HBITMAP::default();
                let rejected =
                    unsafe { provider.GetThumbnail(0, &mut invalid, &mut alpha) }.unwrap_err();
                if rejected.code() != windows::Win32::Foundation::E_INVALIDARG
                    || !invalid.0.is_null()
                {
                    return Err(
                        "A zero-sized request must fail without allocating a bitmap.".into(),
                    );
                }
                println!("PASS zero-sized request rejected without bitmap allocation");
            }
        }
        let after = fs::metadata(&filename)?;
        if original.len() != after.len() || original.modified()? != after.modified()? {
            return Err("A thumbnail request changed its original source.".into());
        }
        println!(
            "PASS source bytes/modified timestamp unchanged: {} bytes",
            after.len()
        );
    }
    }
    if env::var_os("FRAME_VERIFY_DIRECT_ONLY").is_some() {
        println!("PASS direct-only DLL checks; no Shell registration was created.");
        return Ok(());
    }
    if env::var_os("FRAME_VERIFY_SOURCE_ONLY").is_some() {
        for (index, filename) in arguments[2..].iter().enumerate() {
            let filename = PathBuf::from(filename);
            let extension=wide(format!(".{}",filename.extension().unwrap_or_default().to_string_lossy()));
            let extra=wide(THUMBNAIL);let mut handler=[0u16;1024];let mut length=handler.len()as u32;
            let resolution=unsafe{AssocQueryStringW(ASSOCF_NONE,ASSOCSTR_SHELLEXTENSION,PCWSTR(extension.as_ptr()),PCWSTR(extra.as_ptr()),Some(windows::core::PWSTR(handler.as_mut_ptr())),&mut length)};
            let source_handler=String::from_utf16_lossy(&handler[..handler.iter().position(|value|*value==0).unwrap_or(handler.len())]);
            println!("INFO actual source handler {resolution:?}: {source_handler}");
            let item: IShellItemImageFactory =
                unsafe { SHCreateItemFromParsingName(PCWSTR(wide(&filename).as_ptr()), None)? };
            if env::var_os("FRAME_VERIFY_FORCE_SHELL").is_some() {
                let cache:IThumbnailCache=unsafe{CoCreateInstance(&LocalThumbnailCache,None,CLSCTX_INPROC_SERVER)?};
                let shell:IShellItem=item.cast()?;
                for (name,flags) in [("forced source",WTS_FORCEEXTRACTION),("Shell cache only",WTS_INCACHEONLY)] {
                    let mut shared:Option<ISharedBitmap>=None;let started=Instant::now();
                    unsafe{cache.GetThumbnail(&shell,128,flags,Some(&mut shared),None,None)?;}
                    println!("INFO {name} extraction completed in{}ms",started.elapsed().as_millis());
                    let bitmap=unsafe{shared.ok_or("Shell did not return a bitmap")?.Detach()?};
                    if source_handler.eq_ignore_ascii_case(CLSID_TEXT) || source_handler.eq_ignore_ascii_case(IMAGE_CLSID_TEXT) {
                        verify_pixels(&format!("Actual {name} {}",filename.display()),bitmap,&output.join(format!("force-shell-{index}-{}.bmp",name.replace(' ',"-"))))?;
                    } else {
                        // A foreign provider may return a source-sized image to
                        // the cache. Our 1024px provider cap does not apply to it;
                        // validate its requested-size GetImage result below.
                        unsafe { let _=DeleteObject(HGDIOBJ(bitmap.0)); }
                        println!("INFO foreign provider bitmap released; validating its Shell-scaled image separately");
                    }
                }
            }
            let started = Instant::now();
            let bitmap = unsafe { item.GetImage(SIZE { cx: 128, cy: 128 }, SIIGBF_THUMBNAILONLY)? };
            println!("INFO current source Shell image completed in{}ms",started.elapsed().as_millis());
            verify_pixels(
                &format!("Unmodified source association {}", filename.display()),
                bitmap,
                &output.join(format!("source-shell-{index}.bmp")),
            )?;
        }
        println!("PASS source-only Shell extraction; no test registration was created.");
        return Ok(());
    }
    let registration = Registration::new(&dll, &engine)?;
    let in_process = env::var_os("FRAME_VERIFY_INPROC").is_some();
    if in_process {
        println!("DIAGNOSTIC MODE: explicit in-process Shell extraction is not isolated Explorer acceptance.");
    }
    let registered: IThumbnailProvider =
        unsafe { CoCreateInstance(&CLSID, None, CLSCTX_INPROC_SERVER)? };
    drop(registered);
    println!("PASS registered Windows CoCreateInstance activation");
    for (index, filename) in arguments[2..].iter().enumerate() {
        let filename = PathBuf::from(filename);
        let isolated = output.join(format!("Shell-日本語-{index}{}", registration.extension));
        fs::copy(&filename, &isolated)?;
        let original: IShellItemImageFactory =
            unsafe { SHCreateItemFromParsingName(PCWSTR(wide(&filename).as_ptr()), None)? };
        match unsafe { original.GetImage(SIZE { cx: 128, cy: 128 }, SIIGBF_THUMBNAILONLY) } {
            Ok(bitmap) => verify_pixels(
                &format!("Current Windows association {}", filename.display()),
                bitmap,
                &output.join(format!("existing-{index}.bmp")),
            )?,
            Err(error) => println!(
                "INFO existing provider cannot thumbnail {}: {error}",
                filename.display()
            ),
        }
        println!(
            "INFO requesting Windows Shell image for {}",
            isolated.display()
        );
        let mut handler = [0u16; 1024];
        let mut length = handler.len() as u32;
        let association = wide(&registration.extension);
        let extra = wide(THUMBNAIL);
        let resolution = unsafe {
            AssocQueryStringW(
                ASSOCF_NONE,
                ASSOCSTR_SHELLEXTENSION,
                PCWSTR(association.as_ptr()),
                PCWSTR(extra.as_ptr()),
                Some(windows::core::PWSTR(handler.as_mut_ptr())),
                &mut length,
            )
        };
        println!(
            "INFO Shell handler resolution {resolution:?}: {}",
            String::from_utf16_lossy(
                &handler[..handler
                    .iter()
                    .position(|value| *value == 0)
                    .unwrap_or(handler.len())]
            )
        );
        let item: IShellItemImageFactory =
            unsafe { SHCreateItemFromParsingName(PCWSTR(wide(&isolated).as_ptr()), None)? };
        let shell: IShellItem = item.cast()?;
        let bitmap = if in_process {
            let provider: IThumbnailProvider =
                unsafe { shell.BindToHandler(None, &BHID_ThumbnailHandler)? };
            let mut bitmap = HBITMAP::default();
            let mut alpha = WTSAT_RGB;
            unsafe {
                provider.GetThumbnail(128, &mut bitmap, &mut alpha)?;
            }
            bitmap
        } else {
            unsafe { item.GetImage(SIZE { cx: 128, cy: 128 }, SIIGBF_THUMBNAILONLY)? }
        };
        let mode = if in_process {
            "explicit in-process diagnostic"
        } else {
            "default isolated extraction"
        };
        verify_pixels(
            &format!("Windows Shell {mode} {}", filename.display()),
            bitmap,
            &output.join(format!("shell-{index}.bmp")),
        )?;
    }
    drop(registration);
    println!("PASS private test registration removed; existing extension defaults and providers were untouched.");
    Ok(())
}
