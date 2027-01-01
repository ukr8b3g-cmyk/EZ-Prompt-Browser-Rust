use crate::browse::Browse;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    ffi::{OsStr, OsString},
    fs,
    io::{self, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::MetadataExt,
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{HGLOBAL, HWND},
        System::{
            Com::{CoCreateInstance, IDataObject, CLSCTX_INPROC_SERVER},
            DataExchange::{
                CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
                RegisterClipboardFormatW,
            },
            Memory::{GlobalLock, GlobalSize, GlobalUnlock},
            Ole::{
                OleInitialize, OleUninitialize, CF_BITMAP, CF_DIB, CF_DIBV5, CF_HDROP,
                DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE,
            },
        },
        UI::{
            Shell::{
                BHID_DataObject, Common::ITEMIDLIST, DragQueryFileW, FileOperation, IFileOperation,
                ILCreateFromPathW, ILFree, IShellItem, SHCreateItemFromParsingName,
                SHCreateShellItemArrayFromIDLists, SHDoDragDrop, ShellExecuteW, FOFX_EARLYFAILURE,
                FOFX_RECYCLEONDELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI,
                FOF_SILENT, FOF_WANTNUKEWARNING, HDROP, SE_ERR_NOASSOC,
            },
            WindowsAndMessaging::{
                MessageBoxW, IDYES, MB_DEFBUTTON1, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO,
                SW_SHOWNORMAL,
            },
        },
    },
};

mod recycle_batch;

type Out<T> = Result<T, String>;
type FileIdentity = (u64, u64, u64, u32);
const HIDDEN: u32 = 0x08000000;
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn text(v: &Value) -> Out<&str> {
    v.as_str().ok_or_else(|| "Invalid text argument".into())
}
fn argument(args: &[Value], n: usize) -> Out<&Value> {
    args.get(n).ok_or_else(|| "Missing argument".into())
}
fn string(args: &[Value], n: usize) -> Out<&str> {
    text(argument(args, n)?)
}
fn file(b: &Browse, id: &str, i: &Value) -> Out<PathBuf> {
    i.as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .and_then(|n| b.file(id, n))
        .ok_or_else(|| "Selection changed".into())
}
fn directory<'a>(b: &'a Browse, id: &str) -> Out<&'a Path> {
    b.directory(id).ok_or_else(|| "Folder changed".into())
}
fn paths(b: &Browse, id: &str, v: &Value) -> Out<Vec<PathBuf>> {
    directory(b, id)?;
    let mut paths = vec![];
    for item in v.as_array().ok_or("Select files or folders")? {
        let path = if let Some(s) = item.as_str() {
            let p = Path::new(s);
            if !b.entry(id, p) {
                return Err("Selection changed".into());
            }
            p.to_owned()
        } else {
            file(b, id, item)?
        };
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    let dirs: Vec<_> = paths.iter().filter(|p| p.is_dir()).cloned().collect();
    paths.retain(|p| !dirs.iter().any(|d| p != d && p.starts_with(d)));
    if paths.is_empty() {
        Err("Select files or folders".into())
    } else {
        Ok(paths)
    }
}
fn valid_leaf(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|c| c.len() == 1 && "123456789".contains(c))
    });
    !name.trim().is_empty()
        && !name.ends_with([' ', '.'])
        && name.encode_utf16().count() <= 255
        && !reserved
        && !name.chars().any(|c| c < ' ' || r#"<>:"/\|?*"#.contains(c))
}
fn output(mut cmd: Command, input: &[u8]) -> Out<String> {
    let mut child = cmd
        .creation_flags(HIDDEN)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(error)?;
    let written = child.stdin.take().unwrap().write_all(input);
    let result = child.wait_with_output().map_err(error)?;
    if !result.status.success() {
        let s = String::from_utf8_lossy(&result.stderr);
        return Err(if s.trim().is_empty() {
            format!("Windows operation failed ({})", result.status)
        } else {
            s.trim().into()
        });
    }
    written.map_err(error)?;
    Ok(String::from_utf8_lossy(&result.stdout)
        .trim_end()
        .to_owned())
}
// Arguments and file contents are never interpolated into a PowerShell command.
fn forms(script: &str, input: Value) -> Out<String> {
    let mut cmd = Command::new(
        std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe"),
    );
    let prelude="$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);[Console]::InputEncoding=[Text.UTF8Encoding]::new($false);Add-Type -AssemblyName System.Windows.Forms;$r=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd());";
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-Command",
        &(prelude.to_owned() + script),
    ]);
    output(cmd, &serde_json::to_vec(&input).map_err(error)?)
}
fn owned_dialog(owner: isize, script: &str, mut input: Value) -> Out<String> {
    // Wrap the HWND without creating or subclassing a window in the helper process.
    let prelude = r#"
$env:LIB=$null
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
public sealed class DialogOwner : System.Windows.Forms.IWin32Window {
    public System.IntPtr Handle { get; private set; }
    public DialogOwner(long handle) { Handle = new System.IntPtr(handle); }
}
'@
$dialogOwner=[DialogOwner]::new([long]$r.owner)
"#;
    input["owner"] = json!(owner);
    forms(&(prelude.to_owned() + script), input)
}

