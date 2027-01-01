use super::Action;
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
    },
    path::{Path, PathBuf},
    thread,
};
use tao::event_loop::EventLoopProxy;
use windows::{
    core::BOOL,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::DataExchange::COPYDATASTRUCT,
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                AllowSetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible, SendMessageTimeoutW,
                SMTO_ABORTIFHUNG, WM_COPYDATA,
            },
        },
    },
};

const KEY: usize = 0x455a5253;

pub(super) struct Instance {
    _lease: File,
    window: Option<(HWND, Box<EventLoopProxy<Action>>)>,
}

pub(super) enum Launch {
    Owner(Instance),
    Additional(File),
    Handled,
}

impl Instance {
    pub fn new(lease: File) -> Self {
        Self { _lease: lease, window: None }
    }

    // Only tray / Explorer previews need an owner. Each visible browser has
    // its own process and Browse state, with a common WebView2 data directory.
    pub fn claim(profile: &Path, file: Option<&Path>, flags: &mut [u8; 2]) -> std::io::Result<Launch> {
        let open = |name: &str| OpenOptions::new().create(true).truncate(false)
            .read(true).write(true).open(profile.join(name));
        // Serialize only the choice of WebView2 startup options. Changes to
        // renderer and color settings take effect after all windows exit.
        let mut session = open("webview-session.lock")?;
        session.lock()?;
        let lease = open("services.lock")?;
        match lease.try_lock() {
            Ok(()) => {
                session.write_all(flags)?;
                fs::write(profile.join("instance.lock"), "")?;
                return Ok(Launch::Owner(Self::new(lease)));
            }
            Err(std::fs::TryLockError::WouldBlock) => session.read_exact(flags)?,
            Err(std::fs::TryLockError::Error(e)) => return Err(e),
        }
        drop(session);
        if std::env::args_os().any(|a| a == "--login-start") {
            return Ok(Launch::Handled);
        }
        // A hidden resident window is reused. A visible or minimized window
        // keeps its own selection even when a new image was passed on launch.
        if let Some((pid, hwnd)) = fs::read_to_string(profile.join("instance.lock")).ok().and_then(|s| {
            let (pid, h) = s.trim().split_once(' ')?;
            Some((pid.parse::<u32>().ok()?, HWND(h.parse::<isize>().ok()? as *mut _)))
        }) {
            if !unsafe { IsWindowVisible(hwnd) }.as_bool() && forward(pid, hwnd, file) {
                return Ok(Launch::Handled);
            }
        }
        Ok(Launch::Additional(lease))
    }

    pub fn wait_for_owner(lease: File, proxy: EventLoopProxy<Action>) {
        thread::spawn(move || {
            if lease.lock().is_ok() {
                let _ = proxy.send_event(Action::TakeOver(lease));
            }
        });
    }
    pub fn attach(&mut self, profile: &Path, hwnd: isize, proxy: EventLoopProxy<Action>) -> Result<(), String> {
        let window = HWND(hwnd as *mut _);
        let cb = Box::new(proxy);
        if !unsafe {
            SetWindowSubclass(window, Some(receive), KEY, cb.as_ref() as *const _ as usize)
        }
        .as_bool()
        {
            return Err("Could not register the Rust viewer window.".into());
        }
        self.window = Some((window, cb));
        fs::write(profile.join("instance.lock"), format!("{} {}", std::process::id(), hwnd))
            .map_err(|e| e.to_string())
    }
}

impl Drop for Instance {
    fn drop(&mut self) {
        if let Some((window, _)) = self.window.as_ref() {
            unsafe {
                let _ = RemoveWindowSubclass(*window, Some(receive), KEY);
            }
        }
    }
}

fn forward(pid: u32, hwnd: HWND, file: Option<&Path>) -> bool {
    unsafe {
        let mut owner = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut owner));
        if owner != pid || owner == 0 {
            return false;
        }
        let _ = AllowSetForegroundWindow(pid);
        let path = file
            .map(|f| f.as_os_str().encode_wide().collect::<Vec<_>>())
            .unwrap_or_default();
        let data = COPYDATASTRUCT {
            dwData: KEY,
            cbData: (path.len() * 2) as u32,
            lpData: path.as_ptr() as *mut _,
        };
        let mut reply = 0;
        let dispatched = SendMessageTimeoutW(
            hwnd,
            WM_COPYDATA,
            WPARAM(0),
            LPARAM(&data as *const _ as isize),
            SMTO_ABORTIFHUNG,
            1000,
            Some(&mut reply),
        );
        dispatched.0 != 0 && reply == 1
    }
}

unsafe extern "system" fn receive(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    ptr: usize,
) -> LRESULT {
    if msg != WM_COPYDATA || id != KEY || lp.0 == 0 || ptr == 0 {
        return DefSubclassProc(hwnd, msg, wp, lp);
    }
    let data = &*(lp.0 as *const COPYDATASTRUCT);
    if data.dwData != KEY || data.cbData > 65534 || data.cbData % 2 != 0 {
        return LRESULT(0);
    }
    let path = if data.cbData == 0 {
        None
    } else {
        if data.lpData.is_null() {
            return LRESULT(0);
        }
        let wide = std::slice::from_raw_parts(data.lpData as *const u16, data.cbData as usize / 2);
        if wide.contains(&0) {
            return LRESULT(0);
        }
        let p = PathBuf::from(OsString::from_wide(wide));
        if !p.is_absolute() {
            return LRESULT(0);
        }
        Some(p)
    };
    let proxy = &*(ptr as *const EventLoopProxy<Action>);
    LRESULT(BOOL::from(proxy.send_event(Action::Second(path)).is_ok()).0 as isize)
}
