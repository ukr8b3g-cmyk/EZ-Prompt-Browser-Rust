use serde_json::{json, Value};
use crate::browse::ComparisonImage;
use tao::{
    dpi::LogicalSize,
    event_loop::EventLoopWindowTarget,
    window::{Window, WindowBuilder},
};
use wry::{
    http::Response, NewWindowResponse, WebContext, WebView, WebViewBuilder,
    WebViewBuilderExtWindows,
};

const URL: &str = "https://ezcompare.local/compare.html";

pub(super) fn selection(args: &[Value]) -> Result<Vec<ComparisonImage>, String> {
    let source = args
        .first()
        .and_then(Value::as_str)
        .ok_or("Folder changed")?;
    let indexes = args
        .get(1)
        .and_then(Value::as_array)
        .filter(|v| v.len() >= 2)
        .ok_or("Select at least two images")?;
    let browse = crate::state().lock().map_err(|_| "Folder unavailable")?;
    indexes
        .iter()
        .map(|index| {
            let index = index.as_u64().ok_or("Invalid index")? as usize;
            browse
                .comparison_image(source, index)
                .ok_or_else(|| "Selection changed".into())
        })
        .collect()
}

pub(super) fn open<T: 'static>(
    target: &EventLoopWindowTarget<T>,
    context: &mut WebContext,
    files: Vec<ComparisonImage>,
) -> Result<(WebView, Window), String> {
    let japanese = crate::preferences()["language"] == "ja";
    let window = WindowBuilder::new()
        .with_title(if japanese {
            "画像を比較"
        } else {
            "Compare images"
        })
        .with_inner_size(LogicalSize::new(1050, 700))
        .with_min_inner_size(LogicalSize::new(560, 320))
        .with_visible(false)
        .build(target)
        .map_err(|e| e.to_string())?;
    let images: Vec<_> = files
        .iter()
        .map(|file| {
            json!({
                "name": file.name,
                "bytes": file.bytes
            })
        })
        .collect();
    let io = super::workers(2);
    let web = WebViewBuilder::new_with_web_context(context)
        .with_https_scheme(true)
        .with_navigation_handler(|url| url == URL)
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_initialization_script(format!(
            "window.compareData={};",
            json!({"images":images,"ja":japanese})
        ))
        .with_asynchronous_custom_protocol("ezcompare".into(), move |_, req, responder| {
            let uri = req.uri();
            let path = uri.path();
            let allowed =
                req.method() == "GET" && matches!(uri.host(), Some("local" | "ezcompare.local"));
            let index = path
                .strip_prefix("/compare-image/")
                .and_then(|s| s.parse::<usize>().ok());
            // Keep the extraction alive even if the window closes while this read is queued.
            let file = index.and_then(|i| files.get(i)).cloned();
            let is_asset = matches!(path, "/compare.html" | "/compare-view.js");
            let path = path.to_owned();
            let _ = io.send(Box::new(move || {
                let (status, mime, body) = if !allowed {
                    (403, "text/plain".into(), vec![])
                } else if let Some(file) = file {
                    match crate::media::image(&file.path, false) {
                        Ok((mime, body)) => (200, mime, body),
                        Err(_) => (404, "text/plain".into(), vec![]),
                    }
                } else if is_asset {
                    crate::resource(&path)
                } else {
                    (404, "text/plain".into(), vec![])
                };
                responder.respond(
                    Response::builder()
                        .status(status)
                        .header("Content-Type", mime)
                        .header("X-Content-Type-Options", "nosniff")
                        .body(body)
                        .unwrap_or_else(|_| Response::new(vec![])),
                );
            }));
        })
        .with_url("ezcompare://local/compare.html")
        .build(&window)
        .map_err(|e| e.to_string())?;
    window.set_visible(true);
    Ok((web, window))
}
