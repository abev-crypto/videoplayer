//! A single picture surface under the existing WebView. UI commands carry
//! source IDs and final geometry; source pixels never cross the webview bridge.
mod composition;
mod engine;
mod cache_policy;
mod cache_budget;
mod buffer;
mod node;
mod images;
pub(crate) mod lookahead;
mod render;
mod pacing;
mod glass;
pub mod types;

use engine::{EngineEvent, LoadOptions, MpvCore, MpvRenderer, MpvRuntime};
use images::Images;
use render::{Graphics, Picture};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Duration,
};
pub use types::*;
use windows::core::Interface;
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

type Emit = Arc<dyn Fn(PlaybackState) + Send + Sync>;
type SceneEmit = Arc<Mutex<Option<Arc<dyn Fn(SceneState) + Send + Sync>>>>;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SurfacePlacement { x:i32, y:i32, width:i32, height:i32, visible:bool }
impl SurfacePlacement {
    fn from_scene(scene:&ResolvedScene)->Self {
        Self { x:(scene.viewport.x*scene.scale).round() as i32, y:(scene.viewport.y*scene.scale).round() as i32,
            width:(scene.viewport.width*scene.scale).round().max(1.) as i32,
            height:(scene.viewport.height*scene.scale).round().max(1.) as i32,
            visible:!scene.planes.is_empty()&&scene.viewport.width>0.&&scene.viewport.height>0. }
    }
}
#[derive(Default)]
struct RequestOrder {
    latest: [u64; 4],
    released: [u64; 4],
}
impl RequestOrder {
    fn accept(&mut self, slot: Slot, id: u64) -> bool {
        let index = slot.index();
        if id <= self.latest[index] {
            return false;
        }
        self.latest[index] = id;
        true
    }
    fn release(&mut self, slot: Slot, id: u64) {
        let index = slot.index();
        self.latest[index] = self.latest[index].max(id);
        self.released[index] = self.released[index].max(id);
    }
    fn active(&self, slot: Slot, id: u64) -> bool {
        id == self.latest[slot.index()] && id > self.released[slot.index()]
    }
    fn retired(&self, slot: Slot, id: u64) -> bool {
        id < self.latest[slot.index()] || id <= self.released[slot.index()]
    }
}
enum Message {
    Diagnostics(Slot,Sender<Result<serde_json::Value,String>>),
    Load(ResolvedLoad),
    Control(Control),
    Error(String),
    Wake,
    Stop,
}
enum RenderMessage {
    Attach {
        slot: Slot,
        request_id: u64,
        core: Arc<MpvCore>,
        width: u32,
        height: u32,
        done: Sender<Result<(), String>>,
    },
    Remove(Slot, Sender<()>),
    Scene(ResolvedScene),
    Wake,
    Stop,
}

fn render_batch(messages: impl Iterator<Item = RenderMessage>, wake_pending: &AtomicBool) -> Vec<RenderMessage> {
    let batch = messages.take(256).collect();
    // A callback can enqueue Wake while this batch is being drained. Re-arm
    // only afterwards: otherwise that consumed Wake leaves the latch set and
    // all future callbacks get suppressed while the receiver is empty.
    wake_pending.store(false, Ordering::Release);
    batch
}

