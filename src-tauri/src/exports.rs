use crate::{
    annotations,
    cancellation::{self, Cancellation},
    media::{display_path, AppState},
    model::{ExportKind, ExportRequest, MediaInfo},
    processes::arguments,
    unique_id,
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

pub struct ExportPlan {
    pub extension: &'static str,
    pub start: f64,
    pub length: Option<f64>,
    pub crop_filter: Option<String>,
    pub width: u32,
    pub height: u32,
    pub source_duration: f64,
}

pub fn validate_export(request: &ExportRequest, media: &MediaInfo) -> Result<ExportPlan, String> {
    if media.sequence.is_some() && !matches!(request.kind, ExportKind::Png) {
        return Err("Image sequences currently support PNG frame export and image copy. GIF and MP4 sequence export are not available.".into());
    }
    annotations::validate(&request.annotations, media.duration)?;
    let valid_time = |time: f64| {
        time.is_finite() && time >= 0.0 && (media.duration <= 0.0 || time <= media.duration + 0.001)
    };
    if !valid_time(request.time) {
        return Err("The export timestamp is invalid.".into());
    }
    let (extension, start, length) = match request.kind {
        ExportKind::Png => ("png", request.time, None),
        ExportKind::Gif | ExportKind::Mp4 => {
            let (start, end) = request
                .start
                .zip(request.end)
                .ok_or("Set In and Out to choose an export range.")?;
            if !valid_time(start) || !valid_time(end) || start >= end {
                return Err("The export range is invalid.".into());
            }
            if matches!(request.kind, ExportKind::Gif) && end - start > 30.0 {
                return Err("GIF exports are limited to 30 seconds.".into());
            }
            (
                if matches!(request.kind, ExportKind::Gif) {
                    "gif"
                } else {
                    "mp4"
                },
                start,
                Some(end - start),
            )
        }
    };
    let crop_filter = if let Some(crop) = &request.crop {
        let values = [crop.x, crop.y, crop.width, crop.height];
        if values.iter().any(|value| !value.is_finite())
            || crop.x < 0.0
            || crop.y < 0.0
            || crop.x >= 1.0
            || crop.y >= 1.0
            || crop.width <= 0.0
            || crop.height <= 0.0
            || media.width == 0
            || media.height == 0
            || crop.x + crop.width > 1.0 + 1e-9
            || crop.y + crop.height > 1.0 + 1e-9
        {
            return Err(
                "The crop extends beyond the video. Choose an area inside the image.".into(),
            );
        }
        let left = (crop.x * f64::from(media.width)).floor() as u32;
        let top = (crop.y * f64::from(media.height)).floor() as u32;
        let right = ((crop.x + crop.width) * f64::from(media.width))
            .ceil()
            .min(f64::from(media.width)) as u32;
        let bottom = ((crop.y + crop.height) * f64::from(media.height))
            .ceil()
            .min(f64::from(media.height)) as u32;
        if right <= left || bottom <= top {
            return Err("The crop area is too small.".into());
        }
        Some(format!(
            "crop={}:{}:{left}:{top}:exact=1",
            right - left,
            bottom - top
        ))
    } else {
        None
    };
    Ok(ExportPlan {
        extension,
        start,
        length,
        crop_filter,
        width: media.width,
        height: media.height,
        source_duration: media.duration,
    })
}

pub(crate) fn ensure_not_source(destination: &Path, source: &Path) -> Result<(), String> {
    let destination = destination
        .canonicalize()
        .unwrap_or_else(|_| destination.to_path_buf());
    let source = source
        .canonicalize()
        .unwrap_or_else(|_| source.to_path_buf());
    if display_path(&destination).eq_ignore_ascii_case(&display_path(&source)) {
        Err("The original file cannot be overwritten. Choose another save location.".into())
    } else {
        Ok(())
    }
}

pub(crate) fn ensure_not_session_source(
    destination: &Path,
    session: &crate::media::Session,
) -> Result<(), String> {
    if let Some(sequence) = &session.sequence {
        for path in sequence.files() {
            ensure_not_source(destination, path)?;
        }
    } else {
        ensure_not_source(destination, &session.ready_original())?;
    }
    Ok(())
}

pub(crate) fn selected_source(
    state: &AppState,
    request: &ExportRequest,
    cancellation:Option<&Cancellation>,
) -> Result<(std::sync::Arc<crate::media::Session>, PathBuf, MediaInfo), String> {
    let session = state.session(&request.media_id)?;
    if let Some(sequence) = &session.sequence {
        let frame = state
            .image_sequences
            .frame(sequence, sequence.index_at(request.time)?)?;
        let mut media = session
            .playback
            .lock()
            .map_err(|_| "Could not read sequence state.")?
            .media
            .clone();
        media.width = frame.width;
        media.height = frame.height;
        Ok((session, PathBuf::from(frame.path), media))
    } else {
        Ok((
            session.clone(),
            session.original(cancellation)?,
            session.source_info.clone(),
        ))
    }
}

pub fn export_media(
    state: &AppState,
    app: &AppHandle,
    request: ExportRequest,
    cancellation: Option<&Cancellation>,
) -> Result<Option<String>, String> {
    cancellation::check(cancellation)?;
    let (session, source, media) = selected_source(state, &request,cancellation)?;
    let plan = validate_export(&request, &media)?;
    let stem = Path::new(&media.name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let suffix = if matches!(request.kind, ExportKind::Png) {
        "frame"
    } else {
        "clip"
    };
    let suggested = format!("{stem}_{suffix}.{}", plan.extension);
    let selected = app
        .dialog()
        .file()
        .set_title("Choose export location")
        .set_file_name(&suggested)
        .add_filter(plan.extension.to_uppercase(), &[plan.extension])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    cancellation::check(cancellation)?;
    let mut destination = selected.into_path().map_err(|error| error.to_string())?;
    if destination.extension().is_none() {
        destination.set_extension(plan.extension);
    }
    ensure_not_session_source(&destination, &session)?;
    write_export_cancellable(state, &source, &request, plan, &destination, cancellation)?;
    Ok(Some(display_path(&destination)))
}

pub fn copy_frame(state: &AppState, app: &AppHandle, request: ExportRequest, cancellation: Option<&Cancellation>) -> Result<(), String> {
    let image = frame_image_cancellable(state, request, cancellation)?;
    cancellation::check(cancellation)?;
    app.clipboard()
        .write_image(&image)
        .map_err(|error| format!("Could not copy the frame to the clipboard.\n{error}"))
}

pub fn save_screenshot(state:&AppState,app:&AppHandle,request:&ExportRequest,name:&crate::screenshot_settings::ScreenshotName,direct:bool,cancellation:Option<&Cancellation>)->Result<Option<String>,String>{
    cancellation::check(cancellation)?;
    let preferences=state.screenshot_settings.get()?;
    let suggested=name.filename(1)?;
    let (folder,selected_name)=if direct{
        let configured=preferences.folder.as_deref().ok_or("Choose a screenshot folder in Settings before saving directly.")?;
        (crate::screenshot_settings::usable_folder(configured)?,name.clone())
    }else{
        let mut dialog=app.dialog().file().set_title("Save screenshot").set_file_name(&suggested).add_filter("PNG image",&["png"]);
        if let Some(folder)=preferences.folder.as_deref(){dialog=dialog.set_directory(crate::screenshot_settings::usable_folder(folder)?);}
        let Some(selected)=dialog.blocking_save_file() else{return Ok(None)};
        let mut destination=selected.into_path().map_err(|error|error.to_string())?;destination.set_extension("png");
        let folder=destination.parent().ok_or("The screenshot location is invalid.")?.to_path_buf();
        let filename=destination.file_name().ok_or("The screenshot filename is invalid.")?.to_string_lossy().into_owned();
        // Retain the configured counter placeholder if the suggestion was accepted unchanged.
        let selected_name=if filename==suggested{name.clone()}else{crate::screenshot_settings::ScreenshotName{template:filename,counter_digits:name.counter_digits}};
        (folder,selected_name)
    };
    cancellation::check(cancellation)?;
    save_screenshot_to_folder_cancellable(state,request,&selected_name,&folder,cancellation).map(|path|Some(display_path(&path)))
}

#[cfg(test)]
pub(crate) fn save_screenshot_to_folder(state:&AppState,request:&ExportRequest,name:&crate::screenshot_settings::ScreenshotName,folder:&Path)->Result<PathBuf,String>{
    save_screenshot_to_folder_cancellable(state,request,name,folder,None)
}
pub(crate) fn save_screenshot_to_folder_cancellable(state:&AppState,request:&ExportRequest,name:&crate::screenshot_settings::ScreenshotName,folder:&Path,cancellation:Option<&Cancellation>)->Result<PathBuf,String>{
    let result=(||{
        cancellation::check(cancellation)?;
        let (session,source,media)=selected_source(state,request,cancellation)?;
        if !matches!(request.kind,ExportKind::Png){return Err("Screenshot export requires PNG.".into());}
        let plan=validate_export(request,&media)?;
        let rendered=folder.join(format!(".frame-screenshot-{}.png",unique_id()));
        write_export_cancellable(state,&source,request,plan,&rendered,cancellation)?;
        let result=(||{
            for counter in 1..=1_000_000{
                cancellation::check(cancellation)?;
                let destination=folder.join(name.filename(counter)?);
                let file=fs::OpenOptions::new().write(true).create_new(true).open(&destination);
                let mut file=match file{Ok(file)=>file,Err(error) if error.kind()==std::io::ErrorKind::AlreadyExists=>continue,Err(error)=>return Err(error.to_string())};
                let write=(||{
                    ensure_not_session_source(&destination,&session)?;
                    let mut input=fs::File::open(&rendered).map_err(|error|error.to_string())?;
                    use std::io::{Read,Write};
                    let mut buffer=[0u8;65536];
                    loop {
                        cancellation::check(cancellation)?;
                        let count=input.read(&mut buffer).map_err(|error|error.to_string())?;
                        if count==0{break;}
                        file.write_all(&buffer[..count]).map_err(|error|error.to_string())?;
                    }
                    file.sync_all().map_err(|error|error.to_string())?;
                    cancellation::check(cancellation)
                })();
                drop(file);
                if let Err(error)=write{let _=fs::remove_file(&destination);return Err(error);}
                return Ok(destination);
            }
            Err("No unused screenshot filename is available. Change the naming rule in Settings.".into())
        })();
        let _=fs::remove_file(rendered);result
    })();
    result.map_err(|error:String|format!("Could not save the screenshot in {}. Check this folder or choose another in Settings.\n{error}",display_path(folder)))
}

#[cfg(test)]
fn frame_image(state:&AppState,request:ExportRequest)->Result<tauri::image::Image<'static>,String>{
    frame_image_cancellable(state,request,None)
}
fn frame_image_cancellable(
    state: &AppState,
    mut request: ExportRequest,
    cancellation: Option<&Cancellation>,
) -> Result<tauri::image::Image<'static>, String> {
    cancellation::check(cancellation)?;
    request.kind = ExportKind::Png;
    let (_, source, media) = selected_source(state, &request,cancellation)?;
    if media.still_image {
        let image = crate::image_files::rgba(&source, None)?;
        let (width, height) = image.dimensions();
        return Ok(tauri::image::Image::new_owned(image.into_raw(), width, height));
    }
    let plan = validate_export(&request, &media)?;
    fs::create_dir_all(state.cache_directory()).map_err(|error| error.to_string())?;
    let destination = state
        .cache_directory()
        .join(format!("copy-{}.png", unique_id()));
    let result = write_export_cancellable(state, &source, &request, plan, &destination, cancellation).and_then(|_| {
        cancellation::check(cancellation)?;
        tauri::image::Image::from_path(&destination)
            .map(|image| image.to_owned())
            .map_err(|error| error.to_string())
    });
    let _ = fs::remove_file(&destination);
    result
}

