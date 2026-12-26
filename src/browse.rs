use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::ffi::{c_void, OsString};
use std::fs::{self, Metadata};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::Arc;

const FORMATS: &[&str] = &["png", "jpeg", "webp", "gif", "bmp", "avif", "psd", "psp", "tiff", "tga", "ico", "heic", "jxl", "jp2"];
const RAW: &[&str] = &[
    "dng", "cr2", "nef", "nrw", "arw", "sr2", "pef", "orf", "rw2", "rwl", "srw", "3fr", "erf",
    "kdc", "dcr", "mos", "iiq", "raf",
];

#[derive(Default)]
struct Listing {
    archive: Option<Arc<Archive>>,
    watch: Option<FolderWatch>,
    id: String,
    path: PathBuf,
    images: Vec<String>,
    rows: Vec<Value>,
    folders: Vec<Value>,
    other: Vec<Value>,
}

#[derive(Clone)]
pub(crate) struct ComparisonImage {
    pub path: PathBuf,
    pub name: String,
    pub bytes: Option<u64>,
    // Keep extracted files alive after Manage opens a different listing.
    _archive: Option<Arc<Archive>>,
}

impl Listing {
    fn response(&self, focus: &str) -> Value {
        let root = &self.path;
        let ancestors: Vec<_> = root.ancestors().collect::<Vec<_>>().into_iter().rev().collect();
        json!({"id":self.id,"dir":root,"parent":root.parent().unwrap_or(root),"ancestors":ancestors,"files":self.images,"rows":self.rows,"dirs":self.folders,"other":self.other,"focus":focus,"archive":self.archive.is_some()})
    }
}

struct FolderWatch(isize);

impl FolderWatch {
    fn new(path: &Path, recursive: bool) -> Option<Self> {
        const FILE_NAME: u32 = 1;
        const DIR_NAME: u32 = 2;
        const SIZE: u32 = 8;
        const LAST_WRITE: u32 = 16;
        let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let handle = unsafe {
            FindFirstChangeNotificationW(path.as_ptr(), recursive.into(), FILE_NAME | DIR_NAME | SIZE | LAST_WRITE)
        };
        (handle != -1).then(|| FolderWatch(handle))
    }

    fn changed(&self) -> bool {
        // WAIT_OBJECT_0 means Windows signaled the directory change handle.
        unsafe { WaitForSingleObject(self.0, 0) == 0 }
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        unsafe { FindCloseChangeNotification(self.0) };
    }
}

pub struct Browse {
    pub startup_file: Option<PathBuf>,
    formats: HashSet<String>,
    active: Option<Listing>,
    rebuild: Option<Listing>,
    collection: Option<Listing>,
    covers: HashMap<String, PathBuf>,
    next_id: u64,
}

impl Default for Browse {
    fn default() -> Self {
        Self {
            startup_file: None,
            formats: FORMATS.iter().map(|v| v.to_string()).collect(),
            active: None,
            rebuild: None,
            collection: None,
            covers: HashMap::new(),
            next_id: 0,
        }
    }
}

impl Browse {
    pub fn file(&self, id: &str, index: usize) -> Option<PathBuf> {
        let listing = self.listing(id)?;
        let name = listing.images.get(index)?;
        if let Some(archive) = &listing.archive {
            return archive
                .file(
                    &listing.path,
                    index,
                    name,
                    listing.rows[index]["bytes"].as_u64()?,
                )
                .ok();
        }
        Some(listing.path.join(name))
    }
    pub fn comparison_image(&self, id: &str, index: usize) -> Option<ComparisonImage> {
        let listing = self.listing(id)?;
        let path = self.file(id, index)?;
        let name = if listing.archive.is_some() {
            listing.images.get(index)?.clone()
        } else {
            path.file_name()?.to_string_lossy().into_owned()
        };
        Some(ComparisonImage {
            path,
            name,
            bytes: listing.rows.get(index)?.get("bytes")?.as_u64(),
            _archive: listing.archive.clone(),
        })
    }

