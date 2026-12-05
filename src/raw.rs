use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};

#[derive(Clone, Copy)]
struct Order(bool);
impl Order {
    fn u16(self, d: &[u8]) -> Option<u16> {
        let bytes = d.get(..2)?.try_into().ok()?;
        Some(if self.0 {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    }
    fn u32(self, d: &[u8]) -> Option<u32> {
        let bytes = d.get(..4)?.try_into().ok()?;
        Some(if self.0 {
            u32::from_le_bytes(bytes)
        } else {
            u32::from_be_bytes(bytes)
        })
    }
}
fn field(tag: u16) -> Option<&'static str> {
    Some(match tag {
        271 => "メーカー",
        272 => "機種",
        36867 => "撮影日時",
        42036 => "レンズ",
        33434 => "露出時間",
        33437 => "絞り",
        34855 => "ISO",
        37386 => "焦点距離",
        274 => "画像の向き",
        _ => return None,
    })
}
fn rational(tag: u16, top: u32, bottom: u32) -> Option<String> {
    if bottom == 0 {
        return None;
    }
    let number = (top as f64 * 1000.0 / bottom as f64).round() / 1000.;
    Some(match tag {
        33434 if top > 0 && top < bottom => format!("1/{} s", (bottom as f64 / top as f64).round()),
        33434 => format!("{number} s"),
        33437 => format!("f/{number}"),
        37386 => format!("{number} mm"),
        _ => number.to_string(),
    })
}
fn tiff(d: &[u8], camera: &mut Map<String, Value>, mut previews: Option<&mut Vec<(usize, usize)>>) {
    let Some(header) = d.get(..8) else { return };
    let order = match &header[..2] {
        b"II" => Order(true),
        b"MM" => Order(false),
        _ => return,
    };
    if !matches!(order.u16(&header[2..]), Some(42 | 85 | 0x4f52 | 0x5352)) {
        return;
    }
    let mut pending = VecDeque::from([order.u32(&header[4..]).unwrap() as usize]);
    let mut seen = HashSet::new();
    while let Some(pos) = pending.pop_front() {
        if seen.len() >= 128 {
            break;
        }
        if pos < 8 || seen.contains(&pos) {
            continue;
        }
        let Some(table) = d.get(pos..) else { continue };
        let Some(n) = order.u16(table) else { continue };
        seen.insert(pos);
        if n > 4096 {
            continue;
        }
        let end = 2 + n as usize * 12;
        let Some(next) = table.get(end..).and_then(|s| order.u32(s)) else {
            continue;
        };
        let mut tags = HashMap::new();
        for entry in table[2..end].chunks_exact(12) {
            let tag = order.u16(entry).unwrap();
            let ty = order.u16(&entry[2..]).unwrap();
            let n = order.u32(&entry[4..]).unwrap() as usize;
            let ptr = order.u32(&entry[8..]).unwrap() as usize;
            if tag == 46 && ty == 7 && n > 4 {
                if let Some(ref mut list) = previews {
                    list.push((ptr, n));
                }
            }
            if field(tag).is_none()
                && !matches!(tag, 330 | 34665 | 513 | 514 | 273 | 279 | 262 | 259)
            {
                continue;
            }
            let size = match ty {
                2 => 1,
                3 => 2,
                4 | 13 => 4,
                5 => 8,
                _ => continue,
            };
            if n == 0 || n > 4096 / size {
                continue;
            }
            let len = n * size;
            let Some(bytes) = (if len <= 4 {
                Some(&entry[8..8 + len])
            } else {
                d.get(ptr..).and_then(|s| s.get(..len))
            }) else {
                continue;
            };
            let num = || {
                if ty == 3 {
                    order.u16(bytes).map(u32::from)
                } else {
                    order.u32(bytes)
                }
            };
            if matches!(tag, 330 | 34665) && matches!(ty, 4 | 13) {
                for part in bytes.chunks_exact(4) {
                    pending.push_back(order.u32(part).unwrap() as usize)
                }
            } else if let Some(name) = field(tag) {
                if camera.contains_key(name) {
                    continue;
                }
                let value = match ty {
                    2 => Some(
                        String::from_utf8_lossy(
                            bytes.split(|x| *x == 0).next().unwrap_or_default(),
                        )
                        .trim()
                        .to_owned(),
                    ),
                    5 => rational(
                        tag,
                        order.u32(bytes).unwrap(),
                        order.u32(&bytes[4..]).unwrap(),
                    ),
                    _ => num().map(|x| x.to_string()),
                };
                if let Some(value) = value.filter(|s| !s.is_empty()) {
                    camera.insert(name.into(), Value::String(value));
                }
            } else if n == 1 && matches!(ty, 3 | 4) {
                if let Some(v) = num() {
                    tags.insert(tag, v as usize);
                }
            }
        }
        if let Some(ref mut list) = previews {
            if let (Some(&at), Some(&size)) = (tags.get(&513), tags.get(&514)) {
                list.push((at, size));
            }
            if matches!(tags.get(&262), Some(2 | 6))
                || !tags.contains_key(&262) && matches!(tags.get(&259), Some(6 | 7))
            {
                if let (Some(&at), Some(&size)) = (tags.get(&273), tags.get(&279)) {
                    list.push((at, size));
                }
            }
        }
        pending.push_back(next as usize);
    }
}
pub fn preview(d: &[u8], camera: bool) -> Result<(String, Vec<u8>), String> {
    let mut fields = Map::new();
    let mut candidates = vec![];
    if d.starts_with(b"FUJIFILMCCD-RAW ") && d.len() >= 92 {
        candidates.push((
            Order(false).u32(&d[84..]).unwrap() as usize,
            Order(false).u32(&d[88..]).unwrap() as usize,
        ));
    } else {
        tiff(d, &mut fields, Some(&mut candidates))
    }
    candidates.sort_by_key(|p| std::cmp::Reverse(p.1));
    let mut found = None;
    for (at, len) in candidates {
        if !(4..=96 * 1024 * 1024).contains(&len) {
            continue;
        }
        let Some(jpeg) = d.get(at..).and_then(|s| s.get(..len)) else {
            continue;
        };
        if !jpeg.starts_with(&[0xff, 0xd8]) {
            continue;
        }
        let mut pos = 2;
        while pos + 4 <= jpeg.len().min(1024 * 1024) {
            if jpeg[pos] != 0xff {
                break;
            }
            let tag = jpeg[pos + 1];
            if tag == 0xff {
                pos += 1;
                continue;
            }
            let len = Order(false).u16(&jpeg[pos + 2..]).unwrap() as usize;
            if len < 2 {
                break;
            }
            let Some(segment) = jpeg.get(pos + 4..pos + 2 + len) else {
                break;
            };
            if matches!(tag, 0xc0..=0xc2) {
                found = Some(jpeg);
                break;
            }
            if tag == 0xe1 && camera {
                if let Some(exif) = segment.strip_prefix(b"Exif\0\0") {
                    tiff(exif, &mut fields, None);
                }
            }
            if matches!(tag, 0xda | 0xd9) {
                break;
            }
            pos += 2 + len;
        }
        if found.is_some() {
            break;
        }
    }
    if camera {
        return Ok((
            "application/json".into(),
            serde_json::to_vec(&json!({"camera":fields,"preview":found.is_some()}))
                .map_err(|e| e.to_string())?,
        ));
    }
    found
        .map(|jpeg| ("image/jpeg".into(), jpeg.to_vec()))
        .ok_or_else(|| "No embedded JPEG preview".into())
}
