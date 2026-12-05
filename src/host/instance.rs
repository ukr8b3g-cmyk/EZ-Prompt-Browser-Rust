use super::Action;
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::Write,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
    },
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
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
                AllowSetForegroundWindow, GetWindowThreadProcessId, SendMessageTimeoutW,
                SMTO_ABORTIFHUNG, WM_COPYDATA,
            },
        },
    },
};

const KEY: usize = 0x455a5253;

pub(super) struct Instance {
    lock: File,
    window: Option<(HWND, Box<EventLoopProxy<Action>>)>,
}

impl Instance {
    // Windows share modes give each profile an atomic owner. A crashed process
    // releases the handle, so the next launch can immediately replace its record.
    pub fn claim(profile: &Path, file: Option<&Path>) -> Result<Option<Self>, String> {
        let path = profile.join("instance.lock");
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            match OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .share_mode(1)
                .open(&path)
            {
                Ok(lock) => return Ok(Some(Self { lock, window: None })),
                Err(e) if e.raw_os_error() == Some(32) => {}
                Err(e) => return Err(e.to_string()),
            }
            if let Some((pid, hwnd)) = fs::read_to_string(&path).ok().and_then(|s| {
                let (pid, h) = s.trim().split_once(' ')?;
                Some((
                    pid.parse::<u32>().ok()?,
                    HWND(h.parse::<isize>().ok()? as *mut _),
                ))
            }) {
                if forward(pid, hwnd, file) {
                    return Ok(None);
                }
            }
            if Instant::now() >= deadline {
                return Err("The running Rust viewer did not respond.".into());
            }
            thread::sleep(Duration::from_millis(75));
        }
    }
    pub fn attach(&mut self, hwnd: isize, proxy: EventLoopProxy<Action>) -> Result<(), String> {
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
        write!(self.lock, "{} {}", std::process::id(), hwnd)
            .and_then(|_| self.lock.flush())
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
