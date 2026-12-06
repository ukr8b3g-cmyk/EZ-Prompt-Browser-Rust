use super::Action;
use std::{
    cell::Cell, ffi::OsString, mem::size_of, os::windows::ffi::OsStringExt, path::PathBuf, ptr,
    slice,
};
use tao::event_loop::EventLoopProxy;
use windows::{
    core::{implement, Ref, Result, BOOL},
    Win32::{
        Foundation::{HWND, LPARAM, POINT, POINTL},
        Graphics::Gdi::ScreenToClient,
        System::{
            Com::{
                CoTaskMemFree, IDataObject, DVASPECT_CONTENT, FORMATETC, STGMEDIUM, TYMED_HGLOBAL,
                TYMED_ISTREAM,
            },
            DataExchange::RegisterClipboardFormatW,
            Memory::{GlobalLock, GlobalSize, GlobalUnlock},
            Ole::{
                IDropTarget, IDropTarget_Impl, OleInitialize, OleUninitialize, RegisterDragDrop,
                ReleaseStgMedium, RevokeDragDrop, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY,
                DROPEFFECT_NONE,
            },
            SystemServices::{MK_CONTROL, MK_SHIFT, MODIFIERKEYS_FLAGS},
        },
        UI::{
            Shell::{
                DragQueryFileW, IShellItemArray, SHCreateShellItemArrayFromDataObject,
                FILEDESCRIPTORW, HDROP, SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::{EnumChildWindows, IsChild},
        },
    },
};

const IMAGE_LIMIT: usize = 64 * 1024 * 1024;
const TRANSFER_KEYS: u32 = MK_CONTROL.0 | MK_SHIFT.0;

#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(key: i32) -> i16;
}

fn transfer_keys(keys: MODIFIERKEYS_FLAGS) -> u32 {
    let ctrl = unsafe { GetAsyncKeyState(0x11) } < 0;
    let shift = unsafe { GetAsyncKeyState(0x10) } < 0;
    (keys.0 & TRANSFER_KEYS) | (u32::from(ctrl) * MK_CONTROL.0) | (u32::from(shift) * MK_SHIFT.0)
}

struct Medium(STGMEDIUM);
impl Drop for Medium {
    fn drop(&mut self) {
        unsafe { ReleaseStgMedium(&mut self.0) }
    }
}
impl Medium {
    fn memory<T>(&self, read: impl FnOnce(&[u8]) -> T) -> Option<T> {
        let handle = unsafe { self.0.u.hGlobal };
        let len = unsafe { GlobalSize(handle) };
        let address = unsafe { GlobalLock(handle) };
        if address.is_null() {
            return None;
        }
        let result = read(unsafe { slice::from_raw_parts(address.cast(), len) });
        let _ = unsafe { GlobalUnlock(handle) };
        Some(result)
    }
}

fn format(id: u16, index: i32, medium: u32) -> FORMATETC {
    FORMATETC {
        cfFormat: id,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: index,
        tymed: medium,
    }
}

fn paths(data: &IDataObject) -> Vec<PathBuf> {
    if let Ok(medium) = unsafe { data.GetData(&format(CF_HDROP.0, -1, TYMED_HGLOBAL.0 as u32)) } {
        let medium = Medium(medium);
        let handle = HDROP(unsafe { medium.0.u.hGlobal.0 });
        return (0..unsafe { DragQueryFileW(handle, u32::MAX, None) })
            .filter_map(|i| {
                let len = unsafe { DragQueryFileW(handle, i, None) } as usize;
                let mut text = vec![0; len + 1];
                (unsafe { DragQueryFileW(handle, i, Some(&mut text)) } != 0)
                    .then(|| OsString::from_wide(&text[..len]).into())
            })
            .collect();
    }
    // Explorer can fall back to a shell item array for paths longer than MAX_PATH.
    let Ok(items): Result<IShellItemArray> =
        (unsafe { SHCreateShellItemArrayFromDataObject(data) })
    else {
        return vec![];
    };
    (0..unsafe { items.GetCount() }.unwrap_or(0))
        .filter_map(|i| unsafe {
            let item = items.GetItemAt(i).ok()?;
            let name = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
            let path = OsString::from_wide(name.as_wide()).into();
            CoTaskMemFree(Some(name.0.cast()));
            Some(path)
        })
        .collect()
}