    fn listing(&self, id: &str) -> Option<&Listing> {
        self.active
            .iter()
            .chain(self.rebuild.iter())
            .chain(self.collection.iter())
            .find(|l| l.id == id)
    }
    pub fn cover(&self, key: &str) -> Option<PathBuf> {
        self.covers.get(key).cloned()
    }
    pub fn dir(&self) -> Option<&Path> {
        self.active.as_ref().map(|l| l.path.as_path())
    }
    pub fn directory(&self, id: &str) -> Option<&Path> {
        self.active.iter().chain(self.collection.iter())
            .find(|l| l.id == id && l.archive.is_none())
            .map(|l| l.path.as_path())
    }
    pub fn archive_path(&self, id: &str) -> Option<&Path> {
        self.active
            .as_ref()
            .filter(|l| l.id == id && l.archive.is_some())
            .map(|l| l.path.as_path())
    }
    pub fn entry(&self, id: &str, path: &Path) -> bool {
        self.active
            .as_ref()
            .filter(|l| l.id == id && l.archive.is_none())
            .is_some_and(|l| {
                l.folders
                    .iter()
                    .chain(&l.other)
                    .any(|v| v["path"].as_str().is_some_and(|p| Path::new(p) == path))
            })
    }
    fn id(&mut self) -> String {
        self.next_id += 1;
        format!("{:x}", self.next_id)
    }
    pub fn rebuild_row(&self, id: &str, index: usize) -> Option<(&Path, &Value)> {
        let l = self.rebuild.as_ref().filter(|l| l.id == id)?;
        Some((&l.path, l.rows.get(index)?))
    }
    pub fn accepts(&self, path: &Path) -> bool {
        let e = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        self.formats.contains(format_group(&e))
    }
    fn scan(&mut self, root: &Path, recursive: bool, watch: Option<FolderWatch>) -> Result<Listing, String> {
        let mut listing = Listing {
            id: self.id(),
            path: root.into(),
            watch,
            ..Default::default()
        };
        let mut pending = vec![root.to_owned()];
        while let Some(dir) = pending.pop() {
            let entries = match fs::read_dir(&dir) {
                Ok(v) => v,
                Err(e) if dir == root => return Err(e.to_string()),
                Err(_) => continue,
            };
            for entry in entries {
                let entry = match entry {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let path = entry.path();
                let meta = match entry.metadata() {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if meta.is_dir() {
                    if dir == root {
                        listing.folders.push(item(&path));
                    }
                    if recursive && meta.file_attributes() & 0x400 == 0 {
                        pending.push(path);
                    }
                } else if meta.is_file() && self.accepts(&path) {
                    let name = path
                        .strip_prefix(root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .into_owned();
                    listing.rows.push(json!({"name":name,"bytes":meta.file_size(),"created":timestamp(meta.creation_time()),"modified":timestamp(meta.last_write_time())}));
                    listing.images.push(name);
                } else if dir == root && meta.is_file() {
                    let mut file = item(&path);
                    file["bytes"] = json!(meta.file_size());
                    file["modified"] = json!(timestamp(meta.last_write_time()));
                    listing.other.push(file);
                }
            }
        }
        Ok(listing)
    }
}

fn item(p: &Path) -> Value {
    json!({"name":p.file_name().unwrap_or_default().to_string_lossy(),"path":p})
}
pub fn timestamp(filetime: u64) -> f64 {
    let t = i128::from(filetime) - 116444736000000000;
    t.div_euclid(10_000_000) as f64 * 1000.0 + (t.rem_euclid(10_000_000) * 100) as f64 / 1_000_000.0
}
fn key(p: &Path, m: &Metadata) -> String {
    let time = timestamp(m.last_write_time());
    let ts = if time.fract() == 0.0 {
        json!(time as i64)
    } else {
        json!(time)
    };
    json!([p.to_string_lossy().to_lowercase(), m.file_size(), ts]).to_string()
}
fn absolute(value: Option<&Value>) -> Result<PathBuf, String> {
    let raw = value
        .and_then(Value::as_str)
        .ok_or("An absolute path is required")?;
    let p = Path::new(raw);
    if !p.is_absolute() || raw.contains('\0') {
        return Err("An absolute path is required".into());
    }
    // Normalize separators and dot components without resolving symlinks or adding a verbatim prefix.
    let mut result = PathBuf::new();
    for part in p.components() {
        match part {
            std::path::Component::ParentDir => {
                result.pop();
            }
            std::path::Component::CurDir => {}
            part => result.push(part.as_os_str()),
        }
    }
    Ok(result)
}
#[link(name = "kernel32")]
extern "system" {
    fn GetLogicalDrives() -> u32;
    fn FindFirstChangeNotificationW(path: *const u16, subtree: i32, filter: u32) -> isize;
    fn WaitForSingleObject(handle: isize, milliseconds: u32) -> u32;
    fn FindCloseChangeNotification(handle: isize) -> i32;
}

#[repr(C)]
struct Guid(u32, u16, u16, [u8; 8]);
#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        class: *const Guid,
        outer: *mut c_void,
        context: u32,
        iid: *const Guid,
        object: *mut *mut c_void,
    ) -> i32;
    fn CoTaskMemFree(p: *mut c_void);
}
#[link(name = "shell32")]
extern "system" {
    fn SHGetKnownFolderPath(id: *const Guid, flags: u32, token: usize, path: *mut *mut u16) -> i32;
}
const PICTURES: Guid = Guid(
    0x33e28130,
    0x4e1e,
    0x4676,
    [0x83, 0x5a, 0x98, 0x39, 0x5c, 0x3b, 0xc3, 0xbb],
);
fn pictures() -> PathBuf {
    unsafe {
        let mut buf = null_mut();
        if SHGetKnownFolderPath(&PICTURES, 0x4000, 0, &mut buf) >= 0 && !buf.is_null() {
            let mut n = 0;
            while *buf.add(n) != 0 {
                n += 1;
            }
            let p = PathBuf::from(OsString::from_wide(std::slice::from_raw_parts(buf, n)));
            CoTaskMemFree(buf.cast());
            return p;
        }
    }
    PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default()).join("Pictures")
}
struct Com(*mut c_void);
impl Com {
    unsafe fn method(&self, index: usize) -> *const c_void {
        *(*(self.0 as *const *const *const c_void)).add(index)
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        unsafe {
            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(self.method(2));
            release(self.0);
        }
    }
}
fn shortcut(p: &Path) -> Option<PathBuf> {
    const SHELL_LINK: Guid = Guid(0x00021401, 0, 0, [0xc0, 0, 0, 0, 0, 0, 0, 0x46]);
    const LINK_W: Guid = Guid(0x000214f9, 0, 0, [0xc0, 0, 0, 0, 0, 0, 0, 0x46]);
    const PERSIST_FILE: Guid = Guid(0x0000010b, 0, 0, [0xc0, 0, 0, 0, 0, 0, 0, 0x46]);
    let file: Vec<_> = p.as_os_str().encode_wide().chain([0]).collect();
    unsafe {
        let mut ptr = null_mut();
        if CoCreateInstance(&SHELL_LINK, null_mut(), 1, &LINK_W, &mut ptr) < 0 {
            return None;
        }
        let link = Com(ptr);
        let query: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32 =
            std::mem::transmute(link.method(0));
        if query(link.0, &PERSIST_FILE, &mut ptr) < 0 {
            return None;
        }
        let persist = Com(ptr);
        let load: unsafe extern "system" fn(*mut c_void, *const u16, u32) -> i32 =
            std::mem::transmute(persist.method(5));
        if load(persist.0, file.as_ptr(), 0) < 0 {
            return None;
        }
        let get_path: unsafe extern "system" fn(
            *mut c_void,
            *mut u16,
            i32,
            *mut c_void,
            u32,
        ) -> i32 = std::mem::transmute(link.method(3));
        let mut dest = vec![0; 32768];
        if get_path(link.0, dest.as_mut_ptr(), dest.len() as i32, null_mut(), 0) < 0 {
            return None;
        }
        let len = dest.iter().position(|&c| c == 0)?;
        (len > 0).then(|| PathBuf::from(OsString::from_wide(&dest[..len])))
    }
}
fn favorites() -> Vec<Value> {
    let Some(appdata) = std::env::var_os("APPDATA") else {
        return vec![];
    };
    let root = PathBuf::from(appdata).join(r"ACD Systems\ACDSee\Favorites");
    let initialized = unsafe { CoInitializeEx(null_mut(), 2) };
    let mut items = vec![];
    let mut queue = vec![(root, String::new())];
    while let Some((dir, prefix)) = queue.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if meta.is_dir() && meta.file_attributes() & 0x400 == 0 {
                queue.push((p, format!("{prefix}{name} / ")));
            } else if p.extension().is_some_and(|s| s.eq_ignore_ascii_case("lnk")) {
                if let Some(target) = shortcut(&p) {
                    items.push(json!({"name":format!("{prefix}{}",p.file_stem().unwrap_or_default().to_string_lossy()),"path":target}));
                }
            }
        }
    }
    if initialized >= 0 {
        unsafe { CoUninitialize() };
    }
    items
}