/// HWND construction, scene placement, and destruction run on the UI thread.
/// Ordinary mpv commands and D3D work each have a distinct serialized worker.
pub struct NativeRuntime {
    sender: SyncSender<Message>,
    worker: Mutex<Option<JoinHandle<()>>>,
    surface: isize,
    newest: Arc<Mutex<RequestOrder>>,
    newest_scene: AtomicU64,
    surface_placement: Mutex<Option<SurfacePlacement>>,
    closed: Arc<AtomicBool>,
    surface_destroyed: AtomicBool,
    scene_emit: SceneEmit,
    pending_scene: Arc<Mutex<Option<ResolvedScene>>>,
    pending_seek: Arc<Mutex<[Option<Control>; 4]>>,
    pending_release: Arc<Mutex<[Option<u64>; 4]>>,
    wake_pending: Arc<AtomicBool>,
}
impl NativeRuntime {
    pub fn diagnostics(&self,slot:Slot)->Result<serde_json::Value,String>{
        let(sender,receiver)=mpsc::channel();self.sender.try_send(Message::Diagnostics(slot,sender)).map_err(|_|"The native command queue is busy.")?;
        receiver.recv_timeout(Duration::from_secs(3)).map_err(|_|"Native diagnostics are unavailable.")?
    }
    pub fn new(parent: isize, library_path: PathBuf, emit: Emit) -> Result<Self, String> {
        let name: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let surface = unsafe {
            CreateWindowExW(
                0,
                name.as_ptr(),
                std::ptr::null(),
                WS_CHILD | WS_CLIPCHILDREN,
                0,
                0,
                1,
                1,
                parent as HWND,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            )
        };
        if surface.is_null() {
            return Err("Could not create the native picture surface.".into());
        }
        unsafe {
            SetWindowPos(surface, HWND_BOTTOM, 0, 0, 1, 1, SWP_NOACTIVATE);
        }
        let (sender, receiver) = mpsc::sync_channel(128);
        let (render_sender, render_receiver) = mpsc::sync_channel(64);
        let (ready_sender, ready_receiver) = mpsc::channel();
        let render_wake_sender = render_sender.clone();
        let render_wake_pending = Arc::new(AtomicBool::new(false));
        let render_flag = render_wake_pending.clone();
        let render_wake: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
            if !render_flag.swap(true, Ordering::AcqRel) {
                let _ = render_wake_sender.try_send(RenderMessage::Wake);
            }
        });
        let render_surface = surface as isize;
        let errors = sender.clone();
        let scene_emit: SceneEmit = Arc::new(Mutex::new(None));
        let render_emit = scene_emit.clone();
        let control_emit = scene_emit.clone();
        let wake_sender = sender.clone();
        let wake_pending = Arc::new(AtomicBool::new(false));
        let wake_flag = wake_pending.clone();
        let wake: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
            if !wake_flag.swap(true, Ordering::AcqRel) {
                let _ = wake_sender.try_send(Message::Wake);
            }
        });
        let pending_scene = Arc::new(Mutex::new(None));
        let worker_scene = pending_scene.clone();
        let pending_seek = Arc::new(Mutex::new([None, None, None, None]));
        let worker_seek = pending_seek.clone();
        let pending_release = Arc::new(Mutex::new([None, None, None, None]));
        let worker_release = pending_release.clone();
        let worker_flag = wake_pending.clone();
        let newest = Arc::new(Mutex::new(RequestOrder::default()));
        let worker_newest = newest.clone();
        let closed = Arc::new(AtomicBool::new(false));
        let worker_closed = closed.clone();
        let worker = thread::Builder::new().name("native-control".into()).spawn(move || {
            let renderer = thread::Builder::new().name("native-render".into()).spawn(move || {
                render_worker(render_surface, render_receiver, render_wake, ready_sender, errors, render_emit, render_wake_pending)
            }).map_err(|error| format!("Could not start the native render worker: {error}"));
            control_worker(
                library_path,
                ready_receiver,
                receiver,
                render_sender,
                renderer,
                wake,
                emit,
                worker_scene,
                worker_seek,
                worker_release,
                worker_flag,
                worker_newest,
                worker_closed,
                control_emit,
            )
        });
        let worker = match worker {
            Ok(worker) => worker,
            Err(error) => {
                unsafe { DestroyWindow(surface); }
                return Err(format!("Could not start native playback: {error}"));
            }
        };
        Ok(Self {
            sender,
            worker: Mutex::new(Some(worker)),
            surface: surface as isize,
            newest,
            newest_scene: AtomicU64::new(0),
            surface_placement: Mutex::new(None),
            closed,
            surface_destroyed: AtomicBool::new(false),
            scene_emit,
            pending_scene,
            pending_seek,
            pending_release,
            wake_pending,
        })
    }
    pub fn load(&self, load: ResolvedLoad) -> Result<(), String> {
        if load.request_id > (1u64 << 53) - 1
            || load.media_id.is_empty()
            || !load.time.is_finite()
            || load.time < 0.
            || !load.duration.is_finite()
            || load.duration <= 0.
            || !load.fps.is_finite()
            || load.fps <= 0.
            || load.width == 0
            || load.height == 0
        {
            return Err("The native playback source is invalid.".into());
        }
        let mut newest = self
            .newest
            .lock()
            .map_err(|_| "Could not lock the native source state.")?;
        if !newest.accept(load.slot, load.request_id) {
            return Ok(());
        }
        self.send(Message::Load(load))
    }
    pub fn control(&self, control: Control) -> Result<(), String> {
        if self.closed.load(Ordering::Acquire) {
            return Err("Native playback has stopped. Reopen the player.".into());
        }
        if control.value.is_some_and(|v| !v.is_finite())
            || control.start.is_some_and(|v| !v.is_finite())
            || control.end.is_some_and(|v| !v.is_finite())
        {
            return Err("The native playback control value is invalid.".into());
        }
        if matches!(control.action, ControlAction::Seek) {
            let index = control.slot.index();
            self.pending_seek
                .lock()
                .map_err(|_| "Could not queue the native seek.")?[index] = Some(control);
            self.wake();
            Ok(())
        } else {
            self.send(Message::Control(control))
        }
    }
    /// Geometry-only updates never move HWNDs and can stay off the UI thread.
    /// Return a changed placement to the caller for the native UI-thread path.
    pub fn update_scene(&self, scene:ResolvedScene)->Result<Option<ResolvedScene>,String> {
        if self.surface_placement.lock().map_err(|_|"Could not read picture placement.")?.as_ref()!=Some(&SurfacePlacement::from_scene(&scene)) {
            return Ok(Some(scene));
        }
        self.queue_scene(scene,false)?;
        Ok(None)
    }
    pub fn scene(&self, scene: ResolvedScene) -> Result<(), String> { self.queue_scene(scene,true) }
    fn queue_scene(&self, scene: ResolvedScene, place:bool) -> Result<(), String> {
        if self.closed.load(Ordering::Acquire) {
            return Err("Native playback has stopped. Reopen the player.".into());
        }
        scene.validate()?;
        if scene.scene_id <= self.newest_scene.fetch_max(scene.scene_id, Ordering::AcqRel) {
            return Ok(());
        }
        let newest = self
            .newest
            .lock()
            .map_err(|_| "Could not lock the native source state.")?;
        let retired = scene
            .planes
            .iter()
            .any(|p| p.image_path.is_none() && newest.retired(p.slot, p.request_id));
        drop(newest);
        let placement=SurfacePlacement::from_scene(&scene);
        let mut current=self.surface_placement.lock().map_err(|_|"Could not update picture placement.")?;
        if place && !retired && current.as_ref()!=Some(&placement) { unsafe {
            if SetWindowPos(
                self.surface as HWND,
                HWND_BOTTOM,
                placement.x, placement.y, placement.width, placement.height,
                SWP_NOACTIVATE
                    | if placement.visible {
                        SWP_SHOWWINDOW
                    } else {
                        SWP_HIDEWINDOW
                    },
            )==0 { return Err(format!("Could not place the native picture: {}",std::io::Error::last_os_error())); }
            *current=Some(placement);
        } }
        drop(current);
        *self
            .pending_scene
            .lock()
            .map_err(|_| "Could not queue the native layout.")? = Some(scene);
        self.wake();
        Ok(())
    }
    pub fn release(&self, slot: Slot, request_id: u64) -> Result<(), String> {
        let mut newest = self
            .newest
            .lock()
            .map_err(|_| "Could not lock the native source state.")?;
        newest.release(slot, request_id);
        drop(newest);
        let mut releases = self.pending_release.lock().map_err(|_| "Could not cancel native playback.")?;
        let release = &mut releases[slot.index()];
        *release = Some(release.unwrap_or(0).max(request_id));
        drop(releases);
        self.wake();
        Ok(())
    }
    fn wake(&self) {
        if !self.wake_pending.swap(true, Ordering::AcqRel) {
            let _ = self.sender.try_send(Message::Wake);
        }
    }
    pub fn set_scene_emitter(&self, emit: Arc<dyn Fn(SceneState) + Send + Sync>) {
        if let Ok(mut callback) = self.scene_emit.lock() {
            *callback = Some(emit);
        }
    }
    fn send(&self, message: Message) -> Result<(), String> {
        if self.closed.load(Ordering::Acquire) {
            return Err("Native playback has stopped. Reopen the player.".into());
        }
        self.sender.try_send(message).map_err(|_| {
            "Native playback is busy or has stopped. Please try the operation again.".into()
        })
    }
    /// Thread-safe cancellation. Never waits for a decoder, queue, or GPU worker.
    pub fn request_stop(&self) {
        self.closed.store(true, Ordering::Release);
        let _ = self.sender.try_send(Message::Stop);
    }
    /// Join only from a background shutdown task, never from the UI thread.
    pub fn finish_close(&self) {
        self.request_stop();
        if let Ok(mut worker) = self.worker.lock() {
            if let Some(worker) = worker.take() {
                let _ = worker.join();
            }
        }
    }
    /// Called on the UI thread after finish_close has released all GPU resources.
    pub fn destroy_surface(&self) {
        if !self.surface_destroyed.swap(true, Ordering::AcqRel) {
            unsafe { DestroyWindow(self.surface as HWND); }
        }
    }
    pub fn close(&self) { self.request_stop(); }
}
impl Drop for NativeRuntime {
    fn drop(&mut self) {
        self.request_stop();
    }
}

