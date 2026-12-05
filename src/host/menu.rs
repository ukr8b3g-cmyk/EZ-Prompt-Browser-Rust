use serde_json::Value;
use windows::{
    core::PCWSTR,
    Win32::{Foundation::HWND, UI::WindowsAndMessaging::*},
};

struct Menu(HMENU);
impl Drop for Menu {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyMenu(self.0);
        }
    }
}

fn build(items: &[Value], commands: &mut Vec<String>) -> windows::core::Result<Menu> {
    let menu = Menu(unsafe { CreatePopupMenu()? });
    for item in items {
        if item["separator"] == true {
            unsafe {
                AppendMenuW(menu.0, MF_SEPARATOR, 0, PCWSTR::null())?;
            }
            continue;
        }
        let label = item["label"]
            .as_str()
            .unwrap_or_default()
            .replace('&', "&&")
            .replace("    ", "\t");
        let wide: Vec<u16> = label.encode_utf16().chain(Some(0)).collect();
        let mut flags = MF_STRING;
        if item["enabled"] == false {
            flags |= MF_GRAYED;
        }
        if let Some(children) = item["children"].as_array() {
            let child = build(children, commands)?;
            unsafe {
                AppendMenuW(
                    menu.0,
                    flags | MF_POPUP,
                    child.0 .0 as usize,
                    PCWSTR(wide.as_ptr()),
                )?;
            }
            // Windows releases attached children with the parent menu.
            std::mem::forget(child);
        } else if let Some(id) = item["id"].as_str() {
            commands.push(id.to_owned());
            unsafe {
                AppendMenuW(menu.0, flags, commands.len(), PCWSTR(wide.as_ptr()))?;
            }
        }
    }
    Ok(menu)
}

pub(super) fn show(owner: HWND, items: &[Value], x: i32, y: i32) -> Result<Value, String> {
    let mut commands = Vec::new();
    let menu = build(items, &mut commands).map_err(|e| e.to_string())?;
    let selected = unsafe {
        TrackPopupMenu(
            menu.0,
            TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON,
            x,
            y,
            None,
            owner,
            None,
        )
        .0
    };
    Ok(if selected > 0 {
        commands.get(selected as usize - 1).cloned().into()
    } else {
        Value::Null
    })
}
