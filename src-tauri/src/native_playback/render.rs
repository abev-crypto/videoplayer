use super::{
    composition::{Parameters, SHADER},
    types::ResolvedScene,
};
use std::{ffi::c_void, mem::size_of};
use windows::{
    core::{s, Interface, PCSTR},
    Win32::{
        Foundation::{HMODULE, HWND},
        Graphics::{
            Direct3D::{
                Fxc::D3DCompile, ID3DBlob, D3D_DRIVER_TYPE_HARDWARE,
                D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST,
            },
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
    },
};

fn fail(error: windows::core::Error) -> String {
    format!("Native GPU rendering failed: {error}. Update the graphics driver or reopen the video.")
}
pub(super) fn compile_shader(source: &str, entry: PCSTR, target: PCSTR) -> Result<Vec<u8>, String> {
    unsafe {
        let mut code = None;
        let mut errors: Option<ID3DBlob> = None;
        D3DCompile(
            source.as_ptr().cast(),
            source.len(),
            PCSTR::null(),
            None,
            None,
            entry,
            target,
            0,
            0,
            &mut code,
            Some(&mut errors),
        )
        .map_err(|error| {
            errors
                .as_ref()
                .map(|text| {
                    String::from_utf8_lossy(std::slice::from_raw_parts(
                        text.GetBufferPointer().cast(),
                        text.GetBufferSize(),
                    ))
                    .into_owned()
                })
                .unwrap_or_else(|| fail(error))
        })?;
        let code = code.ok_or("The picture shader did not compile.")?;
        Ok(
            std::slice::from_raw_parts(code.GetBufferPointer().cast(), code.GetBufferSize())
                .to_vec(),
        )
    }
}

pub struct Picture {
    pub texture: ID3D11Texture2D,
    pub view: ID3D11ShaderResourceView,
    pub width: u32,
    pub height: u32,
}

#[cfg(test)]
mod tests {
    use super::super::types::{ComparisonMode, Rect, ResolvedPlane, Slot};
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_POPUP};
    #[test]
    fn native_fractional_fit_target_keeps_both_letterbox_margins_colored() {
        use super::super::engine::{EngineEvent,LoadOptions,MpvRuntime};
        use crate::{processes::arguments,test_support::Fixture};
        use std::{path::PathBuf,sync::{mpsc,Arc},thread,time::{Duration,Instant}};
        use windows::Win32::System::Com::{CoInitializeEx,CoUninitialize,COINIT_MULTITHREADED};
        let Some(fixture)=Fixture::new() else{return};
        let library=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../native-engine/runtime/libmpv-2.dll");
        if !library.is_file(){return;}
        let video=fixture.path("uniform-4k.mp4");
        let mut args=arguments(&["-f","lavfi","-i","color=red:s=3840x2160:r=1:d=1","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p"]);args.push(video.as_os_str().into());fixture.ffmpeg(args);
        unsafe {
            CoInitializeEx(None,COINIT_MULTITHREADED).unwrap();
            let class:Vec<u16>="STATIC\0".encode_utf16().collect();
            let window=CreateWindowExW(0,class.as_ptr(),std::ptr::null(),WS_POPUP,-32000,-32000,1280,800,std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null());assert!(!window.is_null());
            let mut graphics=Graphics::new(window as isize).unwrap();let runtime=MpvRuntime::load(&library).unwrap();
            let (wake_tx,wakes)=mpsc::channel();let core=runtime.create_core(Arc::new(move||{let _=wake_tx.send(());})).unwrap();
            let mut renderer=core.create_renderer(graphics.device.as_raw(),Arc::new(||{})).unwrap();
            let (stop,stops)=mpsc::channel::<()>();let (event_tx,events)=mpsc::channel();let worker_core=core.clone();
            let worker=thread::spawn(move||{worker_core.load(&video,1,LoadOptions{paused:true,muted:true,..Default::default()}).unwrap();loop{if !matches!(stops.try_recv(),Err(mpsc::TryRecvError::Empty)){break;}let _=wakes.recv_timeout(Duration::from_millis(20));for event in worker_core.drain_events(){let _=event_tx.send(event);}}});
            let movie=Picture::video(&graphics.device,1231,692).unwrap();let start=Instant::now();let mut ready=false;
            while start.elapsed()<Duration::from_secs(8){for event in events.try_iter(){if matches!(event,EngineEvent::Presented{..}){ready=true;}}if ready{break;}if let Some(frame)=renderer.render_to(movie.raw(),1231,692,false).unwrap(){graphics.context.Flush();core.frame_presented(frame);}thread::sleep(Duration::from_millis(2));}
            let view=Rect{x:0.,y:0.,width:1280.,height:800.};let clip=Rect{x:0.,y:36.,width:1280.,height:692.};
            let mut scene=ResolvedScene{scene_id:1,viewport:view,scale:1.,planes:vec![ResolvedPlane{slot:Slot::Primary,request_id:1,image_rect:Rect{x:24.890625,y:36.,width:1230.21875,height:692.},clip_rect:clip,image_path:None,max_height:None}],mode:ComparisonMode::Single,opacity:1.,wipe:0.5,flip_x:false,monochrome:false,letterbox:true,solo:None,glass:None};
            let mut samples=vec![];
            for (width,height,x,y) in [(1280.,800.,24.890625,36.),(1100.,801.,0.,91.125)] {
                scene.viewport.width=width;scene.viewport.height=height;
                if width==1100.{scene.planes[0].image_rect=Rect{x,y,width:1100.,height:618.75};scene.planes[0].clip_rect=Rect{x:0.,y:36.,width,height:693.};}
                graphics.compose(&scene,[Some(&movie),None]).unwrap();
                let target:ID3D11Texture2D=graphics.target.as_ref().unwrap().GetResource().unwrap().cast().unwrap();let mut desc=D3D11_TEXTURE2D_DESC::default();target.GetDesc(&mut desc);desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ.0 as u32;let mut staging=None;graphics.device.CreateTexture2D(&desc,None,Some(&mut staging)).unwrap();let staging=staging.unwrap();graphics.context.CopyResource(&staging,&target);let mut mapped=D3D11_MAPPED_SUBRESOURCE::default();graphics.context.Map(&staging,0,D3D11_MAP_READ,0,Some(&mut mapped)).unwrap();
                let points=if width==1280.{vec![(8,380),(1272,380),(640,380)]}else{vec![(550,55),(550,710),(550,380)]};
                samples.push(points.into_iter().map(|(px,py)|{let p=(mapped.pData as *const u8).add(py*mapped.RowPitch as usize+px*4);[*p.add(2),*p.add(1),*p]}).collect::<Vec<_>>());graphics.context.Unmap(&staging,0);
            }
            let _=stop.send(());worker.join().unwrap();drop(renderer);drop(core);drop(runtime);drop(graphics);DestroyWindow(window);CoUninitialize();
            assert!(ready,"The uniform source did not present.");
            for pair in samples {assert!(pair[2][0]>230,"Source color changed: {pair:?}");assert!(pair[0][0]>45&&pair[1][0]>45,"A baked decoder border reached a picture margin: {pair:?}");assert!((pair[0][0] as i32-pair[1][0] as i32).abs()<=3,"Asymmetric solid-color margins: {pair:?}");}
        }
    }
    #[test]
    fn native_lossless_video_and_wic_image_share_transfer_and_alpha_encoding() {
        use super::super::{
            engine::{EngineEvent, LoadOptions, MpvRuntime},
            images,
        };
        use crate::{processes::arguments, test_support::Fixture};
        use std::{
            path::PathBuf,
            sync::{mpsc, Arc},
            thread,
            time::{Duration, Instant},
        };
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let library = std::env::var_os("FRAME_MPV_LIBRARY")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../native-engine/runtime/libmpv-2.dll")
            });
        if !library.is_file() {
            eprintln!("Skipping native transfer regression: the pinned engine is unavailable.");
            return;
        }
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).unwrap();
        }
        let mut failures = vec![];
        for (alpha, source_width, source_height, high_precision) in [
            (false, 64, 32, false),
            (true, 64, 32, false),
            (true, 3840, 2160, true),
        ] {
            let image = fixture.path(if alpha {
                "half-alpha.png"
            } else {
                "opaque.png"
            });
            let filter = format!(
                "testsrc=s={source_width}x{source_height}:r=1:d=1,format={}{}{}",
                if high_precision { "rgba64le" } else { "rgba" },
                if high_precision {
                    ",lutrgb=r='val+1':g='val+73':b='val+17'"
                } else {
                    ""
                },
                if alpha {
                    ",colorchannelmixer=aa=0.5"
                } else {
                    ""
                }
            );
            let mut args = arguments(&["-f", "lavfi", "-i", &filter, "-frames:v", "1"]);
            args.push(image.as_os_str().into());
            fixture.ffmpeg(args);
            let video = fixture.path(if alpha {
                "half-alpha.mkv"
            } else {
                "opaque.mkv"
            });
            let mut args = arguments(&["-loop", "1", "-i"]);
            args.push(image.as_os_str().into());
            args.extend(arguments(&[
                "-t",
                "1",
                "-r",
                "1",
                "-c:v",
                "ffv1",
                "-pix_fmt",
                if high_precision { "gbrap16le" } else { "bgra" },
            ]));
            args.push(video.as_os_str().into());
            fixture.ffmpeg(args);
            unsafe {
                let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
                let window = CreateWindowExW(
                    0,
                    class.as_ptr(),
                    std::ptr::null(),
                    WS_POPUP,
                    -32000,
                    -32000,
                    source_width,
                    source_height,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                );
                assert!(!window.is_null());
                let mut graphics = Graphics::new(window as isize).unwrap();
                let runtime = MpvRuntime::load(&library).unwrap();
                let (wake_sender, wakes) = mpsc::channel();
                let core = runtime
                    .create_core(Arc::new(move || {
                        let _ = wake_sender.send(false);
                    }))
                    .unwrap();
                let mut renderer = core
                    .create_renderer(graphics.device.as_raw(), Arc::new(|| {}))
                    .unwrap();
                let (stop, commands) = mpsc::channel();
                let worker_core = core.clone();
                let (state_sender, states) = mpsc::channel();
                let worker = thread::spawn(move || {
                    worker_core
                        .load(
                            &video,
                            1,
                            LoadOptions {
                                paused: true,
                                muted: true,
                                codec: "ffv1".into(),
                                ..Default::default()
                            },
                        )
                        .unwrap();
                    loop {
                        if commands.try_recv().is_ok() {
                            break;
                        }
                        let _ = wakes.recv_timeout(Duration::from_millis(20));
                        for event in worker_core.drain_events() {
                            let _ = state_sender.send(event);
                        }
                    }
                });
                let movie =
                    Picture::video(&graphics.device, source_width as u32, source_height as u32)
                        .unwrap();
                let (width, height, pixels) = images::decode(&image).unwrap();
                assert_eq!(
                    (width, height),
                    (source_width as u32, source_height as u32),
                    "4K Original must not silently decode a lower-resolution image."
                );
                let png = Picture::image(&graphics.device, width, height, &pixels).unwrap();
                let start = Instant::now();
                let mut ready = false;
                while start.elapsed() < Duration::from_secs(8) {
                    for event in states.try_iter() {
                        if let EngineEvent::Error(error) = event {
                            panic!("Native decoder: {error}");
                        }
                        if matches!(event, EngineEvent::Presented { .. }) {
                            ready = true;
                        }
                    }
                    if ready {
                        break;
                    }
                    if let Some(frame) = renderer
                        .render_to(movie.raw(), width, height, false)
                        .unwrap()
                    {
                        graphics.context.Flush();
                        core.frame_presented(frame);
                    }
                    thread::sleep(Duration::from_millis(2));
                }
                assert!(ready, "The test source was not presented.");
                let rect = Rect {
                    x: 0.,
                    y: 0.,
                    width: width as f64,
                    height: height as f64,
                };
                let scene = ResolvedScene {
                    scene_id: 1,
                    viewport: rect,
                    scale: 1.,
                    opacity: 0.5,
                    wipe: 0.5,
                    flip_x: false, monochrome:false, letterbox:false, solo: None,
                    glass: None,
                    mode: ComparisonMode::Difference,
                    planes: [Slot::Primary, Slot::Secondary]
                        .map(|slot| ResolvedPlane {
                            slot,
                            request_id: 1,
                            image_rect: rect,
                            clip_rect: rect,
                            image_path: None,
                            max_height: None,
                        })
                        .to_vec(),
                };
                graphics
                    .compose(&scene, [Some(&movie), Some(&png)])
                    .unwrap();
                let target: ID3D11Texture2D = graphics
                    .target
                    .as_ref()
                    .unwrap()
                    .GetResource()
                    .unwrap()
                    .cast()
                    .unwrap();
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                target.GetDesc(&mut desc);
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                let mut staging = None;
                graphics
                    .device
                    .CreateTexture2D(&desc, None, Some(&mut staging))
                    .unwrap();
                let staging = staging.unwrap();
                graphics.context.CopyResource(&staging, &target);
                let mut data = D3D11_MAPPED_SUBRESOURCE::default();
                graphics
                    .context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut data))
                    .unwrap();
                let mut maximum = 0u8;
                let mut worst = (0, 0);
                let mut sum = 0u64;
                for y in 0..height as usize {
                    for x in 0..width as usize {
                        for channel in 0..3 {
                            let value = *((data.pData as *const u8)
                                .add(y * data.RowPitch as usize + x * 4 + channel));
                            if value > maximum {
                                maximum = value;
                                worst = (x, y);
                            }
                            sum += value as u64;
                        }
                    }
                }
                graphics.context.Unmap(&staging, 0);
                let mean = sum as f64 / (width as f64 * height as f64 * 3.);
                println!("native/WIC {width}x{height} alpha={alpha} 16bit={high_precision} difference max={maximum} mean={mean:.4}");
                let sample = |picture: &Picture, x: usize, y: usize| -> Vec<f32> {
                    let mut desc = D3D11_TEXTURE2D_DESC::default();
                    picture.texture.GetDesc(&mut desc);
                    desc.Usage = D3D11_USAGE_STAGING;
                    desc.BindFlags = 0;
                    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                    let mut temp = None;
                    graphics
                        .device
                        .CreateTexture2D(&desc, None, Some(&mut temp))
                        .unwrap();
                    let temp = temp.unwrap();
                    graphics.context.CopyResource(&temp, &picture.texture);
                    let mut map = D3D11_MAPPED_SUBRESOURCE::default();
                    graphics
                        .context
                        .Map(&temp, 0, D3D11_MAP_READ, 0, Some(&mut map))
                        .unwrap();
                    let pointer = (map.pData as *const u8).add(y * map.RowPitch as usize + x * 8);
                    let rgba = (0..4)
                        .map(|i| {
                            let word =
                                u16::from_le_bytes([*pointer.add(i * 2), *pointer.add(i * 2 + 1)]);
                            let sign = if word & 0x8000 != 0 { -1. } else { 1. };
                            let exp = ((word >> 10) & 31) as i32;
                            let mant = (word & 1023) as f32;
                            if desc.Format == DXGI_FORMAT_R16G16B16A16_UNORM {
                                word as f32 / 65535.
                            } else {
                                sign * if exp == 0 {
                                    mant * 2f32.powi(-24)
                                } else {
                                    (1. + mant / 1024.) * 2f32.powi(exp - 15)
                                }
                            }
                        })
                        .collect();
                    graphics.context.Unmap(&temp, 0);
                    rgba
                };
                for (x, y) in [worst, (8, 8), (16, 16), (32, 16), (55, 24)] {
                    println!(
                        "alpha={alpha} at{x},{y}: mpv={:?} WIC={:?}",
                        sample(&movie, x, y),
                        sample(&png, x, y)
                    );
                }
                drop(target);
                drop(staging);
                let (small_width, small_height) =
                    if high_precision { (960, 540) } else { (32, 16) };
                let small = Picture::video(&graphics.device, small_width, small_height).unwrap();
                renderer
                    .render_to(small.raw(), small_width, small_height, true)
                    .unwrap();
                let mut scaled_scene = scene.clone();
                scaled_scene.viewport.width = small_width as f64;
                scaled_scene.viewport.height = small_height as f64;
                for plane in &mut scaled_scene.planes {
                    plane.image_rect = scaled_scene.viewport;
                    plane.clip_rect = scaled_scene.viewport;
                }
                let separate = difference_stats(&mut graphics, &scaled_scene, &small, &png);
                let shared = difference_stats(&mut graphics, &scaled_scene, &movie, &png);
                println!("native/WIC alpha={alpha} downsized separate={separate:?} shared-source={shared:?}");
                assert!(
                    shared.0 <= 2 && shared.1 <= 0.5,
                    "Common GPU source sampling mismatch: {shared:?}"
                );
                for plane in &mut scaled_scene.planes {
                    plane.image_rect = Rect {
                        x: -17.25,
                        y: -11.75,
                        width: width as f64 * 2.,
                        height: height as f64 * 2.,
                    };
                }
                let zoomed = difference_stats(&mut graphics, &scaled_scene, &movie, &png);
                println!("native/WIC {width}x{height} 2x fractional pan={zoomed:?}");
                assert!(
                    zoomed.0 <= 2 && zoomed.1 <= 0.5,
                    "Fractional common zoom/pan mismatch: {zoomed:?}"
                );
                let _ = stop.send(());
                worker.join().unwrap();
                drop(renderer);
                drop(core);
                drop(runtime);
                drop(graphics);
                DestroyWindow(window);
                if maximum > 2 || mean > 0.5 {
                    failures.push(format!("alpha={alpha}: max={maximum},mean={mean}"));
                }
            }
        }
        unsafe {
            CoUninitialize();
        }
        assert!(failures.is_empty(), "Native/WIC mismatch: {failures:?}");
    }
    unsafe fn difference_stats(
        graphics: &mut Graphics,
        scene: &ResolvedScene,
        a: &Picture,
        b: &Picture,
    ) -> (u8, f64) {
        graphics.compose(scene, [Some(a), Some(b)]).unwrap();
        let texture: ID3D11Texture2D = graphics
            .target
            .as_ref()
            .unwrap()
            .GetResource()
            .unwrap()
            .cast()
            .unwrap();
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        texture.GetDesc(&mut desc);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        let mut staging = None;
        graphics
            .device
            .CreateTexture2D(&desc, None, Some(&mut staging))
            .unwrap();
        let staging = staging.unwrap();
        graphics.context.CopyResource(&staging, &texture);
        let mut map = D3D11_MAPPED_SUBRESOURCE::default();
        graphics
            .context
            .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut map))
            .unwrap();
        let mut maximum = 0;
        let mut sum = 0u64;
        for y in 0..desc.Height as usize {
            for x in 0..desc.Width as usize {
                for c in 0..3 {
                    let byte =
                        *((map.pData as *const u8).add(y * map.RowPitch as usize + x * 4 + c));
                    maximum = maximum.max(byte);
                    sum += byte as u64;
                }
            }
        }
        graphics.context.Unmap(&staging, 0);
        (
            maximum,
            sum as f64 / (desc.Width as f64 * desc.Height as f64 * 3.),
        )
    }
    #[test]
    fn gpu_compositor_preserves_alpha_difference_overlay_and_wipe_direction() {
        unsafe {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let window = CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                -32000,
                -32000,
                16,
                16,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!window.is_null());
            let mut graphics = Graphics::new(window as isize).unwrap();
            let half = |channels: [u16; 4]| {
                channels
                    .into_iter()
                    .flat_map(u16::to_le_bytes)
                    .collect::<Vec<_>>()
            };
            let red = Picture::create(&graphics.device, 1, 1, Some(&half([0x3c00, 0, 0, 0x3c00])))
                .unwrap();
            let blue = Picture::create(&graphics.device, 1, 1, Some(&half([0, 0, 0x3c00, 0x3c00])))
                .unwrap();
            let alpha =
                Picture::create(&graphics.device, 1, 1, Some(&half([0x3800, 0, 0, 0x3800])))
                    .unwrap();
            let rect = Rect {
                x: 0.,
                y: 0.,
                width: 16.,
                height: 16.,
            };
            let mut scene = ResolvedScene {
                scene_id: 1,
                viewport: rect,
                scale: 1.,
                opacity: 0.5,
                wipe: 0.5,
                flip_x: false, monochrome:false, letterbox:false, solo: None,
                glass: None,
                mode: ComparisonMode::Difference,
                planes: [Slot::Primary, Slot::Secondary]
                    .map(|slot| ResolvedPlane {
                        slot,
                        request_id: 1,
                        image_rect: rect,
                        clip_rect: rect,
                        image_path: None,
                        max_height: None,
                    })
                    .to_vec(),
            };
            let read = |graphics: &Graphics, x: usize| -> [u8; 3] {
                let resource = graphics.target.as_ref().unwrap().GetResource().unwrap();
                let texture: ID3D11Texture2D = resource.cast().unwrap();
                let mut description = D3D11_TEXTURE2D_DESC::default();
                texture.GetDesc(&mut description);
                description.Usage = D3D11_USAGE_STAGING;
                description.BindFlags = 0;
                description.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                let mut staging = None;
                graphics
                    .device
                    .CreateTexture2D(&description, None, Some(&mut staging))
                    .unwrap();
                let staging = staging.unwrap();
                graphics.context.CopyResource(&staging, &texture);
                let mut data = D3D11_MAPPED_SUBRESOURCE::default();
                graphics
                    .context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut data))
                    .unwrap();
                let pointer = (data.pData as *const u8).add(x * 4);
                let rgb = [*pointer.add(2), *pointer.add(1), *pointer];
                graphics.context.Unmap(&staging, 0);
                rgb
            };
            graphics
                .compose(&scene, [Some(&alpha), Some(&alpha)])
                .unwrap();
            assert_eq!(read(&graphics, 8), [0, 0, 0]);
            scene.mode = ComparisonMode::Overlay;
            graphics.compose(&scene, [Some(&red), Some(&blue)]).unwrap();
            let rgb = read(&graphics, 8);
            assert!(
                (126..=129).contains(&rgb[0]) && rgb[1] == 0 && (126..=129).contains(&rgb[2]),
                "overlay pixel {rgb:?}"
            );
            scene.mode = ComparisonMode::Wipe;
            graphics.compose(&scene, [Some(&red), Some(&blue)]).unwrap();
            assert_eq!(read(&graphics, 2), [0, 0, 255]);
            assert_eq!(read(&graphics, 13), [255, 0, 0]);
            scene.mode=ComparisonMode::Overlay;scene.opacity=1.;
            scene.planes[1].image_rect=Rect{x:4.,y:0.,width:8.,height:16.};
            graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();
            assert_eq!(read(&graphics,2),[255,0,0],"Normal overlay retains A outside the B picture.");
            assert_eq!(read(&graphics,8),[0,0,255]);
            scene.solo=Some(Slot::Secondary);
            graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();
            assert_eq!(read(&graphics,2),[7,8,9],"B-only peek must cover A's letterbox strips even when B has a different aspect ratio.");
            assert_eq!(read(&graphics,8),[0,0,255]);
            scene.solo=Some(Slot::Primary);
            graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();
            assert_eq!(read(&graphics,2),[255,0,0]);
            assert_eq!(read(&graphics,8),[255,0,0]);
            scene.solo=None;
            scene.opacity=0.;graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();assert_eq!(read(&graphics,2),[255,0,0]);assert_eq!(read(&graphics,8),[255,0,0]);
            scene.monochrome=true;
            graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();
            let gray=read(&graphics,8);
            assert!((53..=55).contains(&gray[0])&&gray[0]==gray[1]&&gray[1]==gray[2],"Attention shading must be grayscale: {gray:?}");
            scene.monochrome=false;
            graphics.compose(&scene,[Some(&red),Some(&blue)]).unwrap();
            assert_eq!(read(&graphics,8),[255,0,0],"Closing attention UI restores the same original picture.");
            let green=Picture::create(&graphics.device,1,1,Some(&half([0,0x3c00,0,0x3c00]))).unwrap();
            let white=Picture::create(&graphics.device,1,1,Some(&half([0x3c00,0x3c00,0x3c00,0x3c00]))).unwrap();
            scene.mode=ComparisonMode::Split;scene.opacity=1.;
            scene.planes=Slot::ALL.into_iter().enumerate().map(|(index,slot)|{let rect=Rect{x:(index*4) as f64,y:0.,width:4.,height:16.};ResolvedPlane{slot,request_id:1,image_rect:rect,clip_rect:rect,image_path:None,max_height:None}}).collect();
            graphics.compose(&scene,[Some(&red),Some(&blue),Some(&green),Some(&white)]).unwrap();
            for (x,expected) in [(1,[255,0,0]),(5,[0,0,255]),(9,[0,255,0]),(13,[255,255,255])]{assert_eq!(read(&graphics,x),expected,"All four source samplers must contribute distinct pixels");}
            scene.planes.retain(|p|p.slot==Slot::Primary||p.slot==Slot::Tertiary);scene.mode=ComparisonMode::Overlay;
            graphics.compose(&scene,[Some(&red),None,Some(&green),None]).unwrap();assert_eq!(read(&graphics,9),[0,255,0],"A retained C slot must also support two-picture overlay after B is removed");
            drop(graphics);
            DestroyWindow(window);
        }
    }
    #[test]
    fn gpu_glass_blurs_only_chrome_preserves_16bit_alpha_picture_and_stops_when_disabled() {
        unsafe {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let window = CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                -32000,
                -32000,
                64,
                32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!window.is_null());
            let mut graphics = Graphics::new(window as isize).unwrap();
            let mut pixels = Vec::new();
            for y in 0..32 {
                for x in 0..64 {
                    for value in [
                        if (x / 2 + y / 2) % 2 == 0 {
                            30001u16
                        } else {
                            1003
                        },
                        (x * 491 + 17) as u16,
                        (y * 911 + 73) as u16,
                        32768u16,
                    ] {
                        pixels.extend(value.to_le_bytes());
                    }
                }
            }
            let picture = Picture::image(&graphics.device, 64, 32, &pixels).unwrap();
            let rect = Rect {
                x: 0.,
                y: 0.,
                width: 64.,
                height: 32.,
            };
            let mut scene = ResolvedScene {
                scene_id: 1,
                viewport: rect,
                scale: 1.,
                planes: vec![ResolvedPlane {
                    slot: Slot::Primary,
                    request_id: 1,
                    image_rect: rect,
                    clip_rect: rect,
                    image_path: None,
                    max_height: None,
                }],
                mode: ComparisonMode::Single,
                opacity: 1.,
                wipe: 0.5,
                flip_x: false, monochrome:false, letterbox:false, solo: None,
                glass: None,
            };
            let read = |graphics: &Graphics| {
                let texture: ID3D11Texture2D = graphics
                    .target
                    .as_ref()
                    .unwrap()
                    .GetResource()
                    .unwrap()
                    .cast()
                    .unwrap();
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                texture.GetDesc(&mut desc);
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                let mut staging = None;
                graphics
                    .device
                    .CreateTexture2D(&desc, None, Some(&mut staging))
                    .unwrap();
                let staging = staging.unwrap();
                graphics.context.CopyResource(&staging, &texture);
                let mut map = D3D11_MAPPED_SUBRESOURCE::default();
                graphics
                    .context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut map))
                    .unwrap();
                let mut result = Vec::new();
                for y in 0..desc.Height as usize {
                    result.extend_from_slice(std::slice::from_raw_parts(
                        (map.pData as *const u8).add(y * map.RowPitch as usize),
                        desc.Width as usize * 4,
                    ));
                }
                graphics.context.Unmap(&staging, 0);
                result
            };
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            let original = read(&graphics);
            scene.glass = Some(super::super::types::Glass {
                regions: vec![Rect {
                    x: 0.,
                    y: 0.,
                    width: 32.,
                    height: 32.,
                }],
                radius: 8.,
            });
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            let blurred = read(&graphics);
            let mut delta = 0u64;
            for y in 0..32 {
                for x in 0..64 {
                    let index = (y * 64 + x) * 4;
                    if x >= 32 {
                        assert_eq!(
                            &original[index..index + 4],
                            &blurred[index..index + 4],
                            "Glass changed an original image pixel outside chrome at {x},{y}"
                        );
                    } else {
                        for c in 0..3 {
                            delta += original[index + c].abs_diff(blurred[index + c]) as u64;
                        }
                    }
                }
            }
            assert!(
                delta > 100,
                "The video texture must actually be blurred inside chrome."
            );
            assert!(graphics.glass.as_ref().unwrap().bytes() <= 16 * 1024 * 1024);
            assert_eq!(
                super::super::glass::GlassPass::size((16384, 16384)),
                (1024, 1024)
            );
            scene.glass = None;
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            assert!(graphics.glass.is_none());
            assert_eq!(read(&graphics), original);
            scene.flip_x = true;
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            let flipped = read(&graphics);
            for y in 0..32 {
                for x in 0..64 {
                    let a = (y * 64 + x) * 4;
                    let b = (y * 64 + 63 - x) * 4;
                    assert_eq!(&flipped[a..a + 4], &original[b..b + 4]);
                }
            }
            scene.flip_x = false;
            scene.planes[0].image_rect = Rect {
                x: 0.,
                y: 8.,
                width: 64.,
                height: 24.,
            };
            scene.planes[0].clip_rect = scene.planes[0].image_rect;
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            let ordinary = read(&graphics);
            scene.glass = Some(super::super::types::Glass {
                regions: vec![Rect {
                    x: 0.,
                    y: 0.,
                    width: 64.,
                    height: 8.,
                }],
                radius: 8.,
            });
            graphics.compose(&scene, [Some(&picture), None]).unwrap();
            let chrome = read(&graphics);
            assert_ne!(&ordinary[4*8..4*9],&chrome[4*8..4*9],"Normal chrome outside the fitted picture must sample the real video edge, not an empty HWND background.");
            for y in 8..32 {
                assert_eq!(
                    &ordinary[y * 64 * 4..(y + 1) * 64 * 4],
                    &chrome[y * 64 * 4..(y + 1) * 64 * 4]
                );
            }
            scene.glass=None;
            scene.planes[0].clip_rect=rect;
            scene.planes[0].image_rect=Rect{x:8.,y:8.,width:48.,height:16.};
            let mut second=scene.planes[0].clone();second.slot=Slot::Secondary;
            second.image_rect=Rect{x:20.,y:4.,width:24.,height:24.};
            for mode in [ComparisonMode::Single,ComparisonMode::Split,ComparisonMode::Overlay,ComparisonMode::Wipe,ComparisonMode::Difference] {
                scene.mode=mode;scene.planes.truncate(1);
                if !matches!(mode,ComparisonMode::Single){scene.planes.push(second.clone());}
                scene.letterbox=false;
                graphics.compose(&scene,[Some(&picture),Some(&picture)]).unwrap();let solid=read(&graphics);
                scene.letterbox=true;
                graphics.compose(&scene,[Some(&picture),Some(&picture)]).unwrap();let empty_glass=read(&graphics);
                let mut changed=0;
                for (before,after) in solid.chunks_exact(4).zip(empty_glass.chunks_exact(4)) {
                    if before!=[9,8,7,255] {assert_eq!(before,after,"Letterbox changed an original/comparison picture pixel in {mode:?}");}
                    else if before!=after {changed+=1;}
                }
                assert!(changed>20,"Letterbox blur must affect empty viewport pixels in {mode:?}");
                assert!(graphics.glass.as_ref().unwrap().bytes()<=16*1024*1024);
                scene.letterbox=false;graphics.compose(&scene,[Some(&picture),Some(&picture)]).unwrap();
                assert!(graphics.glass.is_none());assert_eq!(read(&graphics),solid);
            }
            // Single-view letterbox coverage must include both horizontal and
            // vertical margins, with an oversized/offset image as well as Fit.
            scene.mode=ComparisonMode::Single;scene.planes.truncate(1);
            for image in [Rect{x:20.,y:0.,width:24.,height:32.},Rect{x:0.,y:10.,width:64.,height:12.},Rect{x:-8.,y:8.,width:80.,height:40.}] {
                scene.planes[0].image_rect=image;scene.planes[0].clip_rect=rect;
                scene.letterbox=false;graphics.compose(&scene,[Some(&picture),None]).unwrap();let plain=read(&graphics);
                scene.letterbox=true;graphics.compose(&scene,[Some(&picture),None]).unwrap();let effect=read(&graphics);
                let mut margins=[0;4];
                for y in 0..32 { for x in 0..64 {
                    let index=(y*64+x)*4;let point=(x as f64+0.5,y as f64+0.5);
                    let inside=point.0>=image.x&&point.0<image.x+image.width&&point.1>=image.y&&point.1<image.y+image.height;
                    if inside { assert_eq!(&plain[index..index+4],&effect[index..index+4],"Letterbox changed source image {image:?} at {x},{y}"); }
                    else if plain[index..index+4]!=effect[index..index+4] {
                        if point.0<image.x {margins[0]+=1;} if point.0>=image.x+image.width {margins[1]+=1;}
                        if point.1<image.y {margins[2]+=1;} if point.1>=image.y+image.height {margins[3]+=1;}
                    }
                }}
                if image.x>0. {assert!(margins[0]>20,"Left margin stayed black: {image:?}");}
                if image.x+image.width<64. {assert!(margins[1]>20,"Right margin stayed black: {image:?}");}
                if image.y>0. {assert!(margins[2]>20,"Top margin stayed black: {image:?}");}
                if image.y+image.height<32. {assert!(margins[3]>20,"Bottom margin stayed black: {image:?}");}
            }
            drop(graphics);
            DestroyWindow(window);
        }
    }
}
impl Picture {
    pub fn video(device: &ID3D11Device, width: u32, height: u32) -> Result<Self, String> {
        Self::create(device, width, height, None)
    }
    pub fn create(
        device: &ID3D11Device,
        width: u32,
        height: u32,
        pixels: Option<&[u8]>,
    ) -> Result<Self, String> {
        Self::create_format(
            device,
            width,
            height,
            pixels,
            DXGI_FORMAT_R16G16B16A16_FLOAT,
        )
    }
    pub fn image(
        device: &ID3D11Device,
        width: u32,
        height: u32,
        pixels: &[u8],
    ) -> Result<Self, String> {
        Self::create_format(
            device,
            width,
            height,
            Some(pixels),
            DXGI_FORMAT_R16G16B16A16_UNORM,
        )
    }
    fn create_format(
        device: &ID3D11Device,
        width: u32,
        height: u32,
        pixels: Option<&[u8]>,
        format: DXGI_FORMAT,
    ) -> Result<Self, String> {
        if width == 0 || height == 0 || width > 8192 || height > 8192 {
            return Err("The native picture dimensions are unsupported.".into());
        }
        let description = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: format,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
            ..Default::default()
        };
        let data = pixels.map(|p| D3D11_SUBRESOURCE_DATA {
            pSysMem: p.as_ptr().cast(),
            SysMemPitch: width * 8,
            SysMemSlicePitch: 0,
        });
        let mut texture = None;
        let mut view = None;
        unsafe {
            device
                .CreateTexture2D(
                    &description,
                    data.as_ref().map(|d| d as *const _),
                    Some(&mut texture),
                )
                .map_err(fail)?;
            let texture = texture.ok_or("The graphics driver did not create a picture texture.")?;
            device
                .CreateShaderResourceView(&texture, None, Some(&mut view))
                .map_err(fail)?;
            Ok(Self {
                texture,
                view: view.ok_or("The graphics driver did not create a picture view.")?,
                width,
                height,
            })
        }
    }
    pub fn raw(&self) -> *mut c_void {
        self.texture.as_raw()
    }
    pub fn bytes(&self) -> usize {
        self.width as usize * self.height as usize * 8
    }
}

