use base64::Engine;
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex, OnceLock};
use std::thread;
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event_loop::EventLoopWindowTarget;
use tao::platform::windows::WindowBuilderExtWindows;
use tao::window::{Window, WindowBuilder};
use wry::{NewWindowResponse, WebView, WebViewBuilder, WebViewBuilderExtWindows};

type Emitter = Box<dyn Fn(Option<PathBuf>) + Send + Sync>;
static NOTIFY: OnceLock<Emitter> = OnceLock::new();
#[derive(Default)]
struct Helper {
    child: Option<Child>,
    flags: String,
    formats: HashSet<String>,
    generation: u64,
}
static SHELL: OnceLock<Mutex<Helper>> = OnceLock::new();
fn shell() -> &'static Mutex<Helper> {
    SHELL.get_or_init(Default::default)
}
pub fn install(callback: Emitter) {
    let _ = NOTIFY.set(callback);
}
fn emit(path: Option<PathBuf>) {
    if let Some(f) = NOTIFY.get() {
        f(path);
    }
}
fn clear(helper: &mut Helper) {
    helper.generation += 1;
    helper.flags.clear();
    if let Some(mut child) = helper.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}
pub fn stop() {
    if let Ok(mut h) = shell().lock() {
        clear(&mut h);
    }
}
static OWNER: AtomicBool = AtomicBool::new(false);
pub fn set_owner(owner: bool) {
    OWNER.store(owner, Ordering::Release);
}
pub fn configure(prefs: Option<&Value>, formats: Option<&Value>) -> Result<(), String> {
    if !OWNER.load(Ordering::Acquire) { return Ok(()); }
    let prefs = prefs.unwrap_or(&Value::Null);
    let flags = ["space", "middle"]
        .into_iter()
        .filter(|k| prefs[*k].as_bool() == Some(true))
        .collect::<Vec<_>>()
        .join(",");
    let mut h = shell().lock().map_err(|_| "QuickLook helper unavailable")?;
    h.formats = formats
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    if h.flags == flags {
        if flags.is_empty()
            || h.child
                .as_mut()
                .is_some_and(|c| matches!(c.try_wait(), Ok(None)))
        {
            return Ok(());
        }
    }
    clear(&mut h);
    emit(None);
    if flags.is_empty() {
        return Ok(());
    }
    let mut child = Command::new(crate::assets().join("ExplorerBridge.exe"))
        .args(["peek", &flags, &std::process::id().to_string()])
        .creation_flags(0x08000000)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let lines = child.stdout.take().ok_or("Missing ExplorerBridge output")?;
    h.flags = flags;
    h.child = Some(child);
    let generation = h.generation;
    thread::spawn(move || {
        for line in BufReader::new(lines).lines().map_while(Result::ok) {
            let Ok(h) = shell().lock() else { return };
            if h.generation != generation {
                return;
            }
            if line == "hide" {
                emit(None);
            } else if let Some(encoded) = line.strip_prefix("show ") {
                if let Ok(raw) = base64::engine::general_purpose::STANDARD.decode(encoded) {
                    if let Ok(s) = String::from_utf8(raw) {
                        let path = PathBuf::from(s);
                        let ext = path
                            .extension()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_ascii_lowercase();
                        let group = crate::browse::format_group(&ext);
                        if path.is_absolute() && h.formats.contains(group) {
                            emit(Some(path));
                        } else {
                            emit(None);
                        }
                    }
                }
            }
        }
        if shell().lock().is_ok_and(|h| h.generation == generation) {
            emit(None);
        }
    });
    Ok(())
}
pub fn call(
    name: &str,
    args: &[Value],
    browse: &crate::browse::Browse,
) -> Option<Result<Value, String>> {
    match name {
        "peek" => {
            let file = args
                .first()
                .and_then(Value::as_str)
                .zip(args.get(1).and_then(Value::as_u64))
                .and_then(|(id, n)| browse.file(id, n as usize));
            Some(file.ok_or("Image selection changed".into()).map(|f| {
                emit(Some(f));
                Value::Null
            }))
        }
        "endPeek" => {
            emit(None);
            Some(Ok(Value::Null))
        }
        _ => None,
    }
}
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
}
#[repr(C)]
#[derive(Default)]
struct MonitorInfo {
    size: u32,
    monitor: [i32; 4],
    work: [i32; 4],
    flags: u32,
}
#[link(name = "user32")]
extern "system" {
    fn GetCursorPos(p: *mut Point) -> i32;
    fn MonitorFromPoint(p: Point, flags: u32) -> isize;
    fn GetMonitorInfoW(m: isize, info: *mut MonitorInfo) -> i32;
}
pub fn open<T: 'static>(
    target: &EventLoopWindowTarget<T>,
    web_builder: WebViewBuilder<'_>,
    file: &Path,
) -> Result<(WebView, Window), String> {
    let mut builder = WindowBuilder::new()
        .with_title("EZ QuickLook")
        .with_decorations(false)
        .with_skip_taskbar(true)
        .with_focused(false)
        .with_focusable(false)
        .with_always_on_top(true)
        .with_visible(false);
    let mut pos = Point::default();
    let mut monitor = MonitorInfo {
        size: std::mem::size_of::<MonitorInfo>() as u32,
        ..Default::default()
    };
    if unsafe { GetCursorPos(&mut pos) } != 0
        && unsafe { GetMonitorInfoW(MonitorFromPoint(pos, 2), &mut monitor) } != 0
    {
        let [x, y, r, b] = monitor.work;
        let s = target
            .monitor_from_point(pos.x as f64, pos.y as f64)
            .map_or(1., |m| m.scale_factor());
        let w = ((1040. * s) as i32).min(r - x);
        let h = ((760. * s) as i32).min(b - y);
        builder = builder
            .with_inner_size(PhysicalSize::new(w as u32, h as u32))
            .with_position(PhysicalPosition::new(
                x + (r - x - w) / 2,
                y + (b - y - h) / 2,
            ));
    }
    let window = builder.build(target).map_err(|e| e.to_string())?;
    let encoded: String = file
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .as_bytes()
        .iter()
        .map(|c| format!("%{c:02X}"))
        .collect();
    let url = format!("ezpeek://local/peek.html?id=current&name={encoded}");
    let source = file.to_owned();
    let web = web_builder
        .with_https_scheme(true)
        .with_focused(false)
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_navigation_handler(|url| url.starts_with("https://ezpeek.local/peek.html?"))
        .with_asynchronous_custom_protocol("ezpeek".into(), move |_, req, responder| {
            let allowed =
                req.method() == "GET" && matches!(req.uri().host(), Some("local" | "ezpeek.local"));
            let path = req.uri().path().to_owned();
            let src = source.clone();
            thread::spawn(move || {
                let (status, mime, body) = if !allowed {
                    (403, "text/plain".to_string(), vec![])
                } else if path == "/peek-image/current" {
                    match crate::media::image(&src, false) {
                        Ok((t, b)) => (200, t, b),
                        Err(_) => (404, "text/plain".into(), vec![]),
                    }
                } else if path == "/peek.html"
                    || path == "/peek.js"
                    || path == "/language.js"
                    || path == "/metadata.js"
                    || path == "/model-extract.js"
                    || path.starts_with("/ez/")
                {
                    crate::resource(&path)
                } else {
                    (404, "text/plain".into(), vec![])
                };
                let response = wry::http::Response::builder()
                    .status(status)
                    .header("Content-Type", mime)
                    .header("X-Content-Type-Options", "nosniff")
                    .body(body)
                    .unwrap();
                responder.respond(response);
            });
        })
        .with_url(url)
        .build(&window)
        .map_err(|e| e.to_string())?;
    window.set_visible(true);
    Ok((web, window))
}
