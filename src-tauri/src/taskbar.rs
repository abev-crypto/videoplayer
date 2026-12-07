//! Thumbnail transport buttons. All COM/icon ownership stays on the window thread;
//! clicks are events consumed by the existing active player, never a second transport.

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Presentation {
    enabled: bool,
    playing: bool,
    previous: bool,
    next: bool,
    always_on_top: bool,
}
impl Presentation {
    fn enabled_for(self, id: u32) -> bool {
        match id { PREVIOUS => self.previous, NEXT => self.next, TOGGLE => self.enabled, PIN => true, _ => false }
    }
}

const PREVIOUS: u32 = 0x4101;
const TOGGLE: u32 = 0x4102;
const NEXT: u32 = 0x4103;
const PIN: u32 = 0x4104;

fn action(id: u32) -> Option<&'static str> {
    match id {
        PREVIOUS => Some("previous-file"),
        TOGGLE => Some("toggle-play"),
        NEXT => Some("next-file"),
        PIN => Some("toggle-always-on-top"),
        _ => None,
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::cell::{Cell, RefCell};
    use tauri::{Emitter, Manager, WebviewWindow};
    use windows::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
            UI::{
                Shell::{
                    DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetWindowSubclass,
                    TaskbarList, THBF_DISABLED, THBF_ENABLED, THBN_CLICKED, THB_FLAGS, THB_ICON,
                    THB_TOOLTIP, THUMBBUTTON,
                },
                WindowsAndMessaging::{
                    CreateIcon, DestroyIcon, PostMessageW, RegisterWindowMessageW, HICON,
                    WM_COMMAND, WM_NCDESTROY, WM_SETTINGCHANGE, WM_THEMECHANGED,
                },
            },
        },
    };

    const SUBCLASS_ID: usize = 0x4652414d;

    struct OwnedIcon(HICON);
    impl Drop for OwnedIcon {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyIcon(self.0);
            }
        }
    }

    #[derive(Clone, Copy)]
    enum Glyph {
        Previous,
        Play,
        Pause,
        Next,
        Pin,
        Pinned,
    }

    // Small native transport glyphs. Alpha supplies the mask and Windows
    // scales the icon for the thumbnail toolbar's current DPI.
    fn icon(glyph: Glyph, tint: u8) -> windows::core::Result<OwnedIcon> {
        let mut pixels = [0_u8; 32 * 32 * 4];
        for y in 0..32 {
            for x in 0..32 {
                let mut coverage = 0_u32;
                for sy in 0..4 {
                    for sx in 0..4 {
                        let px = (x as f32 + (sx as f32 + 0.5) / 4.0) / 32.0;
                        let py = (y as f32 + (sy as f32 + 0.5) / 4.0) / 32.0;
                        let inside = match glyph {
                            Glyph::Play => {
                                (0.23..=0.78).contains(&px)
                                    && (py - 0.5).abs() <= (0.78 - px) * 0.65
                            }
                            Glyph::Pause => {
                                (0.2..=0.8).contains(&py)
                                    && ((0.25..=0.41).contains(&px) || (0.59..=0.75).contains(&px))
                            }
                            Glyph::Previous | Glyph::Next => {
                                let px = if matches!(glyph, Glyph::Next) {
                                    1.0 - px
                                } else {
                                    px
                                };
                                ((0.2..=0.28).contains(&px) && (0.23..=0.77).contains(&py))
                                    || ((0.32..=0.78).contains(&px)
                                        && (py - 0.5).abs() <= (px - 0.32) * 0.62)
                            }
                            Glyph::Pin | Glyph::Pinned => {
                                let stem=(px-0.5).abs()<0.035&&(0.55..=0.86).contains(&py);
                                let cap=(0.27..=0.73).contains(&px)&&(0.17..=0.25).contains(&py);
                                let shoulder=(0.21..=0.79).contains(&px)&&(0.50..=0.59).contains(&py);
                                let body=(0.35..=0.65).contains(&px)&&(0.24..=0.54).contains(&py);
                                stem||cap||shoulder||(body&&(matches!(glyph,Glyph::Pinned)||(px-0.5).abs()>0.10))
                            }
                        };
                        coverage += u32::from(inside);
                    }
                }
                let alpha = (coverage * 255 / 16) as u8;
                let intensity = (u16::from(alpha) * u16::from(tint) / 255) as u8;
                let offset = (y * 32 + x) * 4;
                pixels[offset..offset + 4]
                    .copy_from_slice(&[intensity, intensity, intensity, alpha]);
            }
        }
        // CreateIcon copies both buffers; no backing memory survives this call.
        unsafe {
            CreateIcon(None, 32, 32, 1, 32, [0_u8; 128].as_ptr(), pixels.as_ptr()).map(OwnedIcon)
        }
    }

    fn icon_tint() -> u8 {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let light = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
            .and_then(|key| key.get_value::<u32, _>("SystemUsesLightTheme"))
            .unwrap_or(0);
        if light == 0 {
            255
        } else {
            32
        }
    }

    fn icons(tint: u8) -> windows::core::Result<[OwnedIcon; 6]> {
        Ok([
            icon(Glyph::Previous, tint)?,
            icon(Glyph::Play, tint)?,
            icon(Glyph::Pause, tint)?,
            icon(Glyph::Next, tint)?,
            icon(Glyph::Pin, tint)?,
            icon(Glyph::Pinned, tint)?,
        ])
    }

    struct Controls {
        app: tauri::AppHandle,
        taskbar: ITaskbarList3,
        icons: RefCell<[OwnedIcon; 6]>,
        tint: Cell<u8>,
        created_message: u32,
        update_message: u32,
        presentation: Cell<Presentation>,
        added: Cell<bool>,
    }

    impl Controls {
        fn buttons(&self) -> [THUMBBUTTON; 4] {
            let presentation = self.presentation.get();
            let icons = self.icons.borrow();
            let values = [
                (PREVIOUS, icons[0].0, "Previous file"),
                (
                    TOGGLE,
                    icons[if presentation.playing { 2 } else { 1 }].0,
                    if presentation.playing {
                        "Pause"
                    } else {
                        "Play"
                    },
                ),
                (NEXT, icons[3].0, "Next file"),
                (PIN, icons[if presentation.always_on_top {5}else{4}].0, "Always on top"),
            ];
            values.map(|(id, icon, tip)| {
                let mut button = THUMBBUTTON {
                    dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                    iId: id,
                    hIcon: icon,
                    dwFlags: if presentation.enabled_for(id) {
                        THBF_ENABLED
                    } else {
                        THBF_DISABLED
                    },
                    ..Default::default()
                };
                for (target, value) in button.szTip.iter_mut().zip(tip.encode_utf16()) {
                    *target = value;
                }
                button
            })
        }

        fn refresh(&self, hwnd: HWND) {
            let buttons = self.buttons();
            // The shell may not have created its button at app startup yet.
            // Its registered TaskbarButtonCreated message retries after creation
            // and after Explorer restarts, without a timer or background polling.
            if self.added.get() {
                if let Err(error) = unsafe { self.taskbar.ThumbBarUpdateButtons(hwnd, &buttons) } {
                    eprintln!("Taskbar controls could not update: {error}");
                }
            } else {
                self.added
                    .set(unsafe { self.taskbar.ThumbBarAddButtons(hwnd, &buttons) }.is_ok());
            }
        }
    }

    unsafe extern "system" fn subclass(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        id: usize,
        data: usize,
    ) -> LRESULT {
        if message == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(subclass), id);
            let result = DefSubclassProc(hwnd, message, wparam, lparam);
            // The subclass is removed before freeing the window-scoped owner.
            drop(Box::from_raw(data as *mut Controls));
            return result;
        }
        let controls = &*(data as *const Controls);
        if message == controls.created_message {
            controls.added.set(false);
            controls.refresh(hwnd);
        } else if message == controls.update_message {
            let next = Presentation {
                enabled: wparam.0 & 1 != 0,
                playing: wparam.0 & 2 != 0,
                previous: wparam.0 & 4 != 0,
                next: wparam.0 & 8 != 0,
                always_on_top: wparam.0 & 16 != 0,
            };
            if next != controls.presentation.get() || !controls.added.get() {
                controls.presentation.set(next);
                controls.refresh(hwnd);
            }
        } else if message == WM_SETTINGCHANGE || message == WM_THEMECHANGED {
            let tint = icon_tint();
            if tint != controls.tint.get() {
                if let Ok(icons) = icons(tint) {
                    let previous = controls.icons.replace(icons);
                    controls.tint.set(tint);
                    controls.refresh(hwnd);
                    drop(previous);
                }
            }
        } else if message == WM_COMMAND && (wparam.0 >> 16) as u32 == THBN_CLICKED {
            if let Some(action) = action((wparam.0 & 0xffff) as u32) {
                let presentation = controls.presentation.get();
                if presentation.enabled_for((wparam.0 & 0xffff) as u32) {
                    let _ = controls.app.emit("taskbar-transport", action);
                }
                return LRESULT(0);
            }
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }

    pub fn install(window: &WebviewWindow) -> Result<(), String> {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let hwnd = HWND(hwnd.0 as _);
        let result = (|| -> windows::core::Result<()> {
            let taskbar: ITaskbarList3 =
                unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)? };
            unsafe {
                taskbar.HrInit()?;
            }
            let tint = icon_tint();
            let controls = Box::new(Controls {
                app: window.app_handle().clone(),
                taskbar,
                icons: RefCell::new(icons(tint)?),
                tint: Cell::new(tint),
                created_message: unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) },
                update_message: update_message(),
                presentation: Cell::new(Presentation::default()),
                added: Cell::new(false),
            });
            if controls.created_message == 0 || controls.update_message == 0 {
                return Err(windows::core::Error::from_thread());
            }
            if !unsafe {
                SetWindowSubclass(
                    hwnd,
                    Some(subclass),
                    SUBCLASS_ID,
                    (&*controls as *const Controls) as usize,
                )
            }
            .as_bool()
            {
                return Err(windows::core::Error::from_thread());
            }
            controls.refresh(hwnd);
            let _ = Box::into_raw(controls);
            Ok(())
        })();
        result.map_err(|error| format!("Taskbar transport controls could not start: {error}"))
    }

    fn update_message() -> u32 {
        unsafe { RegisterWindowMessageW(w!("FRAME.TaskbarPresentation.v1")) }
    }

    pub fn update(window: &WebviewWindow, enabled: bool, playing: bool, previous: bool, next: bool, always_on_top:bool) -> Result<(), String> {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let message = update_message();
        if message == 0 {
            return Err("Could not register the taskbar update message.".into());
        }
        unsafe {
            PostMessageW(
                Some(HWND(hwnd.0 as _)),
                message,
                WPARAM(usize::from(enabled) | (usize::from(playing) << 1) | (usize::from(previous) << 2) | (usize::from(next) << 3) | (usize::from(always_on_top)<<4)),
                LPARAM(0),
            )
        }
        .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_buttons_have_independent_folder_bounds_and_keep_play_available() {
        let state=Presentation{enabled:true,playing:false,previous:false,next:true,always_on_top:false};
        assert!(!state.enabled_for(PREVIOUS)); assert!(state.enabled_for(TOGGLE)); assert!(state.enabled_for(NEXT));
        assert!(!state.enabled_for(0));
        assert_eq!(action(PREVIOUS),Some("previous-file")); assert_eq!(action(NEXT),Some("next-file"));
        assert_eq!(action(TOGGLE),Some("toggle-play"));
        assert!(Presentation::default().enabled_for(PIN));assert_eq!(action(PIN),Some("toggle-always-on-top"));
    }
}

pub fn install(window: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        platform::install(window)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Ok(())
    }
}

#[tauri::command]
pub fn update_taskbar_controls(
    window: tauri::WebviewWindow,
    enabled: bool,
    playing: bool,
    can_previous: Option<bool>,
    can_next: Option<bool>,
    always_on_top: Option<bool>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        platform::update(&window, enabled, playing, can_previous.unwrap_or(false), can_next.unwrap_or(false),always_on_top.unwrap_or(false))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, enabled, playing, can_previous, can_next,always_on_top);
        Ok(())
    }
}
