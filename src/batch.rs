//! Writes are limited to images from a live listing. Existing files never become export targets.
use super::*;
use std::os::windows::fs::{FileTimesExt, OpenOptionsExt};
use std::time::{Duration, UNIX_EPOCH};

pub(super) fn destination(options: &Value) -> Out<PathBuf> {
    let mut path = PathBuf::from(text(&options["folder"])?);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Select an existing destination folder".into());
    }
    if let Some(sub) = options["sub"].as_str().filter(|s| !s.is_empty()) {
        if !valid_leaf(sub) {
            return Err("Invalid folder name".into());
        }
        path.push(sub);
        match fs::create_dir(&path) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                let m = fs::symlink_metadata(&path).map_err(error)?;
                if !m.is_dir() || m.file_attributes() & 0x400 != 0 {
                    return Err("Invalid output directory".into());
                }
            }
            Err(e) => return Err(error(e)),
        }
    }
    Ok(path)
}

fn create(path: &Path, data: &[u8]) -> Out<()> {
    let mut f = fs::File::create_new(path).map_err(error)?;
    if let Err(e) = f.write_all(data).and_then(|_| f.sync_all()) {
        drop(f);
        let _ = fs::remove_file(path);
        return Err(error(e));
    }
    Ok(())
}

pub(super) fn run(name: &str, b: &Browse, args: &[Value]) -> Out<Value> {
    let id = string(args, 0)?;
    directory(b, id)?;
    let input = file(b, id, argument(args, 1)?)?;
    let (len, created, modified, attr) = identity(&input)?;
    if attr & 0x410 != 0 {
        return Err("Select a regular image file".into());
    }
    let key = format!("{len}-{created}-{modified}");
    if name == "batchInfo" {
        return Ok(
            json!({"key":key,"created":crate::browse::timestamp(created),
            "modified":crate::browse::timestamp(modified),"path":input}),
        );
    }
    let opts = argument(args, 2)?;
    if opts["key"] != key {
        return Err("Source changed since preview".into());
    }
    if name == "batchTime" {
        let millis = opts["time"].as_i64().ok_or("Invalid timestamp")?;
        let elapsed = Duration::from_millis(millis.unsigned_abs());
        let time = if millis < 0 {
            UNIX_EPOCH.checked_sub(elapsed)
        } else {
            UNIX_EPOCH.checked_add(elapsed)
        }
        .ok_or("Invalid timestamp")?;
        let times = fs::FileTimes::new();
        let times = match opts["field"].as_str() {
            Some("modified") => times.set_modified(time),
            Some("created") => times.set_created(time),
            _ => return Err("Invalid timestamp field".into()),
        };
        // FILE_WRITE_ATTRIBUTES only. Deny concurrent changes until the timestamp is set.
        let f = fs::OpenOptions::new()
            .access_mode(0x100)
            .share_mode(1)
            .open(&input)
            .map_err(error)?;
        let m = f.metadata().map_err(error)?;
        if (len, created, modified) != (m.file_size(), m.creation_time(), m.last_write_time()) {
            return Err("Source changed since preview".into());
        }
        f.set_times(times).map_err(error)?;
        return Ok(json!(input));
    }
    let bytes = STANDARD.decode(text(&opts["image"])?).map_err(error)?;
    let ext = match bytes.as_slice() {
        [137, 80, 78, 71, 13, 10, 26, 10, ..] => "png",
        [255, 216, 255, ..] => "jpg",
        [82, 73, 70, 70, _, _, _, _, 87, 69, 66, 80, ..] => "webp",
        [73, 73, 42, 0, ..] | [77, 77, 0, 42, ..] => "tif",
        [66, 77, ..] => "bmp",
        _ => return Err("Unrecognized export format".into()),
    };
    let folder = destination(opts)?;
    let stem = input
        .file_stem()
        .ok_or("Missing file name")?
        .to_string_lossy();
    let mut n = 0;
    let (out, json_path) = loop {
        let leaf = if n == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({n}).{ext}")
        };
        if !valid_leaf(&leaf) {
            return Err("Invalid output name".into());
        }
        let out = folder.join(&leaf);
        let side = folder.join(format!("{leaf}.json"));
        if !out.try_exists().map_err(error)? && !side.try_exists().map_err(error)? {
            break (out, side);
        }
        n += 1;
    };
    create(&out, &bytes)?;
    if let Some(json) = opts["sidecar"].as_str() {
        if let Err(e) = create(&json_path, json.as_bytes()) {
            let _ = fs::remove_file(&out);
            return Err(e);
        }
    }
    Ok(json!(out))
}
