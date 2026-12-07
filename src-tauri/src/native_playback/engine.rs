//! Pinned libmpv ownership and its D3D11 render API. No window, path registry, or UI policy.
use super::types::{Control, ControlAction};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    ffi::{c_char, c_int, c_void, CStr, CString},
    fs::File,
    io::Read,
    marker::PhantomData,
    os::windows::ffi::OsStrExt,
    path::Path,
    ptr,
    rc::Rc,
    sync::{atomic::{AtomicBool, AtomicUsize, Ordering}, Arc, Mutex},
    thread::{self, ThreadId},
};
use windows_sys::Win32::{Foundation::FreeLibrary, System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32}};

const DLL_SHA256: &str = "94fb87247732c59915cd59808bc582e843a71c22214b7b6c1e5563aa8149cef4";
const FRAME_SAMPLE: u64 = 1 << 63;
const LOAD_REPLY: u64 = 1 << 62;
const EVENT_BATCH_LIMIT: usize = 64;
const FORMAT_STRING: c_int = 1;
const FORMAT_FLAG: c_int = 3;
const FORMAT_DOUBLE: c_int = 5;

#[repr(C)]
struct Event { id: c_int, error: c_int, userdata: u64, data: *mut c_void }
#[repr(C)]
struct Property { name: *const c_char, format: c_int, data: *mut c_void }
#[repr(C)]
struct EndFile { reason: c_int, error: c_int }
#[repr(C)]
struct RenderParam { kind: c_int, data: *mut c_void }
#[repr(C)]
#[derive(Default)]
struct RenderInfo { flags: u64, target_time: i64 }
type Wake = Arc<dyn Fn() + Send + Sync>;
struct Callback(Wake);
/// Return to the command worker even if mpv continuously produces more events.
/// A nonempty native queue may not raise another edge, so explicitly re-arm it.
fn drain_bounded(mut next: impl FnMut() -> bool, wake: impl FnOnce()) {
    for _ in 0..EVENT_BATCH_LIMIT { if !next() { return; } }
    wake();
}
unsafe extern "C" fn wake_callback(data: *mut c_void) {
    if !data.is_null() {
        let callback = &*(data as *const Callback);
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (callback.0)()));
    }
}

struct Api {
    create: unsafe extern "C" fn() -> *mut c_void,
    initialize: unsafe extern "C" fn(*mut c_void) -> c_int,
    terminate: unsafe extern "C" fn(*mut c_void),
    option: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int,
    set_node: unsafe extern "C" fn(*mut c_void,*const c_char,c_int,*mut c_void)->c_int,
    set_string: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int,
    command: unsafe extern "C" fn(*mut c_void, u64, *const *const c_char) -> c_int,
    get: unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int,
    get_async: unsafe extern "C" fn(*mut c_void, u64, *const c_char, c_int) -> c_int,
    observe: unsafe extern "C" fn(*mut c_void, u64, *const c_char, c_int) -> c_int,
    wait: unsafe extern "C" fn(*mut c_void, f64) -> *const Event,
    wake: unsafe extern "C" fn(*mut c_void, Option<unsafe extern "C" fn(*mut c_void)>, *mut c_void),
    error: unsafe extern "C" fn(c_int) -> *const c_char,
    free: unsafe extern "C" fn(*mut c_void),
    free_node: unsafe extern "C" fn(*mut c_void),
    render_create: unsafe extern "C" fn(*mut *mut c_void, *mut c_void, *mut RenderParam) -> c_int,
    render_free: unsafe extern "C" fn(*mut c_void),
    render_wake: unsafe extern "C" fn(*mut c_void, Option<unsafe extern "C" fn(*mut c_void)>, *mut c_void),
    render_update: unsafe extern "C" fn(*mut c_void) -> u64,
    render_info: unsafe extern "C" fn(*mut c_void, RenderParam) -> c_int,
    render: unsafe extern "C" fn(*mut c_void, *mut RenderParam) -> c_int,
}

/// One app-owned runtime. It must outlive every core and render context.
pub struct MpvRuntime { library: usize, api: Api, cores: AtomicUsize }
unsafe impl Send for MpvRuntime {}
unsafe impl Sync for MpvRuntime {}
impl MpvRuntime {
    pub fn load(path: &Path) -> Result<Arc<Self>, String> {
        Self::load_cancellable(path, &AtomicBool::new(false))
    }
    pub fn load_cancellable(path: &Path, cancelled: &AtomicBool) -> Result<Arc<Self>, String> {
        if !path.is_absolute() { return Err("The native playback library path must be absolute.".into()); }
        let mut file = File::open(path).map_err(|e| format!("Could not open native playback library: {e}"))?;
        let mut digest = Sha256::new(); let mut buffer = [0; 65536];
        loop {
            if cancelled.load(Ordering::Acquire) { return Err("Native playback initialization was cancelled.".into()); }
            let length = file.read(&mut buffer).map_err(|e| e.to_string())?; if length == 0 { break; } digest.update(&buffer[..length]);
        }
        if format!("{:x}", digest.finalize()) != DLL_SHA256 { return Err("The native playback library does not match the verified mpv 0.42 LGPL build.".into()); }
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let library = unsafe { LoadLibraryExW(wide.as_ptr(), ptr::null_mut(), LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32) };
        if library.is_null() { return Err(format!("Could not load native playback library: {}", std::io::Error::last_os_error())); }
        unsafe fn symbol<T: Copy>(library: usize, name: &str) -> Result<T, String> {
            let name = CString::new(name).unwrap();
            let value = GetProcAddress(library as _, name.as_ptr() as _).ok_or_else(|| format!("Missing native playback function {}", name.to_string_lossy()))?;
            Ok(std::mem::transmute_copy(&value))
        }
        let load = || unsafe { Ok::<_, String>(Api {
            create: symbol(library as usize, "mpv_create")?, initialize: symbol(library as usize, "mpv_initialize")?,
            terminate: symbol(library as usize, "mpv_terminate_destroy")?, option: symbol(library as usize, "mpv_set_option_string")?,
            set_node:symbol(library as usize,"mpv_set_property")?,
            set_string: symbol(library as usize, "mpv_set_property_string")?, command: symbol(library as usize, "mpv_command_async")?,
            get: symbol(library as usize, "mpv_get_property")?, get_async: symbol(library as usize, "mpv_get_property_async")?,
            observe: symbol(library as usize, "mpv_observe_property")?, wait: symbol(library as usize, "mpv_wait_event")?,
            wake: symbol(library as usize, "mpv_set_wakeup_callback")?, error: symbol(library as usize, "mpv_error_string")?,
            free: symbol(library as usize, "mpv_free")?,
            free_node: symbol(library as usize, "mpv_free_node_contents")?,
            render_create: symbol(library as usize, "mpv_render_context_create")?, render_free: symbol(library as usize, "mpv_render_context_free")?,
            render_wake: symbol(library as usize, "mpv_render_context_set_update_callback")?, render_update: symbol(library as usize, "mpv_render_context_update")?,
            render_info: symbol(library as usize, "mpv_render_context_get_info")?, render: symbol(library as usize, "mpv_render_context_render")?,
        }) };
        match load() {
            Ok(api) => Ok(Arc::new(Self { library: library as usize, api, cores: AtomicUsize::new(0) })),
            Err(error) => { unsafe { FreeLibrary(library); } Err(error) }
        }
    }

    pub fn create_core(self: &Arc<Self>, wake: Wake) -> Result<Arc<MpvCore>, String> {
        self.create_core_options(wake, &[])
    }
    fn create_core_options(self: &Arc<Self>, wake: Wake, extra: &[(&str, &str)]) -> Result<Arc<MpvCore>, String> {
        self.cores.try_update(Ordering::AcqRel, Ordering::Acquire, |count| (count < 4).then_some(count + 1))
            .map_err(|_| "Only four playback engines may be active.".to_string())?;
        let handle = unsafe { (self.api.create)() };
        if handle.is_null() { self.cores.fetch_sub(1, Ordering::AcqRel); return Err("Could not create native playback engine.".into()); }
        let initialized = (|| {
            for (key, value) in [
                ("config", "no"), ("load-scripts", "no"), ("terminal", "no"), ("vo", "libmpv"), ("pause", "yes"),
                // This is an intermediate texture, not a window. The compositor's
                // source-aspect image rectangle owns the final fit. Decoder-side
                // bars at rounded texture sizes would leak into sampled margins.
                ("keepaspect", "no"),
                ("hwdec", "auto-safe"), ("vd-lavc-threads", "4"), ("cache", "no"), ("demuxer-max-bytes", "32MiB"),
                ("demuxer-max-back-bytes", "0"), ("demuxer-readahead-secs", "0"), ("volume-max", "200"),
                ("background", "none"), ("keep-open", "yes"), ("hr-seek", "yes"), ("hr-seek-framedrop", "no"),
            ] { self.check(unsafe { (self.api.option)(handle, cstring(key)?.as_ptr(), cstring(value)?.as_ptr()) })?; }
            for (key, value) in extra { self.check(unsafe { (self.api.option)(handle, cstring(key)?.as_ptr(), cstring(value)?.as_ptr()) })?; }
            self.check(unsafe { (self.api.initialize)(handle) })
        })();
        if let Err(error) = initialized { unsafe { (self.api.terminate)(handle); } self.cores.fetch_sub(1, Ordering::AcqRel); return Err(error); }
        let callback = Box::new(Callback(wake));
        let core = Arc::new(MpvCore { handle: handle as usize, runtime: self.clone(), callback,
            state: Mutex::new(CoreState::default()), polling: Mutex::new(()), renderer: AtomicBool::new(false) });
        unsafe { (self.api.wake)(handle, Some(wake_callback), &*core.callback as *const _ as _); }
        // Presented-frame get_async samples own the clock; an unconsumed
        // time-pos observer only adds wakeups. Keep the other wire IDs stable.
        for (id, name) in [(2, "pause"), (3, "paused-for-cache"), (4, "seeking"), (5, "eof-reached")] {
            self.check(unsafe { (self.api.observe)(handle, id, cstring(name)?.as_ptr(), FORMAT_FLAG) })?;
        }
        self.check(unsafe{(self.api.observe)(handle,6,c"demuxer-cache-state".as_ptr(),6)})?;
        Ok(core)
    }
    fn check(&self, result: c_int) -> Result<(), String> {
        if result >= 0 { Ok(()) } else { Err(unsafe { CStr::from_ptr((self.api.error)(result)) }.to_string_lossy().into_owned()) }
    }
}
impl Drop for MpvRuntime { fn drop(&mut self) { unsafe { FreeLibrary(self.library as _); } } }