fn picker(owner: isize, mode: &str, default: &str) -> Out<Option<String>> {
    let script = r#"
    if($r.mode -eq 'folder'){$d=[Windows.Forms.FolderBrowserDialog]::new()}
    elseif($r.mode -eq 'zip'){$d=[Windows.Forms.SaveFileDialog]::new();$d.FileName=$r.default;$d.Filter='ZIP (*.zip)|*.zip';$d.DefaultExt='zip'}
    else{
      $d=[Windows.Forms.OpenFileDialog]::new()
      if($r.mode -eq 'editor'){$d.Filter='Windows application (*.exe)|*.exe'}
      elseif($r.mode -eq 'background'){$d.Filter='Images|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif'}
      else{$d.Filter='Images and archives|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.psd;*.psp;*.pspimage;*.avif;*.tif;*.tiff;*.ico;*.tga;*.heic;*.heif;*.jxl;*.jp2;*.j2k;*.jpf;*.jfif;*.jpe;*.apng;*.zip;*.rar|All files|*.*'}
    }
    try{if($d.ShowDialog($dialogOwner) -eq 'OK'){if($r.mode -eq 'folder'){$d.SelectedPath}else{$d.FileName}}}finally{$d.Dispose()}
    "#;
    let v = owned_dialog(owner, script, json!({"mode":mode,"default":default}))?;
    Ok((!v.is_empty()).then_some(v))
}
fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}
#[link(name = "kernel32")]
extern "system" {
    fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
}
fn mv(from: &Path, to: &Path, replace: bool) -> Out<()> {
    if unsafe {
        MoveFileExW(
            wide(from).as_ptr(),
            wide(to).as_ptr(),
            8 | u32::from(replace),
        )
    } == 0
    {
        return Err(error(io::Error::last_os_error()));
    }
    Ok(())
}
fn confirm(owner: isize, message: &str, default_no: bool) -> bool {
    let default = if default_no {
        MB_DEFBUTTON2
    } else {
        MB_DEFBUTTON1
    };
    unsafe {
        MessageBoxW(
            Some(HWND(owner as *mut _)),
            PCWSTR(wide(message).as_ptr()),
            w!("EZ Prompt Browser · Rust"),
            MB_YESNO | MB_ICONWARNING | default,
        ) == IDYES
    }
}
fn localized<'a>(en: &'a str, ja: &'a str) -> &'a str {
    if crate::preferences()["language"] == "ja" {
        ja
    } else {
        en
    }
}
fn encode(bytes: &[u8]) -> String {
    const B: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let x = ((chunk[0] as u32) << 16)
            | ((chunk.get(1).copied().unwrap_or(0) as u32) << 8)
            | chunk.get(2).copied().unwrap_or(0) as u32;
        for j in 0..4 {
            out.push(if j > chunk.len() {
                '='
            } else {
                B[((x >> (18 - 6 * j)) & 63) as usize] as char
            })
        }
    }
    out
}
fn helper(args: &[&OsStr], paths: &[PathBuf]) -> Out<String> {
    let mut cmd = Command::new(crate::assets().join("FileActions.exe"));
    cmd.args(args);
    let mut input = String::new();
    for p in paths {
        input.push_str(&encode(
            p.to_str().ok_or("Unsupported path encoding")?.as_bytes(),
        ));
        input.push('\n');
    }
    output(cmd, input.as_bytes())
}
struct OleSession;
impl Drop for OleSession {
    fn drop(&mut self) {
        unsafe {
            OleUninitialize();
        }
    }
}

struct ShellItemId(*const ITEMIDLIST);
impl Drop for ShellItemId {
    fn drop(&mut self) {
        unsafe {
            ILFree(Some(self.0));
        }
    }
}

pub(crate) fn drag_selection(browse: &Browse, args: &[Value]) -> Out<Vec<PathBuf>> {
    paths(browse, string(args, 0)?, argument(args, 1)?)
}