pub fn call(name: &str, args: &[Value], state: &mut Browse) -> Option<Result<Value, String>> {
    if !matches!(
        name,
        "startup"
            | "launchFile"
            | "collection"
            | "open"
            | "refreshChanged"
            | "children"
            | "treeRoots"
            | "stat"
            | "isDir"
            | "folderCovers"
            | "viewerSettings"
            | "obsolete"
            | "startRebuild"
            | "endRebuild"
    ) {
        return None;
    }
    Some((|| {
        let id = args.first().and_then(Value::as_str).unwrap_or_default();
        match name {
            "startup" => Ok(json!({"home":pictures(),"favorites":favorites()})),
            "launchFile" => Ok(json!(state.startup_file.take())),
            "collection" => {
                // Keep cross-folder operations separate from the active Manage listing.
                let mut group = Listing { id: state.id(), ..Default::default() };
                let mut missing = Vec::new();
                for value in args.first().and_then(Value::as_array).ok_or("Select images")? {
                    let p = absolute(Some(value))?;
                    let Ok(m) = fs::symlink_metadata(&p) else { missing.push(p); continue };
                    if !m.is_file() || !state.accepts(&p) || m.file_attributes() & 0x400 != 0 {
                        missing.push(p);
                        continue;
                    }
                    if group.images.is_empty() {
                        group.path = p.parent().ok_or("Missing parent")?.to_owned();
                    }
                    group.rows.push(json!({"index":group.images.len(),"path":p,"name":p.file_name().unwrap().to_string_lossy(),
                        "bytes":m.file_size(),"created":timestamp(m.creation_time()),"modified":timestamp(m.last_write_time())}));
                    group.images.push(p.to_string_lossy().into_owned());
                }
                let out = json!({"id":group.id,"rows":group.rows,"missing":missing});
                state.collection = Some(group);
                Ok(out)
            }
            "open" => {
                let path = absolute(args.first())?;
                let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
                let is_archive = meta.is_file()
                    && path.extension().is_some_and(|e| {
                        e.eq_ignore_ascii_case("zip") || e.eq_ignore_ascii_case("rar")
                    });
                if is_archive {
                    let ext = path
                        .extension()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_ascii_lowercase();
                    if crate::preferences()[&ext].as_bool() == Some(false) {
                        return Err("Archive format disabled".into());
                    }
                }
                let (root, focus) = if meta.is_dir() || is_archive {
                    (path.as_path(), String::new())
                } else if state.accepts(&path) {
                    (
                        path.parent().ok_or("Missing parent")?,
                        path.file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                    )
                } else {
                    return Err("Select a supported image or folder".into());
                };
                let l = if is_archive {
                    list_archive(state, root, &meta)?
                } else {
                    let recursive = args.get(1).and_then(Value::as_bool).unwrap_or(false);
                    state.scan(root, recursive, FolderWatch::new(root, recursive))?
                };
                let output = l.response(&focus);
                state.active = Some(l);
                state.covers.clear();
                Ok(output)
            }
            "refreshChanged" => {
                let Some(active) = state.active.as_ref().filter(|l| l.id == id) else {
                    return Ok(Value::Null);
                };
                if !active.watch.as_ref().is_some_and(FolderWatch::changed) {
                    return Ok(Value::Null);
                }
                let root = active.path.clone();
                let recursive = args.get(1).and_then(Value::as_bool).unwrap_or(false);
                // Arm the replacement watch before enumerating, so changes during the scan are retained.
                let result = state.scan(&root, recursive, FolderWatch::new(&root, recursive));
                let active = state.active.as_mut().unwrap();
                let mut next = match result {
                    Ok(next) => next,
                    Err(e) => {
                        active.watch = None;
                        return Err(e);
                    }
                };
                if active.rows == next.rows && active.folders == next.folders && active.other == next.other {
                    active.watch = next.watch.take();
                    return Ok(Value::Null);
                }
                let output = next.response("");
                state.active = Some(next);
                state.covers.clear();
                Ok(output)
            }
            "children" => {
                let root = absolute(args.first())?;
                let mut result = vec![];
                for e in fs::read_dir(root).map_err(|e| e.to_string())?.flatten() {
                    if e.file_type().is_ok_and(|t| t.is_dir()) {
                        result.push(item(&e.path()));
                    }
                }
                Ok(json!(result))
            }
            "treeRoots" => {
                let drives = unsafe { GetLogicalDrives() };
                let mut roots = vec![];
                for n in 0..26 {
                    if drives & (1 << n) != 0 {
                        let p = format!("{}:\\", (b'A' + n) as char);
                        if Path::new(&p).is_dir() {
                            roots.push(json!({"name":p,"path":p}));
                        }
                    }
                }
                Ok(json!(roots))
            }
            "stat" => {
                let index = args
                    .get(1)
                    .and_then(Value::as_u64)
                    .ok_or("Missing image index")? as usize;
                let file = state.file(id, index).ok_or("The selected image changed")?;
                let m = fs::metadata(&file).map_err(|e| e.to_string())?;
                Ok(
                    json!({"key":key(&file,&m),"bytes":m.file_size(),"created":timestamp(m.creation_time()),"modified":timestamp(m.last_write_time())}),
                )
            }
            "isDir" => Ok(json!(absolute(args.first())?.is_dir())),
            "folderCovers" => {
                let dir = absolute(args.get(1))?;
                let mut result = vec![];
                if state.active.as_ref().is_some_and(|l| {
                    l.id == id
                        && l.folders
                            .iter()
                            .any(|e| e["path"].as_str().is_some_and(|s| Path::new(s) == dir))
                }) {
                    for e in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
                        let path = e.path();
                        if !state.accepts(&path) {
                            continue;
                        }
                        let Ok(m) = e.metadata() else {
                            continue;
                        };
                        if !m.is_file() {
                            continue;
                        }
                        let token = state.id();
                        result.push(json!({"url":format!("/cover/{token}"),"key":key(&path,&m)}));
                        state.covers.insert(token, path);
                        if result.len() == 4 {
                            break;
                        }
                    }
                }
                Ok(json!(result))
            }
            "viewerSettings" => {
                let values = args
                    .first()
                    .and_then(Value::as_array)
                    .ok_or("Missing formats")?;
                state.formats = values
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|s| FORMATS.contains(s) || *s == "raw")
                    .map(str::to_string)
                    .collect();
                Ok(Value::Null)
            }
            "startRebuild" => {
                let current = state.directory(id).ok_or("Folder changed")?;
                let dir = if args
                    .get(1)
                    .and_then(Value::as_str)
                    .is_some_and(|s| !s.is_empty())
                {
                    absolute(args.get(1))?
                } else {
                    current.to_owned()
                };
                let l = state.scan(&dir, args.get(2) == Some(&Value::Bool(true)), None)?;
                let out = json!({"id":l.id,"dir":l.path,"rows":l.rows});
                state.rebuild = Some(l);
                Ok(out)
            }
            "endRebuild" => {
                if state.rebuild.as_ref().is_some_and(|l| l.id == id) {
                    state.rebuild = None;
                }
                Ok(Value::Null)
            }
            "obsolete" => {
                let keys = args
                    .first()
                    .and_then(Value::as_array)
                    .ok_or("Missing cache keys")?;
                let mut stale = vec![];
                for key in keys {
                    let Some(raw) = key.as_str() else { continue };
                    let Ok(v) = serde_json::from_str::<Value>(raw) else {
                        continue;
                    };
                    let Some(file) = v[0].as_str() else { continue };
                    let path = Path::new(file);
                    match fs::metadata(path) {
                        Ok(m) => {
                            if Some(m.file_size()) != v[1].as_u64()
                                || Some(timestamp(m.last_write_time())) != v[2].as_f64()
                            {
                                stale.push(raw);
                            }
                        }
                        Err(e)
                            if e.kind() == std::io::ErrorKind::NotFound
                                && path.parent().is_some_and(|p| fs::read_dir(p).is_ok()) =>
                        {
                            stale.push(raw)
                        }
                        Err(_) => {}
                    }
                }
                Ok(json!(stale))
            }
            _ => unreachable!(),
        }
    })())
}