fn cstring(value: &str) -> Result<CString, String> { CString::new(value).map_err(|_| "Native playback text contains an invalid NUL character.".into()) }
fn normal_path(value: &str) -> String { value.replace('\\', "/").trim_start_matches("//?/").to_lowercase() }

#[derive(Clone, Debug)]
pub struct LoadOptions {
    pub network:Option<crate::remote_streams::Network>,
    pub performance: crate::performance::Preferences, pub width:u32, pub height:u32,
    pub time: f64, pub paused: bool, pub muted: bool, pub volume: f64, pub speed: f64, pub codec: String }
impl Default for LoadOptions { fn default() -> Self { Self { network:None,performance:Default::default(), width:0,height:0, time: 0.0, paused: true, muted: false, volume: 1.0, speed: 1.0, codec: String::new() } } }
#[derive(Clone, Debug, Default)]
pub struct EngineSnapshot { pub time: f64, pub duration: f64, pub fps: f64, pub paused: bool, pub settling: bool, pub buffering: bool, pub ended: bool, pub ready: bool }
#[derive(Debug)]
pub enum EngineEvent {
    Buffered(super::buffer::Buffered),
    Loaded { duration: f64, fps: f64 }, Paused { paused:bool, settling:bool }, Buffering(bool), Ended, Error(String),
    CommandReply { command_id: u64, result: Result<(), String> },
    Presented { revision: u64, time: f64, ack_id: Option<u64>, settling:bool },
}
#[derive(Clone, Copy, Debug)]
pub struct FramePresentation { pub revision: u64, request_id:u64, seek_epoch:u64, render_start: std::time::Instant, render_end: std::time::Instant }
#[derive(Clone, Copy)]
struct Presentation { revision: u64, request_id: u64, seek_epoch: u64 }
#[derive(Default)]
struct CoreState {
    snapshot: EngineSnapshot, path: String, request_id: u64, seek_epoch: u64, loaded: bool,
    seeking: bool, stalled: bool, seek_complete: bool,
    resample_seek:bool,
    pending_ack: Option<u64>, rendered_revision: u64, presented: Option<Presentation>,
    sample_pending: Option<(u64, Presentation)>, sample_id: u64,
    commands: HashMap<u64, (u64, u64)>,
    backward: bool, range: Option<(f64, f64)>,
    pause_revision: Option<u64>,
    forward_policy: ForwardPolicy,
    pacing: super::pacing::Pacing,
    cache_emitted:Option<std::time::Instant>,
    cache_pending:Option<super::buffer::Buffered>,
}
use super::cache_policy::ForwardPolicy;
impl CoreState {
    // A delayed time-pos reply can outlive its source. Only its owner may
    // consume the pending sample of a newly loaded or paused picture.
    fn take_sample(&mut self, id: u64) -> Option<Presentation> {
        if self.sample_pending.as_ref()?.0 != id { return None; }
        self.sample_pending.take().map(|(_, picture)| picture)
    }

    fn pause_changed(&mut self, paused:bool) {
        if !paused && self.snapshot.paused { self.pacing.restart(); }
        if paused && !self.snapshot.paused {
            self.pause_revision=Some(self.rendered_revision+1);
            self.snapshot.settling=true;
        } else if !paused { self.pause_revision=None;self.snapshot.settling=false; }
        self.snapshot.paused=paused;
    }
    fn presented_pause(&mut self, revision:u64) {
        if self.pause_revision.is_some_and(|minimum|revision>=minimum) {
            self.pause_revision=None;self.snapshot.settling=false;
        }
    }
}