struct Session {
    core: Arc<MpvCore>,
    state: PlaybackState,
}
fn remove_renderer(sender: &SyncSender<RenderMessage>, slot: Slot) {
    let (done, wait) = mpsc::channel();
    if sender.send(RenderMessage::Remove(slot, done)).is_ok() {
        let _ = wait.recv_timeout(Duration::from_secs(5));
    }
}
fn changes_playback_state(event: &EngineEvent) -> bool {
    !matches!(event, EngineEvent::CommandReply { result: Ok(()), .. })
}

struct PendingLoad {
    load: ResolvedLoad,
    policy: cache_policy::ForwardPolicy,
    deadline: std::time::Instant,
}
fn loading_state(load:&ResolvedLoad)->PlaybackState {
    PlaybackState {slot:load.slot,media_id:load.media_id.clone(),request_id:load.request_id,
        time:load.time,duration:load.duration,fps:load.fps,playing:false,settling:false,
        buffering:true,ended:false,ready:false,error:None,revision:0,ack_id:None,buffered:None}
}
fn share_cache(sessions:&[Option<Session>;4], pending:&[Option<PendingLoad>;4]) -> Result<[usize;4],String> {
    let demands=std::array::from_fn(|index|pending[index].as_ref().map(|p|p.policy.demand())
        .or_else(||sessions[index].as_ref().map(|s|s.core.cache_demand())));
    let shares=cache_budget::allocate(demands);
    // Reclaim first. Actual byte confirmation remains asynchronous below.
    for shrink in [true,false] {for (index,session) in sessions.iter().enumerate() {
        if let Some(session)=session {
            if (shares[index]<session.core.cache_reservation())==shrink {session.core.resize_cache(shares[index])?;}
        }
    }}
    Ok(shares)
}
fn open_core(runtime:&Result<Arc<MpvRuntime>,String>,render_sender:&SyncSender<RenderMessage>,wake:&Arc<dyn Fn()+Send+Sync>,
    newest:&Mutex<RequestOrder>,closed:&AtomicBool,load:&ResolvedLoad,policy:cache_policy::ForwardPolicy)->Result<Arc<MpvCore>,String> {
    let runtime=runtime.as_ref().map_err(Clone::clone)?;
    if closed.load(Ordering::Acquire) {return Err("Native playback was cancelled.".into());}
    let core=runtime.create_core(wake.clone())?;
    let(done,wait)=mpsc::channel();
    render_sender.send(RenderMessage::Attach {slot:load.slot,request_id:load.request_id,core:core.clone(),width:load.width,height:load.height,done})
        .map_err(|_|"The native render worker stopped.")?;
    wait.recv_timeout(Duration::from_secs(10)).map_err(|_|"The native renderer did not respond.")??;
    if closed.load(Ordering::Acquire)||!newest.lock().map(|n|n.active(load.slot,load.request_id)).unwrap_or(false) {
        core.stop();return Err("Native playback was cancelled.".into());
    }
    let options=LoadOptions {network:load.network.clone(),width:load.width,height:load.height,time:load.time,paused:load.paused,
        muted:load.muted,volume:1.,speed:1.,codec:load.codec.clone(),performance:load.performance.clone()};
    core.load_with_policy(&load.path,load.request_id,options,policy)?;
    Ok(core)
}