#[cfg(test)]
fn write_export(state:&AppState,source:&Path,request:&ExportRequest,plan:ExportPlan,destination:&Path)->Result<(),String>{
    write_export_cancellable(state,source,request,plan,destination,None)
}
pub(crate) fn write_export_cancellable(
    state: &AppState,
    source: &Path,
    request: &ExportRequest,
    plan: ExportPlan,
    destination: &Path,
    cancellation: Option<&Cancellation>,
) -> Result<(), String> {
    cancellation::check(cancellation)?;
    ensure_not_source(destination, source)?;
    let parent = destination
        .parent()
        .ok_or("The save location is invalid.")?;
    let temporary: PathBuf =
        parent.join(format!(".frame-export-{}.{}", unique_id(), plan.extension));
    let capture_time = if crate::image_sequences::supported(source) {
        0.0
    } else if matches!(request.kind, ExportKind::Png) {
        state.capture_time_cancellable(source, plan.start, cancellation)?
    } else {
        plan.start
    };
    let start = format!("{capture_time:.9}");
    let pen_overlay = if matches!(request.kind, ExportKind::Png) {
        crate::pen_raster::prepare(
            state,
            &request.annotations,
            request.time,
            plan.width,
            plan.height,
            plan.source_duration,
            parent,
            cancellation,
        )?
    } else {
        None
    };
    let annotation_filters = if matches!(request.kind, ExportKind::Png) && pen_overlay.is_none() {
        Some(annotations::prepare(
            &request.annotations,
            request.time,
            plan.width,
            plan.height,
            plan.source_duration,
            parent,
        )?)
    } else {
        None
    };
    let mut args = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]);
    // A selected sequence file already is the exact frame. Seeking still JPEGs can
    // discard their only decoded frame, including JPEGs with EXIF orientation.
    if !crate::image_sequences::supported(source) {
        args.extend(arguments(&["-ss", &start]));
    }
    args.push("-i".into());
    args.push(source.as_os_str().into());
    if let Some(overlay) = &pen_overlay {
        args.push("-i".into());
        args.push(overlay.path.as_os_str().into());
    }
    if let Some(length) = plan.length {
        args.extend(arguments(&["-t", &format!("{length:.9}")]));
    }
    match request.kind {
        ExportKind::Png => {
            if pen_overlay.is_some() {
                let crop = plan
                    .crop_filter
                    .map(|value| format!(",{value}"))
                    .unwrap_or_default();
                args.extend(arguments(&[
                    "-filter_complex",
                    &format!("[0:v:0][1:v:0]overlay=0:0:format=auto:alpha=straight{crop}[out]"),
                    "-map",
                    "[out]",
                    "-frames:v",
                    "1",
                ]));
            } else {
                args.extend(arguments(&["-map", "0:v:0", "-frames:v", "1"]));
                let mut filters = annotation_filters
                    .as_ref()
                    .map(|prepared| prepared.filters.clone())
                    .unwrap_or_default();
                if let Some(crop) = plan.crop_filter {
                    filters.push(crop);
                }
                if !filters.is_empty() {
                    args.extend(arguments(&["-vf", &filters.join(",")]));
                }
            }
        }
        ExportKind::Gif => {
            let crop = plan
                .crop_filter
                .map(|value| format!("{value},"))
                .unwrap_or_default();
            // Bound palette generation itself to I/O. An output -t alone can
            // otherwise queue every frame up to EOF while waiting for the palette.
            let length = plan.length.ok_or("Missing GIF range.")?;
            let filter = format!("[0:v:0]trim=duration={length:.9},{crop}fps=12,scale='min(960,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a[out]");
            args.extend(arguments(&[
                "-filter_complex",
                &filter,
                "-map",
                "[out]",
                "-an",
                "-loop",
                "0",
            ]));
        }
        ExportKind::Mp4 => {
            let crop = plan
                .crop_filter
                .map(|value| format!("{value},"))
                .unwrap_or_default();
            let filter = format!("{crop}pad=ceil(iw/2)*2:ceil(ih/2)*2");
            args.extend(arguments(&[
                "-map",
                "0:v:0",
                "-map",
                "0:a:0?",
                "-vf",
                &filter,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
            ]));
        }
    }
    args.push(temporary.as_os_str().into());
    if let Err(error) = state
        .processes
        .run_cancellable(&state.ffmpeg, &args, Duration::ZERO, None, cancellation)
    {
        let _ = fs::remove_file(&temporary);
        return Err(if error.missing {
            "FFmpeg is required for exports. Install it and restart the player.".into()
        } else {
            format!("Could not complete the export.\n{}", error.message)
        });
    }
    let result = fs::metadata(&temporary)
        .map_err(|error| error.to_string())
        .and_then(|metadata| {
            if metadata.len() == 0 {
                Err("Could not export a video frame at this timestamp.".into())
            } else {
                Ok(())
            }
        })
        .and_then(|_| {
            cancellation::check(cancellation)?;
            fs::rename(&temporary, &destination).map_err(|error| error.to_string())
        });
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Crop;
    use crate::test_support::Fixture;

    fn assert_no_export_temporaries(folder:&Path){
        assert!(!fs::read_dir(folder).unwrap().flatten().any(|entry|entry.file_name().to_string_lossy().starts_with(".frame-")),"temporary export files remain in {}",display_path(folder));
    }

    #[test]
    fn cancelling_or_closing_an_active_export_preserves_original_and_destination_and_reaps_child(){
        for close in [false,true]{
            let Some(fixture)=Fixture::new() else{return};
            let source=fixture.video("cancel-source.mp4");let original=fs::read(&source).unwrap();
            let media=fixture.media(&source);
            let request=ExportRequest{media_id:media.id.clone(),kind:ExportKind::Mp4,time:0.0,start:Some(0.0),end:Some(1.8),crop:None,annotations:Vec::new()};
            let destination=fixture.path("kept-export.mp4");fs::write(&destination,b"existing export must survive").unwrap();
            let operation=fixture.state.operations.begin(Some("export:test-active")).unwrap();
            std::thread::scope(|scope|{
                let worker=scope.spawn(||write_export_cancellable(&fixture.state,&source,&request,validate_export(&request,&media).unwrap(),&destination,Some(operation.token())));
                let started=std::time::Instant::now();
                while fixture.state.processes.active_children()==0{
                    assert!(started.elapsed()<Duration::from_secs(10),"export did not start a real FFmpeg child");
                    std::thread::sleep(Duration::from_millis(1));
                }
                if close{fixture.state.operations.close();fixture.state.processes.close();}
                else{fixture.state.operations.cancel("export:test-active").unwrap();}
                let error=worker.join().unwrap().unwrap_err();assert!(error.to_lowercase().contains("cancel"),"{error}");
            });
            assert_eq!(fixture.state.processes.active_children(),0);
            assert_eq!(fs::read(&source).unwrap(),original);
            assert_eq!(fs::read(&destination).unwrap(),b"existing export must survive");
            assert_no_export_temporaries(&fixture.directory);
            if !close{
                write_export(&fixture.state,&source,&request,validate_export(&request,&media).unwrap(),&destination).unwrap();
                assert!(fs::metadata(&destination).unwrap().len()>64);
                assert_eq!(fs::read(&source).unwrap(),original);
                assert_no_export_temporaries(&fixture.directory);
            }
        }
    }

    #[test]
    fn cancelled_screenshot_and_frame_copy_create_no_files(){
        let Some(fixture)=Fixture::new() else{return};
        let source=fixture.video("cancel-screenshot.mp4");let original=fs::read(&source).unwrap();
        let opened=fixture.state.register_source(&source).unwrap();
        let request=ExportRequest{media_id:opened.media.id,kind:ExportKind::Png,time:0.4,start:None,end:None,crop:None,annotations:Vec::new()};
        let folder=fixture.path("screenshots");fs::create_dir(&folder).unwrap();
        let existing=folder.join("capture.png");fs::write(&existing,b"old screenshot").unwrap();
        let token=Cancellation::default();token.cancel();
        let name=crate::screenshot_settings::ScreenshotName{template:"capture.png".into(),counter_digits:3};
        assert!(save_screenshot_to_folder_cancellable(&fixture.state,&request,&name,&folder,Some(&token)).is_err());
        assert!(frame_image_cancellable(&fixture.state,request,Some(&token)).is_err());
        assert_eq!(fs::read(&existing).unwrap(),b"old screenshot");assert_eq!(fs::read(source).unwrap(),original);
        assert_eq!(fs::read_dir(&folder).unwrap().count(),1);assert_no_export_temporaries(&fixture.directory);
    }

    #[cfg(windows)]
    #[test]
    fn real_publish_and_invalid_path_errors_preserve_existing_output_and_source(){
        use std::os::windows::fs::OpenOptionsExt;
        let Some(fixture)=Fixture::new() else{return};
        let source=fixture.video("failure-source.mp4");let original=fs::read(&source).unwrap();let media=fixture.media(&source);
        let request=ExportRequest{media_id:media.id.clone(),kind:ExportKind::Mp4,time:0.0,start:Some(0.0),end:Some(0.8),crop:None,annotations:Vec::new()};
        let destination=fixture.path("locked-output.mp4");fs::write(&destination,b"existing export must survive").unwrap();
        let locked=fs::OpenOptions::new().read(true).share_mode(0).open(&destination).unwrap();
        assert!(write_export(&fixture.state,&source,&request,validate_export(&request,&media).unwrap(),&destination).is_err());
        drop(locked);assert_eq!(fs::read(&destination).unwrap(),b"existing export must survive");assert_no_export_temporaries(&fixture.directory);
        let invalid=fixture.path("invalid<output>.mp4");
        assert!(write_export(&fixture.state,&source,&request,validate_export(&request,&media).unwrap(),&invalid).is_err());
        assert!(!invalid.exists());assert_eq!(fs::read(&destination).unwrap(),b"existing export must survive");
        assert!(write_export(&fixture.state,&source,&request,validate_export(&request,&media).unwrap(),&source).is_err());
        assert_eq!(fs::read(&source).unwrap(),original);assert_no_export_temporaries(&fixture.directory);
    }

    #[test]
    fn screenshot_collision_reservations_never_replace_files_and_reuse_the_png_pipeline(){
        let Some(fixture)=Fixture::new() else{return};
        let source=fixture.video("screenshot-source.mp4");let before=fs::read(&source).unwrap();
        let opened=fixture.state.register_source(&source).unwrap();
        let folder=fixture.path("screenshots");fs::create_dir(&folder).unwrap();
        let original=folder.join("capture.png");fs::write(&original,b"existing screenshot must survive").unwrap();
        let request=ExportRequest{media_id:opened.media.id,kind:ExportKind::Png,time:0.4,start:None,end:None,crop:Some(Crop{x:0.0,y:0.0,width:0.5,height:1.0}),annotations:Vec::new()};
        let name=crate::screenshot_settings::ScreenshotName{template:"capture.png".into(),counter_digits:3};
        let (first,second)=std::thread::scope(|scope|{
            let first=scope.spawn(||save_screenshot_to_folder(&fixture.state,&request,&name,&folder).unwrap());
            let second=scope.spawn(||save_screenshot_to_folder(&fixture.state,&request,&name,&folder).unwrap());
            (first.join().unwrap(),second.join().unwrap())
        });
        assert_ne!(first,second);assert_eq!(fs::read(original).unwrap(),b"existing screenshot must survive");
        let expected=frame_image(&fixture.state,request).unwrap();
        for path in [first,second]{let image=tauri::image::Image::from_path(path).unwrap();assert_eq!(image.rgba(),expected.rgba());assert_eq!((image.width(),image.height()),(80,90));}
        assert_eq!(fs::read(source).unwrap(),before);
        assert!(!fs::read_dir(folder).unwrap().flatten().any(|entry|entry.file_name().to_string_lossy().starts_with(".frame-")));
    }

    fn media() -> MediaInfo {
        MediaInfo {
            id: "a".into(),
            name: "clip.mp4".into(),
            path: "clip.mp4".into(),
            playback_path: "clip.mp4".into(),
            size: 0,
            duration: 120.0,
            width: 1920,
            height: 1080,
            display_aspect_ratio: None,
            file_details: None,
            fps: 30.0,
            codec: "h264".into(),
            src_url: String::new(),
            converted: false,
            has_audio: true,
            can_probe: true,
            still_image: false,
            sequence: None,
        }
    }
    #[test]
    fn pen_png_and_copy_preserve_order_normalized_width_and_crop_pixels() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.path("pen0001.png");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=160x90",
            "-frames:v",
            "1",
        ]);
        args.push(source.as_os_str().into());
        fixture.ffmpeg(args);
        let inspected = fixture
            .state
            .image_sequences
            .inspect(&source)
            .unwrap()
            .unwrap();
        let session = fixture
            .state
            .register_sequence(&inspected.id, &inspected.groups[0].id, Some(24.))
            .unwrap();
        let mut pen = crate::annotations::tests::annotation();
        pen.id = "red".into();
        pen.kind = Some("pen".into());
        pen.text.clear();
        pen.color = "#ff0000".into();
        pen.stroke_width = Some(0.05);
        pen.points = vec![
            crate::model::AnnotationPoint { x: 0.25, y: 0.5 },
            crate::model::AnnotationPoint { x: 0.75, y: 0.5 },
        ];
        let mut text = crate::annotations::tests::annotation();
        text.id = "text".into();
        text.color = "#00ff00".into();
        text.text = "確認".into();
        let mut blue = pen.clone();
        blue.id = "blue".into();
        blue.color = "#0000ff".into();
        blue.points = vec![
            crate::model::AnnotationPoint { x: 0.5, y: 0.2 },
            crate::model::AnnotationPoint { x: 0.5, y: 0.8 },
        ];
        let mut request = ExportRequest {
            media_id: session.media.id.clone(),
            kind: ExportKind::Png,
            time: 0.,
            start: None,
            end: None,
            crop: None,
            annotations: vec![pen, text, blue],
        };
        let full = frame_image(&fixture.state, request.clone()).unwrap();
        let pixel = |image: &tauri::image::Image<'_>, x: u32, y: u32| {
            image.rgba()
                [((y * image.width() + x) * 4) as usize..((y * image.width() + x) * 4 + 4) as usize]
                .to_vec()
        };
        assert_eq!(
            pixel(&full, 80, 45),
            vec![0, 0, 255, 255],
            "Later blue stroke must cover earlier red stroke."
        );
        assert!(
            full.rgba()
                .chunks_exact(4)
                .any(|p| p[1] > 150 && p[0] < 80 && p[2] < 80),
            "Japanese text must survive a pen/text/pen stack."
        );
        request.crop = Some(Crop {
            x: 0.25,
            y: 0.25,
            width: 0.5,
            height: 0.5,
        });
        let copied = frame_image(&fixture.state, request.clone()).unwrap();
        assert_eq!((copied.width(), copied.height()), (80, 46));
        assert_eq!(pixel(&copied, 40, 23), vec![0, 0, 255, 255]);
        let exported = fixture.path("pen-export.png");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &session.media).unwrap(),
            &exported,
        )
        .unwrap();
        assert_eq!(
            tauri::image::Image::from_path(exported).unwrap().rgba(),
            copied.rgba()
        );
        assert!(
            !fs::read_dir(&fixture.directory)
                .unwrap()
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().starts_with(".frame-")),
            "Temporary annotation layers must be removed."
        );
    }
    fn request() -> ExportRequest {
        ExportRequest {
            media_id: "a".into(),
            kind: ExportKind::Gif,
            time: 0.0,
            start: Some(10.0),
            end: Some(20.0),
            crop: None,
            annotations: Vec::new(),
        }
    }

    #[test]
    fn validates_clip_and_gif_duration() {
        let mut request = request();
        assert!(validate_export(&request, &media()).is_ok());
        request.end = Some(41.0);
        assert!(validate_export(&request, &media()).is_err());
        request.kind = ExportKind::Mp4;
        assert!(validate_export(&request, &media()).is_ok());
        request.end = Some(121.0);
        assert!(validate_export(&request, &media()).is_err());
        request.end = request.start;
        assert!(validate_export(&request, &media()).is_err());
    }

    #[test]
    fn rejects_nonfinite_and_out_of_bounds_crops() {
        let mut request = request();
        request.crop = Some(Crop {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        });
        assert!(validate_export(&request, &media()).is_ok());
        request.crop.as_mut().unwrap().x = 1.0;
        assert!(validate_export(&request, &media()).is_err());
        request.crop.as_mut().unwrap().x = f64::NAN;
        assert!(validate_export(&request, &media()).is_err());
    }

    #[test]
    fn never_overwrites_original_video() {
        assert!(ensure_not_source(Path::new("clip.mp4"), Path::new("clip.mp4")).is_err());
        assert!(ensure_not_source(Path::new("clip_copy.mp4"), Path::new("clip.mp4")).is_ok());
    }

    #[test]
    fn normalized_crop_rounds_outward_and_accepts_endpoint_png() {
        let mut request = request();
        request.kind = ExportKind::Png;
        request.time = 120.0;
        request.crop = Some(Crop {
            x: 0.1251,
            y: 0.2501,
            width: 0.5,
            height: 0.5,
        });
        let plan = validate_export(&request, &media()).unwrap();
        assert_eq!(
            plan.crop_filter.as_deref(),
            Some("crop=961:541:240:270:exact=1")
        );
        assert_eq!(plan.start, 120.0); // The actual source PTS is resolved when writing.
    }

    #[test]
    fn actual_png_gif_and_mp4_exports_keep_source_and_valid_dimensions() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.video("素材 export.mp4");
        let before = fs::read(&source).unwrap();
        let info = fixture.media(&source);
        let mut request = ExportRequest {
            annotations: Vec::new(),
            media_id: info.id.clone(),
            kind: ExportKind::Png,
            time: info.duration,
            start: Some(0.2),
            end: Some(1.2),
            crop: Some(Crop {
                x: 0.125,
                y: 0.0,
                width: 0.5,
                height: 0.5,
            }),
        };
        let png = fixture.path("last-frame.png");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &png,
        )
        .unwrap();
        let metadata = fixture.probe(&png);
        assert_eq!(metadata["streams"][0]["width"], 80);
        assert_eq!(metadata["streams"][0]["height"], 45);
        request.kind = ExportKind::Gif;
        let gif = fixture.path("clip.gif");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &gif,
        )
        .unwrap();
        let metadata = fixture.probe(&gif);
        assert_eq!(metadata["streams"][0]["width"], 80);
        assert_eq!(metadata["streams"][0]["height"], 46);
        let duration: f64 = metadata["format"]["duration"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        assert!((duration - 1.0).abs() < 0.15);
        request.kind = ExportKind::Mp4;
        let mp4 = fixture.path("clip.mp4");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &mp4,
        )
        .unwrap();
        let metadata = fixture.probe(&mp4);
        assert_eq!(metadata["streams"][0]["width"], 80);
        assert_eq!(metadata["streams"][0]["height"], 46);
        assert_eq!(
            metadata["streams"].as_array().unwrap().len(),
            1,
            "No audio track should be invented"
        );
        let duration: f64 = metadata["format"]["duration"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        assert!((duration - 1.0).abs() < 0.05);
        assert_eq!(before, fs::read(&source).unwrap());
        assert!(write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &source
        )
        .is_err());
        assert_eq!(before, fs::read(&source).unwrap());
    }

    #[test]
    fn rotated_source_exports_crop_in_display_coordinates() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let original = fixture.video("landscape.mp4");
        let rotated = fixture.path("portrait.mp4");
        let mut args = arguments(&["-display_rotation:v:0", "90", "-i"]);
        args.push(original.as_os_str().into());
        args.extend(arguments(&["-c", "copy"]));
        args.push(rotated.as_os_str().into());
        fixture.ffmpeg(args);
        let info = fixture.media(&rotated);
        assert_eq!((info.width, info.height), (90, 160));
        let request = ExportRequest {
            annotations: Vec::new(),
            media_id: info.id.clone(),
            kind: ExportKind::Png,
            time: 0.2,
            start: None,
            end: None,
            crop: Some(Crop {
                x: 0.0,
                y: 0.0,
                width: 0.5,
                height: 0.5,
            }),
        };
        let png = fixture.path("portrait-crop.png");
        write_export(
            &fixture.state,
            &rotated,
            &request,
            validate_export(&request, &info).unwrap(),
            &png,
        )
        .unwrap();
        let metadata = fixture.probe(&png);
        assert_eq!(metadata["streams"][0]["width"], 45);
        assert_eq!(metadata["streams"][0]["height"], 80);
    }

    fn checksum(fixture: &Fixture, path: &Path) -> String {
        let mut args = arguments(&["-v", "error", "-nostdin", "-i"]);
        args.push(path.as_os_str().into());
        args.extend(arguments(&[
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-pix_fmt",
            "rgba",
            "-f",
            "md5",
            "-",
        ]));
        fixture
            .state
            .processes
            .run(&fixture.state.ffmpeg, &args, Duration::from_secs(10), None)
            .unwrap()
    }

    #[test]
    fn screenshot_pixels_match_displayed_cfr_vfr_and_last_frames() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let cfr = fixture.video("CFR.mp4");
        let vfr = fixture.vfr();
        let lead_in = fixture.path("video-with-audio-lead-in.mp4");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=25:d=1",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=174:duration=2",
            "-vf",
            "setpts=PTS+1/TB",
            "-fps_mode",
            "passthrough",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
        ]);
        args.push(lead_in.as_os_str().into());
        fixture.ffmpeg(args);
        for (name, source, time, index) in [
            ("cfr", &cfr, 0.121, 3),
            ("vfr", &vfr, 0.161, 2),
            ("last", &cfr, 2.0, 49),
            ("audio-lead-in", &lead_in, 1.121, 3),
        ] {
            let info = fixture.media(source);
            let request = ExportRequest {
                annotations: Vec::new(),
                media_id: info.id.clone(),
                kind: ExportKind::Png,
                time,
                start: None,
                end: None,
                crop: None,
            };
            let actual = fixture.path(&format!("{name}-actual.png"));
            write_export(
                &fixture.state,
                source,
                &request,
                validate_export(&request, &info).unwrap(),
                &actual,
            )
            .unwrap();
            let expected = fixture.path(&format!("{name}-expected.png"));
            let mut args = arguments(&["-i"]);
            args.push(source.as_os_str().into());
            args.extend(arguments(&[
                "-vf",
                &format!("select='eq(n,{index})'"),
                "-frames:v",
                "1",
                "-fps_mode",
                "passthrough",
            ]));
            args.push(expected.as_os_str().into());
            fixture.ffmpeg(args);
            assert_eq!(
                checksum(&fixture, &actual),
                checksum(&fixture, &expected),
                "Wrong {name} screenshot frame"
            );
        }
    }

    #[test]
    fn japanese_annotations_render_literal_text_on_original_png_and_clean_temp_files() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.video("annotation-source.mp4");
        let info = fixture.media(&source);
        let folder = fixture.path("O'Connor,[日本語]");
        fs::create_dir_all(&folder).unwrap();
        let mut request = ExportRequest {
            media_id: info.id.clone(),
            kind: ExportKind::Png,
            time: 0.121,
            start: None,
            end: None,
            crop: None,
            annotations: Vec::new(),
        };
        let plain = folder.join("plain.png");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &plain,
        )
        .unwrap();
        request.annotations.push(crate::model::Annotation {
            id: "caption".into(),
            time: 0.0,
            duration: 1.0,
            x: 0.05,
            y: 0.1,
            text: "日本語 100%: [確認] '文字'".into(),
            color: "#ffdd22".into(),
            font_size: 0.15,
            ..Default::default()
        });
        let annotated = folder.join("annotated.png");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &annotated,
        )
        .unwrap();
        assert_ne!(
            checksum(&fixture, &plain),
            checksum(&fixture, &annotated),
            "Active Japanese text must be drawn"
        );
        request.annotations[0].time = 1.0;
        let inactive = folder.join("inactive.png");
        write_export(
            &fixture.state,
            &source,
            &request,
            validate_export(&request, &info).unwrap(),
            &inactive,
        )
        .unwrap();
        assert_eq!(
            checksum(&fixture, &plain),
            checksum(&fixture, &inactive),
            "Inactive annotations must not be drawn"
        );
        assert!(
            !fs::read_dir(&folder).unwrap().any(|entry| entry
                .unwrap()
                .path()
                .extension()
                .is_some_and(|extension| extension == "txt")),
            "UTF8 text tempfiles must be removed"
        );
    }

    #[test]
    fn clipboard_frame_generation_reuses_png_crop_without_touching_system_clipboard() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.video("copy-source.mp4");
        let session = fixture.state.register_source(&source).unwrap();
        let request = ExportRequest {
            media_id: session.media.id,
            kind: ExportKind::Png,
            time: 0.121,
            start: None,
            end: None,
            crop: Some(Crop {
                x: 0.125,
                y: 0.0,
                width: 0.5,
                height: 0.5,
            }),
            annotations: Vec::new(),
        };
        let image = frame_image(&fixture.state, request).unwrap();
        assert_eq!((image.width(), image.height()), (80, 45));
        assert_eq!(image.rgba().len(), 80 * 45 * 4);
        assert!(!fs::read_dir(fixture.state.cache_directory())
            .unwrap()
            .any(|entry| entry
                .unwrap()
                .path()
                .extension()
                .is_some_and(|extension| extension == "png")));
    }

    #[test]
    fn sequence_png_uses_exact_original_frame_and_rejects_other_sequence_sources() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let folder = fixture.path("日本語 画像");
        fs::create_dir(&folder).unwrap();
        let pattern = folder.join("shot%03d.png");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=3:d=1",
            "-frames:v",
            "3",
        ]);
        args.push(pattern.as_os_str().into());
        fixture.ffmpeg(args);
        let source = folder.join("shot001.png");
        let original: Vec<_> = (1..=3)
            .map(|index| fs::read(folder.join(format!("shot{index:03}.png"))).unwrap())
            .collect();
        let inspection = fixture
            .state
            .image_sequences
            .inspect(&source)
            .unwrap()
            .unwrap();
        let session = fixture
            .state
            .register_sequence(&inspection.id, &inspection.groups[0].id, Some(3.0))
            .unwrap();
        let mut request = ExportRequest {
            media_id: session.media.id.clone(),
            kind: ExportKind::Png,
            time: 1.0 / 3.0,
            start: None,
            end: None,
            crop: None,
            annotations: Vec::new(),
        };
        let image = frame_image(&fixture.state, request.clone()).unwrap();
        let expected = tauri::image::Image::from_path(folder.join("shot002.png")).unwrap();
        assert_eq!(
            image.rgba(),
            expected.rgba(),
            "Timestamp must select the ordinal image, without another video frame lookup."
        );
        request.time = session.media.duration;
        let last = frame_image(&fixture.state, request.clone()).unwrap();
        assert_eq!(
            last.rgba(),
            tauri::image::Image::from_path(folder.join("shot003.png"))
                .unwrap()
                .rgba()
        );
        request.time = 1.0 / 3.0;
        request.crop = Some(Crop {
            x: 0.25,
            y: 0.0,
            width: 0.5,
            height: 0.5,
        });
        let cropped = frame_image(&fixture.state, request.clone()).unwrap();
        assert_eq!((cropped.width(), cropped.height()), (80, 45));
        request.annotations.push(crate::model::Annotation {
            id: "sequence-note".into(),
            time: 0.0,
            duration: 1.0,
            x: 0.25,
            y: 0.0,
            text: "日本語".into(),
            color: "#ffdd22".into(),
            font_size: 0.2,
            ..Default::default()
        });
        let annotated = frame_image(&fixture.state, request.clone()).unwrap();
        assert_ne!(annotated.rgba(), cropped.rgba());
        let registered = fixture.state.session(&session.media.id).unwrap();
        assert!(ensure_not_session_source(&folder.join("shot001.png"), &registered).is_err());
        assert!(ensure_not_session_source(&folder.join("shot003.png"), &registered).is_err());
        for kind in [ExportKind::Gif, ExportKind::Mp4] {
            request.kind = kind;
            assert!(validate_export(&request, &session.media).is_err());
        }
        for index in 1..=3 {
            assert_eq!(
                fs::read(folder.join(format!("shot{index:03}.png"))).unwrap(),
                original[index - 1]
            );
        }
    }

    #[test]
    fn sequence_jpeg_orientation_is_preserved_in_original_png_export() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.path("photo001.jpg");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=1:d=1",
            "-frames:v",
            "1",
        ]);
        args.push(source.as_os_str().into());
        fixture.ffmpeg(args);
        let original = fs::read(&source).unwrap();
        let exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut rotated = original[..2].to_vec();
        rotated.extend([0xff, 0xe1]);
        rotated.extend(((exif.len() + 2) as u16).to_be_bytes());
        rotated.extend(exif);
        rotated.extend(&original[2..]);
        fs::write(&source, rotated).unwrap();
        let inspection = fixture
            .state
            .image_sequences
            .inspect(&source)
            .unwrap()
            .unwrap();
        let session = fixture
            .state
            .register_sequence(&inspection.id, &inspection.groups[0].id, None)
            .unwrap();
        assert_eq!((session.media.width, session.media.height), (90, 160));
        let request = ExportRequest {
            media_id: session.media.id,
            kind: ExportKind::Png,
            time: 0.0,
            start: None,
            end: None,
            crop: None,
            annotations: Vec::new(),
        };
        let image = frame_image(&fixture.state, request).unwrap();
        assert_eq!((image.width(), image.height()), (90, 160));
    }
}