pub(crate) fn drag(owner: Option<HWND>, paths: &[PathBuf]) -> Out<()> {
    unsafe { OleInitialize(None) }.map_err(error)?;
    let _ole = OleSession;
    let items = paths
        .iter()
        .map(|path| {
            let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
            let item = unsafe { ILCreateFromPathW(PCWSTR(wide.as_ptr())) };
            if item.is_null() {
                return Err("The dragged item could not be found");
            }
            Ok(ShellItemId(item))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let ids = items.iter().map(|item| item.0).collect::<Vec<_>>();
    let array = unsafe { SHCreateShellItemArrayFromIDLists(&ids) }.map_err(error)?;
    let data: IDataObject =
        unsafe { array.BindToHandler(None, &BHID_DataObject) }.map_err(error)?;
    // Let the Windows Shell and drop target negotiate copy, move, or link.
    unsafe {
        SHDoDragDrop(
            owner, &data, None, DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK,
        )
    }
    .map_err(error)?;
    Ok(())
}
fn explore(p: &Path, select: bool) -> Out<()> {
    if !p.is_absolute() || !p.exists() || (!select && !p.is_dir()) {
        return Err("File or folder not found".into());
    }
    let mut cmd = Command::new("explorer.exe");
    if select {
        // Explorer expects only the path, not the /select switch, to be quoted.
        let mut arg = OsString::from("/select,\"");
        arg.push(p);
        arg.push("\"");
        cmd.raw_arg(arg);
    } else {
        cmd.arg(p);
    }
    cmd.spawn().map_err(error)?;
    Ok(())
}
fn open_associated_file(owner: isize, path: &Path) -> Out<()> {
    if !path.is_file() {
        return Err("File not found".into());
    }
    let file = wide(path);
    let result = unsafe {
        ShellExecuteW(
            Some(HWND(owner as *mut _)),
            PCWSTR::null(),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    }
    .0 as isize;
    if result > 32 {
        return Ok(());
    }
    let ja = crate::preferences()["language"] == "ja";
    if result == SE_ERR_NOASSOC as isize {
        return Err(if ja {
            "Windowsでこのファイルに関連付けられたアプリがありません".into()
        } else {
            "No Windows app is associated with this file".into()
        });
    }
    Err(if ja {
        format!("Windowsでファイルを開けませんでした ({result})")
    } else {
        format!("Windows could not open this file ({result})")
    })
}
fn recycle_operation(owner: isize) -> Out<IFileOperation> {
    unsafe {
        let operation: IFileOperation =
            CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER).map_err(error)?;
        operation
            .SetOwnerWindow(HWND(owner as *mut _))
            .map_err(error)?;
        operation
            .SetOperationFlags(
                FOF_ALLOWUNDO
                    | FOFX_RECYCLEONDELETE
                    | FOF_WANTNUKEWARNING
                    | FOF_SILENT
                    | FOF_NOCONFIRMATION
                    | FOF_NOERRORUI
                    | FOFX_EARLYFAILURE,
            )
            .map_err(error)?;
        Ok(operation)
    }
}

fn recycle(owner: isize, path: &Path) -> Out<()> {
    unsafe { OleInitialize(None) }.map_err(error)?;
    let _ole = OleSession;
    let operation = recycle_operation(owner)?;
    unsafe {
        let path = wide(path);
        let item: IShellItem =
            SHCreateItemFromParsingName(PCWSTR(path.as_ptr()), None).map_err(error)?;
        operation.DeleteItem(&item, None).map_err(error)?;
        operation.PerformOperations().map_err(error)?;
        if operation.GetAnyOperationsAborted().map_err(error)?.as_bool() {
            return Err(localized(
                "The Recycle Bin operation was cancelled or could not finish.",
                "ごみ箱への移動が中止されたか、完了できませんでした。",
            )
            .into());
        }
    }
    Ok(())
}

fn remove(owner: isize, ps: Vec<PathBuf>, force: bool) -> Out<Value> {
    let prefs = crate::preferences();
    let identities: Vec<_> = ps.iter().map(|p| identity(p)).collect::<Out<_>>()?;
    let local = helper(&["trash-location".as_ref()], &ps)? == "local";
    let permanent = force || prefs["deleteMode"] == "permanent" || !local;
    let ask = ps.iter().any(|p| {
        prefs[if p.is_dir() {
            "confirmFolderDelete"
        } else {
            "confirmFileDelete"
        }] != false
    });
    let listing = ps
        .iter()
        .take(12)
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join("\n");
    if ask || !local {
        let action = if !local {
            localized(
                "The Windows Recycle Bin is unavailable or unverified here. Permanently delete?",
                "この場所ではごみ箱を確認できません。完全に削除しますか？",
            )
        } else if permanent {
            localized("Permanently delete?", "完全に削除しますか？")
        } else {
            localized("Move to Recycle Bin?", "ごみ箱に移しますか？")
        };
        if !confirm(
            owner,
            &format!("{action} ({})\n\n{listing}", ps.len()),
            !local,
        ) {
            return Ok(Value::Null);
        }
    }
    let (removed, mut err) = if !permanent && ps.len() > 1
        && identities.iter().all(|key| key.3 & (0x10 | 0x400) == 0)
    {
        recycle_batch::run(owner, &ps, &identities)?
    } else {
        remove_individually(owner, &ps, identities, permanent)
    };
    if !removed.is_empty() {
        if let Err(e) = crate::catalog::remove_paths(&removed) {
            if !err.is_empty() { err.push_str(" / "); }
            err.push_str(&e);
        }
    }
    Ok(json!({"removed":removed,"error":err}))
}

fn remove_individually(owner: isize, ps: &[PathBuf], identities: Vec<FileIdentity>, permanent: bool)
    -> (Vec<PathBuf>, String)
{
    let mut removed = vec![];
    let mut err = String::new();
    for (p, key) in ps.iter().zip(identities) {
        let result = (|| -> Out<()> {
            if identity(p)? != key {
                return Err(format!("File changed: {}", p.display()));
            }
            if permanent {
                let st = fs::symlink_metadata(p).map_err(error)?;
                if st.file_attributes() & 0x400 != 0 && st.file_attributes() & 0x10 != 0 {
                    fs::remove_dir(p)
                } else if st.is_dir() {
                    fs::remove_dir_all(p)
                } else {
                    fs::remove_file(p)
                }
                .map_err(error)?;
            } else {
                recycle(owner, p)?;
            }
            Ok(())
        })();
        if let Err(e) = result {
            err = e;
            break;
        }
        removed.push(p.clone());
    }
    (removed, err)
}
fn identity(p: &Path) -> Out<FileIdentity> {
    let s = fs::symlink_metadata(p).map_err(error)?;
    Ok((
        s.file_size(),
        s.creation_time(),
        s.last_write_time(),
        s.file_attributes(),
    ))
}
static NEXT: AtomicU64 = AtomicU64::new(0);
fn uid() -> String {
    format!(
        "{}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}
// Never recover another window's live copy/move as an interrupted operation.
fn lock_journal() -> Out<Option<fs::File>> {
    let lock = crate::profile_lock("file-operation.lock").map_err(error)?;
    match lock.try_lock() {
        Ok(()) => Ok(Some(lock)),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(e)) => Err(error(e)),
    }
}
fn journal() -> PathBuf {
    crate::profile().join("file-operation.json")
}
fn pending() -> Out<Value> {
    match fs::read(journal()) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(error),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(error(e)),
    }
}
fn save_receipt(v: &Value) -> Out<()> {
    let p = journal();
    fs::create_dir_all(p.parent().unwrap()).map_err(error)?;
    let tmp = p.with_extension(uid());
    fs::write(&tmp, serde_json::to_vec(v).map_err(error)?).map_err(error)?;
    let result = mv(&tmp, &p, true);
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
fn same(a: &Path, b: &Path) -> bool {
    a.to_string_lossy()
        .eq_ignore_ascii_case(&b.to_string_lossy())
}
fn fingerprint(p: &Path) -> Out<Value> {
    Ok(json!(identity(p)?))
}
fn key(p: &Path) -> String {
    p.to_string_lossy().to_lowercase()
}
fn free_name(p: &Path, dir: bool, reserved: &HashSet<String>) -> PathBuf {
    let stem = if dir { p.file_name() } else { p.file_stem() }
        .unwrap_or_default()
        .to_string_lossy();
    let ext = if dir {
        String::new()
    } else {
        p.extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default()
    };
    for n in 1.. {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!(" ({n})")
        };
        let to = p.with_file_name(format!("{stem} - Copy{suffix}{ext}"));
        if !to.exists() && !reserved.contains(&key(&to)) {
            return to;
        }
    }
    unreachable!()
}
fn plan_file(
    owner: isize,
    from: &Path,
    parent: &Path,
    plan: &mut Vec<Value>,
    reserved: &mut HashSet<String>,
    policy: &str,
) -> Out<bool> {
    let meta = fs::symlink_metadata(from).map_err(error)?;
    if meta.file_attributes() & 0x400 != 0 {
        return Err(format!(
            "Cannot transfer a reparse point: {}",
            from.display()
        ));
    }
    let mut to = parent.join(from.file_name().ok_or("Select a file or folder")?);
    let old = match fs::symlink_metadata(&to) {
        Ok(m) => Some(m),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(error(e)),
    };
    let duplicate = reserved.contains(&key(&to));
    if meta.is_dir() {
        if duplicate
            || same(from, &to)
            || old
                .as_ref()
                .is_some_and(|m| !m.is_dir() || m.file_attributes() & 0x400 != 0)
        {
            to = free_name(&to, true, reserved);
        }
        reserved.insert(key(&to));
        plan.push(json!({"dir":true,"from":from,"to":to}));
        for f in fs::read_dir(from).map_err(error)? {
            if !plan_file(
                owner,
                &f.map_err(error)?.path(),
                &to,
                plan,
                reserved,
                policy,
            )? {
                return Ok(false);
            }
        }
        return Ok(true);
    }
    let mut overwrite = Value::Null;
    if duplicate || old.is_some() {
        let safe = old
            .as_ref()
            .is_some_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0)
            && !same(from, &to)
            && !duplicate;
        let choice = if policy == "ask" {
            owned_dialog(
                owner,
                r#"$f=[Windows.Forms.Form]::new();$f.Text=$r.title;$f.AutoSize=$true;$f.AutoSizeMode='GrowAndShrink';$f.StartPosition='CenterParent';$panel=[Windows.Forms.FlowLayoutPanel]::new();$panel.FlowDirection='TopDown';$panel.AutoSize=$true;$l=[Windows.Forms.Label]::new();$l.AutoSize=$true;$l.Text=$r.from + [Environment]::NewLine + $r.to;$panel.Controls.Add($l);foreach($item in $r.choices){$b=[Windows.Forms.Button]::new();$b.Text=$item[1];$b.AutoSize=$true;$b.Tag=$item[0];$b.Add_Click({$f.Tag=$this.Tag;$f.Close()});$panel.Controls.Add($b)};$f.Controls.Add($panel);try{[void]$f.ShowDialog($dialogOwner);if($f.Tag){$f.Tag}else{'cancel'}}finally{$f.Dispose()}"#,
                {
                    let mut choices = vec![json!(["rename", localized("Keep both", "別名で保存")])];
                    if safe {
                        choices.push(json!(["overwrite", localized("Overwrite", "上書き")]))
                    }
                    choices.push(json!(["skip", localized("Skip", "スキップ")]));
                    choices.push(json!(["cancel", localized("Cancel", "中止")]));
                    json!({"from":from,"to":to,"title":localized("A file with this name exists","同名のファイルがあります"),"choices":choices})
                },
            )?
        } else {
            policy.to_string()
        };
        match choice.as_str() {
            "cancel" => return Ok(false),
            "skip" => return Ok(true),
            "overwrite" if safe => overwrite = fingerprint(&to)?,
            "overwrite" => return Ok(true),
            "rename" => to = free_name(&to, false, reserved),
            _ => return Err("Unknown conflict choice".into()),
        }
    }
    reserved.insert(key(&to));
    plan.push(json!({"from":from,"to":to,"original":fingerprint(from)?,"replace":overwrite}));
    Ok(true)
}
fn value_path<'a>(r: &'a Value, key: &str) -> Out<&'a Path> {
    Ok(Path::new(text(&r[key])?))
}
fn write_move(j: &mut Value, r: &Value, copy: bool) -> Out<()> {
    j["moves"]
        .as_array_mut()
        .ok_or("Invalid journal")?
        .push(json!({"from":r["from"],"to":r["to"],"copy":copy}));
    j["active"] = Value::Null;
    save_receipt(j)
}
fn reconcile(mut j: Value) -> Out<Value> {
    if j.is_null() || j["active"].is_null() {
        return Ok(j);
    }
    let r = j["active"].clone();
    let to = value_path(&r, "to")?;
    let from = value_path(&r, "from")?;
    let stage = r["stage"].as_str().map(Path::new);
    if stage.is_some_and(|s| s.exists()) {
        // A different object at this path must never be retired as our stage.
        let s = stage.unwrap();
        if fingerprint(s)? == r["published"] {
            fs::remove_file(s).map_err(error)?;
        }
    } else if fingerprint(to).ok() == Some(r["published"].clone()) {
        write_move(&mut j, &r, journal_source_exists(from))?;
        return Ok(j);
    }
    j["active"] = Value::Null;
    save_receipt(&j)?;
    Ok(j)
}
fn journal_source_exists(from: &Path) -> bool {
    from.exists()
}
fn publish_receipt(receipt: Value) -> Out<Value> {
    if let Some(id) = receipt["id"].as_str() {
        if receipt["moves"].as_array().is_some_and(|m| !m.is_empty()) {
            crate::catalog::apply_moves(&receipt["moves"], id)?;
        }
    }
    Ok(receipt)
}
pub fn login_start(enabled: bool) -> Out<()> {
    let exe = std::env::current_exe().map_err(error)?;
    forms(
        r#"$k=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Microsoft\Windows\CurrentVersion\Run');try{if($r.enable){$k.SetValue('EZPromptBrowserRustRelease',('"'+$r.exe+'" --login-start'))}else{$k.DeleteValue('EZPromptBrowserRustRelease',$false)}}finally{$k.Dispose()}"#,
        json!({"enable":enabled,"exe":exe}),
    )?;
    Ok(())
}
fn associate(types: &Value) -> Out<()> {
    let mut extensions = HashSet::new();
    for item in types.as_array().ok_or("Select file formats")? {
        let ext = text(item)?;
        match ext {
            "raw" => extensions.extend([
                "dng", "cr2", "nef", "nrw", "arw", "sr2", "pef", "orf", "rw2", "rwl", "srw", "3fr",
                "erf", "kdc", "dcr", "mos", "iiq", "raf",
            ]),
            "jpeg" => extensions.extend(["jpg", "jpeg", "jpe", "jfif"]),
            "png" => extensions.extend(["png", "apng"]),
            "tiff" => extensions.extend(["tif", "tiff"]),
            "heic" => extensions.extend(["heic", "heif"]),
            "jp2" => extensions.extend(["jp2", "j2k", "jpf"]),
            "psp" => extensions.extend(["psp", "pspimage"]),
            "ico" | "tga" | "jxl" | "webp" | "gif" | "bmp" | "avif" | "psd" => {
                extensions.insert(ext);
            }
            _ => return Err("Unsupported file format".into()),
        }
    }
    if extensions.is_empty() {
        return Err("Select file formats".into());
    }
    forms(
        r#"$hk=[Microsoft.Win32.Registry]::CurrentUser;$prog='EZPromptBrowserRustRelease.Image';$cap='Software\EZPromptBrowserRustRelease\Capabilities';function Put($path,$name,$value){$k=$hk.CreateSubKey($path);try{$k.SetValue($name,$value)}finally{$k.Dispose()}};Put ('Software\Classes\'+$prog) '' 'EZ Prompt Browser Rust image';Put ('Software\Classes\'+$prog+'\shell\open\command') '' ('"'+$r.exe+'" "%1"');Put $cap 'ApplicationName' 'EZ Prompt Browser Rust';Put $cap 'ApplicationDescription' 'Local image and prompt viewer';foreach($ext in $r.ext){Put ($cap+'\FileAssociations') ('.'+$ext) $prog;$k=$hk.CreateSubKey(('Software\Classes\.'+$ext+'\OpenWithProgids'));try{$k.SetValue($prog,[byte[]]@(),[Microsoft.Win32.RegistryValueKind]::None)}finally{$k.Dispose()}};Put 'Software\RegisteredApplications' 'EZ Prompt Browser Rust (Release)' $cap;Start-Process 'ms-settings:defaultapps'"#,
        json!({"ext":extensions,"exe":std::env::current_exe().map_err(error)?}),
    )?;
    Ok(())
}
pub fn optical_drives() -> Out<Value> {
    let json = forms(
        r#"ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=5' | ForEach-Object {@{root=$_.DeviceID+'\';id=$_.VolumeSerialNumber;label=$(if($_.VolumeName){$_.VolumeName}else{$_.DeviceID})}})"#,
        Value::Null,
    )?;
    serde_json::from_str(&json).map_err(error)
}
struct ClipboardGuard;
impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn open_clipboard() -> Out<ClipboardGuard> {
    let mut opened = unsafe { OpenClipboard(None) };
    for _ in 0..5 {
        if opened.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
        opened = unsafe { OpenClipboard(None) };
    }
    opened.map_err(error)?;
    Ok(ClipboardGuard)
}

