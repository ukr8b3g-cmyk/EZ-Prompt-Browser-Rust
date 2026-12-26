//! Read-only previews for formats the embedded browser does not decode.
use std::{fs, os::windows::ffi::OsStrExt, path::Path};
use windows::{
    core::PCWSTR,
    Win32::{Foundation::GENERIC_READ, Graphics::Imaging::*, System::Com::*},
};

fn raster(w: u32, h: u32) -> Result<Vec<u8>, String> {
    let size = u64::from(w) * u64::from(h);
    if size == 0 || size > 128 * 1024 * 1024 {
        return Err("Unsupported image dimensions".into());
    }
    let mut data = Vec::new();
    let len = size as usize * 4;
    data.try_reserve_exact(len).map_err(|e| e.to_string())?;
    data.resize(len, 0);
    Ok(data)
}

fn png(w: u32, h: u32, pixels: &[u8]) -> Result<(String, Vec<u8>), String> {
    let mut body = Vec::new();
    let mut encoder = png::Encoder::new(&mut body, w, h);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(pixels))
        .map_err(|e| e.to_string())?;
    Ok(("image/png".into(), body))
}

// True-color and grayscale TGA, uncompressed or RLE. Respect both origin bits.
fn tga(d: &[u8]) -> Result<(String, Vec<u8>), String> {
    if d.len() < 18
        || d[1] != 0
        || d[17] & 0xc0 != 0
        || !matches!((d[2], d[16]), (2 | 10, 24 | 32) | (3 | 11, 8))
    {
        return Err("Unsupported TGA".into());
    }
    let w = u16::from_le_bytes([d[12], d[13]]) as usize;
    let h = u16::from_le_bytes([d[14], d[15]]) as usize;
    let stride = (d[16] / 8) as usize;
    let mut input = d.get(18 + d[0] as usize..).ok_or("Invalid TGA ID")?;
    let mut pixels = raster(w as u32, h as u32)?;
    let mut n = 0;
    while n < w * h {
        let packet = if d[2] & 8 != 0 {
            let (head, rest) = input.split_first().ok_or("Truncated TGA")?;
            input = rest;
            *head
        } else {
            0
        };
        let count = (packet & 127) as usize + 1;
        if n + count > w * h {
            return Err("Invalid TGA run".into());
        }
        let repeat = packet & 128 != 0;
        for i in 0..count {
            let x = if d[17] & 16 == 0 {
                n % w
            } else {
                w - 1 - n % w
            };
            let y = if d[17] & 32 != 0 {
                n / w
            } else {
                h - 1 - n / w
            };
            let p = input.get(..stride).ok_or("Truncated TGA pixels")?;
            let rgba = match p {
                [g] => [*g, *g, *g, 255],
                [b, g, r] => [*r, *g, *b, 255],
                [b, g, r, a] => [*r, *g, *b, *a],
                _ => unreachable!(),
            };
            let at = (y * w + x) * 4;
            pixels[at..at + 4].copy_from_slice(&rgba);
            if !repeat || i + 1 == count {
                input = &input[stride..];
            }
            n += 1;
        }
    }
    png(w as u32, h as u32, &pixels)
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

pub fn preview(path: &Path, kind: &str) -> Result<(String, Vec<u8>), String> {
    if kind == "tga" {
        return tga(&fs::read(path).map_err(|e| e.to_string())?);
    }
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    // All COM interfaces stay on this worker and drop before its apartment.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| e.to_string())?;
        let decoder = factory
            .CreateDecoderFromFilename(
                PCWSTR(name.as_ptr()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,
            )
            .map_err(|e| e.to_string())?;
        let frame = decoder.GetFrame(0).map_err(|e| e.to_string())?;
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h).map_err(|e| e.to_string())?;
        let mut pixels = raster(w, h)?;
        let rgba = WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, &frame)
            .map_err(|e| e.to_string())?;
        rgba.CopyPixels(std::ptr::null(), w * 4, &mut pixels)
            .map_err(|e| e.to_string())?;
        png(w, h, &pixels)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tga_runs_and_bounds() {
        let mut b = vec![0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0];
        b.extend([129, 0, 0, 255, 129, 0, 255, 0]);
        let (_, out) = tga(&b).unwrap();
        let mut decoder = png::Decoder::new(out.as_slice()).read_info().unwrap();
        let mut rgba = [0; 16];
        decoder.next_frame(&mut rgba).unwrap();
        assert_eq!(
            rgba,
            [0, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]
        );
        assert!(tga(&b[..25]).is_err());
        b[18] = 132;
        assert!(tga(&b).is_err());
    }
}
