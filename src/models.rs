use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock},
};

type Index = HashMap<String, Vec<PathBuf>>;
static INDEX: OnceLock<Mutex<HashMap<PathBuf, Index>>> = OnceLock::new();
fn stem(p: &Path) -> String {
    p.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}
fn locate(item: &Value, root: &str) -> Option<PathBuf> {
    let root = PathBuf::from(root);
    if !root.is_absolute() {
        return None;
    }
    let mut cache = INDEX.get_or_init(Default::default).lock().ok()?;
    let map = cache.entry(root.clone()).or_insert_with(|| {
        let mut all = Index::new();
        let mut dirs = vec![root];
        while let Some(d) = dirs.pop() {
            if let Ok(entries) = fs::read_dir(d) {
                for e in entries.flatten() {
                    let Ok(t) = e.file_type() else { continue };
                    let p = e.path();
                    if t.is_dir() {
                        use std::os::windows::fs::MetadataExt;
                        if e.metadata().is_ok_and(|m| m.file_attributes() & 0x400 == 0) {
                            dirs.push(p);
                        }
                    } else if t.is_file()
                        && matches!(
                            p.extension()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .to_lowercase()
                                .as_str(),
                            "safetensors" | "ckpt" | "gguf" | "pt" | "pth" | "bin"
                        )
                    {
                        all.entry(stem(&p)).or_default().push(p);
                    }
                }
            }
        }
        all
    });
    let name = item["name"].as_str()?;
    let matches = map.get(&stem(Path::new(name)))?;
    let suffix = format!("\\{}", name.replace('/', "\\").to_lowercase());
    let exact: Vec<_> = matches
        .iter()
        .filter(|p| p.to_string_lossy().to_lowercase().ends_with(&suffix))
        .collect();
    if exact.len() == 1 {
        Some(exact[0].clone())
    } else if matches.len() == 1 {
        Some(matches[0].clone())
    } else {
        None
    }
}
fn hint(item: &Value, root: &str) -> Value {
    let Some(file) = locate(item, root) else {
        return json!({});
    };
    let mut h = json!({"file":file});
    for ext in ["civitai.info", "metadata.json", "json"] {
        let p = file.with_extension(ext);
        if !fs::metadata(&p).is_ok_and(|m| m.len() <= 4 * 1024 * 1024) {
            continue;
        }
        let Some(j) = fs::read(p)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        else {
            continue;
        };
        if let Some(v) = j
            .get("modelVersionId")
            .or_else(|| j.get("modelId").and(j.get("id")))
            .or(j.pointer("/remote/id"))
        {
            h["version"] = v.clone();
        }
        if let Some(v) = j
            .get("sha256")
            .or(j.pointer("/hashes/SHA256"))
            .or_else(|| {
                j["files"]
                    .as_array()?
                    .iter()
                    .find(|v| {
                        v["name"].as_str().is_some_and(|n| {
                            n.eq_ignore_ascii_case(
                                &file.file_name().unwrap_or_default().to_string_lossy(),
                            )
                        })
                    })?
                    .pointer("/hashes/SHA256")
            })
            .and_then(Value::as_str)
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            h["hash"] = json!(v);
        }
        for k in [
            "/hf_url",
            "/hf/url",
            "/hf/repo",
            "/repo_id",
            "/source_url",
            "/downloadUrl",
            "/url",
            "/source",
            "/remote/url",
            "/remote/repo",
        ] {
            if let Some(v) = j.pointer(k).and_then(Value::as_str) {
                if v.starts_with("https://huggingface.co/")
                    || (!v.contains(':') && v.split('/').count() == 2)
                {
                    h["sourceRef"] = json!(v);
                    break;
                }
            }
        }
    }
    h
}
pub fn file_hash(path: &str, cancelled: &std::sync::atomic::AtomicBool) -> Result<Value, String> {
    use std::sync::atomic::Ordering;
    if cancelled.load(Ordering::Relaxed) {
        return Err("Cancelled".into());
    }
    let reader = fs::File::open(path).map_err(|e| e.to_string())?;
    hash_reader(reader, cancelled).map(Value::String)
}

fn hash_reader(mut reader: impl Read, cancelled: &std::sync::atomic::AtomicBool) -> Result<String, String> {
    let mut hash = Sha256::new();
    let mut buf = [0; 65536];
    while !cancelled.load(std::sync::atomic::Ordering::Relaxed) {
        let size = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if size == 0 {
            return Ok(format!("{:x}", hash.finalize()));
        }
        hash.update(&buf[..size]);
    }
    Err("Cancelled".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn hashing_stops_between_blocks() {
        let cancel = AtomicBool::new(false);
        let input = vec![42; 131073];
        assert_eq!(hash_reader(&input[..], &cancel).unwrap(), format!("{:x}", Sha256::digest(&input)));
        struct CancelOnRead<'a>(&'a AtomicBool);
        impl Read for CancelOnRead<'_> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                assert!(!self.0.swap(true, Ordering::Relaxed));
                Ok(buf.len())
            }
        }
        assert_eq!(hash_reader(CancelOnRead(&cancel), &cancel).unwrap_err(), "Cancelled");
    }
}

pub fn call(n: &str, a: &[Value]) -> Option<Result<Value, String>> {
    let x = a.first().unwrap_or(&Value::Null);
    let root = a.get(1).and_then(Value::as_str).unwrap_or("");
    Some(match n {
        "clearModelIndex" => {
            INDEX.get_or_init(Default::default).lock().unwrap().clear();
            Ok(Value::Null)
        }
        "localHint" => Ok(hint(x, root)),
        "modelCover" => {
            let h = hint(x, root);
            let file = h["file"].as_str().map(Path::new);
            let mut cover = String::new();
            if let Some(f)=file.filter(|_|!matches!((x["hash"].as_str(),h["hash"].as_str()),(Some(a),Some(b)) if !b.to_lowercase().starts_with(&a.to_lowercase()))){
 for ext in ["preview.png","preview.webp","preview.jpg","preview.jpeg","png","webp","jpg","jpeg"]{
 let p=f.with_extension(ext);if fs::metadata(&p).is_ok_and(|m|m.len()<=16*1024*1024){if let Ok(b)=fs::read(p){let t=ext.split('.').last().unwrap();cover=format!("data:image/{};base64,{}",if t=="jpg"{"jpeg"}else{t},STANDARD.encode(b));break}}
 }}
            Ok(json!(cover))
        }
        "providerJson" => (|| {
            let url = x.as_str().ok_or("Missing URL")?;
            if !(url.starts_with("https://civitai.com/api/v1/model-versions/")
                || url.starts_with("https://huggingface.co/api/models"))
            {
                return Err("Invalid provider URL".into());
            }
            let cmd = Command::new(
                std::env::var_os("SystemRoot")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
                    .join("System32/curl.exe"),
            )
            .args([
                "-q",
                "-sS",
                "--globoff",
                "--max-time",
                "9",
                "--max-filesize",
                "8388608",
                "-w",
                "\n%{http_code}",
                "--",
                url,
            ])
            .creation_flags(0x08000000)
            .output()
            .map_err(|e| e.to_string())?;
            if !cmd.status.success() {
                return Err("Provider request failed".into());
            }
            let s = String::from_utf8_lossy(&cmd.stdout);
            let (body, status) = s.rsplit_once('\n').ok_or("Invalid response")?;
            match status {
                "404" => Ok(Value::Null),
                "200" => serde_json::from_str(body).map_err(|e| e.to_string()),
                _ => Err(format!("HTTP {status}")),
            }
        })(),
        _ => return None,
    })
}
