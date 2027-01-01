mod menu;
mod instance;
mod tray;
mod drop_target;
mod placement;
mod compare;
use serde_json::{json, Value};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::{
    env,
    path::PathBuf,
    sync::{mpsc, Arc, Mutex},
    thread,
};
use tao::platform::windows::WindowExtWindows;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Fullscreen, Window, WindowBuilder},
};
use windows::{
    core::{PCWSTR, PWSTR},
    Win32::{
        Foundation::HWND,
        UI::Controls::Dialogs::{
            GetSaveFileNameW, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST,
            OPENFILENAMEW,
        },
    },
};
use wry::{
    http::{Response, Uri},
    NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows,
};

const URL: &str = "https://ezapp.local/index.html";

enum Action {
    TakeOver(std::fs::File),
    Second(Option<PathBuf>),
    Launch(u64),
    Navigating,
    Quick(Option<PathBuf>),
    Compare(u64, Vec<crate::browse::ComparisonImage>),
    TrayOpen,
    TrayQuit,
    TrayReset,
    PreferencesChanged,
    Reply(u64, Result<Value, String>),
    Menu(u64, Vec<Value>, i32, i32),
    Drag(u64, Vec<PathBuf>),
    Fullscreen(u64, bool),
    Drop(Vec<PathBuf>, (i32, i32), bool, bool),
    BrowserDrop(Vec<(String, Vec<u8>)>, (i32, i32)),
}

type Job = Box<dyn FnOnce() + Send>;

// Keep disk reads and shell requests off WebView2's COM event thread.
fn workers(count: usize) -> mpsc::Sender<Job> {
    let (tx, rx) = mpsc::channel::<Job>();
    let shared = Arc::new(Mutex::new(rx));
    for _ in 0..count {
        let shared = Arc::clone(&shared);
        thread::spawn(move || loop {
            let next = shared.lock().unwrap().recv();
            match next {
                Ok(job) => job(),
                Err(_) => break,
            }
        });
    }
    tx
}

fn choose_download(owner: isize, uri: String, path: &mut PathBuf) -> bool {
    if !uri.starts_with("blob:https://ezapp.local/") {
        return false;
    }
    let suggested = path
        .file_name()
        .unwrap_or_default()
        .encode_wide()
        .collect::<Vec<_>>();
    let mut buffer = vec![0u16; 32768];
    if suggested.len() >= buffer.len() {
        return false;
    }
    buffer[..suggested.len()].copy_from_slice(&suggested);
    let (filter, ext) = if path.extension().is_some_and(|s| s.eq_ignore_ascii_case("json")) {
        ("JSON (*.json)\0*.json\0\0", "json\0")
    } else {
        ("Text (*.txt)\0*.txt\0\0", "txt\0")
    };
    let filters = filter.encode_utf16().collect::<Vec<_>>();
    let extension = ext.encode_utf16().collect::<Vec<_>>();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: HWND(owner as *mut _),
        lpstrFilter: PCWSTR(filters.as_ptr()),
        nFilterIndex: 1,
        lpstrFile: PWSTR(buffer.as_mut_ptr()),
        nMaxFile: buffer.len() as u32,
        lpstrDefExt: PCWSTR(extension.as_ptr()),
        Flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        ..Default::default()
    };
    if !unsafe { GetSaveFileNameW(&mut dialog) }.as_bool() {
        return false;
    }
    let len = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    *path = PathBuf::from(std::ffi::OsString::from_wide(&buffer[..len]));
    true
}

fn show_main(window: &Window, start_maximized: &mut bool) {
    window.set_visible(true);
    window.set_minimized(false);
    if std::mem::take(start_maximized) {
        window.set_maximized(true);
    }
    window.set_focus();
}

// WebViews sharing a user data directory must use the same startup options.
fn web_builder<'a>(context: &'a mut WebContext, flags: &str) -> WebViewBuilder<'a> {
    let builder = WebViewBuilder::new_with_web_context(context);
    if flags.is_empty() { builder } else { builder.with_additional_browser_args(flags.to_owned()) }
}