fn control_worker(
    library_path: PathBuf,
    renderer_ready: Receiver<Result<(), String>>,
    receiver: Receiver<Message>,
    render_sender: SyncSender<RenderMessage>,
    renderer: Result<JoinHandle<()>, String>,
    wake: Arc<dyn Fn() + Send + Sync>,
    emit: Emit,
    pending_scene: Arc<Mutex<Option<ResolvedScene>>>,
    pending_seek: Arc<Mutex<[Option<Control>; 4]>>,
    pending_release: Arc<Mutex<[Option<u64>; 4]>>,
    wake_pending: Arc<AtomicBool>,
    newest: Arc<Mutex<RequestOrder>>,
    closed: Arc<AtomicBool>,
    scene_emit: SceneEmit,
) {
    // Still images only need D3D. The first video load verifies and opens libmpv.
    let graphics: Result<(), String> = (|| {
        renderer.as_ref().map_err(Clone::clone)?;
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            if closed.load(Ordering::Acquire) { return Err("Native playback initialization was cancelled.".into()); }
            match renderer_ready.recv_timeout(Duration::from_millis(25)) {
                Ok(result) => return result,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err("The native renderer stopped during initialization.".into()),
                Err(mpsc::RecvTimeoutError::Timeout) if std::time::Instant::now() >= deadline => return Err("The native renderer did not finish initialization.".into()),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    })();
    let mut runtime = None;
    let mut sessions: [Option<Session>; 4] = [None, None, None, None];
    let mut pending_loads:[Option<PendingLoad>;4]=std::array::from_fn(|_|None);
    loop {
        let waiting=pending_loads.iter().any(Option::is_some);
        let message=if waiting||sessions.iter().flatten().any(|s|s.core.has_pending_cache()) {
            match receiver.recv_timeout(Duration::from_millis(if waiting {25}else{250})){Ok(m)=>m,Err(mpsc::RecvTimeoutError::Timeout)=>Message::Wake,Err(_)=>break}
        }else{match receiver.recv(){Ok(m)=>m,Err(_)=>break}};
        if closed.load(Ordering::Acquire) { break; }
        wake_pending.store(false, Ordering::Release);
        // A release cannot be dropped behind a full control queue. Tombstones
        // take effect immediately; GPU destruction stays on its owning worker.
        let releases = pending_release.lock().map(|mut pending| std::array::from_fn::<_,4,_>(|i|pending[i].take())).unwrap_or([None, None, None, None]);
        let mut released=false;
        for (index, release) in releases.into_iter().enumerate() {
            if release.is_some_and(|id| sessions[index].as_ref().is_some_and(|s| s.state.request_id <= id)) {
                if let Some(session) = &sessions[index] { session.core.stop(); }
                remove_renderer(&render_sender, Slot::ALL[index]);
                sessions[index] = None;
                released=true;
            }
        }
        for pending in &mut pending_loads {
            if pending.as_ref().is_some_and(|p|!newest.lock().map(|n|n.active(p.load.slot,p.load.request_id)).unwrap_or(false)) {pending.take();released=true;}
        }
        if released {let _=share_cache(&sessions,&pending_loads);}
        match message {
            Message::Diagnostics(slot,reply)=>{let _=reply.send(sessions[slot.index()].as_ref().map(|s|s.core.diagnostics()).ok_or_else(||"No active native source.".into()));}
            Message::Stop => break,
            Message::Load(load) => {
                if !newest.lock().map(|n|n.active(load.slot,load.request_id)).unwrap_or(false) {continue;}
                let index=load.slot.index();
                if let Some(session)=sessions[index].take() {session.core.stop();}
                remove_renderer(&render_sender,load.slot);
                let policy=cache_policy::ForwardPolicy::for_source(&load.path,&load.codec,load.network.is_some(),&load.performance,
                    thread::available_parallelism().map(usize::from).unwrap_or(4)).with_predecode(load.width,load.height);
                // mpv's sleeping demuxer applies options on its cache-update tick
                // (up to one second). Keep events/controls/cancellation running
                // instead of waiting synchronously for its history to be pruned.
                pending_loads[index]=Some(PendingLoad {load,policy,deadline:std::time::Instant::now()+Duration::from_secs(2)});
            }
            Message::Control(command) => {
                if !newest.lock().map(|n| n.active(command.slot, command.request_id)).unwrap_or(false) { continue; }
                if let Some(session) = &mut sessions[command.slot.index()] {
                    if session.state.request_id != command.request_id {
                        continue;
                    }
                    if let Err(error) = session.core.control(&command) {
                        session.state.error = Some(error);
                        session.state.ack_id = Some(command.command_id);
                        emit(session.state.clone());
                    }
                }
            }
            Message::Error(error) => {
                for session in sessions.iter_mut().flatten() {
                    session.state.error = Some(error.clone());
                    session.state.buffering = false;
                    emit(session.state.clone());
                }
            }
            Message::Wake => {}
        }
        if let Ok(mut scene) = pending_scene.lock() {
            if let Some(pending) = scene.as_ref() {
                if let Ok(order) = newest.lock() {
                    let videos = pending.planes.iter().filter(|plane| plane.image_path.is_none());
                    let retired = videos.clone().any(|plane| order.retired(plane.slot, plane.request_id));
                    let ready = videos.clone().all(|plane| order.active(plane.slot, plane.request_id));
                    if retired { scene.take(); }
                    else if ready {
                        let next = scene.take().unwrap();
                        drop(order);
                        let scene_id = next.scene_id;
                        if render_sender.send(RenderMessage::Scene(next)).is_err() {
                            if let Ok(callback) = scene_emit.lock() {
                                if let Some(emit) = callback.as_ref() {
                                    emit(SceneState { scene_id, ready: false, error: Some(
                                        graphics.as_ref().err().cloned().unwrap_or_else(|| "The native renderer stopped.".into())
                                    ) });
                                }
                            }
                        }
                    }
                    // A scene may arrive before native_load registers its ID.
                    // Keep this single latest scene until load/release wakes us.
                }
            }
        }
        if let Ok(mut pending) = pending_seek.lock() {
            for command in pending.iter_mut().filter_map(Option::take) {
                if !newest.lock().map(|n| n.active(command.slot, command.request_id)).unwrap_or(false) { continue; }
                if let Some(session) = &mut sessions[command.slot.index()] {
                    if session.state.request_id != command.request_id {
                        continue;
                    }
                    if let Err(error) = session.core.control(&command) {
                        session.state.error = Some(error);
                        session.state.ack_id = Some(command.command_id);
                        emit(session.state.clone());
                    }
                }
            }
        }
        for session in sessions.iter_mut().flatten() {
            if !newest.lock().map(|n| n.active(session.state.slot, session.state.request_id)).unwrap_or(false) { continue; }
            for event in session.core.drain_events() {
                // The core already retires successful command IDs. Publishing
                // an unchanged state here feeds speed-correction/render loops.
                if !changes_playback_state(&event) { continue; }
                let state = &mut session.state;
                match event {
                    EngineEvent::Loaded { duration, fps } => {
                        if duration > 0. {
                            state.duration = duration;
                        }
                        if fps > 0. {
                            state.fps = fps;
                        }
                    }
                    EngineEvent::Paused { paused, settling } => {
                        state.playing = !paused;
                        state.settling = settling;
                        if state.settling { let _ = render_sender.send(RenderMessage::Wake); }
                    }
                    EngineEvent::Buffered(buffered)=>state.buffered=Some(buffered),
                    EngineEvent::Buffering(buffering) => state.buffering = buffering,
                    EngineEvent::Ended => {
                        state.ended = true;
                        state.playing = false;
                    }
                    EngineEvent::Error(error) => {
                        state.error = Some(error);
                        state.buffering = false;
                    }
                    EngineEvent::CommandReply { command_id, result } => {
                        if let Err(error) = result {
                            state.error = Some(error);
                            state.ack_id = Some(command_id);
                        }
                    }
                    EngineEvent::Presented {
                        revision,
                        time,
                        ack_id,
                        settling,
                    } => {
                        state.time = time;
                        let snapshot = session.core.snapshot();
                        state.ended = snapshot.ended;
                        state.playing = !snapshot.paused && !snapshot.ended;
                        state.settling = settling;
                        state.revision = revision;
                        state.ack_id = ack_id;
                        state.ready = true;
                        state.buffering = snapshot.buffering;
                    }
                }
                emit(state.clone());
            }
        }
        if released||pending_loads.iter().any(Option::is_some) {
            let allocation=share_cache(&sessions,&pending_loads);
            if let Some((index,_))=pending_loads.iter().enumerate().filter_map(|(i,p)|p.as_ref().map(|p|(i,p.deadline))).min_by_key(|(_,deadline)|*deadline) {
                let reclaimed=sessions.iter().flatten().all(|s|s.core.cache_reclaimed());
                let expired=std::time::Instant::now()>=pending_loads[index].as_ref().unwrap().deadline;
                if reclaimed||expired||allocation.is_err()||graphics.is_err() {
                    let PendingLoad {load,policy,..}=pending_loads[index].take().unwrap();
                    if !newest.lock().map(|n|n.active(load.slot,load.request_id)).unwrap_or(false) {let _=share_cache(&sessions,&pending_loads);continue;}
                    let mut state=loading_state(&load);
                    let result=allocation.and_then(|shares| {
                        if !reclaimed {return Err("The player could not reclaim cached history for another video. Please retry.".into());}
                        let runtime = runtime.get_or_insert_with(|| {
                            let runtime = MpvRuntime::load_cancellable(&library_path, &closed)?;
                            graphics.clone()?;
                            Ok(runtime)
                        });
                        open_core(runtime,&render_sender,&wake,&newest,&closed,&load,policy.with_reservation(shares[index]))
                    });
                    match result {
                        Ok(core) if !closed.load(Ordering::Acquire)&&newest.lock().map(|n|n.active(load.slot,load.request_id)).unwrap_or(false)=>{
                            emit(state.clone());
                            sessions[index]=Some(Session {core,state});
                        }
                        Ok(core)=>{core.stop();remove_renderer(&render_sender,load.slot);drop(core);let _=share_cache(&sessions,&pending_loads);}
                        Err(error)=>{
                            if !closed.load(Ordering::Acquire)&&newest.lock().map(|n|n.active(load.slot,load.request_id)).unwrap_or(false) {
                                state.error=Some(error);state.buffering=false;emit(state);
                            }
                            remove_renderer(&render_sender,load.slot);let _=share_cache(&sessions,&pending_loads);
                        }
                    }
                }
            }
        }
    }
    for session in sessions.iter().flatten() { session.core.stop(); }
    let _ = render_sender.send(RenderMessage::Stop);
    if let Ok(renderer) = renderer { let _ = renderer.join(); }
    drop(sessions);
    drop(runtime);
}

struct Video {
    renderer: MpvRenderer,
    core: Arc<MpvCore>,
    request_id: u64,
    picture: Option<Picture>,
    source: (u32, u32),
    has_frame: bool,
}
fn render_worker(
    surface: isize,
    receiver: Receiver<RenderMessage>,
    wake: Arc<dyn Fn() + Send + Sync>,
    ready: Sender<Result<(), String>>,
    errors: SyncSender<Message>,
    scene_emit: SceneEmit,
    wake_pending: Arc<AtomicBool>,
) {
    let mut graphics = match Graphics::new(surface) {
        Ok(g) => {
            let _ = ready.send(Ok(()));
            g
        }
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let mut videos: [Option<Video>; 4] = [None, None, None, None];
    let mut images = Images::new(wake.clone());
    let mut scene: Option<ResolvedScene> = None;
    let mut last_scene_report = None;
    'render: while let Ok(message) = receiver.recv() {
        let mut dirty = false;
        let messages = render_batch(std::iter::once(message).chain(receiver.try_iter()), &wake_pending);
        for message in messages {
            match message {
                RenderMessage::Stop => break 'render,
                RenderMessage::Wake => {}
                RenderMessage::Scene(value) => {
                    images.request(
                        value
                            .planes
                            .iter()
                            .filter_map(|p| p.image_path.clone().map(|path| (p.slot, path))),
                    );
                    scene = Some(value);
                    dirty = true;
                }
                RenderMessage::Remove(slot, done) => {
                    videos[slot.index()] = None;
                    images.clear();
                    let _ = done.send(());
                    dirty = true;
                }
                RenderMessage::Attach {
                    slot,
                    request_id,
                    core,
                    width,
                    height,
                    done,
                } => {
                    let result = core
                        .create_renderer(graphics.device.as_raw(), wake.clone())
                        .map(|renderer| {
                            videos[slot.index()] = Some(Video {
                                renderer,
                                core,
                                request_id,
                                picture: None,
                                source: (width, height),
                                has_frame: false,
                            });
                        });
                    let _ = done.send(result);
                    dirty = true;
                }
            }
        }
        let (image_dirty, image_errors) = images.poll(&graphics.device);
        dirty |= image_dirty;
        for error in image_errors {
            if let Some(scene) = &scene {
                if let Ok(callback) = scene_emit.lock() {
                    if let Some(callback) = &*callback {
                        callback(SceneState {
                            scene_id: scene.scene_id,
                            ready: false,
                            error: Some(error),
                        });
                    }
                }
            }
        }
        let Some(scene) = &scene else {
            continue;
        };
        if !scene.letterbox && scene.glass.as_ref().is_none_or(|glass| glass.regions.is_empty()) { graphics.clear_glass(); }
        if scene.planes.is_empty() || scene.viewport.width <= 0. || scene.viewport.height <= 0. {
            continue;
        }
        let mut presented = vec![];
        for plane in &scene.planes {
            if plane.image_path.is_some() {
                continue;
            }
            let Some(video) = &mut videos[plane.slot.index()] else {
                continue;
            };
            if video.request_id != plane.request_id {
                continue;
            }
            let desired = if scene.mode != ComparisonMode::Single {
                composition::comparison_picture_size(video.source, plane.max_height)
            } else {
                video_size(plane.image_rect, scene.scale, video.source, plane.max_height)
            };
            let resized = video
                .picture
                .as_ref()
                .is_none_or(|p| (p.width, p.height) != desired);
            if resized {
                match Picture::video(&graphics.device, desired.0, desired.1) {
                    Ok(picture) => video.picture = Some(picture),
                    Err(error) => {
                        let _ = errors.try_send(Message::Error(error));
                        video.picture = None;
                    }
                }
                video.has_frame = false;
            }
            if let Some(picture) = &video.picture {
                match video.renderer.render_to(
                    picture.raw(),
                    picture.width,
                    picture.height,
                    resized,
                ) {
                    Ok(Some(frame)) => {
                        video.has_frame = true;
                        dirty = true;
                        presented.push((plane.slot, frame));
                    }
                    Ok(None) => {}
                    Err(error) => {
                        let _ = errors.try_send(Message::Error(error));
                    }
                }
            }
        }
        if !dirty {
            continue;
        }
        let pictures = Slot::ALL.map(|slot| {
            let plane = scene.planes.iter().find(|p| p.slot == slot)?;
            if let Some(path) = &plane.image_path {
                images.get(path).or_else(|| images.previous(slot))
            } else {
                let video = videos[slot.index()].as_ref()?;
                if video.request_id == plane.request_id && video.has_frame {
                    video.picture.as_ref()
                } else {
                    None
                }
            }
        });
        let complete = scene.planes.iter().all(|p| {
            if let Some(path) = &p.image_path {
                images.get(path).is_some()
            } else {
                pictures[p.slot.index()].is_some()
            }
        });
        match graphics.present(scene, pictures) {
            Ok(()) => {
                for (slot, frame) in presented {
                    if let Some(video) = &videos[slot.index()] {
                        video.core.frame_presented(frame);
                    }
                }
                if last_scene_report != Some((scene.scene_id, complete)) {
                    if let Ok(callback) = scene_emit.lock() {
                        if let Some(callback) = &*callback {
                            callback(SceneState {
                                scene_id: scene.scene_id,
                                ready: complete,
                                error: None,
                            });
                        }
                    }
                    last_scene_report = Some((scene.scene_id, complete));
                }
            }
            Err(error) => {
                let _ = errors.try_send(Message::Error(error));
            }
        }
    }
    drop(videos);
    drop(images);
    drop(graphics);
}
fn video_size(rect: Rect, scale: f64, source: (u32, u32), max_height: Option<u32>) -> (u32, u32) {
    let width = (rect.width * scale).ceil().max(1.).min(source.0 as f64);
    let height = (rect.height * scale).ceil().max(1.).min(source.1 as f64);
    let quality = max_height
        .filter(|h| *h > 0)
        .map_or(1., |h| h as f64 / height);
    let factor = (4096. / width.max(height))
        .min((8_388_608. / (width * height)).sqrt())
        .min(quality)
        .min(1.);
    (
        (width * factor).round().max(1.) as u32,
        (height * factor).round().max(1.) as u32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn successful_command_noise_is_silent_but_errors_pause_and_picture_acks_publish() {
        assert!(!changes_playback_state(&EngineEvent::CommandReply{command_id:7,result:Ok(())}));
        assert!(changes_playback_state(&EngineEvent::CommandReply{command_id:7,result:Err("failed".into())}));
        assert!(changes_playback_state(&EngineEvent::Paused{paused:true,settling:true}));
        assert!(changes_playback_state(&EngineEvent::Presented{revision:12,time:3.,ack_id:Some(7),settling:false}));
    }
    #[test]
    fn callback_consumed_during_batch_drain_cannot_latch_future_render_wakes() {
        let (sender, receiver) = mpsc::sync_channel(64);
        let pending = AtomicBool::new(false);
        let notify = || {
            if !pending.swap(true, Ordering::AcqRel) {
                sender.try_send(RenderMessage::Wake).unwrap_or_else(|_| panic!("Render wake queue unexpectedly full."));
            }
        };
        let mut arrived = false;
        let batch = render_batch(std::iter::from_fn(|| {
            // Deterministically put a callback inside the draining interval.
            if !arrived { arrived = true; notify(); }
            receiver.try_recv().ok()
        }), &pending);
        assert_eq!(batch.len(), 1);
        assert!(matches!(batch[0], RenderMessage::Wake));
        assert!(!pending.load(Ordering::Acquire));
        notify();
        assert!(matches!(receiver.recv_timeout(Duration::from_millis(50)), Ok(RenderMessage::Wake)));
    }

    #[test]
    fn render_batch_is_bounded_and_rearms_a_full_queue_without_periodic_polling() {
        let pending = AtomicBool::new(true);
        let batch = render_batch(std::iter::repeat_with(|| RenderMessage::Wake), &pending);
        assert_eq!(batch.len(), 256);
        assert!(!pending.load(Ordering::Acquire));
    }

    #[test]
    fn native_video_targets_follow_display_zoom_and_quality_without_source_upscale() {
        let rect = Rect {
            x: 0.,
            y: 0.,
            width: 1280.,
            height: 720.,
        };
        assert_eq!(video_size(rect, 1., (3840, 2160), None), (1280, 720));
        assert_eq!(video_size(rect, 2., (3840, 2160), Some(720)), (1280, 720));
        assert_eq!(video_size(rect, 4., (1920, 1080), None), (1920, 1080));
        let (w, h) = video_size(
            Rect {
                width: 16000.,
                height: 9000.,
                ..rect
            },
            2.,
            (16000, 9000),
            None,
        );
        assert!(w <= 4096 && h <= 4096 && w as u64 * h as u64 <= 8_400_000);
    }
    #[test]
    fn released_or_slow_preparations_cannot_resurrect_or_close_newer_sources() {
        let mut order = RequestOrder::default();
        order.release(Slot::Primary, 4);
        assert!(!order.accept(Slot::Primary, 4));
        assert!(!order.active(Slot::Primary, 4));
        assert!(order.accept(Slot::Primary, 5));
        order.release(Slot::Primary, 4);
        assert!(order.active(Slot::Primary, 5));
        order.release(Slot::Primary, 5);
        assert!(!order.active(Slot::Primary, 5));
        assert!(order.accept(Slot::Primary, 6));
        assert!(!order.accept(Slot::Primary, 3));
        assert!(order.active(Slot::Primary, 6));
    }

    fn inert_runtime(sender:SyncSender<Message>)->NativeRuntime {
        NativeRuntime {
            sender, worker: Mutex::new(None), surface: 0,
            newest: Arc::new(Mutex::new(RequestOrder::default())), newest_scene: AtomicU64::new(0), surface_placement:Mutex::new(None),
            closed: Arc::new(AtomicBool::new(false)), surface_destroyed: AtomicBool::new(true),
            scene_emit: Arc::new(Mutex::new(None)), pending_scene: Arc::new(Mutex::new(None)),
            pending_seek: Arc::new(Mutex::new([None, None, None, None])), pending_release: Arc::new(Mutex::new([None, None, None, None])),
            wake_pending: Arc::new(AtomicBool::new(false)),
        }
    }
    #[test]
    fn geometry_updates_skip_native_window_placement_and_keep_only_the_latest_scene() {
        let (sender,_receiver)=mpsc::sync_channel(1);let runtime=inert_runtime(sender);
        let rect=Rect{x:0.,y:0.,width:640.,height:360.};
        let mut scene=ResolvedScene{scene_id:1,viewport:rect,scale:1.,planes:vec![],mode:ComparisonMode::Single,opacity:1.,wipe:0.5,flip_x:false,monochrome:false,letterbox:false,solo:None,glass:None};
        assert!(runtime.update_scene(scene.clone()).unwrap().is_some());
        assert_eq!(runtime.newest_scene.load(Ordering::Acquire),0);
        *runtime.surface_placement.lock().unwrap()=Some(SurfacePlacement::from_scene(&scene));
        // A zero HWND deliberately makes any accidental window call fail. A
        // geometry-only scene can instead queue from an ordinary worker thread.
        thread::scope(|scope|assert!(scope.spawn(||runtime.update_scene(scene.clone())).join().unwrap().unwrap().is_none()));
        scene.scene_id=3;assert!(runtime.update_scene(scene.clone()).unwrap().is_none());
        scene.scene_id=2;assert!(runtime.update_scene(scene.clone()).unwrap().is_none());
        assert_eq!(runtime.pending_scene.lock().unwrap().as_ref().unwrap().scene_id,3);
        scene.scene_id=4;scene.viewport.width=800.;assert!(runtime.update_scene(scene).unwrap().is_some());
        assert_eq!(runtime.pending_scene.lock().unwrap().as_ref().unwrap().scene_id,3);
    }
    #[test]
    fn release_and_stop_are_nonblocking_even_when_the_control_queue_is_full() {
        let (sender, _receiver) = mpsc::sync_channel(1);
        sender.try_send(Message::Wake).unwrap_or_else(|_| panic!("Could not fill the control queue."));
        let runtime=inert_runtime(sender);
        runtime.release(Slot::Primary, 7).unwrap();
        runtime.release(Slot::Primary, 5).unwrap();
        assert_eq!(runtime.pending_release.lock().unwrap()[0], Some(7));
        assert!(!runtime.newest.lock().unwrap().active(Slot::Primary, 7));
        assert!(runtime.control(Control { slot: Slot::Primary, request_id: 7, command_id: 1,
            action: ControlAction::Pause, value: None, enabled: Some(true), start: None, end: None }).is_err());
        runtime.request_stop();
        assert!(runtime.closed.load(Ordering::Acquire));
        runtime.finish_close();
    }

    #[test]
    fn failed_async_initialization_reports_the_active_load_and_ignores_released_loads() {
        let (sender, receiver) = mpsc::sync_channel(8);
        let (render_sender, _render_receiver) = mpsc::sync_channel(8);
        drop(_render_receiver);
        let (ready, ready_receiver) = mpsc::channel();
        ready.send(Err("A test renderer could not initialize.".into())).unwrap();
        let (events, observed) = mpsc::channel();
        let newest = Arc::new(Mutex::new(RequestOrder::default()));
        newest.lock().unwrap().release(Slot::Primary, 1);
        assert!(newest.lock().unwrap().accept(Slot::Primary, 2));
        let closed = Arc::new(AtomicBool::new(false));
        let worker_closed = closed.clone();
        let worker = thread::spawn(move || {
            control_worker(std::env::temp_dir().join("frame-missing-native-test.dll"), ready_receiver, receiver,
                render_sender, Ok(thread::spawn(|| {})), Arc::new(|| {}), Arc::new(move |state| { let _ = events.send(state); }),
                Arc::new(Mutex::new(None)), Arc::new(Mutex::new([None, None, None, None])), Arc::new(Mutex::new([None, None, None, None])),
                Arc::new(AtomicBool::new(false)), newest, worker_closed, Arc::new(Mutex::new(None)));
        });
        for request_id in [1, 2] {
            sender.send(Message::Load(ResolvedLoad { network:None,performance: Default::default(), slot: Slot::Primary, media_id: format!("source-{request_id}"),
                request_id, path: PathBuf::from("unused.mp4"), duration: 2., fps: 30., time: 0., paused: true,
                muted: false, codec: "h264".into(), width: 160, height: 90 })).unwrap_or_else(|_| panic!("Worker stopped."));
        }
        let error = observed.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(error.request_id, 2);
        assert!(!error.ready && !error.buffering && error.error.as_ref().is_some_and(|message| message.contains("native playback library")));
        assert!(observed.try_recv().is_err());
        closed.store(true, Ordering::Release);
        let _ = sender.try_send(Message::Stop);
        worker.join().unwrap();
    }

    struct HiddenRuntime {
        runtime: NativeRuntime, host: isize,
        states: Receiver<PlaybackState>, scenes: Receiver<SceneState>,
    }
    impl HiddenRuntime {
        fn new() -> Option<Self> {
        let library = std::env::var_os("FRAME_MPV_LIBRARY").map(PathBuf::from).unwrap_or_else(||
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("output/native-prototype/mpv/libmpv-2.dll"));
        if !library.exists() { eprintln!("Skipping native service presentation: verified libmpv is unavailable."); return None; }
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let host = unsafe { CreateWindowExW(0, class.as_ptr(), std::ptr::null(), WS_POPUP,
            0, 0, 160, 90, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null()) };
        assert!(!host.is_null());
        let (emitter, states) = mpsc::channel();
        let runtime = NativeRuntime::new(host as isize, library, Arc::new(move |state| { let _ = emitter.send(state); })).unwrap();
        let (emitter, scenes) = mpsc::channel();
        runtime.set_scene_emitter(Arc::new(move |scene| { let _ = emitter.send(scene); }));
        Some(Self { runtime, host: host as isize, states, scenes })
        }
        fn wait_state(&self, accept: impl Fn(&PlaybackState) -> bool) -> PlaybackState {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            loop {
                let remaining = deadline.saturating_duration_since(std::time::Instant::now());
                let state = self.states.recv_timeout(remaining).expect("The accepted scene never presented its loaded video.");
                assert!(state.error.is_none(), "{:?}", state.error);
                if accept(&state) { return state; }
            }
        }
    }
    impl Drop for HiddenRuntime {
        fn drop(&mut self) {
            self.runtime.request_stop(); self.runtime.finish_close(); self.runtime.destroy_surface();
            unsafe { DestroyWindow(self.host as HWND); }
        }
    }

    #[test]
    fn scene_before_load_presents_without_resubmission_and_cancelled_future_scene_never_presents() {
        let Some(fixture) = crate::test_support::Fixture::new() else { return; };
        let Some(hidden) = HiddenRuntime::new() else { return; };
        let source = fixture.video("scene-order.mp4");
        let scene = |scene_id, request_id| {
            let rect = Rect { x: 0., y: 0., width: 160., height: 90. };
            ResolvedScene { scene_id, viewport: rect, scale: 1., mode: ComparisonMode::Single, opacity: 1., wipe: 0.5, flip_x: false, monochrome:false, letterbox:false, solo: None, glass: None,
                planes: vec![ResolvedPlane { slot: Slot::Primary, request_id, image_rect: rect, clip_rect: rect, image_path: None, max_height: None }] }
        };
        let load = |request_id| ResolvedLoad { network:None,performance: Default::default(), slot: Slot::Primary, media_id: format!("scene-{request_id}"), request_id,
            path: source.clone(), duration: 2., fps: 25., time: 0., paused: true, muted: true, codec: "h264".into(), width: 160, height: 90 };
        let presented = |request_id| {
            let state = hidden.wait_state(|state| {
                assert!(!(state.request_id == 11 && state.ready), "A cancelled future source presented a frame.");
                state.request_id == request_id && state.ready
            });
            assert!(state.revision > 0);
        };
        // The layout is accepted before its independent load command exists.
        hidden.runtime.scene(scene(1, 10)).unwrap();
        thread::sleep(Duration::from_millis(50));
        hidden.runtime.load(load(10)).unwrap();
        presented(10);
        assert!(hidden.scenes.try_iter().any(|state| state.scene_id == 1 && state.ready));

        hidden.runtime.scene(scene(2, 11)).unwrap();
        hidden.runtime.release(Slot::Primary, 11).unwrap();
        hidden.runtime.load(load(11)).unwrap();
        hidden.runtime.scene(scene(3, 12)).unwrap();
        hidden.runtime.load(load(12)).unwrap();
        presented(12);
        assert!(!hidden.states.try_iter().any(|state| state.request_id == 11 && state.ready));
        let scene_events = hidden.scenes.try_iter().collect::<Vec<_>>();
        assert!(!scene_events.iter().any(|state| state.scene_id == 2 && state.ready));
        assert!(scene_events.iter().any(|state| state.scene_id == 3 && state.ready));
    }

    #[test]
    fn failed_comparison_image_reports_scene_error_without_poisoning_primary_video_seek() {
        let Some(fixture) = crate::test_support::Fixture::new() else { return; };
        let Some(hidden) = HiddenRuntime::new() else { return; };
        let source = fixture.video("healthy-primary.mp4");
        let bad_image = fixture.path("corrupt-secondary.png");
        std::fs::write(&bad_image, b"not a decodable PNG image").unwrap();
        let rect = Rect { x: 0., y: 0., width: 160., height: 90. };
        let primary = ResolvedPlane { slot: Slot::Primary, request_id: 1, image_rect: rect, clip_rect: rect, image_path: None, max_height: None };
        hidden.runtime.scene(ResolvedScene { scene_id: 1, viewport: rect, scale: 1., mode: ComparisonMode::Single, opacity: 1., wipe: 0.5, flip_x: false, monochrome:false, letterbox:false, solo: None, glass: None, planes: vec![primary.clone()] }).unwrap();
        hidden.runtime.load(ResolvedLoad { network:None,performance: Default::default(), slot: Slot::Primary, media_id: "healthy-primary".into(), request_id: 1,
            path: source, duration: 2., fps: 25., time: 0., paused: true, muted: true, codec: "h264".into(), width: 160, height: 90 }).unwrap();
        hidden.wait_state(|state| state.ready);
        let secondary = ResolvedPlane { slot: Slot::Secondary, request_id: 0, image_rect: rect, clip_rect: rect, image_path: Some(bad_image), max_height: None };
        hidden.runtime.scene(ResolvedScene { scene_id: 2, viewport: rect, scale: 1., mode: ComparisonMode::Split, opacity: 1., wipe: 0.5, flip_x: false, monochrome:false, letterbox:false, solo: None, glass: None, planes: vec![primary, secondary] }).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            let scene = hidden.scenes.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now())).expect("The corrupt image did not produce an actionable scene error.");
            if scene.scene_id == 2 && scene.error.is_some() { assert!(!scene.ready); break; }
        }
        hidden.runtime.control(Control { slot: Slot::Primary, request_id: 1, command_id: 40, action: ControlAction::Seek,
            value: Some(0.4), enabled: None, start: None, end: None }).unwrap();
        let sought = hidden.wait_state(|state| state.ready && state.ack_id == Some(40));
        assert!((sought.time - 0.4).abs() < 0.002 && sought.revision > 1);
    }
}
