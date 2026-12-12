//! UI-thread OLE input adapter. File and browser-link drops share the same owner
//! and client coordinates; source loading/routing remains outside this module.
use serde::Serialize;
use std::{
    cell::{Cell, RefCell},
    ffi::OsString,
    os::windows::ffi::OsStringExt,
    sync::Mutex,
    thread::ThreadId,
};
use tauri::{AppHandle, Emitter, Manager};
use windows::{
    core::{implement, w, BOOL, HSTRING},
    Win32::{
        Foundation::{HWND, LPARAM, POINT, POINTL},
        Graphics::Gdi::ScreenToClient,
        System::{
            Com::{CoTaskMemFree, IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
            DataExchange::RegisterClipboardFormatW,
            Memory::{GlobalLock, GlobalSize, GlobalUnlock},
            Ole::{
                IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop,
                CF_HDROP, CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK,
                DROPEFFECT_NONE,
            },
            SystemServices::MODIFIERKEYS_FLAGS,
        },
        UI::{
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
            Shell::{
                BHID_DataObject, IShellItem, SHCreateItemFromParsingName, SHDoDragDrop,
                DragQueryFileW, IShellItemArray, SHCreateShellItemArrayFromDataObject, HDROP,
                SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::EnumChildWindows,
        },
    },
};

// Shell drags pump a nested message loop on the same STA as our IDropTarget.
thread_local! { static DRAGGING_IMAGE: Cell<bool> = const { Cell::new(false) }; }

#[tauri::command]
pub async fn drag_image(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    let session = window.state::<std::sync::Arc<crate::media::AppState>>().session(&id)?;
    if window.label() != "main" || !session.source_info.still_image {
        return Err("Only an open image can be dragged.".into());
    }
    let app = window.app_handle().clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = (|| -> Result<(), String> {
            if DRAGGING_IMAGE.get() || unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } >= 0 {
                return Ok(());
            }
            let hwnd = window.hwnd().map_err(|e| e.to_string())?;
            let path = HSTRING::from(crate::media::display_path(&session.source));
            unsafe {
                let item: IShellItem = SHCreateItemFromParsingName(&path, None).map_err(|e| e.to_string())?;
                let data: IDataObject = item.BindToHandler(None, &BHID_DataObject).map_err(|e| e.to_string())?;
                DRAGGING_IMAGE.set(true);
                let result = SHDoDragDrop(Some(HWND(hwnd.0)), &data, None, DROPEFFECT_COPY);
                DRAGGING_IMAGE.set(false);
                result.map_err(|e| format!("Could not drag the image file. {e}"))?;
            }
            Ok(())
        })();
        let _ = sender.send(result);
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        receiver.recv().map_err(|_| "The image window closed.".to_owned())?
    }).await.map_err(|e| e.to_string())?
}
#[derive(Clone, Serialize)]
struct Position {
    x: i32,
    y: i32,
}
#[derive(Clone, Serialize)]
struct DropEvent {
    #[serde(rename = "type")]
    kind: &'static str,
    paths: Vec<String>,
    position: Position,
}
fn url_text(text: &str) -> Vec<String> {
    let lines: Vec<_> = text
        .trim_matches('\0')
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('#'))
        .collect();
    if lines.is_empty() || lines.iter().any(|s| !crate::remote_sources::is_url(s)) {
        return vec![];
    }
    lines.into_iter().take(32).map(String::from).collect()
}
unsafe fn data_paths(data: &IDataObject) -> Vec<String> {
    let format = |cf_format| FORMATETC {
        cfFormat: cf_format,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    if let Ok(mut medium) = data.GetData(&format(CF_HDROP.0)) {
        let drop = HDROP(medium.u.hGlobal.0);
        let count = DragQueryFileW(drop, u32::MAX, None).min(64);
        let mut paths = vec![];
        for i in 0..count {
            let n = DragQueryFileW(drop, i, None) as usize;
            if n > 0 && n < 32768 {
                let mut name = vec![0; n + 1];
                DragQueryFileW(drop, i, Some(&mut name));
                paths.push(
                    OsString::from_wide(&name[..n])
                        .to_string_lossy()
                        .into_owned(),
                );
            }
        }
        ReleaseStgMedium(&mut medium);
        if !paths.is_empty() {
            return paths;
        }
    }
    // Explorer's shell-array fallback preserves file names beyond MAX_PATH.
    if let Ok(items) = SHCreateShellItemArrayFromDataObject::<_, IShellItemArray>(data) {
        let mut paths = vec![];
        for i in 0..items.GetCount().unwrap_or(0).min(64) {
            if let Ok(item) = items.GetItemAt(i) {
                if let Ok(name) = item.GetDisplayName(SIGDN_FILESYSPATH) {
                    paths.push(
                        OsString::from_wide(name.as_wide())
                            .to_string_lossy()
                            .into_owned(),
                    );
                    CoTaskMemFree(Some(name.0 as _));
                }
            }
        }
        if !paths.is_empty() {
            return paths;
        }
    }
    for id in [
        RegisterClipboardFormatW(w!("UniformResourceLocatorW")) as u16,
        CF_UNICODETEXT.0,
    ] {
        if let Ok(mut medium) = data.GetData(&format(id)) {
            let global = medium.u.hGlobal;
            let bytes = GlobalSize(global);
            let ptr = GlobalLock(global);
            let paths = if !ptr.is_null() && (2..=65536).contains(&bytes) {
                let values = std::slice::from_raw_parts(ptr as *const u16, bytes / 2);
                let n = values.iter().position(|v| *v == 0).unwrap_or(values.len());
                url_text(&String::from_utf16_lossy(&values[..n]))
            } else {
                vec![]
            };
            if !ptr.is_null() {
                let _ = GlobalUnlock(global);
            }
            ReleaseStgMedium(&mut medium);
            if !paths.is_empty() {
                return paths;
            }
        }
    }
    vec![]
}
fn accepted_effect(allowed: DROPEFFECT, url: bool) -> DROPEFFECT {
    if allowed.0 & DROPEFFECT_COPY.0 != 0 {
        DROPEFFECT_COPY
    } else if url && allowed.0 & DROPEFFECT_LINK.0 != 0 {
        DROPEFFECT_LINK
    } else {
        DROPEFFECT_NONE
    }
}
#[implement(IDropTarget)]
struct Target {
    app: AppHandle,
    parent: isize,
    paths: RefCell<Vec<String>>,
    effect: Cell<DROPEFFECT>,
}
impl Target {
    fn send(&self, kind: &'static str, pt: &POINTL) {
        let mut point = POINT { x: pt.x, y: pt.y };
        unsafe {
            let _ = ScreenToClient(HWND(self.parent as _), &mut point);
        }
        let _ = self.app.emit_to(
            "main",
            "native-media-drop",
            DropEvent {
                kind,
                paths: if ["enter", "drop"].contains(&kind) {
                    self.paths.borrow().clone()
                } else {
                    vec![]
                },
                position: Position {
                    x: point.x,
                    y: point.y,
                },
            },
        );
    }
}
#[allow(non_snake_case)]
impl IDropTarget_Impl for Target_Impl {
    fn DragEnter(
        &self,
        data: windows_core::Ref<'_, IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        if DRAGGING_IMAGE.get() {
            self.paths.borrow_mut().clear();
            unsafe { *effect = DROPEFFECT_NONE; }
            return Ok(());
        }
        *self.paths.borrow_mut() = data
            .as_ref()
            .map(|data| unsafe { data_paths(data) })
            .unwrap_or_default();
        let url = self
            .paths
            .borrow()
            .first()
            .is_some_and(|s| crate::remote_sources::is_url(s));
        let selected = if self.paths.borrow().is_empty() {
            DROPEFFECT_NONE
        } else {
            accepted_effect(unsafe { *effect }, url)
        };
        self.effect.set(selected);
        if selected == DROPEFFECT_NONE {
            self.paths.borrow_mut().clear();
        }
        let accepted = selected != DROPEFFECT_NONE;
        unsafe {
            *effect = selected;
        }
        if accepted {
            self.send("enter", pt);
        }
        Ok(())
    }
    fn DragOver(
        &self,
        _: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let accepted = !self.paths.borrow().is_empty();
        unsafe {
            *effect = if accepted {
                self.effect.get()
            } else {
                DROPEFFECT_NONE
            };
        }
        if accepted {
            self.send("over", pt);
        }
        Ok(())
    }
    fn DragLeave(&self) -> windows::core::Result<()> {
        self.send("leave", &POINTL { x: 0, y: 0 });
        self.paths.borrow_mut().clear();
        Ok(())
    }
    fn Drop(
        &self,
        _: windows_core::Ref<'_, IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let accepted = !self.paths.borrow().is_empty();
        unsafe {
            *effect = if accepted {
                self.effect.get()
            } else {
                DROPEFFECT_NONE
            };
        }
        if accepted {
            self.send("drop", pt);
        }
        self.paths.borrow_mut().clear();
        Ok(())
    }
}
struct Targets {
    items: Vec<(isize, IDropTarget)>,
}
// These COM references are installed, invoked, unregistered and dropped on the
// creating window thread. The mutex only makes the app-owned registry storable.
unsafe impl Send for Targets {}
pub struct Registry {
    owner: ThreadId,
    current: Mutex<Option<Targets>>,
}
impl Registry {
    pub fn new() -> Self {
        Self {
            owner: std::thread::current().id(),
            current: Mutex::new(None),
        }
    }
    fn install(&self, app: &AppHandle) -> Result<(), String> {
        if self.owner != std::thread::current().id() {
            return Err("Media drops must be installed on the window thread.".into());
        }
        let mut current = self
            .current
            .lock()
            .map_err(|_| "Could not install media drops.")?;
        if current.is_some() {
            return Ok(());
        }
        let parent = app
            .get_webview_window("main")
            .ok_or("The main window is unavailable.")?
            .hwnd()
            .map_err(|e| e.to_string())?
            .0 as isize;
        let mut handles = vec![parent];
        unsafe extern "system" fn child(hwnd: HWND, data: LPARAM) -> BOOL {
            unsafe {
                (*(data.0 as *mut Vec<isize>)).push(hwnd.0 as isize);
            }
            true.into()
        }
        unsafe {
            let _ = EnumChildWindows(
                Some(HWND(parent as _)),
                Some(child),
                LPARAM(&mut handles as *mut _ as isize),
            );
        }
        let mut items = vec![];
        for handle in handles {
            let target: IDropTarget = Target {
                app: app.clone(),
                parent,
                paths: RefCell::new(vec![]),
                effect: Cell::new(DROPEFFECT_NONE),
            }
            .into();
            unsafe {
                let _ = RevokeDragDrop(HWND(handle as _));
                if RegisterDragDrop(HWND(handle as _), &target).is_ok() {
                    items.push((handle, target));
                }
            }
        }
        if items.is_empty() {
            return Err("Windows could not register file/link drops.".into());
        }
        *current = Some(Targets { items });
        Ok(())
    }
    pub fn close(&self) {
        if self.owner != std::thread::current().id() {
            return;
        }
        if let Ok(mut current) = self.current.lock() {
            if let Some(targets) = current.take() {
                for (handle, _) in &targets.items {
                    unsafe {
                        let _ = RevokeDragDrop(HWND(*handle as _));
                    }
                }
                drop(targets);
            }
        }
    }
}
#[tauri::command]
pub async fn install_media_drop(app: AppHandle) -> Result<(), String> {
    let work = app.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = work.state::<Registry>().install(&work);
        let _ = sender.send(result);
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        receiver
            .recv()
            .map_err(|_| "The media drop window closed.".to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::{
        Foundation::{DV_E_FORMATETC, E_NOTIMPL},
        System::{
            Com::*,
            Memory::{GlobalAlloc, GMEM_MOVEABLE},
        },
    };
    #[implement(IDataObject)]
    struct Payload {
        format: u16,
        bytes: Vec<u8>,
    }
    #[allow(non_snake_case)]
    impl IDataObject_Impl for Payload_Impl {
        fn GetData(&self, format: *const FORMATETC) -> windows::core::Result<STGMEDIUM> {
            unsafe {
                if format.is_null() || (*format).cfFormat != self.format {
                    return Err(DV_E_FORMATETC.into());
                }
                let global = GlobalAlloc(GMEM_MOVEABLE, self.bytes.len())?;
                let ptr = GlobalLock(global);
                std::ptr::copy_nonoverlapping(
                    self.bytes.as_ptr(),
                    ptr as *mut u8,
                    self.bytes.len(),
                );
                let _ = GlobalUnlock(global);
                Ok(STGMEDIUM {
                    tymed: TYMED_HGLOBAL.0 as u32,
                    u: STGMEDIUM_0 { hGlobal: global },
                    ..Default::default()
                })
            }
        }
        fn GetDataHere(&self, _: *const FORMATETC, _: *mut STGMEDIUM) -> windows::core::Result<()> {
            Err(E_NOTIMPL.into())
        }
        fn QueryGetData(&self, _: *const FORMATETC) -> windows::core::HRESULT {
            E_NOTIMPL
        }
        fn GetCanonicalFormatEtc(
            &self,
            _: *const FORMATETC,
            _: *mut FORMATETC,
        ) -> windows::core::HRESULT {
            E_NOTIMPL
        }
        fn SetData(
            &self,
            _: *const FORMATETC,
            _: *const STGMEDIUM,
            _: BOOL,
        ) -> windows::core::Result<()> {
            Err(E_NOTIMPL.into())
        }
        fn EnumFormatEtc(&self, _: u32) -> windows::core::Result<IEnumFORMATETC> {
            Err(E_NOTIMPL.into())
        }
        fn DAdvise(
            &self,
            _: *const FORMATETC,
            _: u32,
            _: windows_core::Ref<'_, IAdviseSink>,
        ) -> windows::core::Result<u32> {
            Err(E_NOTIMPL.into())
        }
        fn DUnadvise(&self, _: u32) -> windows::core::Result<()> {
            Err(E_NOTIMPL.into())
        }
        fn EnumDAdvise(&self) -> windows::core::Result<IEnumSTATDATA> {
            Err(E_NOTIMPL.into())
        }
    }
    fn wide_bytes(value: &str) -> Vec<u8> {
        value
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_ne_bytes)
            .collect()
    }
    #[test]
    fn browser_link_only_drags_are_accepted_without_requesting_a_file_move() {
        assert_eq!(accepted_effect(DROPEFFECT_LINK, true), DROPEFFECT_LINK);
        assert_eq!(accepted_effect(DROPEFFECT_COPY, true), DROPEFFECT_COPY);
        assert_eq!(accepted_effect(DROPEFFECT_LINK, false), DROPEFFECT_NONE);
        assert_eq!(
            accepted_effect(windows::Win32::System::Ole::DROPEFFECT_MOVE, false),
            DROPEFFECT_NONE
        );
    }
    #[test]
    fn reads_real_ole_unicode_and_browser_url_media() {
        let url = "https://example.com/Case.mov?Token=A";
        for format in [CF_UNICODETEXT.0, unsafe {
            RegisterClipboardFormatW(w!("UniformResourceLocatorW")) as u16
        }] {
            let data: IDataObject = Payload {
                format,
                bytes: wide_bytes(url),
            }
            .into();
            assert_eq!(unsafe { data_paths(&data) }, vec![url]);
        }
        let data: IDataObject = Payload {
            format: CF_UNICODETEXT.0,
            bytes: wide_bytes("plain selection"),
        }
        .into();
        assert!(unsafe { data_paths(&data) }.is_empty());
    }
    #[test]
    fn reads_real_ole_hdrop_unicode_files_beyond_max_path() {
        use windows::Win32::UI::Shell::DROPFILES;
        let path = format!("C:\\動画\\{}\\映像.mov", "LongFolder".repeat(32));
        let header = DROPFILES {
            pFiles: std::mem::size_of::<DROPFILES>() as u32,
            fWide: true.into(),
            ..Default::default()
        };
        let mut bytes = unsafe {
            std::slice::from_raw_parts(
                &header as *const _ as *const u8,
                std::mem::size_of::<DROPFILES>(),
            )
        }
        .to_vec();
        bytes.extend(wide_bytes(&(path.clone() + "\0")));
        let data: IDataObject = Payload {
            format: CF_HDROP.0,
            bytes,
        }
        .into();
        assert_eq!(unsafe { data_paths(&data) }, vec![path]);
    }
    #[test]
    fn link_text_is_bounded_http_and_preserves_case() {
        assert_eq!(
            url_text("https://example.com/Case.mov\0"),
            vec!["https://example.com/Case.mov"]
        );
        for bad in [
            "plain selection",
            "javascript:alert(1)",
            "file:///C:/movie.mov",
        ] {
            assert!(url_text(bad).is_empty());
        }
    }
}
