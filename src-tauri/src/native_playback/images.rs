//! Lazy, bounded image upload for mixed native comparisons. Original files and
//! the sequence's canonical clock remain owned by the existing sequence layer.
use super::{composition::comparison_picture_size, render::Picture, types::Slot};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        mpsc::{self, Receiver, SyncSender, TrySendError},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
};
use windows::{
    core::{w, Interface, PCWSTR},
    Win32::{
        Foundation::GENERIC_READ,
        Graphics::{Direct3D11::ID3D11Device, Imaging::*},
        System::{
            Com::StructuredStorage::{PropVariantClear, PROPVARIANT},
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED,
            },
        },
    },
};

const GPU_BUDGET: usize = 256 * 1024 * 1024;
struct Decoded {
    path: PathBuf,
    result: Option<Result<(u32, u32, Vec<u8>), String>>,
    // Dropped only after the consumer releases the decoded CPU pixels. This
    // backpressure permits one64MiB CPU frame, not another decoding in parallel.
    _finished: Option<SyncSender<()>>,
}
pub struct Images {
    sender: Option<SyncSender<PathBuf>>,
    results: Receiver<Decoded>,
    worker: Option<JoinHandle<()>>,
    pending: HashSet<PathBuf>,
    failed: HashSet<PathBuf>,
    wanted: HashSet<PathBuf>,
    cache: HashMap<PathBuf, (Picture, u64)>,
    bytes: usize,
    clock: u64,
    desired: [Option<PathBuf>; 4],
    active: [Option<PathBuf>; 4],
    targets: Arc<Mutex<HashSet<PathBuf>>>,
}
impl Images {
    pub fn new(wake: Arc<dyn Fn() + Send + Sync>) -> Self {
        let (sender, jobs) = mpsc::sync_channel::<PathBuf>(4);
        // Two GPU frames128MiB +one decoding/completed CPU frame64MiB.
        // There is no retained CPU LRU and no speculative decode allocation.
        let (results_sender, results) = mpsc::sync_channel(1);
        let targets = Arc::new(Mutex::new(HashSet::new()));
        let worker_targets = targets.clone();
        let worker = thread::spawn(move || {
            let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
            while let Ok(path) = jobs.recv() {
                if !worker_targets
                    .lock()
                    .map(|wanted| wanted.contains(&path))
                    .unwrap_or(false)
                {
                    if results_sender
                        .send(Decoded {
                            path,
                            result: None,
                            _finished: None,
                        })
                        .is_err()
                    {
                        break;
                    }
                    wake();
                    continue;
                }
                let result = decode(&path);
                let (finished, wait) = mpsc::sync_channel(0);
                if results_sender
                    .send(Decoded {
                        path,
                        result: Some(result),
                        _finished: Some(finished),
                    })
                    .is_err()
                {
                    break;
                }
                wake();
                let _ = wait.recv();
            }
            if initialized {
                unsafe { CoUninitialize() };
            }
        });
        Self {
            sender: Some(sender),
            results,
            worker: Some(worker),
            pending: HashSet::new(),
            failed: HashSet::new(),
            wanted: HashSet::new(),
            cache: HashMap::new(),
            bytes: 0,
            clock: 0,
            desired: [None, None,None,None],
            active: [None, None,None,None],
            targets,
        }
    }
    pub fn request(&mut self, paths: impl Iterator<Item = (Slot, PathBuf)>) {
        self.desired = [None, None,None,None];
        for (slot, path) in paths {
            self.desired[slot.index()] = Some(path);
        }
        self.wanted = self.desired.iter().flatten().cloned().collect();
        if let Ok(mut wanted) = self.targets.lock() {
            *wanted = self.wanted.clone();
        }
        for index in 0..4 {
            if self.desired[index].is_none() {
                if let Some(old) = self.active[index].take() {
                    if !self.active.iter().flatten().any(|path|path==&old) {
                        if let Some((picture, _)) = self.cache.remove(&old) {
                            self.bytes -= picture.bytes();
                        }
                    }
                }
            }
        }
        for index in 0..4 {
            if let Some(path) = &self.desired[index] {
                if self.cache.contains_key(path) {
                    self.active[index] = Some(path.clone());
                }
            }
        }
        self.failed.retain(|p| self.wanted.contains(p));
        for path in &self.wanted {
            self.clock += 1;
            if let Some((_, age)) = self.cache.get_mut(path) {
                *age = self.clock;
                continue;
            }
            if self.pending.contains(path) || self.failed.contains(path) {
                continue;
            }
            if let Some(sender) = &self.sender {
                match sender.try_send(path.clone()) {
                    Ok(()) => {
                        self.pending.insert(path.clone());
                    }
                    Err(TrySendError::Full(_)) => break,
                    Err(TrySendError::Disconnected(_)) => break,
                }
            }
        }
        if self.wanted.is_empty() {
            self.clear();
        }
    }
    pub fn poll(&mut self, device: &ID3D11Device) -> (bool, Vec<String>) {
        let mut changed = false;
        let mut errors = vec![];
        while let Ok(decoded) = self.results.try_recv() {
            self.pending.remove(&decoded.path);
            if !self.wanted.contains(&decoded.path) {
                continue;
            }
            let Some(result) = decoded.result else {
                continue;
            };
            match result {
                Ok((width, height, pixels)) => {
                    let needed = pixels.len();
                    // Replace that slot's old GPU frame before allocating its
                    // successor, retaining the other picture during decoding.
                    for index in 0..4 {
                        if self.desired[index].as_ref() == Some(&decoded.path) {
                            if let Some(old) = self.active[index].take() {
                                if !self.active.iter().flatten().any(|path|path==&old)
                                    && old != decoded.path
                                {
                                    if let Some((picture, _)) = self.cache.remove(&old) {
                                        self.bytes -= picture.bytes();
                                    }
                                }
                            }
                        }
                    }
                    while self.bytes + needed > GPU_BUDGET || self.cache.len() >= 4 {
                        let oldest = self
                            .cache
                            .iter()
                            .min_by_key(|(_, (_, age))| *age)
                            .map(|(path, _)| path.clone());
                        if let Some(path) = oldest {
                            if let Some((picture, _)) = self.cache.remove(&path) {
                                self.bytes -= picture.bytes();
                            }
                        } else {
                            break;
                        }
                    }
                    match Picture::image(device, width, height, &pixels) {
                        Ok(picture) => {
                            self.clock += 1;
                            self.bytes += picture.bytes();
                            for index in 0..4 {
                                if self.desired[index].as_ref() == Some(&decoded.path) {
                                    self.active[index] = Some(decoded.path.clone());
                                }
                            }
                            self.cache.insert(decoded.path, (picture, self.clock));
                            changed = true;
                        }
                        Err(error) => errors.push(error),
                    }
                }
                Err(error) => {
                    self.failed.insert(decoded.path);
                    errors.push(error);
                }
            }
        }
        // Queue the newest desired frame after stale results have drained.
        self.request(
            Slot::ALL
                .into_iter()
                .filter_map(|slot| self.desired[slot.index()].clone().map(|p| (slot, p)))
                .collect::<Vec<_>>()
                .into_iter(),
        );
        (changed, errors)
    }
    pub fn get(&self, path: &PathBuf) -> Option<&Picture> {
        self.cache.get(path).map(|(p, _)| p)
    }
    pub fn previous(&self, slot: Slot) -> Option<&Picture> {
        self.active[slot.index()].as_ref().and_then(|p| self.get(p))
    }
    pub fn clear(&mut self) {
        self.cache.clear();
        self.bytes = 0;
        self.failed.clear();
        self.active = [None, None,None,None];
    }
}
impl Drop for Images {
    fn drop(&mut self) {
        if let Ok(mut targets) = self.targets.lock() {
            targets.clear();
        }
        self.sender.take();
        // Release a blocked result sender before joining its decoder thread.
        let (_, replacement) = mpsc::sync_channel(1);
        let old = std::mem::replace(&mut self.results, replacement);
        drop(old);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

pub(super) fn decode(path: &PathBuf) -> Result<(u32, u32, Vec<u8>), String> {
    let attempt = || -> windows::core::Result<(u32, u32, Vec<u8>)> {
        unsafe {
            let factory: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
            let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let decoder = factory.CreateDecoderFromFilename(
                PCWSTR(wide.as_ptr()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,
            )?;
            let frame = decoder.GetFrame(0)?;
            let mut source: IWICBitmapSource = frame.cast()?;
            let mut orientation = PROPVARIANT::default();
            if let Ok(metadata) = frame.GetMetadataQueryReader() {
                if metadata
                    .GetMetadataByName(w!("/app1/ifd/{ushort=274}"), &mut orientation)
                    .is_ok()
                {
                    let value = if orientation.Anonymous.Anonymous.vt.0 == 18 {
                        orientation.Anonymous.Anonymous.Anonymous.uiVal
                    } else {
                        1
                    };
                    let transform = match value {
                        2 => WICBitmapTransformFlipHorizontal,
                        3 => WICBitmapTransformRotate180,
                        4 => WICBitmapTransformFlipVertical,
                        5 => WICBitmapTransformOptions(
                            WICBitmapTransformRotate90.0 | WICBitmapTransformFlipHorizontal.0,
                        ),
                        6 => WICBitmapTransformRotate90,
                        7 => WICBitmapTransformOptions(
                            WICBitmapTransformRotate270.0 | WICBitmapTransformFlipHorizontal.0,
                        ),
                        8 => WICBitmapTransformRotate270,
                        _ => WICBitmapTransformRotate0,
                    };
                    if transform != WICBitmapTransformRotate0 {
                        let rotator = factory.CreateBitmapFlipRotator()?;
                        rotator.Initialize(&source, transform)?;
                        source = rotator.cast()?;
                    }
                }
            }
            let _ = PropVariantClear(&mut orientation);
            let mut width = 0;
            let mut height = 0;
            source.GetSize(&mut width, &mut height)?;
            if width == 0 || height == 0 || width > 32768 || height > 32768 {
                return Err(windows::core::Error::from_hresult(
                    windows::Win32::Foundation::E_INVALIDARG,
                ));
            }
            let (target_width, target_height) = comparison_picture_size((width, height), None);
            if (target_width, target_height) != (width, height) {
                let scaler = factory.CreateBitmapScaler()?;
                scaler.Initialize(
                    &source,
                    target_width,
                    target_height,
                    WICBitmapInterpolationModeFant,
                )?;
                source = scaler.cast()?;
            }
            let converter = factory.CreateFormatConverter()?;
            converter.Initialize(
                &source,
                &GUID_WICPixelFormat64bppPRGBA,
                WICBitmapDitherTypeNone,
                None,
                0.,
                WICBitmapPaletteTypeCustom,
            )?;
            let mut pixels = vec![0; target_width as usize * target_height as usize * 8];
            converter.CopyPixels(std::ptr::null(), target_width * 8, &mut pixels)?;
            Ok((target_width, target_height, pixels))
        }
    };
    attempt().map_err(|e| {
        format!(
            "Could not decode the comparison image '{}': {e}",
            path.display()
        )
    })
}
use std::os::windows::ffi::OsStrExt;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{processes::arguments, test_support::Fixture};
    #[test]
    fn wic_premultiplied_16bit_preserves_alpha_and_applies_jpeg_orientation() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).unwrap();
        }
        let png = fixture.path("半透明.png");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "color=red@0.5:s=32x16,format=rgba",
            "-frames:v",
            "1",
        ]);
        args.push(png.as_os_str().into());
        fixture.ffmpeg(args);
        let (width, height, pixels) = decode(&png).unwrap();
        assert_eq!((width, height), (32, 16));
        let red = u16::from_le_bytes([pixels[0], pixels[1]]);
        let alpha = u16::from_le_bytes([pixels[6], pixels[7]]);
        assert!(
            red.abs_diff(alpha) <= 1,
            "WIC premultiplication may round by one 16-bit unit."
        );
        assert!(alpha > 0 && alpha < u16::MAX);
        let jpeg = fixture.path("回転.jpg");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=1:d=1",
            "-frames:v",
            "1",
        ]);
        args.push(jpeg.as_os_str().into());
        fixture.ffmpeg(args);
        let original = std::fs::read(&jpeg).unwrap();
        let exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut rotated = original[..2].to_vec();
        rotated.extend([0xff, 0xe1]);
        rotated.extend(((exif.len() + 2) as u16).to_be_bytes());
        rotated.extend(exif);
        rotated.extend(&original[2..]);
        std::fs::write(&jpeg, rotated).unwrap();
        let (width, height, _) = decode(&jpeg).unwrap();
        assert_eq!((width, height), (90, 160));
        unsafe {
            CoUninitialize();
        }
    }
}
