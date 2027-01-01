#![windows_subsystem = "windows"]
mod browse;
mod catalog;
mod file_icon;
mod host;
mod media;
mod formats;
mod models;
mod ops;
mod quick;
mod raw;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
type Reply = Result<Value, String>;
static BROWSE: OnceLock<Mutex<browse::Browse>> = OnceLock::new();
pub fn profile() -> PathBuf {
    env::var_os("EZ_RUST_PROFILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default())
                .join("EZ Prompt Browser Rust Release")
        })
}
pub fn assets() -> PathBuf {
    let installed = env::current_exe()
        .unwrap_or_default()
        .with_file_name("assets");
    if !installed.exists() {
        if let Some(target) = installed
            .parent()
            .and_then(Path::parent)
            .filter(|p| p.ends_with("target"))
        {
            if let Some(project) = target.parent() {
                return project.join("assets");
            }
        }
    }
    installed
}
// A process may outlive changes made in another window. Read the current
// atomic file and merge just the requested key under a cross-process lock.
fn default_preferences() -> Value {
    json!({"rendererMode":"auto","outputColor":"auto","resident":false,"language":"en","fileConflict":"rename","deleteMode":"trash","confirmFileDelete":true,"confirmFolderDelete":true,"zip":true,"rar":true})
}
fn read_preferences() -> std::io::Result<Value> {
    let mut prefs = default_preferences();
    match fs::read(profile().join("desktop-options.json")) {
        Ok(bytes) => {
            let saved: serde_json::Map<String, Value> = serde_json::from_slice(&bytes)?;
            prefs.as_object_mut().unwrap().extend(saved);
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(e),
    }
    Ok(prefs)
}
pub fn preferences() -> Value {
    read_preferences().unwrap_or_else(|_| default_preferences())
}
fn profile_lock(name: &str) -> std::io::Result<fs::File> {
    let dir = profile();
    fs::create_dir_all(&dir)?;
    fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join(name))
}
pub fn set_preference(key: &str, value: Value) -> Result<(), String> {
    let lock = profile_lock("desktop-options.lock").map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut next = read_preferences().map_err(|e| e.to_string())?;
    next[key] = value;
    let dir = profile();
    let tmp = dir.join("desktop-options.tmp");
    fs::write(&tmp, serde_json::to_vec(&next).unwrap())
        .and_then(|_| fs::rename(tmp, dir.join("desktop-options.json")))
        .map_err(|e| e.to_string())
}
fn handle_pref(a: &[Value]) -> Reply {
    let k = a.first().and_then(Value::as_str).ok_or("Missing key")?;
    let v = a.get(1).ok_or("Missing value")?;
    let valid = match k {
        "loginStart"
        | "resident"
        | "trayStart"
        | "alwaysOnTop"
        | "confirmFileDelete"
        | "confirmFolderDelete"
        | "zip"
        | "rar" => v.is_boolean(),
        "language" => matches!(v.as_str(), Some("en" | "ja")),
        "rendererMode" => matches!(v.as_str(), Some("cpu" | "auto")),
        "outputColor" => matches!(v.as_str(), Some("srgb" | "auto")),
        "fileConflict" => matches!(v.as_str(), Some("rename" | "ask" | "overwrite" | "skip")),
        "deleteMode" => matches!(v.as_str(), Some("trash" | "permanent")),
        _ => false,
    };
    if !valid {
        return Err("Invalid setting".into());
    }
    if k == "loginStart" {
        ops::login_start(v.as_bool().unwrap())?;
    }
    set_preference(k, v.clone())?;
    Ok(Value::Null)
}
fn state() -> &'static Mutex<browse::Browse> {
    BROWSE.get_or_init(Default::default)
}
// Resolve sidebar commands against their own listing; the displayed folder may be unrelated.
fn shell_item(owner: isize, a: &[Value]) -> Reply {
    let path = Path::new(a.first().and_then(Value::as_str).ok_or("Missing item")?);
    let action = a.get(1).and_then(Value::as_str).ok_or("Missing action")?;
    if !path.is_absolute() || !path.exists() {
        return Err("Item is no longer available".into());
    }
    let inside = matches!(action, "paste" | "newFolder");
    if inside && !path.is_dir() {
        return Err("Select a destination folder".into());
    }
    let parent = if inside {
        path
    } else {
        path.parent()
            .ok_or("Select a file or folder, not a drive")?
    };
    let mut b = browse::Browse::default();
    let list = browse::call("open", &[json!(parent)], &mut b).ok_or("Cannot list folder")??;
    let id = &list["id"];
    let selection = if inside {
        json!([])
    } else if b.entry(id.as_str().unwrap_or_default(), path) {
        json!([path])
    } else {
        let i = list["files"]
            .as_array()
            .and_then(|files| {
                files
                    .iter()
                    .position(|v| v.as_str().is_some_and(|s| parent.join(s) == path))
            })
            .ok_or("Selection changed")?;
        json!([i])
    };
    let extra = a.get(2).cloned().unwrap_or(Value::Null);
    let (method, args) = match action {
        "copyFiles" | "cut" => ("cutFiles", json!([id, selection, action == "copyFiles"])),
        "delete" | "permanent" => (
            "removeImages",
            json!([id, selection, action == "permanent"]),
        ),
        "paste" | "copy" | "move" => ("transferFiles", json!([id, selection, action])),
        "newFolder" => ("newFolder", json!([id, extra])),
        "zip" => (
            "zipSelection",
            json!([id, selection, null, extra["level"], extra["method"]]),
        ),
        "explore" if path.is_dir() => ("exploreDir", json!([path])),
        "explore" if selection[0].is_string() => ("entryAction", json!([id, path, "explore"])),
        "explore" => ("reveal", json!([id, selection[0]])),
        "rename" if selection[0].is_string() => ("entryAction", json!([id, path, "rename", extra])),
        "rename" => {
            let plan = ops::call(
                owner,
                "previewRename",
                &[
                    id.clone(),
                    selection,
                    json!({"mode":"single","filename":extra,"start":1}),
                ],
                &b,
            )
            .ok_or("Cannot rename")??;
            if let Some(error) = plan["rows"][0]["error"].as_str().filter(|s| !s.is_empty()) {
                return Err(error.into());
            }
            ("applyRename", json!([plan["token"]]))
        }
        _ => return Err("Unknown item action".into()),
    };
    ops::call(owner, method, args.as_array().unwrap(), &b).ok_or("Invalid item command")?
}
pub fn dispatch(owner: isize, name: &str, a: &[Value]) -> Reply {
    if name == "shellItem" {
        return shell_item(owner, a);
    }
    if let Some(r) = models::call(name, a) {
        return r;
    }
    match name {
        "systemOptions" => {
            let mut prefs = preferences();
            prefs["appVersion"] = json!(env!("CARGO_PKG_VERSION"));
            return Ok(prefs);
        }
        "setSystemOption" => return handle_pref(a),
        "color" => {
            let p = selected_path(a)?;
            return media::color(&p);
        }
        _ => (),
    }
    let mut b = state().lock().map_err(|_| "Folder unavailable")?;
    if name == "viewerSettings" {
        quick::configure(a.get(1), a.first())?;
    }
    if let Some(r) = quick::call(name, a, &b) {
        return r;
    }
    if let Some(r) = browse::call(name, a, &mut b) {
        return r;
    }
    if let Some(r) = catalog::call(name, a, &b) {
        return r;
    }
    if let Some(r) = ops::call(owner, name, a, &b) {
        return r;
    }
    Err(format!("Unsupported operation: {name}"))
}
fn selected_path(a: &[Value]) -> Result<PathBuf, String> {
    state()
        .lock()
        .unwrap()
        .file(
            a.first().and_then(Value::as_str).unwrap_or(""),
            a.get(1).and_then(Value::as_u64).ok_or("Invalid index")? as usize,
        )
        .ok_or("Selection changed".into())
}
pub fn resource(input: &str) -> (u16, String, Vec<u8>) {
    let (path, query) = input.split_once('?').unwrap_or((input, ""));
    let key = path.trim_start_matches('/');
    let result = (|| -> Result<(String, Vec<u8>), String> {
        if let Some(extension) = key.strip_prefix("file-icon/") {
            return file_icon::png(extension).map(|bytes| ("image/png".into(), bytes));
        }
        if let Some(rest) = key.strip_prefix("image/") {
            let (id, i) = rest.split_once('/').ok_or("Missing index")?;
            let f = state()
                .lock()
                .unwrap()
                .file(id, i.parse().map_err(|_| "Invalid index")?)
                .ok_or("Stale listing")?;
            if query == "metadata" {
                return fs::read(f).map(|b| ("application/octet-stream".into(),b)).map_err(|e| e.to_string());
            }
            return media::image(&f, query == "camera");
        }
        if let Some(tok) = key.strip_prefix("cover/") {
            let f = state().lock().unwrap().cover(tok).ok_or("Stale cover")?;
            return media::image(&f, false);
        }
        if key == "view-background" {
            let prefs = preferences();
            let file = prefs["viewBackgroundPath"]
                .as_str()
                .map(Path::new)
                .filter(|p| p.is_absolute() && media::mime(p).starts_with("image/"))
                .ok_or("No background image selected")?;
            return media::image(file, false);
        }
        if !(key.split('/').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
                && part != "."
                && part != ".."
        }) && matches!(
            Path::new(key).extension().and_then(|v| v.to_str()),
            Some("js" | "html" | "css" | "png" | "ico" | "gif")
        )) {
            return Err("Unknown asset".into());
        }
        let f = assets().join(key);
        Ok((
            media::mime(&f).into(),
            fs::read(f).map_err(|e| e.to_string())?,
        ))
    })();
    match result {
        Ok((t, b)) => (200, t, b),
        Err(e) => (404, "text/plain; charset=utf-8".into(), e.into_bytes()),
    }
}
fn main() {
    state().lock().unwrap().startup_file = env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.is_absolute() && p.exists());
    if let Err(e) = host::run() {
        let dir = profile();
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(dir.join("startup-error.txt"), &e);
        eprintln!("{e}");
    }
}