pub fn run() -> Result<(), String> {
    let profile = match env::var_os("EZ_RUST_PROFILE") {
        Some(p) => PathBuf::from(p),
        None => crate::profile().join("WebView2"),
    };
    std::fs::create_dir_all(&profile).map_err(|e| e.to_string())?;
    let launch_path = env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.is_absolute());
    let prefs = crate::preferences();
    let mut options = [(prefs["rendererMode"] == "cpu") as u8, (prefs["outputColor"] == "srgb") as u8];
    let role = instance::Instance::claim(&profile, launch_path.as_deref(), &mut options)
        .map_err(|e| e.to_string())?;
    let primary = matches!(role, instance::Launch::Owner(_));
    if matches!(role, instance::Launch::Handled) { return Ok(()); }
    let placement_path = profile.join("window-placement.json");
    let mut context = WebContext::new(Some(profile.clone()));
    let events = EventLoopBuilder::<Action>::with_user_event().build();
    let win = WindowBuilder::new()
        .with_title("EZ Prompt Browser Rust")
        .with_inner_size(LogicalSize::new(1340, 890))
        .with_min_inner_size(LogicalSize::new(800, 480))
        .with_visible(false)
        .build(&events)
        .map_err(|e| e.to_string())?;
    let proxy = events.create_proxy();
    let drop_proxy = events.create_proxy();
    let owner = win.hwnd();
    let hwnd = HWND(owner as *mut _);
    let mut start_maximized = placement::restore(&placement_path, hwnd);
    let service_proxy = events.create_proxy();
    let mut owner_lock = match role {
        instance::Launch::Owner(instance) => Some(instance),
        instance::Launch::Additional(lease) => {
            instance::Instance::wait_for_owner(lease, service_proxy.clone());
            None
        }
        instance::Launch::Handled => unreachable!(),
    };
    crate::quick::set_owner(primary);
    let mut renderer_ready = false;
    let mut early_open = None;
    let nav_proxy = events.create_proxy();
    let mut tray = if primary { tray::Tray::new(owner, events.create_proxy()) } else { None };
    if let Some(t) = &mut tray {
        t.sync();
    }
    win.set_always_on_top(prefs["alwaysOnTop"] == true);
    let start_hidden = tray.as_ref().is_some_and(|t| t.visible)
        && prefs["trayStart"] == true && launch_path.is_none();
    let quick_proxy = events.create_proxy();
    crate::quick::install(Box::new(move |path| {
        let _ = quick_proxy.send_event(Action::Quick(path));
    }));
    let mut quick_window: Option<(WebView, Window)> = None;
    let mut compare_window: Option<(WebView, Window)> = None;
    let io = workers(4);
    let ipc = workers(4);
    let providers = workers(2);
    // Register before queueing so a new selection can cancel even a pending hash.
    use std::sync::atomic::{AtomicBool, Ordering};
    let hashes = std::cell::RefCell::new(std::collections::HashMap::<String, std::sync::Weak<AtomicBool>>::new());

    let mut args = Vec::new();
    if options[0] == 1 {
        args.push("--disable-gpu");
    }
    if options[1] == 1 {
        args.push("--force-color-profile=srgb");
    }
    let flags = args.join(" ");
    let builder = web_builder(&mut context, &flags);
    let browser_drop = Arc::new(Mutex::new(None));
    let incoming_drop = Arc::clone(&browser_drop);
    let web = builder
        .with_https_scheme(true)
        .with_initialization_script(include_str!("bridge.js"))
        .with_navigation_handler(move |url| {
            if url != URL {
                return false;
            }
            let _ = nav_proxy.send_event(Action::Navigating);
            true
        })
        .with_download_started_handler(move |uri, path| choose_download(owner, uri, path))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_asynchronous_custom_protocol("ezapp".into(), move |_, req, responder| {
            // Wry exposes the original scheme URL to the handler.
            let uri = req.uri();
            let allowed =
                matches!(uri.host(), Some("local" | "ezapp.local")) && req.method() == "GET";
            let path = uri.path_and_query().map_or("/", |v| v.as_str()).to_owned();
            let _ = io.send(Box::new(move || {
                let (status, mime, body) = if allowed {
                    crate::resource(&path)
                } else {
                    (403, "text/plain".into(), Vec::new())
                };
                let mut response = Response::builder()
                    .status(status)
                    .header("Content-Type", mime)
                    .header("X-Content-Type-Options", "nosniff");
                if status == 200 && path.starts_with("/file-icon/") {
                    response = response.header("Cache-Control", "private, max-age=300");
                }
                let response = response
                    .body(body)
                    .unwrap_or_else(|_| Response::new(Vec::new()));
                responder.respond(response);
            }));
        })
        .with_ipc_handler(move |req| {
            let uri: &Uri = req.uri();
            if uri.to_string() != URL {
                return;
            }
            let Ok(message) = serde_json::from_str::<Value>(req.body()) else {
                return;
            };
            let (Some(id), Some(name), Some(args)) = (
                message["id"].as_u64(),
                message["name"].as_str(),
                message["args"].as_array(),
            ) else {
                return;
            };
            if name == "cancelFileHash" {
                if let Some(token) = args.first().and_then(Value::as_str) {
                    if let Some(flag) = hashes.borrow_mut().remove(token).and_then(|w| w.upgrade()) {
                        flag.store(true, Ordering::Relaxed);
                    }
                }
                let _ = proxy.send_event(Action::Reply(id, Ok(Value::Null)));
                return;
            }
            if name == "fileHash" {
                let flag = Arc::new(AtomicBool::new(false));
                if let Some(token) = args.get(1).and_then(Value::as_str) {
                    let mut jobs = hashes.borrow_mut();
                    jobs.retain(|_, w| w.strong_count() > 0);
                    jobs.insert(token.to_owned(), Arc::downgrade(&flag));
                }
                let file = args.first().and_then(Value::as_str).unwrap_or_default().to_owned();
                let reply = proxy.clone();
                let _ = providers.send(Box::new(move || {
                    let result = crate::models::file_hash(&file, &flag);
                    let _ = reply.send_event(Action::Reply(id, result));
                }));
                return;
            }
            if name == "launchFile" {
                let _ = proxy.send_event(Action::Launch(id));
                return;
            }
            if name == "commandsMenu" {
                if let (Some(items), Some(x), Some(y)) = (args.first().and_then(Value::as_array),args.get(1).and_then(Value::as_i64),args.get(2).and_then(Value::as_i64)) {
                    let _ = proxy.send_event(Action::Menu(id, items.clone(), x as i32, y as i32));
                } else {
                    let _ = proxy.send_event(Action::Reply(id,Err("Invalid menu".into())));
                }
                return;
            }
            if name == "fullscreen" {
                let _ = proxy.send_event(Action::Fullscreen(
                    id,
                    args.first().and_then(Value::as_bool).unwrap_or(false),
                ));
                return;
            }
            let proxy = proxy.clone();
            let incoming_drop = Arc::clone(&incoming_drop);
            let name = name.to_owned();
            let args = args.clone();
            let queue = match name.as_str() {
                "providerJson" | "localHint" | "modelCover" => &providers,
                _ => &ipc,
            };
            let _ = queue.send(Box::new(move || {
                if name == "saveBrowserDrop" {
                    let images = incoming_drop.lock().ok().and_then(|mut pending| {
                        if pending.as_ref().is_some_and(|(token, _)| args.first().and_then(Value::as_u64) == Some(*token)) {
                            pending.take()
                        } else { None }
                    });
                    let result = match images {
                        Some((token, images)) if args.first().and_then(Value::as_u64) == Some(token) => {
                            crate::state().lock().map_err(|_| "Folder unavailable".to_owned())
                                .and_then(|browse| crate::ops::save_browser_drop(&browse, &args[1..], images))
                        }
                        _ => Err("The browser drop expired".into()),
                    };
                    let _ = proxy.send_event(Action::Reply(id, result));
                    return;
                }
                if name == "openCompare" {
                    let action = compare::selection(&args)
                        .map(|files| Action::Compare(id, files))
                        .unwrap_or_else(|error| Action::Reply(id, Err(error)));
                    let _ = proxy.send_event(action);
                    return;
                }
                if name == "dragFiles" {
                    let paths = crate::state().lock()
                        .map_err(|_| "Folder unavailable".to_owned())
                        .and_then(|browse| crate::ops::drag_selection(&browse, &args));
                    let action = match paths {
                        Ok(paths) => Action::Drag(id, paths),
                        Err(err) => Action::Reply(id, Err(err)),
                    };
                    let _ = proxy.send_event(action);
                    return;
                }
                let result = crate::dispatch(owner, &name, &args);
                if result.is_ok() && (name == "setSystemOption" || name == "systemOptions") {
                    let _ = proxy.send_event(Action::PreferencesChanged);
                }
                let _ = proxy.send_event(Action::Reply(id, result));
            }));
        })
        .with_url("ezapp://local/index.html")
        .build(&win)
        .map_err(|e| e.to_string())?;
    let mut drop_target = Some(drop_target::Registration::new(HWND(owner as *mut _), drop_proxy)
        .map_err(|e| e.to_string())?);
    let mut drop_token = 0u64;
    if !start_hidden {
        show_main(&win, &mut start_maximized);
    }
    if let Some(instance) = &mut owner_lock {
        instance.attach(&profile, owner, service_proxy.clone())?;
    }
    events.run(move|event,target,flow|{
        *flow=ControlFlow::Wait;
        match event {
            Event::WindowEvent{window_id,event:WindowEvent::CloseRequested,..}=>{
                if compare_window.as_ref().is_some_and(|(_, window)| window.id()==window_id){
                    compare_window.take();
                }
                else if quick_window.as_ref().is_some_and(|(_, window)|window.id()==window_id){quick_window.take();}
                else if window_id==win.id() {
                    compare_window.take();
                    if owner_lock.is_some() && win.is_visible() && win.fullscreen().is_none(){placement::save(&placement_path,hwnd);}
                    if tray.as_ref().is_some_and(|t|t.visible){win.set_visible(false);}
                    else{*flow=ControlFlow::Exit;}
                }
            }
            Event::UserEvent(Action::TakeOver(lease))=>{
                let mut instance = instance::Instance::new(lease);
                let _ = instance.attach(&profile, owner, service_proxy.clone());
                owner_lock = Some(instance);
                tray = tray::Tray::new(owner, service_proxy.clone());
                if let Some(t) = &mut tray { t.sync(); }
                crate::quick::set_owner(true);
                let _ = web.evaluate_script("if(typeof config==='function')config().catch(failure)");
            }
            Event::UserEvent(Action::Second(path))=>{
                show_main(&win,&mut start_maximized);
                if let Some(path)=path{
                    if renderer_ready{
                        let _=web.evaluate_script(&format!("window.__ezEvent('openImage',{})",json!(path)));
                    }else{early_open=Some(path);}
                }
            }
            Event::UserEvent(Action::Navigating)=>renderer_ready=false,
            Event::UserEvent(Action::Launch(id))=>{
                let original=crate::dispatch(owner,"launchFile",&[]).unwrap_or(Value::Null);
                let file=early_open.take().map_or(original,|p|json!(p));
                let _=web.evaluate_script(&format!("window.__ezReply({id},true,{file})"));renderer_ready=true;
            }
            Event::UserEvent(Action::Quick(file))=>{
                quick_window.take();
                if let Some(file)=file{quick_window=crate::quick::open(target,web_builder(&mut context,&flags),&file).ok();}
            }
            Event::UserEvent(Action::Compare(id,files))=>{
                let result=compare::open(target,web_builder(&mut context,&flags),files)
                    .map(|window|{compare_window=Some(window); Value::Null});
                let ok=result.is_ok();
                let value=result.unwrap_or_else(Value::String);
                let _=web.evaluate_script(&format!("window.__ezReply({id},{ok},{value})"));
            }
            Event::UserEvent(Action::TrayOpen)=>show_main(&win,&mut start_maximized),
            Event::UserEvent(Action::TrayQuit)=>{
                if owner_lock.is_some() && win.is_visible() && win.fullscreen().is_none(){placement::save(&placement_path,hwnd);}
                *flow=ControlFlow::Exit;
            }
            Event::UserEvent(Action::TrayReset)=>{
                if let Some(t)=&mut tray{t.visible=false;t.sync();if !t.visible{show_main(&win,&mut start_maximized);}}
            }
            Event::UserEvent(Action::PreferencesChanged)=>{
                if let Some(t)=&mut tray{t.sync();if !t.visible && !win.is_visible(){show_main(&win,&mut start_maximized);}}
                win.set_always_on_top(crate::preferences()["alwaysOnTop"]==true);
            }
            Event::LoopDestroyed=>{drop_target.take();compare_window.take();quick_window.take();tray.take();crate::quick::stop();owner_lock.take();}
            Event::UserEvent(Action::Reply(id,res))=>{
                let ok=res.is_ok();
                let value=res.unwrap_or_else(Value::String);
                let _=web.evaluate_script(&format!("window.__ezReply({id},{ok},{value})"));
            }
            Event::UserEvent(Action::Menu(id,items,x,y))=>{
                let result=win.inner_position().map_err(|e|e.to_string()).and_then(|p|
                    menu::show(HWND(owner as *mut _),&items,p.x.saturating_add(x),p.y.saturating_add(y)));
                let ok=result.is_ok();
                let value=result.unwrap_or_else(Value::String);
                let _=web.evaluate_script(&format!("window.__ezReply({id},{ok},{value})"));
            }
            Event::UserEvent(Action::Drag(id,paths))=>{
                let result=crate::ops::drag(Some(HWND(owner as *mut _)),&paths);
                let ok=result.is_ok();
                let value=result.err().map_or(Value::Null,Value::String);
                let _=web.evaluate_script(&format!("window.__ezReply({id},{ok},{value})"));
            }
            Event::UserEvent(Action::Fullscreen(id,on))=>{
                if owner_lock.is_some() && on && win.is_visible() && win.fullscreen().is_none(){placement::save(&placement_path,hwnd);}
                win.set_fullscreen(on.then(||Fullscreen::Borderless(win.current_monitor())));
                let _=web.evaluate_script(&format!("window.__ezEvent('fullscreenChanged',{on});window.__ezReply({id},true,null)"));
            }
            Event::UserEvent(Action::Drop(paths,(x,y),ctrl,shift))=>{
                let names=json!(paths);
                let _=web.evaluate_script(&format!(r#"(()=>{{
                    const x={x}/devicePixelRatio,y={y}/devicePixelRatio;
                    const target=document.elementFromPoint(x,y);
                    if(!target)return;
                    const e=new MouseEvent('drop',{{bubbles:true,cancelable:true,clientX:x,clientY:y,ctrlKey:{ctrl},shiftKey:{shift}}});
                    Object.defineProperty(e,'dataTransfer',{{value:{{files:{names}.map(path=>({{path}}))}}}});
                    target.dispatchEvent(e);
                }})()"#));
            }
            Event::UserEvent(Action::BrowserDrop(images,(x,y)))=>{
                drop_token += 1;
                if let Ok(mut pending) = browser_drop.lock(){*pending=Some((drop_token,images));}
                let payload=json!({"token":drop_token,"x":x,"y":y});
                let _=web.evaluate_script(&format!("window.__ezEvent('browserDrop',{payload})"));
            }
            _=>{}
        }
    })
}