struct Archive {
    temp: PathBuf,
    lock: std::sync::Mutex<()>,
}
impl Drop for Archive {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.temp);
    }
}
fn seven() -> PathBuf {
    PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_else(|| "C:\\Program Files".into()))
        .join(r"7-Zip\7z.exe")
}
fn seven_output(args: &[&std::ffi::OsStr], limit: u64, seconds: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let mut child = Command::new(seven())
        .args(args)
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("7-Zip: {e}"))?;
    let pipe = child.stdout.take().ok_or("7-Zip stdout")?;
    let reader = std::thread::spawn(move || {
        let mut buf = vec![];
        pipe.take(limit + 1).read_to_end(&mut buf).map(|_| buf)
    });
    let start = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if start.elapsed() > Duration::from_secs(seconds) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("7-Zip timed out".into());
        }
        std::thread::sleep(Duration::from_millis(8));
    };
    let bytes = reader
        .join()
        .map_err(|_| "7-Zip read failed")?
        .map_err(|e| e.to_string())?;
    if !status.success() || bytes.len() as u64 > limit {
        return Err("7-Zip could not read this archive".into());
    }
    Ok(bytes)
}
fn list_archive(browse: &mut Browse, file: &Path, metadata: &Metadata) -> Result<Listing, String> {
    let bytes = seven_output(
        &[
            "l".as_ref(),
            "-slt".as_ref(),
            "-ba".as_ref(),
            "-sccUTF-8".as_ref(),
            "-p".as_ref(),
            "--".as_ref(),
            file.as_os_str(),
        ],
        32 * 1024 * 1024,
        30,
    )?;
    let text = String::from_utf8(bytes)
        .map_err(|e| e.to_string())?
        .replace("\r\n", "\n");
    let id = browse.id();
    let tmp = std::env::temp_dir().join(format!(
        "ez-rust-archive-{}-{}-{id}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    fs::create_dir(&tmp).map_err(|e| e.to_string())?;
    let mut l = Listing {
        id,
        path: file.into(),
        archive: Some(Arc::new(Archive {
            temp: tmp,
            lock: Default::default(),
        })),
        ..Default::default()
    };
    let mut seen = HashSet::new();
    let modified = timestamp(metadata.last_write_time());
    for block in text.split("\n\n") {
        let rec: HashMap<_, _> = block.lines().filter_map(|s| s.split_once(" = ")).collect();
        let Some(name) = rec.get("Path").map(|s| s.replace('/', "\\")) else {
            continue;
        };
        if rec.get("Folder") == Some(&"+")
            || !browse.accepts(Path::new(&name))
            || name.split('\\').any(|p| {
                p.is_empty()
                    || p == "."
                    || p == ".."
                    || p.chars().any(|c| c < ' ' || "<>:\"|?*".contains(c))
            })
            || !seen.insert(name.to_lowercase())
        {
            continue;
        }
        let Some(size) = rec.get("Size").and_then(|s| s.parse::<u64>().ok()) else {
            continue;
        };
        let created = rec
            .get("Modified")
            .and_then(|s| archive_date(s))
            .unwrap_or(modified);
        l.rows
            .push(json!({"name":name,"bytes":size,"created":created,"modified":modified}));
        l.images.push(name);
    }
    Ok(l)
}
#[link(name = "kernel32")]
extern "system" {
    fn TzSpecificLocalTimeToSystemTime(
        tz: *const c_void,
        local: *const [u16; 8],
        utc: *mut [u16; 8],
    ) -> i32;
    fn SystemTimeToFileTime(utc: *const [u16; 8], ft: *mut [u32; 2]) -> i32;
}
fn archive_date(s: &str) -> Option<f64> {
    let parts: Vec<_> = s.split(['-', ' ', ':', '.']).collect();
    let parse = |n: usize| parts.get(n)?.parse::<u16>().ok();
    let ms = parts
        .get(6)
        .and_then(|s| s.get(..3))
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let local = [
        parse(0)?,
        parse(1)?,
        0,
        parse(2)?,
        parse(3)?,
        parse(4)?,
        parse(5)?,
        ms,
    ];
    let mut utc = [0; 8];
    let mut ft = [0u32; 2];
    if unsafe { TzSpecificLocalTimeToSystemTime(null(), &local, &mut utc) } == 0
        || unsafe { SystemTimeToFileTime(&utc, &mut ft) } == 0
    {
        return None;
    }
    Some(timestamp((ft[1] as u64) << 32 | ft[0] as u64))
}
impl Archive {
    fn file(
        &self,
        archive: &Path,
        index: usize,
        name: &str,
        bytes: u64,
    ) -> Result<PathBuf, String> {
        use std::io::Write;
        if bytes > 256 * 1024 * 1024 {
            return Err("Archive preview exceeds 256 MiB".into());
        }
        let _guard = self.lock.lock().map_err(|_| "Archive read failed")?;
        let ext = Path::new(name).extension().ok_or("Missing file type")?;
        let mut dest = self.temp.join(index.to_string());
        dest.set_extension(ext);
        if dest.exists() {
            return Ok(dest);
        }
        let data = seven_output(
            &[
                "x".as_ref(),
                "-so".as_ref(),
                "-spd".as_ref(),
                "-p".as_ref(),
                "--".as_ref(),
                archive.as_os_str(),
                name.as_ref(),
            ],
            bytes,
            60,
        )?;
        if data.len() as u64 != bytes {
            return Err("Archive entry size mismatch".into());
        }
        let mut f = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&dest)
            .map_err(|e| e.to_string())?;
        if let Err(e) = f.write_all(&data) {
            drop(f);
            let _ = fs::remove_file(&dest);
            return Err(e.to_string());
        }
        Ok(dest)
    }
}

#[cfg(test)]
mod comparison_tests {
    use super::*;

    #[test]
    fn archive_comparison_preserves_names_and_holds_files_for_pending_reads() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp = std::env::temp_dir().join(format!(
            "ez-compare-test-{}-{nonce}", std::process::id()
        ));
        fs::create_dir(&temp).unwrap();
        let archive = Arc::new(Archive {
            temp: temp.clone(),
            lock: Default::default(),
        });
        fs::write(temp.join("0.png"), b"first").unwrap();
        fs::write(temp.join("1.png"), b"second").unwrap();
        let mut browse = Browse {
            active: Some(Listing {
                archive: Some(archive),
                id: "archive".into(),
                path: temp.join("example.zip"),
                images: vec![r"folder\original.png".into(), "another.png".into()],
                rows: vec![json!({"bytes":5}), json!({"bytes":6})],
                ..Default::default()
            }),
            ..Default::default()
        };
        let first = browse.comparison_image("archive", 0).unwrap();
        let second = browse.comparison_image("archive", 1).unwrap();
        assert_eq!(first.name, r"folder\original.png");
        assert_eq!(second.name, "another.png");
        assert_eq!(first.bytes, Some(5));
        assert!(browse.comparison_image("archive", 2).is_none());
        let queued_read = second.clone();
        browse.active = None;
        assert!(browse.comparison_image("archive", 0).is_none());
        assert_eq!(fs::read(&first.path).unwrap(), b"first");
        drop((first, second));
        assert_eq!(fs::read(&queued_read.path).unwrap(), b"second");
        drop(queued_read);
        assert!(!temp.exists());
    }
}

pub fn format_group(s: &str) -> &str {
    match s {
        "jpg" | "jpe" | "jfif" => "jpeg",
        "tif" => "tiff",
        "apng" => "png",
        "heif" => "heic",
        "j2k" | "jpf" => "jp2",
        "pspimage" => "psp",
        s if RAW.contains(&s) => "raw",
        s => s,
    }
}