fn clipboard_files() -> Out<Option<(&'static str, Vec<PathBuf>)>> {
    let _clipboard = open_clipboard()?;
    if unsafe { IsClipboardFormatAvailable(u32::from(CF_HDROP.0)) }.is_err() {
        return Ok(None);
    }
    let drop = HDROP(
        unsafe { GetClipboardData(u32::from(CF_HDROP.0)) }
            .map_err(|_| "No files on clipboard")?
            .0,
    );
    let count = unsafe { DragQueryFileW(drop, u32::MAX, None) };
    let mut paths = Vec::with_capacity(count as usize);
    for index in 0..count {
        let units = unsafe { DragQueryFileW(drop, index, None) } as usize;
        if units == 0 {
            return Err("Unreadable clipboard file path".into());
        }
        let mut buffer = vec![0; units + 1];
        let copied = unsafe { DragQueryFileW(drop, index, Some(&mut buffer)) } as usize;
        if copied != units {
            return Err("Unreadable clipboard file path".into());
        }
        paths.push(PathBuf::from(OsString::from_wide(&buffer[..copied])));
    }
    let preferred = unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) };
    let mut mode = "copy";
    if preferred != 0 {
        if let Ok(value) = unsafe { GetClipboardData(preferred) } {
            let global = HGLOBAL(value.0);
            if unsafe { GlobalSize(global) } >= std::mem::size_of::<u32>() {
                let buffer = unsafe { GlobalLock(global) };
                if !buffer.is_null() {
                    let effect = unsafe { buffer.cast::<u32>().read_unaligned() };
                    let _ = unsafe { GlobalUnlock(global) };
                    if effect == DROPEFFECT_MOVE.0 {
                        mode = "move";
                    }
                }
            }
        }
    }
    Ok(Some((mode, paths)))
}

