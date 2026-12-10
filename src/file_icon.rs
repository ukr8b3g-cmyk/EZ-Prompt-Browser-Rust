use std::{ffi::c_void, mem::size_of, slice};
use windows::{
    core::PCWSTR,
    Win32::{
        Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
            BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HDC,
        },
        Storage::FileSystem::FILE_ATTRIBUTE_NORMAL,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::{
            Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_USEFILEATTRIBUTES},
            WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL, HICON},
        },
    },
};

const SIZE: usize = 32;

pub fn png(key: &str) -> Result<Vec<u8>, String> {
    let name = if key == "default" {
        "file".to_owned()
    } else {
        if key.is_empty()
            || key.len() > 1024
            || key.len() % 2 != 0
            || !key.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("Invalid file extension".into());
        }
        let bytes = (0..key.len())
            .step_by(2)
            .map(|index| u8::from_str_radix(&key[index..index + 2], 16))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let ext = String::from_utf8(bytes).map_err(|error| error.to_string())?;
        if ext
            .chars()
            .any(|c| c.is_control() || r#".\/:*?"<>|"#.contains(c))
        {
            return Err("Invalid file extension".into());
        }
        format!("file.{ext}")
    };
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut info = SHFILEINFOW::default();
    let pixels = unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|error| error.to_string())?;
        let found = SHGetFileInfoW(
            PCWSTR(name.as_ptr()),
            FILE_ATTRIBUTE_NORMAL,
            Some(&mut info),
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_USEFILEATTRIBUTES,
        );
        let result = if found == 0 || info.hIcon.0.is_null() {
            Err("Windows file icon unavailable".into())
        } else {
            let result = icon_pixels(info.hIcon);
            let _ = DestroyIcon(info.hIcon);
            result
        };
        CoUninitialize();
        result?
    };
    let mut output = Vec::new();
    let mut encoder = png::Encoder::new(&mut output, SIZE as u32, SIZE as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&pixels))
        .map_err(|error| error.to_string())?;
    Ok(output)
}

unsafe fn icon_pixels(icon: HICON) -> Result<Vec<u8>, String> {
    let mut bits: *mut c_void = std::ptr::null_mut();
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: SIZE as i32,
            biHeight: -(SIZE as i32),
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)
        .map_err(|error| error.to_string())?;
    let dc = CreateCompatibleDC(None);
    let result = if dc.0.is_null() {
        Err("Cannot create file icon drawing surface".into())
    } else {
        let previous = SelectObject(dc, bitmap.into());
        let result = if bits.is_null() || previous.0.is_null() {
            Err("Cannot select file icon bitmap".into())
        } else {
            let pixels = slice::from_raw_parts_mut(bits.cast::<u8>(), SIZE * SIZE * 4);
            render_icon(dc, icon, pixels)
        };
        if !previous.0.is_null() {
            SelectObject(dc, previous);
        }
        let _ = DeleteDC(dc);
        result
    };
    let _ = DeleteObject(bitmap.into());
    result
}

unsafe fn render_icon(dc: HDC, icon: HICON, pixels: &mut [u8]) -> Result<Vec<u8>, String> {
    // Drawing onto black and white recovers transparency for both alpha and mask-based icons.
    let draw = |surface: &mut [u8], background| {
        surface.fill(background);
        DrawIconEx(dc, 0, 0, icon, SIZE as i32, SIZE as i32, 0, None, DI_NORMAL)
            .map_err(|error| error.to_string())?;
        let _ = GdiFlush();
        Ok::<_, String>(())
    };
    draw(pixels, 0)?;
    let black = pixels.to_vec();
    draw(pixels, 255)?;
    let mut rgba = Vec::with_capacity(black.len());
    for (low, high) in black.chunks_exact(4).zip(pixels.chunks_exact(4)) {
        let alpha = 255 - high[1].saturating_sub(low[1]);
        for &channel in low[..3].iter().rev() {
            rgba.push(if alpha == 0 {
                0
            } else {
                (u32::from(channel) * 255 / u32::from(alpha)).min(255) as u8
            });
        }
        rgba.push(alpha);
    }
    Ok(rgba)
}

#[cfg(test)]
mod tests {
    use super::{png, SIZE};
    use std::io::Cursor;

    #[test]
    fn windows_supplies_associated_and_generic_icons() {
        for key in ["747874", "7a6970", "6d7034", "default"] {
            let mut reader = png::Decoder::new(Cursor::new(png(key).unwrap()))
                .read_info()
                .unwrap();
            let mut pixels = vec![0; reader.output_buffer_size()];
            let info = reader.next_frame(&mut pixels).unwrap();
            assert_eq!((info.width, info.height), (SIZE as u32, SIZE as u32));
            assert!(pixels.chunks_exact(4).any(|pixel| pixel[3] > 0));
        }
        assert!(png("2f").is_err());
    }
}