fn image_names(data: &IDataObject, descriptor: u16) -> Vec<(i32, String)> {
    let Ok(medium) = (unsafe { data.GetData(&format(descriptor, -1, TYMED_HGLOBAL.0 as u32)) })
    else {
        return vec![];
    };
    Medium(medium)
        .memory(|bytes| {
            let Some((count, items)) = bytes.split_first_chunk::<4>() else {
                return vec![];
            };
            items
                .chunks_exact(size_of::<FILEDESCRIPTORW>())
                .take(u32::from_le_bytes(*count) as usize)
                .enumerate()
                .filter_map(|(index, chunk)| {
                    let item = unsafe { chunk.as_ptr().cast::<FILEDESCRIPTORW>().read_unaligned() };
                    let name = item.cFileName;
                    let end = name.iter().position(|&ch| ch == 0).unwrap_or(name.len());
                    let name = String::from_utf16_lossy(&name[..end]);
                    // Chromium also supplies virtual .url shortcuts when dragging plain links.
                    let suffix = name
                        .rsplit('.')
                        .next()
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    matches!(
                        suffix.as_str(),
                        "png" | "jpeg" | "jpg" | "jfif" | "gif" | "webp" | "bmp" | "avif"
                    )
                    .then_some((index as i32, name))
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn image_files(data: &IDataObject, descriptor: u16, contents: u16) -> Vec<(String, Vec<u8>)> {
    let names = image_names(data, descriptor);
    let mut remaining = IMAGE_LIMIT;
    let mut images = Vec::new();
    for (index, name) in names {
        if remaining == 0 {
            break;
        }
        let requested = format(contents, index, (TYMED_HGLOBAL.0 | TYMED_ISTREAM.0) as u32);
        let Ok(medium) = (unsafe { data.GetData(&requested) }) else {
            continue;
        };
        let medium = Medium(medium);
        let bytes = if medium.0.tymed == TYMED_HGLOBAL.0 as u32 {
            medium
                .memory(|bytes| (bytes.len() <= remaining).then(|| bytes.to_vec()))
                .flatten()
        } else if medium.0.tymed == TYMED_ISTREAM.0 as u32 {
            (|| {
                let stream = unsafe { (*medium.0.u.pstm).as_ref()? };
                let mut bytes = Vec::new();
                let mut chunk = [0u8; 65536];
                loop {
                    let mut read = 0;
                    unsafe {
                        stream.Read(
                            chunk.as_mut_ptr().cast(),
                            chunk.len() as u32,
                            Some(&mut read),
                        )
                    }
                    .ok()
                    .ok()?;
                    if read == 0 {
                        return Some(bytes);
                    }
                    let read = read as usize;
                    if read > chunk.len() || read > remaining - bytes.len() {
                        return None;
                    }
                    bytes.extend_from_slice(&chunk[..read]);
                }
            })()
        } else {
            None
        };
        if let Some(bytes) = bytes.filter(|b| !b.is_empty()) {
            remaining -= bytes.len();
            images.push((name, bytes));
        }
    }
    images
}

#[implement(IDropTarget)]
struct DropTarget {
    window: HWND,
    proxy: EventLoopProxy<Action>,
    descriptor: u16,
    contents: u16,
    accepts: Cell<bool>,
    last_keys: Cell<u32>,
}

impl IDropTarget_Impl for DropTarget_Impl {
    fn DragEnter(
        &self,
        data: Ref<'_, IDataObject>,
        keys: MODIFIERKEYS_FLAGS,
        _: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        let accepts = data.as_ref().is_some_and(|data| {
            !paths(data).is_empty() || !image_names(data, self.descriptor).is_empty()
        });
        self.accepts.set(accepts);
        self.DragOver(keys, &POINTL::default(), effect)
    }
    fn DragOver(
        &self,
        keys: MODIFIERKEYS_FLAGS,
        _: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        self.last_keys.set(transfer_keys(keys));
        unsafe {
            *effect = if self.accepts.get() {
                *effect & DROPEFFECT_COPY
            } else {
                DROPEFFECT_NONE
            };
        }
        Ok(())
    }
    fn DragLeave(&self) -> Result<()> {
        self.accepts.set(false);
        Ok(())
    }
    fn Drop(
        &self,
        data: Ref<'_, IDataObject>,
        keys: MODIFIERKEYS_FLAGS,
        point: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        let accepted = self.accepts.replace(false);
        let allowed = unsafe { *effect & DROPEFFECT_COPY };
        unsafe {
            *effect = DROPEFFECT_NONE;
        }
        let Some(data) = data
            .as_ref()
            .filter(|_| accepted && allowed == DROPEFFECT_COPY)
        else {
            return Ok(());
        };
        let mut p = POINT {
            x: point.x,
            y: point.y,
        };
        let _ = unsafe { ScreenToClient(self.window, &mut p) };
        let files = paths(data);
        let action = if files.is_empty() {
            let images = image_files(data, self.descriptor, self.contents);
            if images.is_empty() {
                return Ok(());
            }
            Action::BrowserDrop(images, (p.x, p.y))
        } else {
            let live = transfer_keys(keys);
            let modifiers = if live == 0 {
                self.last_keys.get()
            } else {
                live
            };
            Action::Drop(
                files,
                (p.x, p.y),
                modifiers & MK_CONTROL.0 != 0,
                modifiers & MK_SHIFT.0 != 0,
            )
        };
        if self.proxy.send_event(action).is_ok() {
            unsafe {
                *effect = DROPEFFECT_COPY;
            }
        }
        Ok(())
    }
}

pub(super) struct Registration {
    parent: HWND,
    windows: Vec<HWND>,
}
impl Registration {
    pub(super) fn new(parent: HWND, proxy: EventLoopProxy<Action>) -> Result<Self> {
        unsafe {
            OleInitialize(None)?;
        }
        let mut registration = Self {
            parent,
            windows: Vec::new(),
        };
        unsafe extern "system" fn collect(hwnd: HWND, context: LPARAM) -> BOOL {
            unsafe {
                (&mut *(context.0 as *mut Vec<HWND>)).push(hwnd);
            }
            true.into()
        }
        let mut children = Vec::new();
        unsafe {
            let _ = EnumChildWindows(
                Some(parent),
                Some(collect),
                LPARAM((&mut children as *mut Vec<HWND>) as isize),
            );
            let descriptor =
                RegisterClipboardFormatW(windows::core::w!("FileGroupDescriptorW")) as u16;
            let contents = RegisterClipboardFormatW(windows::core::w!("FileContents")) as u16;
            for window in children {
                let target: IDropTarget = DropTarget {
                    window: parent,
                    proxy: proxy.clone(),
                    descriptor,
                    contents,
                    accepts: Cell::new(false),
                    last_keys: Cell::new(0),
                }
                .into();
                let _ = RevokeDragDrop(window);
                if RegisterDragDrop(window, &target).is_ok() {
                    registration.windows.push(window);
                }
            }
        }
        Ok(registration)
    }
}
impl Drop for Registration {
    fn drop(&mut self) {
        unsafe {
            for &window in &self.windows {
                if IsChild(self.parent, window).as_bool() {
                    let _ = RevokeDragDrop(window);
                }
            }
            OleUninitialize();
        }
    }
}