fn no_clipboard_content() -> String {
    localized(
        "No files or images on the clipboard.",
        "クリップボードにファイルや画像がありません。",
    )
    .into()
}

fn clipboard_png() -> Out<Vec<u8>> {
    {
        let _clipboard = open_clipboard()?;
        let png = unsafe { RegisterClipboardFormatW(w!("PNG")) };
        if png != 0 {
            if let Ok(handle) = unsafe { GetClipboardData(png) } {
                let global = HGLOBAL(handle.0);
                let size = unsafe { GlobalSize(global) };
                if (8..=isize::MAX as usize).contains(&size) {
                    let buffer = unsafe { GlobalLock(global) };
                    if !buffer.is_null() {
                        let bytes = unsafe { std::slice::from_raw_parts(buffer.cast::<u8>(), size) };
                        let png = bytes.starts_with(b"\x89PNG\r\n\x1a\n").then(|| bytes.to_vec());
                        let _ = unsafe { GlobalUnlock(global) };
                        if let Some(png) = png {
                            return Ok(png);
                        }
                    }
                }
            }
        }
        if ![CF_BITMAP, CF_DIB, CF_DIBV5]
            .into_iter()
            .any(|format| unsafe { IsClipboardFormatAvailable(u32::from(format.0)) }.is_ok())
        {
            return Err(no_clipboard_content());
        }
    }
    // Release the clipboard before WinForms opens it on an STA thread.
    let encoded = forms(
        r#"$image=[Windows.Forms.Clipboard]::GetImage()
if($null -ne $image){
    $stream=[IO.MemoryStream]::new()
    try{
        $image.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
        [Console]::Write([Convert]::ToBase64String($stream.ToArray()))
    }finally{$stream.Dispose();$image.Dispose()}
}"#,
        Value::Null,
    )?;
    if encoded.is_empty() {
        return Err(no_clipboard_content());
    }
    STANDARD.decode(encoded).map_err(error)
}