/// Normal commands/events belong to the service control worker. Async frame sampling is render-safe.
pub struct MpvCore {
    handle: usize, runtime: Arc<MpvRuntime>, callback: Box<Callback>, state: Mutex<CoreState>,
    polling: Mutex<()>, renderer: AtomicBool,
}
unsafe impl Send for MpvCore {}
unsafe impl Sync for MpvCore {}
impl MpvCore {
    fn raw(&self) -> *mut c_void { self.handle as _ }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        self.runtime.check(unsafe { (self.runtime.api.set_string)(self.raw(), cstring(name)?.as_ptr(), cstring(value)?.as_ptr()) })
    }
    fn linear_volume(&self, gain: f64) -> Result<(), String> {
        // mpv's percentage control is perceptual, whereas FRAME's slider is an
        // amplitude multiplier. Keep its native percentage fixed and use dB gain.
        self.set("volume-gain", &if gain > 0.0 { (20.0 * gain.log10()).to_string() } else { "0".into() })?;
        self.set("volume", if gain > 0.0 { "100" } else { "0" })
    }
    fn command(&self, id: u64, arguments: &[&str]) -> Result<(), String> {
        let values: Vec<CString> = arguments.iter().map(|value| cstring(value)).collect::<Result<_, _>>()?;
        let pointers: Vec<*const c_char> = values.iter().map(|value| value.as_ptr()).chain(Some(ptr::null())).collect();
        self.runtime.check(unsafe { (self.runtime.api.command)(self.raw(), id, pointers.as_ptr()) })
    }
    fn direction(&self, backward: bool) -> Result<(), String> {
        // Reverse demuxing needs a bounded packet cache. Keep ordinary playback's
        // source-specific forward policy once the direction returns forward.
        if backward {
            self.set("cache", "yes")?;
            self.set("cache-pause", "no")?;
            let policy=self.state.lock().unwrap().forward_policy;
            self.set("demuxer-max-bytes", &format!("{}MiB",policy.reverse_packet_mib))?;
            self.set("demuxer-max-back-bytes", &format!("{}MiB",policy.reverse_packet_mib))?;
            self.set("demuxer-readahead-secs", "2")?;
            // A 60-frame 4K 4:2:0 GOP is about 712 MiB decoded. A smaller
            // queue silently discards its early frames during reversal.
            self.set("video-reversal-buffer", &format!("{}MiB",policy.reverse_mib))?;
            self.set("demuxer-backward-playback-step", "1")?;
            self.set("hwdec", "no")?;
        }
        self.state.lock().unwrap().backward = backward;
        self.apply_range()?;
        self.set("play-direction", if backward { "backward" } else { "forward" })?;
        if !backward {
            let policy=self.state.lock().unwrap().forward_policy;
            self.set("hwdec", if policy.queue_frames>0 {"no"}else{"auto-safe"})?;
            self.set("cache", if policy.ahead_seconds>0{"yes"}else{"no"})?;
            // Keep open/seek immediate. After a real input and output underrun,
            // let the demuxer regain a short lead before resuming the clock.
            self.set("cache-pause-initial", "no")?;
            self.set("cache-pause-wait", "0.2")?;
            self.set("cache-pause", if policy.recover_underruns { "yes" } else { "no" })?;
            self.set("cache-secs", &policy.ahead_seconds.to_string())?;
            self.set("vd-lavc-threads", &policy.threads.to_string())?;
            self.set("demuxer-max-bytes", &format!("{}MiB",policy.packet_mib))?;
            self.set("demuxer-max-back-bytes", &format!("{}MiB",policy.back_mib))?;
            self.set("demuxer-donate-buffer", "yes")?;
            self.set("demuxer-readahead-secs", &policy.ahead_seconds.to_string())?;
        }
        Ok(())
    }
    fn apply_range(&self) -> Result<(), String> {
        let (backward, range) = { let state = self.state.lock().unwrap(); (state.backward, state.range) };
        self.set("start", "none")?;
        if let Some((start, end)) = range {
            // mpv's end follows the directed clock. Keep the lower endpoint
            // inclusive in reverse, and the upper endpoint exclusive forward.
            self.set("end", &if backward { (start - 0.0001).max(0.) } else { end }.to_string())
        } else { self.set("end", "none") }
    }
    fn number(&self, name: &str) -> Option<f64> {
        let mut value = 0.0_f64;
        let result = unsafe { (self.runtime.api.get)(self.raw(), cstring(name).ok()?.as_ptr(), FORMAT_DOUBLE, &mut value as *mut _ as _) };
        (result >= 0 && value.is_finite()).then_some(value)
    }
    fn flag(&self, name: &str) -> Option<bool> {
        let mut value = 0;
        let result = unsafe { (self.runtime.api.get)(self.raw(), cstring(name).ok()?.as_ptr(), FORMAT_FLAG, &mut value as *mut _ as _) };
        (result >= 0).then_some(value != 0)
    }
    fn current_path(&self) -> Option<String> {
        self.text("path").map(|text|normal_path(&text))
    }
    fn text(&self,name:&str)->Option<String>{
        let mut value: *mut c_char = ptr::null_mut();
        let result = unsafe { (self.runtime.api.get)(self.raw(), cstring(name).ok()?.as_ptr(), FORMAT_STRING, &mut value as *mut _ as _) };
        if result < 0 || value.is_null() { return None; }
        // mpv_get_property allocates strings; the API's mpv_free must release them.
        let text = unsafe { CStr::from_ptr(value) }.to_string_lossy().into_owned();
        unsafe { (self.runtime.api.free)(value as _); }
        Some(text)
    }
    pub fn diagnostics(&self)->serde_json::Value{
        let snapshot=self.snapshot();let state=self.state.lock().unwrap();let id=state.request_id;let revision=state.rendered_revision;let policy=state.forward_policy;let pacing=state.pacing.summary();drop(state);
        serde_json::json!({"presentationPacing":pacing,"recoverUnderruns":self.flag("cache-pause"),"recoverySeconds":self.number("cache-pause-wait"),"requestId":id,"time":snapshot.time,"renderedRevision":revision,"hwdec":self.text("hwdec-current"),"videoCodec":self.text("video-codec"),"decoderDrops":self.number("decoder-frame-drop-count"),"outputDrops":self.number("frame-drop-count"),"demuxerRate":self.number("demuxer-cache-state/raw-input-rate"),"decoderThreads":self.number("vd-lavc-threads"),"cacheEnabled":self.text("cache"),"readAheadSeconds":self.number("demuxer-readahead-secs"),"forwardCacheBytes":self.number("demuxer-max-bytes"),"backCacheBytes":self.number("demuxer-max-back-bytes"),"cacheReservationMiB":policy.reserved_mib,"predecodeFrames":policy.queue_frames,"predecodeReservationMiB":policy.queue_mib,"cachedPacketBytes":self.cached_packet_bytes()})
    }
    fn cached_packet_usage(&self)->Option<(u64,u64)> {
        let mut node=super::node::Node {format:0,data:super::node::Data{int64:0}};
        let pointer=&mut node as *mut super::node::Node as *mut c_void;
        let result=unsafe{(self.runtime.api.get)(self.raw(),c"demuxer-cache-state".as_ptr(),6,pointer)};
        let bytes=if result>=0 {unsafe{super::buffer::total_bytes(pointer).zip(super::buffer::forward_bytes(pointer))}}else{None};
        unsafe{(self.runtime.api.free_node)(pointer);}
        bytes
    }
    fn cached_packet_bytes(&self)->Option<u64> {self.cached_packet_usage().map(|(total,_)|total)}
    pub(super) fn cache_demand(&self) -> super::cache_budget::Demand { self.state.lock().unwrap().forward_policy.demand() }
    pub(super) fn cache_reservation(&self) -> usize { self.state.lock().unwrap().forward_policy.reserved_mib }
    pub(super) fn resize_cache(&self, reserved_mib:usize) -> Result<(),String> {
        let (old,backward)={let state=self.state.lock().unwrap();(state.forward_policy,state.backward)};
        if old.reserved_mib==reserved_mib {return Ok(());}
        let next=old.with_reservation(reserved_mib);
        if !backward {self.set("demuxer-max-back-bytes",&format!("{}MiB",next.back_mib))?;}
        self.state.lock().unwrap().forward_policy=next;
        Ok(())
    }
    pub(super) fn cache_reclaimed(&self)->bool {
        let state=self.state.lock().unwrap();let policy=state.forward_policy;
        if !state.loaded {return true;}
        let packet_budget=if state.backward {2*policy.reverse_packet_mib}else{policy.reserved_mib-policy.queue_mib};
        drop(state);
        let allowed=(packet_budget+16)as u64*1_048_576;
        self.cached_packet_bytes().is_some_and(|bytes|bytes<=allowed)
    }
    pub fn load(&self, path: &Path, request_id: u64, options: LoadOptions) -> Result<(), String> {
        let policy=ForwardPolicy::for_source(path,&options.codec,options.network.is_some(),&options.performance,thread::available_parallelism().map(usize::from).unwrap_or(4)).with_predecode(options.width,options.height);
        self.load_with_policy(path,request_id,options,policy)
    }
    pub(super) fn load_with_policy(&self,path:&Path,request_id:u64,options:LoadOptions,forward_policy:ForwardPolicy)->Result<(),String>{
        if !options.time.is_finite() || options.time < 0.0 || !options.volume.is_finite() || !(0.0..=2.0).contains(&options.volume)
            || !options.speed.is_finite() || !(0.05..=16.0).contains(&options.speed) { return Err("The native playback options are invalid.".into()); }
        let path = path.to_str().ok_or("Native playback requires a valid Unicode path.")?;
        { let mut state = self.state.lock().unwrap(); let sample_id = state.sample_id; let rendered_revision = state.rendered_revision;
            *state = CoreState { request_id, path: normal_path(path), seek_complete: false, sample_id, rendered_revision,forward_policy,
            snapshot: EngineSnapshot { paused: options.paused, buffering: true, ..Default::default() }, ..Default::default() }; }
        let headers=options.network.as_ref().map(|n|n.headers.clone()).unwrap_or_default();
        let audio:Vec<String>=options.network.as_ref().and_then(|n|n.audio.clone()).into_iter().collect();
        for (name,values) in [("http-header-fields",headers),("audio-files",audio)] {
            super::node::string_list(&values,|node|self.runtime.check(unsafe{(self.runtime.api.set_node)(self.raw(),cstring(name)?.as_ptr(),6,node)}))?;
        }
        self.set("network-timeout","15")?;
        self.set("pause", if options.paused { "yes" } else { "no" })?;
        self.set("vd-queue-enable",if forward_policy.queue_frames>0{"yes"}else{"no"})?;
        if forward_policy.queue_frames>0 {
            self.set("vd-queue-max-samples",&forward_policy.queue_frames.to_string())?;
            self.set("vd-queue-max-bytes",&format!("{}MiB",forward_policy.queue_mib-forward_policy.queue_frame_mib))?;
            self.set("vd-queue-max-secs","0")?;
        }
        self.direction(false)?;
        self.set("start", "none")?;
        self.set("end", "none")?;
        self.set("ab-loop-a", "no")?;
        self.set("ab-loop-b", "no")?;
        self.set("mute", if options.muted { "yes" } else { "no" })?;
        self.linear_volume(options.volume)?;
        self.set("speed", &options.speed.to_string())?;
        self.set("vd-lavc-o", if options.codec == "prores" { "thread_type=slice" } else { "" })?;
        self.command(LOAD_REPLY | request_id, &["loadfile", path, "replace", "-1", &format!("start={:.9}", options.time)])
    }
    pub fn snapshot(&self) -> EngineSnapshot { self.state.lock().unwrap().snapshot.clone() }
    /// Interrupt an asynchronous load/decode before render-context destruction.
    pub fn stop(&self) { let _ = self.command(0, &["stop"]); }
    pub fn control(&self, control: &Control) -> Result<(), String> {
        { let mut state = self.state.lock().unwrap();
            if state.request_id != control.request_id { return Ok(()); }
            if state.commands.len() >= 64 { return Err("Too many pending native playback operations.".into()); }
            if matches!(control.action, ControlAction::Seek | ControlAction::Step | ControlAction::Direction) {
                state.cache_emitted=None;state.cache_pending=None;
                state.pacing.restart();
                state.seek_epoch += 1; state.pending_ack = Some(control.command_id);
                state.resample_seek=matches!(control.action,ControlAction::Seek);
                // Forward stepping consumes the next decoded frame without seeking.
                state.seek_complete = matches!(control.action, ControlAction::Step) && control.value.is_some_and(|v| v > 0.0);
            }
            let request = state.request_id; let epoch = state.seek_epoch;
            state.commands.insert(control.command_id, (request, epoch));
        }
        let finite = |value: Option<f64>| value.filter(|v| v.is_finite()).ok_or_else(|| "The native playback value is invalid.".to_string());
        let result = (|| { match control.action {
            ControlAction::Pause => self.command(control.command_id, &["set", "pause", if control.enabled.unwrap_or(true) { "yes" } else { "no" }]),
            ControlAction::Seek => { let value = finite(control.value)?.max(0.0); self.command(control.command_id, &["seek", &value.to_string(), "absolute+exact"]) },
            ControlAction::Step => { self.set("pause", "yes")?; if finite(control.value)? < 0.0 {
                self.command(control.command_id, &["frame-step", "-1", "seek"])
            } else { self.command(control.command_id, &["frame-step", "1", "mute"]) } },
            ControlAction::Speed => { let value = finite(control.value)?; if !(0.05..=16.0).contains(&value) { return Err("Native playback speed is out of range.".into()); } self.command(control.command_id, &["set", "speed", &value.to_string()]) },
            ControlAction::Volume => { let value = finite(control.value)?; if !(0.0..=2.0).contains(&value) { return Err("Native playback volume is out of range.".into()); } self.linear_volume(value)?; self.command(control.command_id, &["ignore"]) },
            ControlAction::Mute => self.command(control.command_id, &["set", "mute", if control.enabled.unwrap_or(false) { "yes" } else { "no" }]),
            ControlAction::Direction => {
                let direction = finite(control.value)?;
                if direction != 1. && direction != -1. { return Err("The native playback direction is invalid.".into()); }
                let position = self.snapshot().time;
                self.direction(direction < 0.)?;
                // Reinitializing the decoder/cache can move mpv's implicit
                // restart point. Restore the last presented original PTS.
                if direction < 0. { self.command(control.command_id, &["ignore"]) }
                else { self.command(control.command_id, &["seek", &position.to_string(), "absolute+exact"]) }
            }
            ControlAction::Range => {
                let start = finite(control.start)?; let end = finite(control.end)?;
                if start < 0. || end <= start { return Err("Native playback boundaries are invalid.".into()); }
                self.state.lock().unwrap().range = Some((start, end));
                self.apply_range()?;
                if control.enabled.unwrap_or(false) {
                    self.set("ab-loop-a", &start.to_string())?; self.set("ab-loop-b", &end.to_string())?;
                } else { self.set("ab-loop-a", "no")?; self.set("ab-loop-b", "no")?; }
                self.command(control.command_id, &["ignore"])
            }
            ControlAction::Loop => {
                if control.enabled.unwrap_or(false) {
                    let start = finite(control.start)?; let end = finite(control.end)?;
                    if start < 0.0 || end <= start { return Err("Native loop boundaries are invalid.".into()); }
                    self.set("ab-loop-a", &start.to_string())?; self.set("ab-loop-b", &end.to_string())?;
                } else { self.set("ab-loop-a", "no")?; self.set("ab-loop-b", "no")?; }
                self.command(control.command_id, &["ignore"])
            }
        } })();
        if result.is_err() { let mut state = self.state.lock().unwrap(); state.commands.remove(&control.command_id); if state.pending_ack == Some(control.command_id) { state.pending_ack = None; } }
        result
    }
    fn schedule_sample(&self) {
        let next = { let mut state = self.state.lock().unwrap();
            if state.sample_pending.is_some() { return; }
            let Some(presentation) = state.presented else { return; };
            if presentation.request_id != state.request_id || presentation.seek_epoch != state.seek_epoch || !state.loaded { return; }
            state.sample_id += 1; let id = FRAME_SAMPLE | state.sample_id;
            state.sample_pending = Some((id, presentation)); (id, presentation)
        };
        let result = unsafe { (self.runtime.api.get_async)(self.raw(), next.0, c"time-pos".as_ptr(), FORMAT_DOUBLE) };
        if result < 0 { self.state.lock().unwrap().take_sample(next.0); }
    }
    /// Call only after the compositor successfully presents this renderer's texture.
    pub fn frame_presented(&self, frame: FramePresentation) {
        let submitted = std::time::Instant::now();
        {
            let mut state = self.state.lock().unwrap();
            if frame.revision > state.rendered_revision || frame.request_id!=state.request_id || frame.seek_epoch!=state.seek_epoch { return; }
            if state.loaded && !state.snapshot.paused && !state.seeking && !state.backward && !state.snapshot.ended {
                state.pacing.record(frame.render_start, frame.render_end, submitted);
            }
            state.presented = Some(Presentation { revision:frame.revision, request_id:frame.request_id, seek_epoch:frame.seek_epoch });
        }
        self.schedule_sample();
    }
    pub fn has_pending_cache(&self)->bool {let state=self.state.lock().unwrap();state.loaded&&state.cache_pending.is_some()}
    pub fn drain_events(&self) -> Vec<EngineEvent> {
        let _single_reader = self.polling.lock().unwrap(); let mut output = Vec::new();
        drain_bounded(|| {
            let event = unsafe { &*(self.runtime.api.wait)(self.raw(), 0.0) };
            if event.id == 0 { return false; }
            match event.id {
                3 if event.userdata & FRAME_SAMPLE != 0 => {
                    let mut repeat = false;
                    { let mut state = self.state.lock().unwrap();
                        if let Some(presentation) = state.take_sample(event.userdata) {
                            if presentation.request_id == state.request_id && presentation.seek_epoch == state.seek_epoch && state.loaded && event.error >= 0 && !event.data.is_null() {
                                let property = unsafe { &*(event.data as *const Property) };
                                if property.format == FORMAT_DOUBLE && !property.data.is_null() {
                                    let time = unsafe { *(property.data as *const f64) };
                                    if time.is_finite() {
                                        state.snapshot.time = time.max(0.0); state.snapshot.ready = true;
                                        state.presented_pause(presentation.revision);
                                        state.snapshot.buffering = state.seeking || state.stalled;
                                        let ack_id = if state.seek_complete { state.pending_ack.take() } else { None };
                                        output.push(EngineEvent::Presented { revision: presentation.revision, time: state.snapshot.time, ack_id, settling:state.snapshot.settling });
                                    }
                                }
                            }
                            repeat = state.presented.is_some_and(|latest| latest.revision > presentation.revision || latest.request_id != presentation.request_id || latest.seek_epoch != presentation.seek_epoch);
                        }
                    }
                    if repeat { self.schedule_sample(); }
                }
                5 => {
                    if event.userdata & LOAD_REPLY != 0 {
                        if event.error < 0 && (event.userdata & !LOAD_REPLY) == self.state.lock().unwrap().request_id { output.push(EngineEvent::Error(self.runtime.check(event.error).unwrap_err())); }
                    } else {
                        let pending = self.state.lock().unwrap().commands.remove(&event.userdata);
                        if pending.is_some() { output.push(EngineEvent::CommandReply { command_id: event.userdata, result: self.runtime.check(event.error) }); }
                    }
                }
                7 => {
                    if !event.data.is_null() {
                        let end = unsafe { &*(event.data as *const EndFile) };
                        if end.reason == 4 { output.push(EngineEvent::Error(self.runtime.check(end.error).err().unwrap_or_else(|| "Native decoding failed.".into()))); }
                    }
                }
                8 => {
                    let matches = self.current_path().is_some_and(|path| path == self.state.lock().unwrap().path);
                    if matches {
                        let duration = self.number("duration").unwrap_or(0.0); let fps = self.number("container-fps").filter(|v| *v > 0.0).unwrap_or(30.0);
                        let mut state = self.state.lock().unwrap(); state.loaded = true; state.snapshot.duration = duration; state.snapshot.fps = fps;
                        output.push(EngineEvent::Loaded { duration, fps });
                        drop(state);
                        self.schedule_sample();
                    }
                }
                20 => { let mut state = self.state.lock().unwrap(); if state.loaded { state.seeking = true; output.push(EngineEvent::Buffering(true)); } }
                21 => {
                    let ended = self.flag("eof-reached");
                    let mut state = self.state.lock().unwrap();
                    if state.loaded {
                        state.seeking = false; state.seek_complete = true;
                        if let Some(ended) = ended { state.snapshot.ended = ended; }
                        output.push(EngineEvent::Buffering(state.stalled));
                    }
                    let awaiting_seek=state.pending_ack.is_some()&&state.resample_seek;
                    drop(state);
                    // A paused picture can reach the GPU before PLAYBACK_RESTART.
                    // Sample that presented picture again so its final seek ack
                    // is not left waiting for a render callback that never comes.
                    if awaiting_seek {self.schedule_sample();}
                }
                22 if !event.data.is_null() => {
                    let property = unsafe { &*(event.data as *const Property) };
                    if property.data.is_null() { return true; }
                    // With audio, keep-open can pause after EOF without another
                    // eof-reached observer change. Read the actual flag once at
                    // that transition; never infer EOF from an estimated clock.
                    if event.userdata==6&&property.format==6 {self.state.lock().unwrap().cache_pending=Some(unsafe{super::buffer::read(property.data)});return true;}
                    let paused_at_eof = event.userdata == 2 && property.format == FORMAT_FLAG
                        && unsafe { *(property.data as *const c_int) } != 0 && self.flag("eof-reached") == Some(true);
                    let mut state = self.state.lock().unwrap(); if !state.loaded { return true; }
                    match event.userdata {
                        2 if property.format == FORMAT_FLAG => {
                            let paused = unsafe { *(property.data as *const c_int) } != 0;
                            // A pause property precedes the last video presentation.
                            state.pause_changed(paused);
                            output.push(EngineEvent::Paused { paused, settling:state.snapshot.settling });
                        }
                        3 if property.format == FORMAT_FLAG => { state.stalled = unsafe { *(property.data as *const c_int) } != 0; state.snapshot.buffering = state.stalled || state.seeking; output.push(EngineEvent::Buffering(state.snapshot.buffering)); }
                        4 if property.format == FORMAT_FLAG => {
                            state.seeking = unsafe { *(property.data as *const c_int) } != 0;
                            if state.seeking {state.pacing.restart();}
                        }
                        5 if property.format == FORMAT_FLAG => { state.snapshot.ended = unsafe { *(property.data as *const c_int) } != 0; if state.snapshot.ended { output.push(EngineEvent::Ended); } }
                        _ => {}
                    }
                    if paused_at_eof && !state.snapshot.ended { state.snapshot.ended = true; output.push(EngineEvent::Ended); }
                }
                24 => output.push(EngineEvent::Error("The native playback event queue overflowed.".into())),
                _ => {}
            }
            true
        }, || (self.callback.0)());
        {let mut state=self.state.lock().unwrap();let now=std::time::Instant::now();if state.loaded&&state.cache_pending.is_some()&&state.cache_emitted.is_none_or(|at|now.duration_since(at).as_millis()>=250){state.cache_emitted=Some(now);output.push(EngineEvent::Buffered(state.cache_pending.take().unwrap()));}}
        output
    }
    pub fn create_renderer(self: &Arc<Self>, device: *mut c_void, wake: Wake) -> Result<MpvRenderer, String> {
        if device.is_null() { return Err("The native playback graphics device is missing.".into()); }
        if self.renderer.swap(true, Ordering::AcqRel) { return Err("This native engine already has a renderer.".into()); }
        let mut context = ptr::null_mut(); let mut device = device;
        let mut params = [RenderParam { kind: 1, data: c"d3d11".as_ptr() as _ }, RenderParam { kind: 21, data: &mut device as *mut _ as _ }, RenderParam { kind: 0, data: ptr::null_mut() }];
        let result = unsafe { (self.runtime.api.render_create)(&mut context, self.raw(), params.as_mut_ptr()) };
        if result < 0 { self.renderer.store(false, Ordering::Release); return Err(self.runtime.check(result).unwrap_err()); }
        let callback = Box::new(Callback(wake));
        unsafe { (self.runtime.api.render_wake)(context, Some(wake_callback), &*callback as *const _ as _); }
        Ok(MpvRenderer { context, core: self.clone(), _callback: callback, thread: thread::current().id(), _not_send: PhantomData })
    }
}
impl Drop for MpvCore {
    fn drop(&mut self) { unsafe { (self.runtime.api.wake)(self.raw(), None, ptr::null_mut()); (self.runtime.api.terminate)(self.raw()); } self.runtime.cores.fetch_sub(1, Ordering::AcqRel); }
}

