use serde_json::Value;
use std::{collections::HashMap, ffi::c_void, mem::size_of};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::HWND,
        Graphics::Gdi::{
            CreateDIBSection, DeleteObject, GetSysColor, BITMAPINFO, BI_RGB, COLOR_GRAYTEXT,
            COLOR_MENUTEXT, DIB_RGB_COLORS, HBITMAP,
        },
        UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
    },
};

#[path = "menu_icons.rs"]
mod menu_icons;

struct Menu(HMENU);
impl Drop for Menu {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyMenu(self.0);
        }
    }
}

struct Icon(HBITMAP);
impl Drop for Icon {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

fn draw_icon(mask: &[u8; 1024], size: usize, enabled: bool) -> windows::core::Result<Icon> {
    let mut info = BITMAPINFO::default();
    info.bmiHeader.biSize = size_of::<windows::Win32::Graphics::Gdi::BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = size as i32;
    info.bmiHeader.biHeight = -(size as i32);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB.0;
    let mut bits: *mut c_void = std::ptr::null_mut();
    let icon = Icon(unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)? });
    let pixels = unsafe { std::slice::from_raw_parts_mut(bits.cast::<u32>(), size * size) };
    let color = unsafe {
        GetSysColor(if enabled {
            COLOR_MENUTEXT
        } else {
            COLOR_GRAYTEXT
        })
    };
    for (i, pixel) in pixels.iter_mut().enumerate() {
        let x = i % size;
        let y = i / size;
        let mut coverage = 0;
        for sy in 0..4 {
            for sx in 0..4 {
                let mx = (x * 8 + sx * 2 + 1) * 32 / (size * 8);
                let my = (y * 8 + sy * 2 + 1) * 32 / (size * 8);
                coverage += u32::from(mask[my * 32 + mx]);
            }
        }
        let a = coverage / 16;
        let scale = |channel: u32| ((color >> channel) & 255) * a / 255;
        *pixel = (a << 24) | (scale(0) << 16) | (scale(8) << 8) | scale(16);
    }
    Ok(icon)
}

#[derive(Default)]
struct Icons {
    size: usize,
    entries: HashMap<(String, bool), Icon>,
}
impl Icons {
    fn apply(&mut self, menu: HMENU, position: u32, name: &str, enabled: bool) {
        let Some(mask) = menu_icons::mask(name) else {
            return;
        };
        let key = (name.to_owned(), enabled);
        if !self.entries.contains_key(&key) {
            let Ok(icon) = draw_icon(mask, self.size, enabled) else {
                return;
            };
            self.entries.insert(key.clone(), icon);
        }
        let info = MENUITEMINFOW {
            cbSize: size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_BITMAP,
            hbmpItem: self.entries[&key].0,
            ..Default::default()
        };
        unsafe {
            let _ = SetMenuItemInfoW(menu, position, true, &info);
        }
    }
}

fn build(
    items: &[Value],
    commands: &mut Vec<String>,
    icons: &mut Icons,
) -> windows::core::Result<Menu> {
    let menu = Menu(unsafe { CreatePopupMenu()? });
    let mut position = 0;
    for item in items {
        if item["separator"] == true {
            unsafe {
                AppendMenuW(menu.0, MF_SEPARATOR, 0, PCWSTR::null())?;
            }
            position += 1;
            continue;
        }
        let label = item["label"]
            .as_str()
            .unwrap_or_default()
            .replace('&', "&&")
            .replace("    ", "\t");
        let wide: Vec<u16> = label.encode_utf16().chain(Some(0)).collect();
        let enabled = item["enabled"] != false;
        let flags = if enabled {
            MF_STRING
        } else {
            MF_STRING | MF_GRAYED
        };
        if let Some(children) = item["children"].as_array() {
            let child = build(children, commands, icons)?;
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
        } else {
            continue;
        }
        if let Some(name) = item["icon"].as_str() {
            icons.apply(menu.0, position, name, enabled);
        }
        position += 1;
    }
    Ok(menu)
}

pub(super) fn show(owner: HWND, items: &[Value], x: i32, y: i32) -> Result<Value, String> {
    let mut commands = Vec::new();
    let dpi = unsafe { GetDpiForWindow(owner) };
    let size = if dpi == 0 {
        16
    } else {
        ((16 * dpi + 48) / 96).clamp(12, 64) as usize
    };
    // Destroy the menu before releasing its bitmaps.
    let mut icons = Icons {
        size,
        ..Default::default()
    };
    let menu = build(items, &mut commands, &mut icons).map_err(|e| e.to_string())?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn native_menu_bitmaps_cover_disabled_items_and_submenus() {
        fn bitmap(menu: HMENU, position: u32) -> HBITMAP {
            let mut info = MENUITEMINFOW {
                cbSize: size_of::<MENUITEMINFOW>() as u32,
                fMask: MIIM_BITMAP,
                ..Default::default()
            };
            unsafe {
                GetMenuItemInfoW(menu, position, true, &mut info).unwrap();
            }
            info.hbmpItem
        }
        let items = json!([
            {"id":"a","label":"画像","icon":"image","enabled":false},
            {"separator":true},
            {"label":"Choose","icon":"select","children":[{"id":"b","label":"Copy","icon":"copy"}]},
            {"id":"c","label":"Other","icon":"unknown"}
        ]);
        let mut icons = Icons {
            size: 16,
            ..Default::default()
        };
        let mut commands = Vec::new();
        let menu = build(items.as_array().unwrap(), &mut commands, &mut icons).unwrap();
        assert_eq!(commands, ["a", "b", "c"]);
        assert!(!bitmap(menu.0, 0).is_invalid());
        assert!(bitmap(menu.0, 1).is_invalid());
        assert!(!bitmap(menu.0, 2).is_invalid());
        assert!(bitmap(menu.0, 3).is_invalid());
        let child = unsafe { GetSubMenu(menu.0, 2) };
        assert!(!bitmap(child, 0).is_invalid());
    }
}