pub fn save_browser_drop(b: &Browse, args: &[Value], images: Vec<(String, Vec<u8>)>) -> Out<Value> {
    if args.first().is_none_or(Value::is_null) {
        return Ok(Value::Null);
    }
    let id = string(args, 0)?;
    let mut dest = directory(b, id)?;
    if let Some(child) = args.get(1).and_then(Value::as_str).map(Path::new) {
        if !b.entry(id, child) || !child.is_dir() {
            return Err("Destination changed".into());
        }
        dest = child;
    }
    let mut saved = Vec::new();
    let mut problem = String::new();
    for (name, bytes) in images {
        let ext = match bytes.as_slice() {
            [137, b'P', b'N', b'G', 13, 10, 26, 10, ..] => "png",
            [255, 216, 255, ..] => "jpg",
            [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => "gif",
            [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
            [b'B', b'M', ..] if bytes.len() >= 54 => "bmp",
            [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f' | b's', ..] => "avif",
            _ => continue,
        };
        let stem = Path::new(&name).file_stem().and_then(OsStr::to_str).unwrap_or("");
        let keep_extension = Path::new(&name).extension().and_then(OsStr::to_str).is_some_and(
            |s| s.eq_ignore_ascii_case(ext) || (ext == "jpg" && s.eq_ignore_ascii_case("jpeg"))
        );
        let leaf = if keep_extension { name.clone() } else { format!("{stem}.{ext}") };
        let leaf = if valid_leaf(&leaf) && !stem.is_empty() && leaf.encode_utf16().count() <= 230 {
            leaf
        } else { format!("image.{ext}") };
        let requested = dest.join(leaf);
        let temp = dest.join(format!(".ez-drop-{}.tmp",uid()));
        let result = (|| -> Out<PathBuf> {
            let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(error)?;
            file.write_all(&bytes).map_err(error)?;
            drop(file);
            let target = free_name(&requested,false,&HashSet::new());
            mv(&temp,&target,false)?;
            Ok(target)
        })();
        match result {
            Ok(path) => saved.push(path),
            Err(err) => {
                let _ = fs::remove_file(&temp);
                problem = err;
                break;
            }
        }
    }
    if saved.is_empty() && problem.is_empty() {
        return Err(localized("The browser did not provide supported image data.",
            "ブラウザーから対応する画像データを受け取れませんでした。").into());
    }
    Ok(json!({"saved":saved,"error":problem}))
}

#[path = "batch.rs"]
mod batch;

fn transfer(owner: isize, b: &Browse, args: &[Value]) -> Out<Value> {
    let id = string(args, 0)?;
    let dir = directory(b, id)?;
    let mut mode = string(args, 2)?.to_owned();
    let dropped = args.get(3).and_then(Value::as_array);
    let into_current = mode == "paste" || dropped.is_some();
    let inputs = if mode == "paste" {
        let Some((intent, files)) = clipboard_files()? else {
            let png = clipboard_png()?;
            return save_browser_drop(
                b,
                &[args[0].clone(), args.get(4).cloned().unwrap_or(Value::Null)],
                vec![("Screenshot.png".into(), png)],
            );
        };
        mode = intent.into();
        files
    } else if let Some(list) = dropped {
        list.iter()
            .map(|p| Ok(PathBuf::from(text(p)?)))
            .collect::<Out<Vec<_>>>()?
    } else {
        paths(b, id, argument(args, 1)?)?
    };
    if !matches!(mode.as_str(), "copy" | "move")
        || inputs.is_empty()
        || inputs.iter().any(|p| !p.is_absolute())
    {
        return Err("Invalid selection".into());
    }
    let requested = args.get(5).filter(|_| !into_current);
    let dest = if let Some(opts) = requested {
        batch::destination(opts)?
    } else if into_current {
        if let Some(s) = args.get(4).and_then(Value::as_str) {
            let p = Path::new(s);
            if !b.entry(id, p) || !p.is_dir() {
                return Err("Destination changed".into());
            }
            p.to_owned()
        } else {
            dir.to_owned()
        }
    } else {
        match picker(owner, "folder", "")? {
            Some(s) => PathBuf::from(s),
            None => return Ok(Value::Null),
        }
    };
    let dest_real = fs::canonicalize(&dest).map_err(error)?;
    let mut rows = vec![];
    let mut reserved = HashSet::new();
    let prefs = crate::preferences();
    for p in inputs {
        if p.is_dir()
            && key(&dest_real).split('\\').collect::<Vec<_>>().starts_with(
                &key(&fs::canonicalize(&p).map_err(error)?)
                    .split('\\')
                    .collect::<Vec<_>>(),
            )
        {
            return Err("Cannot transfer a folder into itself".into());
        }
        if mode == "move" && same(&dest, p.parent().ok_or("Invalid source")?) {
            continue;
        }
        if !plan_file(
            owner,
            &p,
            &dest,
            &mut rows,
            &mut reserved,
            requested.and_then(|v| v["conflict"].as_str())
                .or_else(|| prefs["fileConflict"].as_str()).unwrap_or("rename"),
        )? {
            return Ok(Value::Null);
        }
    }
    execute(rows, &mode)
}
fn execute(rows: Vec<Value>, mode: &str) -> Out<Value> {
    let _lock = lock_journal()?.ok_or_else(|| localized(
        "A file operation is in progress. Try again shortly.",
        "ファイル操作中です。少し待ってからもう一度お試しください。",
    ))?;
    if !pending()?.is_null() {
        return Err("Previous file operation is awaiting confirmation".into());
    }
    let mut j = json!({"id":uid(),"total":rows.iter().filter(|r|r["dir"]!=true).count(),"moves":[],"error":"","active":null});
    save_receipt(&j)?;
    let result = (|| -> Out<()> {
        for r in &rows {
            let from = value_path(r, "from")?;
            let to = value_path(r, "to")?;
            if r["dir"] == true {
                if to.exists() {
                    let s = fs::symlink_metadata(to).map_err(error)?;
                    if !s.is_dir() || s.file_attributes() & 0x400 != 0 {
                        return Err("Destination changed".into());
                    }
                } else {
                    fs::create_dir(to).map_err(error)?;
                }
                continue;
            }
            if fingerprint(from)? != r["original"] {
                return Err(format!("Source changed: {}", from.display()));
            }
            let replace = !r["replace"].is_null();
            if replace && fingerprint(to)? != r["replace"] {
                return Err(format!("Destination changed: {}", to.display()));
            }
            if mode == "move" || mode == "rename" {
                let mut active = r.clone();
                active["published"] = r["original"].clone();
                j["active"] = active;
                save_receipt(&j)?;
                if unsafe {
                    MoveFileExW(
                        wide(from).as_ptr(),
                        wide(to).as_ptr(),
                        8 | u32::from(replace),
                    )
                } != 0
                {
                    write_move(&mut j, r, false)?;
                    continue;
                }
                let e = io::Error::last_os_error();
                if e.raw_os_error() != Some(17) || mode == "rename" {
                    j["active"] = Value::Null;
                    return Err(error(e));
                }
            }
            let stage = to.with_file_name(format!(".ez-transfer-{}", uid()));
            let mut staged = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&stage)
                .map_err(error)?;
            let copied = (|| -> Out<()> {
                let mut src = fs::File::open(from).map_err(error)?;
                let m = src.metadata().map_err(error)?;
                io::copy(&mut src, &mut staged).map_err(error)?;
                staged
                    .set_times(fs::FileTimes::new().set_modified(m.modified().map_err(error)?))
                    .map_err(error)?;
                staged.sync_all().map_err(error)?;
                drop(staged);
                if fingerprint(from)? != r["original"]
                    || replace && fingerprint(to)? != r["replace"]
                {
                    return Err("File changed during transfer".into());
                }
                let mut active = r.clone();
                active["published"] = fingerprint(&stage)?;
                active["stage"] = json!(stage);
                j["active"] = active;
                save_receipt(&j)?;
                mv(&stage, to, replace)
            })();
            if let Err(e) = copied {
                let _ = fs::remove_file(&stage);
                j["active"] = Value::Null;
                return Err(e);
            }
            if mode == "move" {
                if fingerprint(from)? != r["original"] {
                    write_move(&mut j, r, true)?;
                    return Err(format!("Source changed; copy retained: {}", from.display()));
                }
                fs::remove_file(from).map_err(error)?;
            }
            write_move(&mut j, r, mode == "copy")?;
        }
        if mode == "move" {
            for r in rows.iter().rev().filter(|r| r["dir"] == true) {
                let dir = value_path(r, "from")?;
                if fs::read_dir(dir).map_err(error)?.next().is_none() {
                    fs::remove_dir(dir).map_err(error)?;
                }
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        j = reconcile(j)?;
        j["error"] = json!(e);
    }
    save_receipt(&j)?;
    Ok(j)
}
static DRAFT: Mutex<Option<(String, String, Vec<Value>)>> = Mutex::new(None);
fn preview(b: &Browse, args: &[Value]) -> Out<Value> {
    let id = string(args, 0)?;
    let dir = directory(b, id)?;
    let options = argument(args, 2)?;
    let start = options["start"]
        .as_u64()
        .or_else(|| options["start"].as_str()?.parse().ok())
        .ok_or("Invalid start")?;
    let mut rows = vec![];
    let mut used = std::collections::HashMap::new();
    for (order, from) in paths(b, id, argument(args, 1)?)?.into_iter().enumerate() {
        if !from.is_file() {
            return Err("Select files".into());
        }
        let base = from.file_stem().unwrap_or_default().to_string_lossy();
        let ext = from
            .extension()
            .map(|v| format!(".{}", v.to_string_lossy()))
            .unwrap_or_default();
        let name = match options["mode"].as_str() {
            Some("single") => text(&options["filename"])?.to_owned(),
            Some("replace") => {
                let find = text(&options["find"])?;
                if find.is_empty() {
                    return Err("Enter text to replace".into());
                }
                base.replace(find, text(&options["replace"])?) + &ext
            }
            _ => {
                let mut out = String::new();
                let mut c = text(&options["template"])?.chars().peekable();
                let n = start.checked_add(order as u64).ok_or("Invalid start")?;
                while let Some(ch) = c.next() {
                    match ch {
                        '{' if options["fields"].is_array() => {
                            let mut trial = c.clone();
                            let tag: String = trial.by_ref().take_while(|t| *t != '}').collect();
                            if !matches!(tag.as_str(), "model" | "width" | "height" | "seed" | "date" | "created" | "modified" | "連番")
                                || c.clone().nth(tag.chars().count()) != Some('}')
                            {
                                out.push('{');
                                continue;
                            }
                            c = trial;
                            if tag == "連番" {
                                out.push_str(&format!("{n:03}"));
                            } else {
                                let value = options["fields"][order][&tag].as_str()
                                    .filter(|v| !v.is_empty())
                                    .ok_or_else(|| format!("{}: {{{}}}", base, tag))?;
                                out.push_str(value);
                            }
                        }
                        '*' => out.push_str(&base),
                        '#' => {
                            let mut w = 1;
                            while c.peek() == Some(&'#') {
                                c.next();
                                w += 1;
                            }
                            if w > 255 {
                                return Err("Name too long".into());
                            }
                            out.push_str(&format!("{n:0w$}"));
                        }
                        _ => out.push(ch),
                    }
                }
                out + &ext
            }
        };
        let mut err = "";
        let valid = valid_leaf(&name);
        let to = if valid {
            from.with_file_name(&name)
        } else {
            from.clone()
        };
        if !valid {
            err = "Invalid name"
        } else if from.as_os_str() != to.as_os_str() && to.exists() {
            err = "Name already exists"
        }
        if let Some(old) = used.insert(key(&to), rows.len()) {
            let v: &mut Value = &mut rows[old];
            v["error"] = json!("Duplicate destination");
            err = "Duplicate destination";
        }
        rows.push(json!({"oldName":from.strip_prefix(dir).unwrap_or(&from),"newName":to.strip_prefix(dir).unwrap_or(&to),"error":err,"original":fingerprint(&from)?,"from":from,"to":to}));
    }
    let token = uid();
    *DRAFT.lock().map_err(error)? = Some((id.into(), token.clone(), rows.clone()));
    Ok(json!({"rows":rows,"token":token}))
}
fn zip(owner: isize, b: &Browse, args: &[Value]) -> Out<Value> {
    let id = string(args, 0)?;
    let (base, ps) = if let Some(dir) = args.get(2).and_then(Value::as_str) {
        let dir = PathBuf::from(dir);
        if !dir.is_absolute() || !dir.is_dir() {
            return Err("Invalid folder".into());
        }
        (dir.parent().ok_or("Select a folder")?.to_owned(), vec![dir])
    } else {
        (
            directory(b, id)?.to_owned(),
            paths(b, id, argument(args, 1)?)?,
        )
    };
    let level = string(args, 3)?;
    let method = string(args, 4)?;
    if !matches!(level, "0" | "1" | "3" | "5" | "7" | "9")
        || !matches!(method, "Deflate" | "LZMA" | "BZip2")
    {
        return Err("Invalid ZIP settings".into());
    }
    let name = base
        .join(ps[0].file_stem().ok_or("Select a file")?)
        .with_extension("zip");
    let Some(target) = picker(owner, "zip", &name.to_string_lossy())? else {
        return Ok(Value::Null);
    };
    let target = PathBuf::from(target);
    if target.exists()
        || target
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("zip"))
    {
        return Err("Select a new ZIP filename".into());
    }
    let parent = fs::canonicalize(target.parent().ok_or("Invalid destination")?).map_err(error)?;
    for p in &ps {
        if p.is_dir() && parent.starts_with(fs::canonicalize(p).map_err(error)?) {
            return Err("Save the archive outside its source folder".into());
        }
    }
    let tmp = parent.join(format!(".ez-zip-{}", uid()));
    fs::create_dir(&tmp).map_err(error)?;
    let archive = tmp.join("new.zip");
    let list = tmp.join("files.txt");
    let mixed = ps.iter().any(|p| !p.starts_with(&base));
    let staging = tmp.join("images");
    let mut staged = Vec::new();
    let result = (|| -> Out<()> {
        let mut entries = String::new();
        if mixed { fs::create_dir(&staging).map_err(error)?; }
        let base = if mixed { &staging } else { &base };
        for source in &ps {
            let p = if mixed {
                let target = staging.join(source.file_name().ok_or("Invalid file name")?);
                let target = if target.exists() {free_name(&target, false, &HashSet::new())} else {target};
                staged.push(target.clone());
                fs::hard_link(source, &target).or_else(|_| fs::copy(source, &target).map(|_| ())).map_err(error)?;
                target
            } else {source.clone()};
            entries.push_str(".\\");
            entries.push_str(&p.strip_prefix(&base).map_err(error)?.to_string_lossy());
            entries.push('\n');
        }
        fs::write(&list, entries).map_err(error)?;
        let mut cmd = Command::new(
            PathBuf::from(std::env::var_os("ProgramFiles").ok_or("7-Zip unavailable")?)
                .join(r"7-Zip\7z.exe"),
        );
        cmd.current_dir(&base)
            .args([
                "a",
                "-tzip",
                &format!("-mx={level}"),
                &format!("-mm={}", if level == "0" { "Copy" } else { method }),
                "-scsUTF-8",
                "-spd",
            ])
            .arg(&archive)
            .arg(format!("@{}", list.display()));
        output(cmd, &[])?;
        mv(&archive, &target, false)
    })();
    let _ = fs::remove_file(archive);
    let _ = fs::remove_file(list);
    for file in staged { let _ = fs::remove_file(file); }
    if mixed { let _ = fs::remove_dir(staging); }
    let _ = fs::remove_dir(tmp);
    result?;
    Ok(json!(target))
}
pub fn call(owner: isize, name: &str, args: &[Value], b: &Browse) -> Option<Out<Value>> {
    if !matches!(
        name,
        "pick"
            | "openFilePicker"
            | "pickEditor"
            | "pickViewBackground"
            | "copyText"
            | "external"
            | "showFile"
            | "exploreDir"
            | "reveal"
            | "newFolder"
            | "entryAction"
            | "cutFiles"
            | "removeImages"
            | "externalEdit"
            | "sendTargets"
            | "sendFiles"
            | "batchInfo" | "batchWrite" | "batchTime"
            | "transferFiles"
            | "previewRename"
            | "applyRename"
            | "resumeRename"
            | "ackRename"
            | "zipSelection"
            | "associate"
            | "opticalDrives"
    ) {
        return None;
    }
    Some((|| -> Out<Value> {
        match name {
            "pick" | "openFilePicker" => {
                return Ok(json!(picker(
                    owner,
                    if name == "pick" { "folder" } else { "file" },
                    ""
                )?))
            }
            "pickEditor" => {
                if let Some(editor) = picker(owner, "editor", "")? {
                    crate::set_preference("editor", json!(&editor))?;
                    return Ok(json!(editor));
                }
                return Ok(Value::Null);
            }
            "pickViewBackground" => {
                let Some(background) = picker(owner, "background", "")? else {
                    return Ok(Value::Null);
                };
                let file = Path::new(&background);
                if !file.is_absolute() || !file.is_file() || !crate::media::mime(file).starts_with("image/") {
                    return Err("Choose a supported background image".into());
                }
                crate::set_preference("viewBackgroundPath", json!(&background))?;
                return Ok(json!(background));
            }
            "copyText" => {
                let s = string(args, 0)?;
                if s.len() > 32 * 1024 * 1024 {
                    return Err("Clipboard text is too large".into());
                }
                forms("if($r.text.Length){[Windows.Forms.Clipboard]::SetText($r.text)}else{[Windows.Forms.Clipboard]::Clear()}",json!({"text":s}))?;
            }
            "external" => {
                let url = string(args, 0)?;
                if !(url.starts_with("https://civitai.com/")
                    || url.starts_with("https://huggingface.co/")
                    || url == "https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust#readme")
                    || url.chars().any(|c| c.is_control() || c == '\\')
                {
                    return Err("Invalid model distribution URL".into());
                }
                forms("Start-Process -FilePath $r.url", json!({"url":url}))?;
            }
            "showFile" | "exploreDir" => explore(Path::new(string(args, 0)?), name == "showFile")?,
            "reveal" => {
                let id = string(args, 0)?;
                if let Some(archive) = b.archive_path(id) {
                    explore(archive, true)?;
                } else {
                    explore(&file(b, id, argument(args, 1)?)?, true)?;
                }
            }
            "newFolder" => {
                let dir = directory(b, string(args, 0)?)?;
                let leaf = string(args, 1)?;
                if !valid_leaf(leaf) {
                    return Err("Invalid folder name".into());
                }
                fs::create_dir(dir.join(leaf)).map_err(error)?;
            }
            "entryAction" => {
                let id = string(args, 0)?;
                let p = Path::new(string(args, 1)?);
                if !b.entry(id, p) {
                    return Err("Selection changed".into());
                }
                match string(args, 2)? {
                    "explore" => explore(p, true)?,
                    "openAssociated" => open_associated_file(owner, p)?,
                    "drag" => drag(None, &[p.to_owned()])?,
                    "copy" | "cut" => {
                        helper(&[OsStr::new(string(args, 2)?)], &[p.to_owned()])?;
                    }
                    "rename" => {
                        let n = string(args, 3)?;
                        if !valid_leaf(n) {
                            return Err("Invalid name".into());
                        }
                        let to = p.with_file_name(n);
                        mv(p, &to, false)?;
                        return Ok(json!(to));
                    }
                    _ => return Err("Invalid entry action".into()),
                }
            }
            "cutFiles" | "removeImages" => {
                let ps = paths(b, string(args, 0)?, argument(args, 1)?)?;
                match name {
                    "cutFiles" => {
                        helper(
                            &[OsStr::new(if args.get(2) == Some(&Value::Bool(true)) {
                                "copy"
                            } else {
                                "cut"
                            })],
                            &ps,
                        )?;
                    }
                    _ => return remove(owner, ps, args.get(2) == Some(&Value::Bool(true))),
                }
            }
            "externalEdit" => {
                let prefs = crate::preferences();
                let editor = prefs["editor"]
                    .as_str()
                    .map(Path::new)
                    .filter(|path| path.is_file())
                    .ok_or("Choose an external editor in Settings")?;
                let image = file(b, string(args, 0)?, argument(args, 1)?)?;
                let mut child = Command::new(editor);
                if let Some(dir) = editor.parent() {
                    child.current_dir(dir);
                }
                child.arg(image).spawn().map_err(error)?;
            }
            "sendTargets" | "sendFiles" => {
                let dest =
                    PathBuf::from(std::env::var_os("APPDATA").ok_or("SendTo folder unavailable")?)
                        .join(r"Microsoft\Windows\SendTo");
                let mut targets = vec![];
                for f in fs::read_dir(&dest).map_err(error)? {
                    let name = f.map_err(error)?.file_name().to_string_lossy().into_owned();
                    if !name.starts_with('.') && !name.eq_ignore_ascii_case("desktop.ini") {
                        targets.push(name);
                    }
                }
                if name == "sendTargets" {
                    return Ok(json!(targets));
                }
                let target = string(args, 2)?;
                if !targets.iter().any(|s| s == target) {
                    return Err("Destination changed".into());
                }
                helper(
                    &["send".as_ref(), dest.join(target).as_os_str()],
                    &paths(b, string(args, 0)?, argument(args, 1)?)?,
                )?;
            }
            "associate" => associate(argument(args, 0)?)?,
            "opticalDrives" => return optical_drives(),
            "batchInfo" | "batchWrite" | "batchTime" => return batch::run(name, b, args),
            "previewRename" => return preview(b, args),
            "applyRename" => {
                let mut guard = DRAFT.lock().map_err(error)?;
                let (id, token, rows) = guard.as_ref().ok_or("Refresh the rename preview")?;
                if token != string(args, 0)?
                    || b.directory(id).is_none()
                    || rows.iter().any(|r| r["error"] != "")
                {
                    return Err("Refresh the rename preview".into());
                }
                let rows = rows
                    .iter()
                    .filter(|r| r["from"] != r["to"])
                    .cloned()
                    .collect();
                *guard = None;
                return publish_receipt(execute(rows, "rename")?);
            }
            "ackRename" => {
                let lock = crate::profile_lock("file-operation.lock").map_err(error)?;
                lock.lock().map_err(error)?;
                let current = pending()?;
                if !current.is_null() && current["id"] == *argument(args, 0)? {
                    fs::remove_file(journal()).map_err(error)?;
                }
            }
            "resumeRename" => {
                let Some(_lock) = lock_journal()? else { return Ok(Value::Null) };
                return publish_receipt(reconcile(pending()?)?);
            }
            "transferFiles" => return publish_receipt(transfer(owner, b, args)?),
            "zipSelection" => return zip(owner, b, args),
            _ => unreachable!(),
        }
        Ok(Value::Null)
    })())
}