pub struct MpvRenderer { context: *mut c_void, core: Arc<MpvCore>, _callback: Box<Callback>, thread: ThreadId, _not_send: PhantomData<Rc<()>> }
impl MpvRenderer {
    pub fn render_to(&mut self, texture: *mut c_void, width: u32, height: u32, force: bool) -> Result<Option<FramePresentation>, String> {
        if thread::current().id() != self.thread { return Err("The native renderer must stay on its owning thread.".into()); }
        if texture.is_null() || width == 0 || height == 0 { return Ok(None); }
        // One repaint completes a pause even when mpv has no ordinary render
        // callback left. Further paints wait for real frame/scene work.
        let force = force || { let state=self.core.state.lock().unwrap(); state.pause_revision.is_some_and(|revision| state.rendered_revision < revision) };
        let api = &self.core.runtime.api; let flags = unsafe { (api.render_update)(self.context) };
        if !force && flags & 1 == 0 { return Ok(None); }
        let mut info = RenderInfo::default();
        self.core.runtime.check(unsafe { (api.render_info)(self.context, RenderParam { kind: 11, data: &mut info as *mut _ as _ }) })?;
        // A forced resize/pause redraw still needs an actual source picture.
        // Do not acknowledge a newly allocated, empty texture as the first frame.
        if info.flags & 1 == 0 && !(force && self.core.state.lock().unwrap().snapshot.ready) { return Ok(None); }
        let identity={let state=self.core.state.lock().unwrap();(state.request_id,state.seek_epoch)};
        let mut target = texture;
        let mut params = [RenderParam { kind: 22, data: &mut target as *mut _ as _ }, RenderParam { kind: 0, data: ptr::null_mut() }];
        let render_start = std::time::Instant::now();
        self.core.runtime.check(unsafe { (api.render)(self.context, params.as_mut_ptr()) })?;
        let render_end = std::time::Instant::now();
        let mut state = self.core.state.lock().unwrap(); state.rendered_revision += 1;
        if identity!=(state.request_id,state.seek_epoch){return Ok(None);}
        Ok(Some(FramePresentation { revision: state.rendered_revision,request_id:identity.0,seek_epoch:identity.1,render_start,render_end }))
    }
}
impl Drop for MpvRenderer {
    fn drop(&mut self) { unsafe { (self.core.runtime.api.render_wake)(self.context, None, ptr::null_mut()); (self.core.runtime.api.render_free)(self.context); } self.core.renderer.store(false, Ordering::Release); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_time_reply_keeps_the_new_picture_sample() {
        let picture = Presentation { revision: 9, request_id: 2, seek_epoch: 1 };
        let mut state = CoreState { sample_pending: Some((42, picture)), ..Default::default() };
        assert!(state.take_sample(41).is_none());
        assert_eq!(state.take_sample(42).unwrap().revision, 9);
        assert!(state.take_sample(42).is_none());
    }

    #[test]
    fn continuously_produced_events_yield_and_rearm_without_a_timer() {
        let processed=std::cell::Cell::new(0);
        let wakes=std::cell::Cell::new(0);
        drain_bounded(|| {processed.set(processed.get()+1);true}, || wakes.set(wakes.get()+1));
        assert_eq!(processed.get(),64);
        assert_eq!(wakes.get(),1,"A still-nonempty mpv queue needs an explicit continuation wake.");
    }
    #[test]
    fn bounded_event_turns_keep_order_and_stop_waking_after_the_queue_is_empty() {
        let mut queued=(0..EVENT_BATCH_LIMIT+3).collect::<std::collections::VecDeque<_>>();
        let mut received=Vec::new();let wakes=std::cell::Cell::new(0);
        drain_bounded(|| {if let Some(value)=queued.pop_front(){received.push(value);true}else{false}},||wakes.set(wakes.get()+1));
        assert_eq!(received,(0..EVENT_BATCH_LIMIT).collect::<Vec<_>>());assert_eq!(queued.len(),3);assert_eq!(wakes.get(),1);
        // The worker can service a Pause between these two native-event turns.
        drain_bounded(|| {if let Some(value)=queued.pop_front(){received.push(value);true}else{false}},||wakes.set(wakes.get()+1));
        assert_eq!(received,(0..EVENT_BATCH_LIMIT+3).collect::<Vec<_>>());assert!(queued.is_empty());assert_eq!(wakes.get(),1);
    }
    #[test]
    fn pause_fence_ignores_old_presentations_and_resets_without_polling() {
        let mut state=CoreState {rendered_revision:40,..Default::default()};
        state.pause_changed(true);
        assert!(state.snapshot.settling);assert_eq!(state.pause_revision,Some(41));
        state.presented_pause(39);state.presented_pause(40);
        assert!(state.snapshot.settling,"Already submitted samples cannot settle a new pause.");
        state.presented_pause(41);assert!(!state.snapshot.settling);assert_eq!(state.pause_revision,None);
        state.presented_pause(42);assert!(!state.snapshot.settling);
        state.pause_changed(false);state.rendered_revision=44;state.pause_changed(true);
        assert_eq!(state.pause_revision,Some(45));
        state.pause_changed(false);assert_eq!(state.pause_revision,None);
        state=CoreState::default();assert!(!state.snapshot.settling,"Source replacement drops the prior pause fence.");
    }
    #[test]
    fn repeated_paused_mov_seeks_including_the_same_frame_finish_without_an_extra_play_frame(){
        let Some(fixture)=Fixture::new() else{return};let Some(runtime)=library() else{return};
        let video=fixture.path("scrub.mov");let mut args=crate::processes::arguments(&["-f","lavfi","-i","testsrc2=s=128x72:r=30:d=2","-c:v","prores_ks","-profile:v","1","-pix_fmt","yuv422p10le"]);args.push(video.as_os_str().into());fixture.ffmpeg(args);
        let mut gpu=Gpu::new(&runtime);gpu.load(&video,Default::default());gpu.drive(|e|matches!(e,EngineEvent::Presented{..}));
        for(index,time)in[0.25,1.3,1.3,0.03,1.96,0.25,0.25].into_iter().enumerate(){let id=index as u64+1;gpu.control(id,ControlAction::Seek,Some(time),None);gpu.drive(|e|matches!(e,EngineEvent::Presented{ack_id:Some(ack),..}if *ack>=id));assert!(gpu.core.snapshot().paused);assert!((gpu.core.snapshot().time-time).abs()<0.04);}
    }
    use crate::test_support::Fixture;
    use super::super::{render::Picture, types::Slot};
    use std::{sync::mpsc::{self, Sender, Receiver}, thread::JoinHandle, time::{Duration, Instant}};
    use windows::{core::Interface, Win32::{Foundation::HMODULE, Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*}}};