pub struct Graphics {
    pub device: ID3D11Device,
    context: ID3D11DeviceContext,
    swapchain: IDXGISwapChain1,
    target: Option<ID3D11RenderTargetView>,
    vertex: ID3D11VertexShader,
    pixel: ID3D11PixelShader,
    constants: ID3D11Buffer,
    sampler: ID3D11SamplerState,
    size: (u32, u32),
    glass: Option<super::glass::GlassPass>,
}
impl Graphics {
    pub fn clear_glass(&mut self) {
        self.glass = None;
    }
    pub fn new(window: isize) -> Result<Self, String> {
        unsafe {
            let mut device = None;
            let mut context = None;
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(fail)?;
            let device = device.ok_or("Direct3D did not create a device.")?;
            let context = context.ok_or("Direct3D did not create a rendering context.")?;
            let dxgi: IDXGIDevice = device.cast().map_err(fail)?;
            let factory: IDXGIFactory2 =
                dxgi.GetAdapter().map_err(fail)?.GetParent().map_err(fail)?;
            let description = DXGI_SWAP_CHAIN_DESC1 {
                Width: 1,
                Height: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                BufferCount: 2,
                Scaling: DXGI_SCALING_STRETCH,
                SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
                AlphaMode: DXGI_ALPHA_MODE_IGNORE,
                ..Default::default()
            };
            let swapchain = factory
                .CreateSwapChainForHwnd(&device, HWND(window as *mut _), &description, None, None)
                .map_err(fail)?;
            let shader = |entry: PCSTR, target: PCSTR| compile_shader(SHADER, entry, target);
            let mut vertex = None;
            let mut pixel = None;
            let mut constants = None;
            let mut sampler = None;
            device
                .CreateVertexShader(
                    &shader(s!("vertex"), s!("vs_4_0"))?,
                    None,
                    Some(&mut vertex),
                )
                .map_err(fail)?;
            device
                .CreatePixelShader(&shader(s!("pixel"), s!("ps_4_0"))?, None, Some(&mut pixel))
                .map_err(fail)?;
            device
                .CreateBuffer(
                    &D3D11_BUFFER_DESC {
                        ByteWidth: size_of::<Parameters>() as u32,
                        Usage: D3D11_USAGE_DEFAULT,
                        BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                        ..Default::default()
                    },
                    None,
                    Some(&mut constants),
                )
                .map_err(fail)?;
            device
                .CreateSamplerState(
                    &D3D11_SAMPLER_DESC {
                        Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                        AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
                        AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
                        AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
                        MaxLOD: f32::MAX,
                        ..Default::default()
                    },
                    Some(&mut sampler),
                )
                .map_err(fail)?;
            Ok(Self {
                device,
                context,
                swapchain,
                target: None,
                vertex: vertex.ok_or("The native vertex shader is unavailable.")?,
                pixel: pixel.ok_or("The native pixel shader is unavailable.")?,
                constants: constants.ok_or("The native layout buffer is unavailable.")?,
                sampler: sampler.ok_or("The native image sampler is unavailable.")?,
                size: (1, 1),
                glass: None,
            })
        }
    }
    pub fn resize(&mut self, width: u32, height: u32) -> Result<(), String> {
        let size = (width.clamp(1, 16384), height.clamp(1, 16384));
        unsafe {
            if self.size != size {
                self.context.ClearState();
                self.target = None;
                self.swapchain
                    .ResizeBuffers(
                        0,
                        size.0,
                        size.1,
                        DXGI_FORMAT_UNKNOWN,
                        DXGI_SWAP_CHAIN_FLAG(0),
                    )
                    .map_err(fail)?;
                self.size = size;
            }
            if self.target.is_none() {
                let buffer: ID3D11Texture2D = self.swapchain.GetBuffer(0).map_err(fail)?;
                self.device
                    .CreateRenderTargetView(&buffer, None, Some(&mut self.target))
                    .map_err(fail)?;
            }
        }
        Ok(())
    }
    pub fn present<const N:usize>(
        &mut self,
        scene: &ResolvedScene,
        pictures: [Option<&Picture>; N],
    ) -> Result<(), String> {
        self.compose(scene, pictures)?;
        unsafe {
            self.swapchain
                .Present(1, DXGI_PRESENT(0))
                .ok()
                .map_err(fail)?;
        }
        Ok(())
    }
    fn compose<const N:usize>(
        &mut self,
        scene: &ResolvedScene,
        pictures: [Option<&Picture>; N],
    ) -> Result<(), String> {
        let pictures:[Option<&Picture>;4]=std::array::from_fn(|i|pictures.get(i).copied().flatten());
        self.resize(
            (scene.viewport.width * scene.scale).round() as u32,
            (scene.viewport.height * scene.scale).round() as u32,
        )?;
        let parameters =
            Parameters::from_scene(scene,pictures.map(|p|p.is_some()));
        unsafe {
            // mpv deliberately leaves D3D state changed; restore the complete
            // compositor pipeline before every shared-device composition pass.
            self.context.ClearState();
            self.context.UpdateSubresource(
                &self.constants,
                0,
                None,
                (&parameters as *const Parameters).cast(),
                0,
                0,
            );
            self.context
                .IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            self.context.VSSetShader(&self.vertex, None);
            self.context.PSSetShader(&self.pixel, None);
            self.context
                .PSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            self.context
                .PSSetSamplers(0, Some(&[Some(self.sampler.clone())]));
            self.context
                .PSSetShaderResources(0, Some(&[pictures[0].map(|p|p.view.clone()),pictures[1].map(|p|p.view.clone()),None,pictures[2].map(|p|p.view.clone()),pictures[3].map(|p|p.view.clone())]));
            self.context
                .OMSetRenderTargets(Some(&[self.target.clone()]), None);
            self.context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                Width: self.size.0 as f32,
                Height: self.size.1 as f32,
                MaxDepth: 1.,
                ..Default::default()
            }]));
            self.context.Draw(3, 0);
            self.context.PSSetShaderResources(0, Some(&[None, None,None,None,None]));
        }
        if scene.letterbox || scene
            .glass
            .as_ref()
            .is_some_and(|glass| !glass.regions.is_empty())
        {
            if self
                .glass
                .as_ref()
                .is_none_or(|pass| !pass.matches(self.size))
            {
                self.glass = Some(super::glass::GlassPass::new(&self.device, self.size)?);
            }
            self.glass.as_ref().unwrap().draw(
                &self.context,
                &self.vertex,
                &self.pixel,
                &self.sampler,
                &self.constants,
                self.target.as_ref().unwrap(),
                scene,
                pictures,
                self.size,
            )?;
        } else {
            self.glass = None;
        }
        Ok(())
    }
}
