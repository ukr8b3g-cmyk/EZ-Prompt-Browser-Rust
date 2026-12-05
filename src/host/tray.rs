use super::Action;
use std::os::windows::ffi::OsStrExt;
use tao::event_loop::EventLoopProxy;
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        UI::{Shell::*, WindowsAndMessaging::*},
    },
};

const CALLBACK: u32 = WM_APP + 59;
const SUBCLASS: usize = 0x455A5452;
struct Callback {
    proxy: EventLoopProxy<Action>,
    restart: u32,
}
pub(super) struct Tray {
    info: NOTIFYICONDATAW,
    _callback: Box<Callback>,
    owned_icon: bool,
    pub visible: bool,
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    ptr: usize,
) -> LRESULT {
    if id != SUBCLASS || ptr == 0 {
        return DefSubclassProc(hwnd, msg, wp, lp);
    }
    let cb = &*(ptr as *const Callback);
    if msg == cb.restart && msg != 0 {
        let _ = cb.proxy.send_event(Action::TrayReset);
    }
    if msg != CALLBACK {
        return DefSubclassProc(hwnd, msg, wp, lp);
    }
    match lp.0 as u32 {
        WM_LBUTTONUP => {
            let _ = cb.proxy.send_event(Action::TrayOpen);
        }
        WM_RBUTTONUP => {
            if let Ok(menu) = CreatePopupMenu() {
                let ja = crate::preferences()["language"] == "ja";
                let _ = AppendMenuW(menu, MF_STRING, 1, if ja { w!("開く") } else { w!("Open") });
                let _ = AppendMenuW(menu, MF_STRING, 2, if ja { w!("終了") } else { w!("Quit") });
                let mut pt = POINT::default();
                let _ = GetCursorPos(&mut pt);
                let _ = SetForegroundWindow(hwnd);
                let command = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_RIGHTBUTTON,
                    pt.x,
                    pt.y,
                    None,
                    hwnd,
                    None,
                )
                .0;
                let _ = DestroyMenu(menu);
                match command {
                    1 => {
                        let _ = cb.proxy.send_event(Action::TrayOpen);
                    }
                    2 => {
                        let _ = cb.proxy.send_event(Action::TrayQuit);
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
    LRESULT(0)
}

impl Tray {
    pub fn new(hwnd: isize, proxy: EventLoopProxy<Action>) -> Option<Self> {
        unsafe {
            let hwnd = HWND(hwnd as *mut _);
            let name: Vec<_> = crate::assets()
                .join("icon.ico")
                .as_os_str()
                .encode_wide()
                .chain(Some(0))
                .collect();
            let loaded = LoadImageW(
                None,
                PCWSTR(name.as_ptr()),
                IMAGE_ICON,
                16,
                16,
                LR_LOADFROMFILE,
            );
            let owned = loaded.is_ok();
            let icon = match loaded {
                Ok(h) => HICON(h.0),
                Err(_) => LoadIconW(None, IDI_APPLICATION).ok()?,
            };
            let callback = Box::new(Callback {
                proxy,
                restart: RegisterWindowMessageW(w!("TaskbarCreated")),
            });
            if !SetWindowSubclass(
                hwnd,
                Some(window_proc),
                SUBCLASS,
                callback.as_ref() as *const _ as usize,
            )
            .as_bool()
            {
                if owned {
                    let _ = DestroyIcon(icon);
                }
                return None;
            }
            let mut info = NOTIFYICONDATAW {
                cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                hWnd: hwnd,
                uID: 1,
                uFlags: NIF_ICON | NIF_MESSAGE | NIF_TIP,
                uCallbackMessage: CALLBACK,
                hIcon: icon,
                ..Default::default()
            };
            let title = "EZ Prompt Browser Rust".encode_utf16().collect::<Vec<_>>();
            info.szTip[..title.len()].copy_from_slice(&title);
            Some(Self {
                info,
                _callback: callback,
                owned_icon: owned,
                visible: false,
            })
        }
    }

    pub fn sync(&mut self) {
        let enabled = crate::preferences()["resident"] == true;
        if enabled == self.visible {
            return;
        }
        self.visible = if enabled {
            unsafe { Shell_NotifyIconW(NIM_ADD, &self.info) }.as_bool()
        } else {
            unsafe {
                let _ = Shell_NotifyIconW(NIM_DELETE, &self.info);
            }
            false
        };
    }
}

impl Drop for Tray {
    fn drop(&mut self) {
        unsafe {
            if self.visible {
                let _ = Shell_NotifyIconW(NIM_DELETE, &self.info);
            }
            let _ = RemoveWindowSubclass(self.info.hWnd, Some(window_proc), SUBCLASS);
            if self.owned_icon {
                let _ = DestroyIcon(self.info.hIcon);
            }
        }
    }
}
