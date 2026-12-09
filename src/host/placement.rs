use serde_json::{json, Value};
use std::{fs, mem::size_of, path::Path};
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    UI::WindowsAndMessaging::{
        GetWindowPlacement, SetWindowPlacement, SW_HIDE, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED,
        WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
    },
};

fn load(path: &Path) -> Option<(RECT, bool)> {
    let saved: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let coordinate = |index: usize| i32::try_from(saved["normal"][index].as_i64()?).ok();
    let rect = RECT {
        left: coordinate(0)?,
        top: coordinate(1)?,
        right: coordinate(2)?,
        bottom: coordinate(3)?,
    };
    (rect.right > rect.left && rect.bottom > rect.top)
        .then(|| (rect, saved["maximized"].as_bool().unwrap_or(false)))
}

pub(super) fn restore(path: &Path, window: HWND) -> bool {
    let Some((rect, maximized)) = load(path) else {
        return false;
    };
    // These are workspace coordinates. Keep Windows responsible for translating and
    // recovering the position when the display layout changes.
    let placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        showCmd: SW_HIDE.0 as u32,
        ptMinPosition: POINT { x: -1, y: -1 },
        ptMaxPosition: POINT { x: -1, y: -1 },
        rcNormalPosition: rect,
        ..Default::default()
    };
    unsafe { SetWindowPlacement(window, &placement) }.is_ok() && maximized
}

pub(super) fn save(path: &Path, window: HWND) {
    let mut placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    if unsafe { GetWindowPlacement(window, &mut placement) }.is_err() {
        return;
    }
    let r = placement.rcNormalPosition;
    if r.right <= r.left || r.bottom <= r.top {
        return;
    }
    let maximized = placement.showCmd == SW_SHOWMAXIMIZED.0 as u32
        || (placement.showCmd == SW_SHOWMINIMIZED.0 as u32
            && placement.flags.contains(WPF_RESTORETOMAXIMIZED));
    let saved = json!({"normal":[r.left,r.top,r.right,r.bottom],"maximized":maximized});
    let temp = path.with_extension("tmp");
    let _ = fs::write(&temp, saved.to_string()).and_then(|_| fs::rename(temp, path));
}