    fn library() -> Option<Arc<MpvRuntime>> {
        let path = std::env::var_os("FRAME_MPV_LIBRARY").map(std::path::PathBuf::from).unwrap_or_else(||
            Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("output/native-prototype/mpv/libmpv-2.dll"));
        if !path.exists() { eprintln!("Skipping GPU engine acceptance: verified libmpv is unavailable."); return None; }
        Some(MpvRuntime::load(&path).unwrap())
    }
    struct Gpu {
        renderer: MpvRenderer, core: Arc<MpvCore>, picture: Picture, context: ID3D11DeviceContext,
        commands: Sender<TestCommand>, events: Receiver<EngineEvent>, worker: Option<JoinHandle<()>>,
    }
    enum TestCommand { Wake, Load(std::path::PathBuf, LoadOptions), LoadPolicy(std::path::PathBuf,LoadOptions,ForwardPolicy), Control(Control), Resize(usize,mpsc::Sender<Result<(),String>>), Stop }
    impl Gpu {
        fn new(runtime: &Arc<MpvRuntime>) -> Self {
            unsafe {
                let mut device = None; let mut context = None;
                D3D11CreateDevice(None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut context)).unwrap();
                let device = device.unwrap();
                let (commands, requests) = mpsc::channel();
                let wake = commands.clone();
                let core = runtime.create_core(Arc::new(move || { let _ = wake.send(TestCommand::Wake); })).unwrap();
                let renderer = core.create_renderer(device.as_raw(), Arc::new(|| {})).unwrap();
                let control = core.clone(); let (completed, events) = mpsc::channel();
                let worker = thread::spawn(move || {
                    while let Ok(request) = requests.recv() {
                        match request {
                            TestCommand::Stop => break,
                            TestCommand::Wake => {},
                            TestCommand::Load(path, options) => control.load(&path, 1, options).unwrap(),
                            TestCommand::LoadPolicy(path,options,policy)=>control.load_with_policy(&path,1,options,policy).unwrap(),
                            TestCommand::Control(command) => control.control(&command).unwrap(),
                            TestCommand::Resize(size,reply)=>{let _=reply.send(control.resize_cache(size));},
                        }
                        for event in control.drain_events() { let _ = completed.send(event); }
                    }
                });
                Self { renderer, core, picture: Picture::video(&device, 160, 90).unwrap(), context: context.unwrap(), commands, events, worker: Some(worker) }
            }
        }
        #[track_caller]
        fn drive(&mut self, until: impl Fn(&EngineEvent) -> bool) -> EngineEvent {
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(10) {
                for event in self.events.try_iter() {
                    if let EngineEvent::Error(message) = &event { panic!("Native engine failed: {message}"); }
                    if until(&event) { return event; }
                }
                self.render_frame();
                thread::sleep(Duration::from_millis(2));
            }
            panic!("Native picture did not commit in time: {:?}; eof={:?}, idle={:?}", self.core.snapshot(), self.core.flag("eof-reached"), self.core.flag("core-idle"));
        }
        fn tick(&mut self) -> Vec<EngineEvent> {
            let events: Vec<_> = self.events.try_iter().collect();
            for event in &events { if let EngineEvent::Error(message) = event { panic!("Native engine failed: {message}"); } }
            self.render_frame();
            events
        }
        fn render_frame(&mut self) {
            if let Some(frame) = self.renderer.render_to(self.picture.raw(), 160, 90, false).unwrap() {
                unsafe { self.context.Flush(); }
                self.core.frame_presented(frame);
            }
        }
        fn control(&self, command_id: u64, action: ControlAction, value: Option<f64>, enabled: Option<bool>) {
            self.commands.send(TestCommand::Control(Control { slot: Slot::Primary, request_id: 1, command_id, action, value, enabled, start: None, end: None })).unwrap();
        }
        fn load(&self, path: &Path, options: LoadOptions) { self.commands.send(TestCommand::Load(path.into(), options)).unwrap(); }
        fn range(&self, command_id:u64, start:f64,end:f64,repeat:bool) {
            self.commands.send(TestCommand::Control(Control { slot:Slot::Primary,request_id:1,command_id,action:ControlAction::Range,value:None,enabled:Some(repeat),start:Some(start),end:Some(end) })).unwrap();
        }
    }
    impl Drop for Gpu { fn drop(&mut self) { let _ = self.commands.send(TestCommand::Stop); if let Some(worker) = self.worker.take() { worker.join().unwrap(); } } }

    #[test]
    fn separate_stream_audio_uses_a_native_list_and_is_cleared_on_the_next_load(){
        let Some(runtime)=library() else{return;};let Some(fixture)=Fixture::new() else{return;};
        let video=fixture.video("video.mp4");let audio=fixture.path("audio, separate.wav");
        let mut args=crate::processes::arguments(&["-f","lavfi","-i","sine=frequency=440:sample_rate=48000:duration=2","-c:a","pcm_s16le"]);
        args.push(audio.as_os_str().into());fixture.ffmpeg(args);
        let mut gpu=Gpu::new(&runtime);
        gpu.load(&video,LoadOptions{network:Some(crate::remote_streams::Network{video:video.to_string_lossy().into(),audio:Some(audio.to_string_lossy().into()),headers:vec!["User-Agent: test, comma".into()]}),..Default::default()});
        gpu.drive(|e|matches!(e,EngineEvent::Loaded{..}));gpu.drive(|e|matches!(e,EngineEvent::Presented{..}));
        assert_eq!(gpu.core.number("audio-params/samplerate"),Some(48000.));
        gpu.load(&video,Default::default());gpu.drive(|e|matches!(e,EngineEvent::Loaded{..}));gpu.drive(|e|matches!(e,EngineEvent::Presented{..}));
        assert_eq!(gpu.core.number("audio-params/samplerate"),None);
    }

    // tests/prores-underrun-native.mjs supplies identical slow byte ranges
    // for both trials, without changing the local-file playback policy.
    #[test]
    #[ignore]
    fn prores_input_underrun_comparison() {
        let url = std::env::var("FRAME_UNDERRUN_URL").unwrap();
        let runtime = library().expect("Verified libmpv required");
        let mut reports = Vec::new();
        for (recover, reserve) in [(false, 0.5), (true, 0.2), (true, 0.5)] {
            let mut gpu = Gpu::new(&runtime);
            let options = LoadOptions { width:3840, height:2160, paused:false, muted:true, codec:"prores".into(), ..Default::default() };
            let mut policy = ForwardPolicy::for_source(Path::new("clip.mov"), "prores", false, &options.performance,
                thread::available_parallelism().map(usize::from).unwrap_or(4)).with_predecode(3840,2160);
            policy.recover_underruns = recover;
            gpu.commands.send(TestCommand::LoadPolicy(url.clone().into(),options,policy)).unwrap();
            gpu.drive(|event| matches!(event,EngineEvent::Presented{..}));
            gpu.core.set("cache-pause-wait", &reserve.to_string()).unwrap();
            let clock=Instant::now();
            let mut holds=0;
            let mut frames=0;
            let mut last=0;
            while gpu.core.snapshot().time < 9.0 {
                assert!(clock.elapsed() < Duration::from_secs(45),"Playback did not recover");
                for event in gpu.tick() {
                    match event {
                        EngineEvent::Buffering(true) => holds+=1,
                        EngineEvent::Presented{revision,..} if revision>last => {frames+=1;last=revision;}
                        _ => {}
                    }
                }
                thread::sleep(Duration::from_millis(1));
            }
            reports.push(serde_json::json!({"recover":recover,"reserveSeconds":reserve,"elapsed":clock.elapsed().as_secs_f64(),
                "frames":frames,"bufferingEvents":holds,"diagnostics":gpu.core.diagnostics()}));
        }
        std::fs::write(std::env::var("FRAME_UNDERRUN_REPORT").unwrap(),serde_json::to_vec_pretty(&reports).unwrap()).unwrap();
    }

    /// Opt-in real-source comparison; never writes media, review or resume state.
    #[test]
    #[ignore]
    fn prores_original_playback_performance(){
        let source=std::path::PathBuf::from(std::env::var_os("FRAME_PERF_SOURCE").expect("Set FRAME_PERF_SOURCE"));
        let runtime=library().expect("Verified libmpv is required");
        let metadata=std::fs::metadata(&source).unwrap();
        // Equalize the input cache for the decoder/presentation comparison.
        // Cold HDD throughput is measured separately, not credited to decoding.
        std::io::copy(&mut File::open(&source).unwrap().take(2*1024*1024*1024),&mut std::io::sink()).unwrap();
        let baseline=ForwardPolicy::for_source(&source,"prores",false,&Default::default(),thread::available_parallelism().map(usize::from).unwrap_or(4));
        let predecode=std::env::var_os("FRAME_PERF_PREDECODE").is_some();
        let tuned=if predecode {baseline.with_predecode(3840,2160)}else{baseline};
        let mut comparable=if predecode {baseline}else{ForwardPolicy::default()};
        if predecode {comparable.packet_mib=tuned.packet_mib;comparable.back_mib=tuned.back_mib;}
        let mut reports=vec![];
        for(name,policy)in[("baseline",comparable),("prores",tuned)]{
            std::io::copy(&mut File::open(&source).unwrap().take(2*1024*1024*1024),&mut std::io::sink()).unwrap();
            let mut gpu=Gpu::new(&runtime);
            let start=Instant::now();
            gpu.commands.send(TestCommand::LoadPolicy(source.clone(),LoadOptions{network:None,width:0,height:0,time:0.,volume:1.,speed:1.,paused:false,muted:true,codec:"prores".into(),performance:Default::default()},policy)).unwrap();
            gpu.drive(|event|matches!(event,EngineEvent::Presented{..}));
            let first_ms=start.elapsed().as_secs_f64()*1000.;
            let clock=Instant::now();let mut samples=vec![];let mut renders=vec![];let mut pts=-1.;
            while clock.elapsed()<Duration::from_secs(8){
                let before=gpu.core.state.lock().unwrap().rendered_revision;
                for event in gpu.tick(){if let EngineEvent::Presented{time,..}=event{if time>pts{pts=time;samples.push((clock.elapsed().as_secs_f64(),time));}}}
                if gpu.core.state.lock().unwrap().rendered_revision>before{renders.push(clock.elapsed().as_secs_f64());}
                thread::sleep(Duration::from_millis(1));
            }
            let mut gaps:Vec<f64>=renders.windows(2).map(|pair|pair[1]-pair[0]).collect();gaps.sort_by(|a,b|a.total_cmp(b));
            assert!(!gaps.is_empty(),"No original-source frames were presented");
            reports.push(serde_json::json!({"policy":name,"predecodeFrames":policy.queue_frames,"threads":gpu.core.number("vd-lavc-threads"),"packetMiB":policy.packet_mib,"aheadSeconds":policy.ahead_seconds,"firstMs":first_ms,"frames":renders.len(),"presentedFps":renders.len()as f64/clock.elapsed().as_secs_f64(),"stateSamples":samples.len(),"p95GapMs":gaps[gaps.len()*95/100]*1000.,"maxGapMs":gaps.last().unwrap()*1000.,"gapsOver66ms":gaps.iter().filter(|gap|**gap>0.0667).count(),"decoderDrops":gpu.core.number("decoder-frame-drop-count"),"voDrops":gpu.core.number("frame-drop-count"),"memoryMiB":memory_mib(),"renderTimes":renders,"samples":samples}));
        }
        assert_eq!(std::fs::metadata(&source).unwrap().len(),metadata.len());
        assert_eq!(std::fs::metadata(&source).unwrap().modified().unwrap(),metadata.modified().unwrap());
        let output=std::env::var_os("FRAME_PERF_OUTPUT").expect("Set FRAME_PERF_OUTPUT");
        std::fs::write(output,serde_json::to_vec_pretty(&serde_json::json!({"source":source,"sourceBytes":metadata.len(),"cache":"first 2GiB warmed equally; libmpv D3D11 GPU target160x90, original4K decode","profiles":reports})).unwrap()).unwrap();
    }

    #[derive(Default)]
    #[repr(C)]
    struct MemoryCounters {
        size: u32, faults: u32, peak_working_set: usize, working_set: usize,
        peak_paged: usize, paged: usize, peak_nonpaged: usize, nonpaged: usize,
        pagefile: usize, peak_pagefile: usize, private: usize,
    }
    fn memory_mib() -> (usize, usize) {
        #[link(name = "psapi")]
        extern "system" { fn GetProcessMemoryInfo(process: *mut c_void, counters: *mut MemoryCounters, size: u32) -> i32; }
        let mut counters = MemoryCounters { size: std::mem::size_of::<MemoryCounters>() as u32, ..Default::default() };
        assert_ne!(unsafe { GetProcessMemoryInfo(-1isize as _, &mut counters, counters.size) }, 0);
        (counters.working_set / 1_048_576, counters.private / 1_048_576)
    }

    #[test]
    fn native_reverse_starts_from_original_position_and_restores_forward_resources() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source = fixture.path("direction-gop.mp4");
        let mut args = crate::processes::arguments(&["-f", "lavfi", "-i", "testsrc2=s=384x216:r=30:d=10", "-c:v", "libx264", "-g", "60", "-pix_fmt", "yuv420p"]);
        args.push(source.as_os_str().into()); fixture.ffmpeg(args);
        let mut sources = vec![(source, "h264")];
        if std::env::var_os("FRAME_REVERSE_4K_ACCEPTANCE").is_some() {
            let source = fixture.path("direction-4k-gop.mp4");
            let mut args = crate::processes::arguments(&["-f", "lavfi", "-i", "testsrc2=s=3840x2160:r=30:d=10", "-c:v", "libx264", "-preset", "ultrafast", "-g", "60", "-pix_fmt", "yuv420p"]);
            args.push(source.as_os_str().into()); fixture.ffmpeg(args);
            sources.push((source, "h264"));
        }
        if let Some(path) = std::env::var_os("FRAME_REVERSE_SOURCE") { sources.push((path.into(), "prores")); }
        for (source, codec) in sources {
            let mut gpu = Gpu::new(&runtime);
            gpu.load(&source, LoadOptions { time: 8., codec: codec.into(), muted: true, ..Default::default() });
            gpu.drive(|event| matches!(event, EngineEvent::Presented { .. }));
            let initial = gpu.core.snapshot().time; let before = memory_mib(); let started = Instant::now();
            gpu.control(40, ControlAction::Direction, Some(-1.), None);
            gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(40), .. }));
            assert_eq!(gpu.core.flag("cache-pause"), Some(false));
            gpu.control(41, ControlAction::Pause, None, Some(false));
            let first = gpu.drive(|event| matches!(event, EngineEvent::Presented { time, .. } if *time < initial - 0.01));
            let latency = started.elapsed(); let first_memory = memory_mib(); let mut samples = vec![(started.elapsed().as_secs_f64(), initial)];
            while started.elapsed() < Duration::from_secs(5) {
                let sample = gpu.drive(|event| matches!(event, EngineEvent::Presented { .. }));
                if let EngineEvent::Presented {time,..} = sample { samples.push((started.elapsed().as_secs_f64(), time)); }
            }
            let elapsed_memory = memory_mib();
            let max_gap = samples.windows(2).map(|pair| pair[1].0 - pair[0].0).fold(0., f64::max);
            eprintln!("Reverse direct {codec} {}: first={first:?}, latency={latency:?}, initial={initial}, final={}, samples={}, max_gap={max_gap:.3}s; RSS/private MiB before={before:?}, first={first_memory:?}, 5s={elapsed_memory:?}", source.display(), gpu.core.snapshot().time, samples.len());
            assert!(gpu.core.snapshot().time < initial - 4.);
            assert!(latency < Duration::from_secs(3), "Reverse startup unexpectedly waited for the whole source.");
            gpu.control(42, ControlAction::Pause, None, Some(true));
            gpu.control(43, ControlAction::Direction, Some(1.), None);
            gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(43), .. }));
            assert!((gpu.core.snapshot().time - samples.last().unwrap().1).abs() < 0.1, "Changing direction lost the original position: {:?}", gpu.core.snapshot());
            let policy=ForwardPolicy::for_source(&source,codec,false,&Default::default(),thread::available_parallelism().map(usize::from).unwrap_or(4));
            assert_eq!(gpu.core.flag("cache-pause"), Some(policy.recover_underruns));
            assert_eq!(gpu.core.flag("cache-pause-initial"), Some(false));
            assert_eq!(gpu.core.number("demuxer-max-bytes"), Some(policy.packet_mib as f64 * 1_048_576.));
            assert_eq!(gpu.core.number("demuxer-max-back-bytes"), Some(policy.back_mib as f64 * 1_048_576.));
            assert_eq!(gpu.core.number("demuxer-readahead-secs"), Some(policy.ahead_seconds as f64));
            let forward_start = gpu.core.snapshot().time;
            gpu.control(44, ControlAction::Pause, None, Some(false));
            gpu.drive(|event| matches!(event, EngineEvent::Presented { time, .. } if *time > forward_start + 0.5));
            eprintln!("Returned forward: time={}, RSS/private MiB={:?}", gpu.core.snapshot().time, memory_mib());
        }
    }

    #[test]
    #[ignore = "Requires FRAME_CACHE_SOURCE, a short original MOV larger than192MiB"]
    fn real_source_history_reclaims_without_seeking_at_eof() {
        let source=std::path::PathBuf::from(std::env::var_os("FRAME_CACHE_SOURCE").unwrap());
        let runtime=library().unwrap();let mut gpu=Gpu::new(&runtime);
        let options=LoadOptions{codec:"prores".into(),paused:false,muted:true,performance:crate::performance::Preferences{cache_mi_b:1024,..Default::default()},..Default::default()};
        let policy=ForwardPolicy::for_source(&source,"prores",false,&options.performance,16);
        gpu.commands.send(TestCommand::LoadPolicy(source,options,policy.with_reservation(768))).unwrap();
        gpu.drive(|event|matches!(event,EngineEvent::Ended));
        eprintln!("Before reclaim: {:?}; limits forward={:?}, back={:?}",gpu.core.cached_packet_usage(),gpu.core.number("demuxer-max-bytes"),gpu.core.number("demuxer-max-back-bytes"));
        let (reply,result)=mpsc::channel();gpu.commands.send(TestCommand::Resize(192,reply)).unwrap();
        result.recv_timeout(Duration::from_secs(3)).unwrap().unwrap();
        let started=Instant::now();
        while !gpu.core.cache_reclaimed() {assert!(started.elapsed()<Duration::from_secs(2));gpu.tick();thread::sleep(Duration::from_millis(5));}
        eprintln!("After reclaim: {:?}",gpu.core.cached_packet_usage());
    }

    #[test]
    fn prores_predecode_preserves_exact_seek_step_reverse_and_history_resize() {
        let (Some(runtime),Some(fixture))=(library(),Fixture::new())else{return;};
        let source=fixture.path("predecode.mov");
        let mut args=crate::processes::arguments(&["-f","lavfi","-i","testsrc2=s=320x180:r=30:d=4","-c:v","prores_ks","-threads","2","-profile:v","4","-pix_fmt","yuv444p10le"]);
        args.push(source.as_os_str().into());fixture.ffmpeg(args);
        let mut gpu=Gpu::new(&runtime);gpu.load(&source,LoadOptions{codec:"prores".into(),width:320,height:180,..Default::default()});
        gpu.drive(|event|matches!(event,EngineEvent::Presented{..}));
        assert_eq!(gpu.core.flag("vd-queue-enable"),Some(true));
        assert_eq!(gpu.core.number("vd-queue-max-samples"),Some(3.));
        gpu.control(110,ControlAction::Seek,Some(1.2),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(110),time,..}if(*time-1.2).abs()<0.02));
        gpu.control(111,ControlAction::Step,Some(1.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(111),time,..}if *time>1.22));
        gpu.control(112,ControlAction::Step,Some(-1.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(112),time,..}if(*time-1.2).abs()<0.02));
        let time=gpu.core.snapshot().time;let base=gpu.core.cache_demand().minimum_mib;
        gpu.core.resize_cache(base*4).unwrap();gpu.core.resize_cache(base).unwrap();
        assert_eq!(gpu.core.snapshot().time,time);
        assert!(gpu.core.cached_packet_bytes().is_some());
        gpu.control(113,ControlAction::Direction,Some(-1.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(113),..}));
        gpu.control(114,ControlAction::Pause,None,Some(false));
        gpu.drive(|event|matches!(event,EngineEvent::Presented{time,..}if *time<1.1));
        gpu.control(115,ControlAction::Pause,None,Some(true));
        gpu.control(116,ControlAction::Direction,Some(1.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(116),..}));
        assert_eq!(gpu.core.flag("vd-queue-enable"),Some(true));
    }

    #[test]
    fn mov_cached_playback_keeps_earlier_packets_through_range_loops() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source=fixture.path("cached-range.mov");
        let mut args=crate::processes::arguments(&["-f","lavfi","-i","testsrc2=s=160x90:r=30:d=4","-c:v","libx264","-g","30","-pix_fmt","yuv420p"]);
        args.push(source.as_os_str().into());fixture.ffmpeg(args);
        let mut gpu=Gpu::new(&runtime);gpu.load(&source,LoadOptions{codec:"h264".into(),..Default::default()});
        gpu.drive(|event|matches!(event,EngineEvent::Presented{..}));
        gpu.range(90,0.5,1.5,true);
        gpu.drive(|event|matches!(event,EngineEvent::CommandReply{command_id:90,result:Ok(())}));
        gpu.control(91,ControlAction::Pause,None,Some(false));
        let started=Instant::now();let mut previous=0.5;let mut wraps=0;let mut retained=false;
        while started.elapsed()<Duration::from_secs(3) {
            for event in gpu.tick() { match event {
                EngineEvent::Presented{time,..}=>{if time<previous-0.5 {wraps+=1;}previous=time;},
                EngineEvent::Buffered(buffer)=>{retained=buffer.ranges.iter().any(|range|range.start<=0.5&&range.end>1.4);},
                _=>{}
            }}
            thread::sleep(Duration::from_millis(2));
        }
        assert!(wraps>=2,"Cached MOV did not complete repeated I/O loops");
        assert!(retained,"MOV loop evicted its previously read start");
        gpu.control(92,ControlAction::Pause,None,Some(true));
        gpu.drive(|event|matches!(event,EngineEvent::Paused{paused:true,..}));
        gpu.control(93,ControlAction::Seek,Some(0.6),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(93),time,..}if (*time-0.6).abs()<0.05));
    }

    #[test]
    fn native_playback_selection_stops_and_repeats_in_both_directions() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source=fixture.path("native-range.mp4");
        let mut args=crate::processes::arguments(&["-f","lavfi","-i","testsrc2=s=160x90:r=30:d=6","-c:v","libx264","-g","30","-pix_fmt","yuv420p"]);
        args.push(source.as_os_str().into());fixture.ffmpeg(args);
        let mut gpu=Gpu::new(&runtime);gpu.load(&source,LoadOptions{time:2.,codec:"h264".into(),..Default::default()});
        gpu.drive(|event|matches!(event,EngineEvent::Presented{..}));
        gpu.range(50,2.,4.,false);gpu.control(51,ControlAction::Seek,Some(3.8),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(51),..}));
        gpu.control(52,ControlAction::Pause,None,Some(false));
        gpu.drive(|event|matches!(event,EngineEvent::Ended));
        assert!((2. ..4.).contains(&gpu.core.snapshot().time),"Forward selection escaped: {:?}",gpu.core.snapshot());
        gpu.control(53,ControlAction::Direction,Some(-1.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(53),..}));
        gpu.control(54,ControlAction::Seek,Some(2.2),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(54),..}));
        gpu.control(55,ControlAction::Pause,None,Some(false));
        gpu.drive(|event|matches!(event,EngineEvent::Ended));
        assert!(gpu.core.snapshot().time>=2.-0.001,"Reverse selection escaped: {:?}",gpu.core.snapshot());
        gpu.range(56,2.,4.,true);gpu.control(57,ControlAction::Seek,Some(3.),None);
        gpu.drive(|event|matches!(event,EngineEvent::Presented{ack_id:Some(57),..}));gpu.control(58,ControlAction::Pause,None,Some(false));
        let started=Instant::now();let mut low=4f64;let mut high=0f64;
        while started.elapsed()<Duration::from_secs(3){
            if let EngineEvent::Presented{time,..}=gpu.drive(|event|matches!(event,EngineEvent::Presented{..})){low=low.min(time);high=high.max(time);assert!(time>=2.-0.001&&time<4.,"Native reverse loop escaped: {time}");}
        }
        assert!(low<2.1&&high>3.8,"Loop did not wrap: {low}..{high}");
    }

    #[test]
    fn native_reverse_keeps_both_original_comparison_clocks() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source = fixture.path("reverse-comparison.mp4");
        let mut args = crate::processes::arguments(&["-f", "lavfi", "-i", "testsrc2=s=384x216:r=30:d=10", "-c:v", "libx264", "-g", "60", "-pix_fmt", "yuv420p"]);
        args.push(source.as_os_str().into()); fixture.ffmpeg(args);
        let mut a = Gpu::new(&runtime); let mut b = Gpu::new(&runtime);
        for (gpu, time) in [(&mut a, 8.), (&mut b, 8.4)] {
            gpu.load(&source, LoadOptions { time, codec: "h264".into(), muted: true, ..Default::default() });
            gpu.drive(|event| matches!(event, EngineEvent::Presented { .. }));
            gpu.control(60, ControlAction::Direction, Some(-1.), None);
            gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(60), .. }));
        }
        a.control(61, ControlAction::Pause, None, Some(false));
        b.control(61, ControlAction::Pause, None, Some(false));
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(2) {
            a.tick(); b.tick();
            thread::sleep(Duration::from_millis(2));
        }
        assert!(a.core.snapshot().time < 6.2 && b.core.snapshot().time < 6.6,
            "Both comparison sources must reverse: A={:?}, B={:?}", a.core.snapshot(), b.core.snapshot());
        assert!((b.core.snapshot().time - a.core.snapshot().time - 0.4).abs() < 0.15,
            "Original source clocks lost their comparison offset: A={:?}, B={:?}", a.core.snapshot(), b.core.snapshot());
    }

    #[test]
    fn rejects_unverified_library_and_bounds_per_app_core_ownership() {
        assert!(MpvRuntime::load(Path::new("relative.dll")).is_err());
        let Some(runtime) = library() else { return; };
        let first = runtime.create_core(Arc::new(|| {})).unwrap();
        let second = runtime.create_core(Arc::new(|| {})).unwrap();
        let third=runtime.create_core(Arc::new(||{})).unwrap();let fourth=runtime.create_core(Arc::new(||{})).unwrap();
        assert!(runtime.create_core(Arc::new(|| {})).is_err());
        drop(third);drop(fourth);
        drop(second); let replacement = runtime.create_core(Arc::new(|| {})).unwrap();
        assert_eq!(runtime.cores.load(Ordering::Acquire), 2);
        drop(first); drop(replacement); assert_eq!(runtime.cores.load(Ordering::Acquire), 0);
    }

    #[test]
    fn native_speed_accepts_the_shared_ui_minimum_without_clamping() {
        let Some(runtime)=library() else { return; };
        let core=runtime.create_core(Arc::new(|| {})).unwrap();
        for (index,speed) in [0.05,1.0,16.0].into_iter().enumerate() {
            let command_id=index as u64+1;
            core.control(&Control{slot:Slot::Primary,request_id:0,command_id,action:ControlAction::Speed,value:Some(speed),enabled:None,start:None,end:None}).unwrap();
            let deadline=Instant::now()+Duration::from_secs(3);let mut completed=false;
            while Instant::now()<deadline {
                for event in core.drain_events() {
                    if let EngineEvent::CommandReply{command_id:reply,result}=event {
                        if reply==command_id {result.unwrap();completed=true;}
                    }
                }
                if completed {break;}thread::sleep(Duration::from_millis(1));
            }
            assert!(completed,"The actual libmpv speed command did not complete.");
            assert!((core.number("speed").unwrap()-speed).abs()<1e-9,"The advertised speed must reach the decoder unchanged.");
        }
        for speed in [0.0,0.049,16.01,f64::NAN] {
            assert!(core.control(&Control{slot:Slot::Primary,request_id:0,command_id:10,action:ControlAction::Speed,value:Some(speed),enabled:None,start:None,end:None}).is_err());
        }
    }

    #[test]
    fn native_vfr_seek_and_steps_commit_clock_only_after_actual_gpu_presentation() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source = fixture.vfr(); let mut gpu = Gpu::new(&runtime);
        gpu.load(&source, LoadOptions { codec: "h264".into(), ..Default::default() });
        // Loading/probing events alone must never claim a displayed picture.
        assert!(!gpu.core.snapshot().ready);
        let first = gpu.drive(|event| matches!(event, EngineEvent::Presented { .. }));
        assert!(matches!(first, EngineEvent::Presented { time, .. } if time.abs() < 0.001));
        gpu.control(10, ControlAction::Seek, Some(0.16), None);
        assert!(gpu.core.snapshot().time.abs() < 0.001, "An unseen seek target must not advance the canonical clock.");
        let sought = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(10), .. }));
        assert!(matches!(sought, EngineEvent::Presented { time, .. } if (time - 0.16).abs() < 0.002), "{sought:?}");
        gpu.control(11, ControlAction::Step, Some(1.), None);
        let next = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(11), .. }));
        assert!(matches!(next, EngineEvent::Presented { time, .. } if (time - 0.28).abs() < 0.002), "{next:?}");
        gpu.control(12, ControlAction::Step, Some(-1.), None);
        let previous = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(12), .. }));
        assert!(matches!(previous, EngineEvent::Presented { time, .. } if (time - 0.16).abs() < 0.002), "{previous:?}");
        assert!(gpu.core.snapshot().paused);
        gpu.control(13, ControlAction::Seek, Some(0.8), None);
        gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(13), .. }));
        gpu.control(14, ControlAction::Step, Some(1.), None);
        let last = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(14), .. }));
        assert!(matches!(last, EngineEvent::Presented { time, .. } if (time - 0.8).abs() < 0.002), "{last:?}");
        gpu.control(15, ControlAction::Seek, Some(0.0), None);
        gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(15), .. }));
        gpu.control(16, ControlAction::Step, Some(-1.), None);
        let first = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(16), .. }));
        assert!(matches!(first, EngineEvent::Presented { time, .. } if time.abs() < 0.002), "{first:?}");
        drop(gpu); assert_eq!(runtime.cores.load(Ordering::Acquire), 0);
    }

    #[test]
    fn native_eof_is_reported_and_seek_can_resume_the_retained_last_picture() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let source = fixture.path("end.mp4");
        let mut args = crate::processes::arguments(&["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=2", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
        args.push(source.as_os_str().into()); fixture.ffmpeg(args);
        let mut gpu = Gpu::new(&runtime);
        gpu.load(&source, LoadOptions { codec: "h264".into(), ..Default::default() });
        gpu.drive(|event| matches!(event, EngineEvent::Presented { .. }));
        // Start before the final frame: a paused seek directly onto the last PTS
        // can already emit EOF while waiting for ack20, before playback resumes.
        gpu.control(20, ControlAction::Seek, Some(1.8), None);
        gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(20), .. }));
        assert!(!gpu.core.snapshot().ended);
        gpu.control(21, ControlAction::Pause, None, Some(false));
        gpu.drive(|event| matches!(event, EngineEvent::Ended));
        assert!(gpu.core.snapshot().ended);
        assert!((gpu.core.snapshot().time - 59.0 / 30.0).abs() < 0.045, "EOF must retain the final picture.");
        // EOF is observable before keep-open's automatic pause. Establish a
        // paused exact-seek phase; otherwise a valid playing seek can advance
        // several frames before its first presentation is sampled.
        gpu.control(22, ControlAction::Pause, None, Some(true));
        gpu.drive(|event| matches!(event, EngineEvent::CommandReply { command_id: 22, result: Ok(()) }));
        assert_eq!(gpu.core.flag("pause"), Some(true));
        gpu.control(23, ControlAction::Seek, Some(0.4), None);
        let resumed = gpu.drive(|event| matches!(event, EngineEvent::Presented { ack_id: Some(23), .. }));
        assert!(matches!(resumed, EngineEvent::Presented { time, .. } if (time - 0.4).abs() < 0.045),
            "{resumed:?}; snapshot={:?}; pause={:?}; eof={:?}", gpu.core.snapshot(), gpu.core.flag("pause"), gpu.core.flag("eof-reached"));
        assert!(!gpu.core.snapshot().ended, "Seeking away from EOF must clear the ended latch.");
        gpu.control(24, ControlAction::Pause, None, Some(false));
        gpu.drive(|event| matches!(event, EngineEvent::Presented { time, .. } if *time > 0.6));
        assert!(!gpu.core.snapshot().paused);
    }

    #[test]
    fn native_audio_slider_is_a_linear_amplitude_gain_and_mute_is_independent() {
        let (Some(runtime), Some(fixture)) = (library(), Fixture::new()) else { return; };
        let tone = fixture.path("tone.wav");
        let mut args = crate::processes::arguments(&["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.25", "-c:a", "pcm_f32le"]);
        args.push(tone.as_os_str().into()); fixture.ffmpeg(args);
        let capture = |name: &str, gain: f64, muted: bool| {
            let destination = fixture.path(name); let filename = destination.to_str().unwrap();
            // Fix the test sink format so on-disk bytes are a measured sample
            // count, independent of WAV finalization or native format negotiation.
            let core = runtime.create_core_options(Arc::new(|| {}), &[("ao", "pcm"), ("ao-pcm-file", filename), ("ao-pcm-waveheader", "no"),
                ("audio-format", "float"), ("audio-samplerate", "48000"), ("audio-channels", "mono"), ("video", "no")]).unwrap();
            core.load(&tone, 1, LoadOptions { paused: false, volume: gain, muted, ..Default::default() }).unwrap();
            let deadline = Instant::now(); let mut ended = false;
            const REQUIRED_SAMPLES: usize = 10_000;
            let required_bytes = (REQUIRED_SAMPLES * std::mem::size_of::<f32>()) as u64;
            let mut written = 0;
            while deadline.elapsed() < Duration::from_secs(5) {
                for event in core.drain_events() {
                    if let EngineEvent::Error(message) = event { panic!("Native audio failed: {message}"); }
                    if matches!(event, EngineEvent::Ended) { ended = true; }
                }
                // EOF and the PCM writer are asynchronous. Dropping the core
                // on EOF alone can stop it before the required output reaches disk.
                written = std::fs::metadata(&destination).map(|metadata| metadata.len()).unwrap_or(0);
                if ended && written >= required_bytes { break; } thread::sleep(Duration::from_millis(2));
            }
            assert!(ended && written >= required_bytes, "Native PCM capture {name} did not finish: EOF={ended}, bytes={written}, required={required_bytes}."); drop(core);
            let mut args = crate::processes::arguments(&["-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar", "48000", "-ac", "1", "-i"]);
            args.push(destination.as_os_str().into()); args.extend(crate::processes::arguments(&["-ac", "1", "-f", "f32le", "pipe:1"]));
            let bytes = fixture.state.processes.stream(&fixture.state.ffmpeg, &args, Duration::from_secs(5), |reader| {
                let mut bytes = Vec::new(); reader.take(1_000_000).read_to_end(&mut bytes).map_err(|e| e.to_string())?; Ok(bytes)
            }).unwrap();
            let samples: Vec<f64> = bytes.chunks_exact(4).map(|value| f32::from_le_bytes(value.try_into().unwrap()) as f64).collect();
            assert!(samples.len() >= REQUIRED_SAMPLES, "Native PCM capture {name} produced only {} samples.", samples.len());
            let rms = (samples.iter().map(|value| value * value).sum::<f64>() / samples.len() as f64).sqrt();
            eprintln!("Native PCM {name}: {} samples, RMS={rms}", samples.len());
            rms
        };
        let unity = capture("unity.f32", 1.0, false);
        let doubled = capture("double.f32", 2.0, false);
        let silent = capture("zero.f32", 0.0, false);
        let muted = capture("muted.f32", 2.0, true);
        assert!(unity > 0.05);
        assert!((doubled / unity - 2.0).abs() < 0.01, "Native RMS should double: {unity} -> {doubled}");
        assert!(silent < 0.000001 && muted < 0.000001, "Zero and mute must be silent: {silent}/{muted}");
        assert_eq!(runtime.cores.load(Ordering::Acquire), 0);
    }
}

