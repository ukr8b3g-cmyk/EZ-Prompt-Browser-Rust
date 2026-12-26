use serde_json::{json, Value};
use std::{fs, io::Read, path::Path};
type R<T> = Result<T, String>;
fn word(d: &[u8], i: usize) -> R<usize> {
    Ok(u16::from_be_bytes(d.get(i..i + 2).ok_or("Invalid block")?.try_into().unwrap()) as usize)
}
fn num(d: &[u8], i: usize) -> R<usize> {
    Ok(u32::from_be_bytes(d.get(i..i + 4).ok_or("Invalid block")?.try_into().unwrap()) as usize)
}
fn le(d: &[u8], i: usize) -> R<usize> {
    Ok(u32::from_le_bytes(d.get(i..i + 4).ok_or("Invalid block")?.try_into().unwrap()) as usize)
}
fn ext(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}
pub fn mime(p: &Path) -> &'static str {
    match ext(p).as_str() {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" | "jpe" | "jfif" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}
fn psd_resources(d: &[u8]) -> R<(usize, Vec<(usize, &[u8])>)> {
    if d.get(..4) != Some(b"8BPS") || word(d, 4)? != 1 {
        return Err("Invalid PSD".into());
    }
    let start = 30 + num(d, 26)?;
    let end = start + 4 + num(d, start)?;
    let mut at = start + 4;
    let mut blocks = vec![];
    while at + 12 <= end && d.get(at..at + 4) == Some(b"8BIM") {
        let pos = at + 6 + ((*d.get(at + 6).ok_or("Invalid resource")? as usize + 2) & !1);
        let len = num(d, pos)?;
        let next = pos + 4 + len;
        if next > end {
            return Err("Invalid PSD resource".into());
        }
        blocks.push((
            word(d, at + 4)?,
            d.get(pos + 4..next).ok_or("Truncated PSD")?,
        ));
        at = next + (len & 1);
    }
    Ok((end, blocks))
}
fn psd(d: &[u8]) -> R<(String, Vec<u8>)> {
    let (end, res) = psd_resources(d)?;
    let start = end + 4 + num(d, end)?;
    let compression = word(d, start)?;
    let (w, h) = (num(d, 18)?, num(d, 14)?);
    let channels = word(d, 12)?;
    if word(d, 22)? == 8
        && word(d, 24)? == 3
        && (3..=56).contains(&channels)
        && w > 0
        && h > 0
        && w.checked_mul(h).is_some_and(|n| n <= 24000000)
        && compression <= 1
    {
        let lengths = start + 2;
        let mut at = lengths
            + if compression == 1 {
                channels * h * 2
            } else {
                0
            };
        let mut pixels = vec![0; 3 * w * h];
        for c in 0..3 {
            for y in 0..h {
                let n = if compression == 1 {
                    word(d, lengths + 2 * (c * h + y))?
                } else {
                    w
                };
                let row = d.get(at..at + n).ok_or("Truncated PSD row")?;
                at += n;
                let mut out = pixels[y * w * 3 + c..].iter_mut().step_by(3).take(w);
                if compression == 0 {
                    for (dst, src) in out.zip(row) {
                        *dst = *src;
                    }
                } else {
                    let mut i = 0;
                    while i < row.len() {
                        let ctl = row[i];
                        i += 1;
                        match ctl {
                            128 => {}
                            0..=127 => {
                                let n = ctl as usize + 1;
                                for val in row.get(i..i + n).ok_or("Invalid literal")? {
                                    *out.next().ok_or("Row overrun")? = *val;
                                }
                                i += n;
                            }
                            _ => {
                                let val = *row.get(i).ok_or("Invalid repeat")?;
                                i += 1;
                                for _ in 0..257 - ctl as usize {
                                    *out.next().ok_or("Row overrun")? = val;
                                }
                            }
                        }
                    }
                    if out.next().is_some() {
                        return Err("Truncated row".into());
                    }
                }
            }
        }
        let mut result = vec![];
        let mut info = png::Info::with_size(w as u32, h as u32);
        info.color_type = png::ColorType::Rgb;
        info.bit_depth = png::BitDepth::Eight;
        if let Some((_, p)) = res.iter().find(|x| x.0 == 1039) {
            info.icc_profile = Some((*p).into())
        }
        {
            let encoder = png::Encoder::with_info(&mut result, info).map_err(|e| e.to_string())?;
            encoder
                .write_header()
                .map_err(|e| e.to_string())?
                .write_image_data(&pixels)
                .map_err(|e| e.to_string())?;
        }
        return Ok(("image/png".into(), result));
    }
    for (id, b) in res {
        if id == 1036 && b.len() > 28 && num(b, 0)? == 1 {
            return Ok(("image/jpeg".into(), b[28..].to_vec()));
        }
    }
    Err("No compatible PSD preview".into())
}
fn psp(d: &[u8]) -> R<Vec<u8>> {
    if !d.starts_with(b"Paint Shop Pro Image File") {
        return Err("Invalid PSP".into());
    }
    let header = if d
        .get(32..34)
        .is_some_and(|b| u16::from_le_bytes([b[0], b[1]]) < 4)
    {
        14
    } else {
        10
    };
    let mut at = 36;
    let mut best = &[][..];
    while d.get(at..at + 4) == Some(b"~BK\0") {
        let n = le(d, at + header - 4)?;
        let typ = d.get(at + 4..at + 6).ok_or("Invalid PSP")?;
        at += header;
        let block = d.get(at..at + n).ok_or("Invalid PSP block")?;
        if matches!(typ, [9, 0] | [16, 0]) {
            let mut rem = block;
            while let Some(start) = rem.windows(3).position(|b| b == [255, 216, 255]) {
                let Some(end) = rem[start + 3..].windows(2).position(|b| b == [255, 217]) else {
                    break;
                };
                let jpeg = &rem[start..start + 5 + end];
                if jpeg.len() > best.len() {
                    best = jpeg
                }
                rem = &rem[start + 5 + end..];
            }
        }
        at += n;
    }
    if best.is_empty() {
        Err("No embedded JPEG".into())
    } else {
        Ok(best.to_vec())
    }
}
fn icc(d: &[u8]) -> R<(Vec<u8>, bool)> {
    let mut chunks = std::collections::BTreeMap::new();
    let mut expected = 0;
    let mut srgb = false;
    if d.starts_with(b"8BPS") {
        for (id, p) in psd_resources(d)?.1 {
            if id == 1039 {
                return Ok((p.to_vec(), false));
            }
        }
    } else if d.starts_with(b"\x89PNG") {
        let mut at = 8;
        while at + 12 <= d.len() {
            let n = num(d, at)?;
            let typ = &d[at + 4..at + 8];
            if typ == b"IDAT" {
                break;
            }
            if typ == b"sRGB" {
                srgb = true
            }
            if typ == b"iCCP" {
                let b = d.get(at + 8..at + 8 + n).ok_or("Invalid ICC")?;
                let pos = b.iter().position(|v| *v == 0).ok_or("Invalid ICC")?;
                let mut profile = vec![];
                flate2::read::ZlibDecoder::new(b.get(pos + 2..).ok_or("Invalid ICC")?)
                    .take(16 * 1024 * 1024 + 1)
                    .read_to_end(&mut profile)
                    .map_err(|e| e.to_string())?;
                return Ok((profile, false));
            }
            at += 12 + n;
        }
    } else if d.get(8..12) == Some(b"WEBP") {
        let mut at = 12;
        while at + 8 <= d.len() {
            let n = le(d, at + 4)?;
            if &d[at..at + 4] == b"ICCP" {
                return Ok((
                    d.get(at + 8..at + 8 + n).ok_or("Invalid ICC")?.to_vec(),
                    false,
                ));
            }
            at += 8 + n + (n & 1);
        }
    } else if d.starts_with(&[255, 216]) {
        let mut at = 2;
        while d.get(at) == Some(&255) && at + 4 <= d.len() {
            let marker = d[at + 1];
            if matches!(marker, 217 | 218) {
                break;
            }
            if marker == 255 {
                at += 1;
                continue;
            }
            let n = word(d, at + 2)?;
            if n < 2 {
                break;
            }
            let b = d.get(at + 4..at + n + 2).ok_or("Invalid JPEG")?;
            if marker == 226 && b.starts_with(b"ICC_PROFILE\0") && b.len() >= 14 {
                expected = b[13] as usize;
                chunks.insert(b[12], &b[14..]);
            }
            at += 2 + n;
        }
    }
    if chunks.len() != expected {
        return Err("Incomplete ICC".into());
    }
    Ok((chunks.into_values().flatten().copied().collect(), srgb))
}
pub fn color(p: &Path) -> R<Value> {
    if !matches!(ext(p).as_str(), "webp" | "jpg" | "jpeg" | "png" | "psd") {
        return Ok(json!("この形式は判定対象外"));
    }
    let d = fs::read(p).map_err(|e| e.to_string())?;
    let (profile, srgb) = icc(&d)?;
    if profile.is_empty() {
        return Ok(json!(if srgb {
            "sRGB 指定（ICCなし）"
        } else {
            "埋め込みなし"
        }));
    }
    if profile.get(36..40) != Some(b"acsp") {
        return Err("Invalid ICC".into());
    }
    for i in 0..num(&profile, 128)? {
        let at = 132 + i * 12;
        if profile.get(at..at + 4) != Some(b"desc") {
            if at + 12 > profile.len() {
                break;
            }
            continue;
        }
        let pos = num(&profile, at + 4)?;
        let len = num(&profile, at + 8)?;
        let block = profile.get(pos..pos + len).ok_or("Invalid ICC")?;
        if block.starts_with(b"desc") {
            let b = block.get(12..).ok_or("Invalid ICC")?;
            return Ok(json!(String::from_utf8_lossy(
                b.split(|c| *c == 0).next().unwrap_or_default()
            )));
        }
        if block.starts_with(b"mluc") {
            let offset = num(block, 24)?;
            let n = num(block, 20)?;
            let words: Vec<_> = block
                .get(offset..offset + n)
                .ok_or("Invalid ICC")?
                .chunks_exact(2)
                .map(|w| u16::from_be_bytes([w[0], w[1]]))
                .collect();
            return Ok(json!(String::from_utf16_lossy(&words)));
        }
    }
    Ok(json!("埋め込みICC"))
}
pub fn image(p: &Path, camera: bool) -> R<(String, Vec<u8>)> {
    let extension = ext(p);
    let kind = crate::browse::format_group(&extension);
    if matches!(kind, "tiff" | "tga" | "heic" | "jxl" | "jp2") {
        return crate::formats::preview(p, kind);
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    match extension.as_str() {
        "psd" => psd(&bytes),
        "psp" | "pspimage" => Ok(("image/jpeg".into(), psp(&bytes)?)),
        _ if mime(p) == "application/octet-stream" => crate::raw::preview(&bytes, camera),
        _ => Ok((mime(p).into(), bytes)),
    }
}
