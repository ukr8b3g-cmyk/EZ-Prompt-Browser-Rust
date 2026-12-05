use crate::browse::Browse;
use serde_json::{json, Value};
use std::ffi::{c_char, c_void, CStr, CString};
use std::path::Path;
use std::ptr::{null, null_mut};

#[link(name = "winsqlite3")]
extern "C" {
    fn sqlite3_open(filename: *const c_char, conn: *mut *mut c_void) -> i32;
    fn sqlite3_close(conn: *mut c_void) -> i32;
    fn sqlite3_errmsg(conn: *mut c_void) -> *const c_char;
    fn sqlite3_busy_timeout(conn: *mut c_void, ms: i32) -> i32;
    fn sqlite3_exec(
        conn: *mut c_void,
        sql: *const c_char,
        callback: *const c_void,
        arg: *mut c_void,
        msg: *mut *mut c_char,
    ) -> i32;
    fn sqlite3_prepare_v2(
        conn: *mut c_void,
        sql: *const c_char,
        len: i32,
        stmt: *mut *mut c_void,
        tail: *mut *const c_char,
    ) -> i32;
    fn sqlite3_finalize(stmt: *mut c_void) -> i32;
    fn sqlite3_bind_text(
        stmt: *mut c_void,
        i: i32,
        s: *const c_char,
        len: i32,
        destructor: isize,
    ) -> i32;
    fn sqlite3_bind_int64(stmt: *mut c_void, i: i32, v: i64) -> i32;
    fn sqlite3_bind_double(stmt: *mut c_void, i: i32, v: f64) -> i32;
    fn sqlite3_bind_null(stmt: *mut c_void, i: i32) -> i32;
    fn sqlite3_step(stmt: *mut c_void) -> i32;
    fn sqlite3_reset(stmt: *mut c_void) -> i32;
    fn sqlite3_column_text(stmt: *mut c_void, col: i32) -> *const c_char;
    fn sqlite3_column_int64(stmt: *mut c_void, col: i32) -> i64;
}
type Result<T> = std::result::Result<T, String>;
struct Db(*mut c_void);
struct Statement<'a> {
    raw: *mut c_void,
    db: &'a Db,
}
impl Drop for Db {
    fn drop(&mut self) {
        unsafe {
            sqlite3_close(self.0);
        }
    }
}
impl Drop for Statement<'_> {
    fn drop(&mut self) {
        unsafe {
            sqlite3_finalize(self.raw);
        }
    }
}
impl Db {
    fn open() -> Result<Self> {
        let root = crate::profile();
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let file = CString::new(
            root.join("image-catalog.sqlite3")
                .to_string_lossy()
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;
        let mut raw = null_mut();
        let rc = unsafe { sqlite3_open(file.as_ptr(), &mut raw) };
        if raw.is_null() {
            return Err("Unable to allocate SQLite connection".into());
        }
        let db = Self(raw);
        db.ok(rc)?;
        db.ok(unsafe { sqlite3_busy_timeout(raw, 4000) })?;
        db.exec("PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY COLLATE NOCASE,bytes INTEGER,modified REAL,created REAL,info INTEGER DEFAULT 0,generation TEXT); CREATE TABLE IF NOT EXISTS discs(id TEXT PRIMARY KEY,label TEXT); CREATE TABLE IF NOT EXISTS disc_files(id TEXT,name TEXT,bytes INTEGER,PRIMARY KEY(id,name));")?;
        Ok(db)
    }
    fn error(&self) -> String {
        unsafe {
            CStr::from_ptr(sqlite3_errmsg(self.0))
                .to_string_lossy()
                .into_owned()
        }
    }
    fn ok(&self, n: i32) -> Result<()> {
        if n == 0 {
            Ok(())
        } else {
            Err(self.error())
        }
    }
    fn exec(&self, sql: &str) -> Result<()> {
        let s = CString::new(sql).map_err(|e| e.to_string())?;
        self.ok(unsafe { sqlite3_exec(self.0, s.as_ptr(), null(), null_mut(), null_mut()) })
    }
    fn prepare(&self, sql: &str) -> Result<Statement<'_>> {
        let s = CString::new(sql).map_err(|e| e.to_string())?;
        let mut st = null_mut();
        self.ok(unsafe { sqlite3_prepare_v2(self.0, s.as_ptr(), -1, &mut st, null_mut()) })?;
        Ok(Statement { raw: st, db: self })
    }
    fn transaction(&self, f: impl FnOnce() -> Result<()>) -> Result<()> {
        self.exec("BEGIN IMMEDIATE")?;
        match f() {
            Ok(()) => self.exec("COMMIT"),
            Err(e) => {
                let _ = self.exec("ROLLBACK");
                Err(e)
            }
        }
    }
}
impl Statement<'_> {
    fn bind(&self, args: &[Value]) -> Result<()> {
        self.db.ok(unsafe { sqlite3_reset(self.raw) })?;
        for (n, v) in args.iter().enumerate() {
            let i = n as i32 + 1;
            let rc = unsafe {
                if let Some(s) = v.as_str() {
                    sqlite3_bind_text(
                        self.raw,
                        i,
                        s.as_ptr().cast(),
                        s.len().try_into().map_err(|_| "Text too large")?,
                        -1,
                    )
                } else if let Some(x) = v.as_i64() {
                    sqlite3_bind_int64(self.raw, i, x)
                } else if let Some(x) = v.as_bool() {
                    sqlite3_bind_int64(self.raw, i, x as i64)
                } else if let Some(x) = v.as_f64() {
                    sqlite3_bind_double(self.raw, i, x)
                } else if v.is_null() {
                    sqlite3_bind_null(self.raw, i)
                } else {
                    return Err("Invalid SQL value".into());
                }
            };
            self.db.ok(rc)?;
        }
        Ok(())
    }
    fn done(&self, args: &[Value]) -> Result<()> {
        self.bind(args)?;
        if unsafe { sqlite3_step(self.raw) } == 101 {
            Ok(())
        } else {
            Err(self.db.error())
        }
    }
    fn rows(
        &self,
        args: &[Value],
        mut collect: impl FnMut(&Self) -> Option<Value>,
        limit: usize,
    ) -> Result<Vec<Value>> {
        self.bind(args)?;
        let mut out = vec![];
        loop {
            match unsafe { sqlite3_step(self.raw) } {
                100 => {
                    if let Some(v) = collect(self) {
                        out.push(v);
                        if out.len() >= limit {
                            return Ok(out);
                        }
                    }
                }
                101 => return Ok(out),
                _ => return Err(self.db.error()),
            }
        }
    }
    fn text(&self, i: i32) -> String {
        unsafe {
            let p = sqlite3_column_text(self.raw, i);
            if p.is_null() {
                String::new()
            } else {
                CStr::from_ptr(p).to_string_lossy().into_owned()
            }
        }
    }
    fn integer(&self, i: i32) -> i64 {
        unsafe { sqlite3_column_int64(self.raw, i) }
    }
}

#[link(name = "kernel32")]
extern "system" {
    fn GetLogicalDrives() -> u32;
    fn GetDriveTypeW(root: *const u16) -> u32;
    fn GetVolumeInformationW(
        root: *const u16,
        name: *mut u16,
        cap: u32,
        serial: *mut u32,
        max: *mut u32,
        flags: *mut u32,
        fs: *mut u16,
        fscap: u32,
    ) -> i32;
}
fn drives() -> Vec<Value> {
    let mask = unsafe { GetLogicalDrives() };
    let mut list = vec![];
    for i in 0..26 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let root = format!("{}:\\", (b'A' + i) as char);
        let wide: Vec<_> = root.encode_utf16().chain([0]).collect();
        if unsafe { GetDriveTypeW(wide.as_ptr()) } != 5 {
            continue;
        }
        let mut buf = [0u16; 261];
        let mut serial = 0;
        let loaded = unsafe {
            GetVolumeInformationW(
                wide.as_ptr(),
                buf.as_mut_ptr(),
                261,
                &mut serial,
                null_mut(),
                null_mut(),
                null_mut(),
                0,
            )
        } != 0;
        let label =
            String::from_utf16_lossy(&buf[..buf.iter().position(|v| *v == 0).unwrap_or(buf.len())]);
        list.push(json!({"root":root,"id":loaded.then(||format!("{serial:08X}")),"label":if label.is_empty(){root.trim_end_matches('\\').to_owned()}else{label}}));
    }
    list
}
fn record_disc(db: &Db, browse: &Browse, root: &str) -> Result<()> {
    let medium = drives()
        .into_iter()
        .find(|d| d["root"] == root && d["id"].is_string())
        .ok_or("Insert a data disc first")?;
    let id = &medium["id"];
    let mut queue = vec![std::path::PathBuf::from(root)];
    db.transaction(|| {
        db.prepare("INSERT OR REPLACE INTO discs VALUES(?,?)")?
            .done(&[id.clone(), medium["label"].clone()])?;
        db.prepare("DELETE FROM disc_files WHERE id=?")?
            .done(&[id.clone()])?;
        let put = db.prepare("INSERT INTO disc_files VALUES(?,?,?)")?;
        while let Some(dir) = queue.pop() {
            use std::os::windows::fs::MetadataExt;
            let entries = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
            for e in entries {
                let e = e.map_err(|e| e.to_string())?;
                let p = e.path();
                let m = e.metadata().map_err(|e| e.to_string())?;
                if m.is_dir() && m.file_attributes() & 0x400 == 0 {
                    queue.push(p);
                } else if m.is_file() && browse.accepts(&p) {
                    let name = p.strip_prefix(root).map_err(|e| e.to_string())?;
                    put.done(&[id.clone(), json!(name), json!(m.len())])?;
                }
            }
        }
        if !drives().iter().any(|d| d["root"] == root && &d["id"] == id) {
            return Err("Disc changed".into());
        }
        Ok(())
    })
}

pub fn call(name: &str, args: &[Value], browse: &Browse) -> Option<Result<Value>> {
    if !matches!(
        name,
        "catalogSave" | "catalogSearch" | "opticalDrives" | "indexDisc" | "discs" | "discFiles"
    ) {
        return None;
    }
    Some((|| {
        if name == "opticalDrives" {
            return Ok(json!(drives()));
        }
        let db = Db::open()?;
        match name {
            "catalogSave" => {
                let id = args
                    .first()
                    .and_then(Value::as_str)
                    .ok_or("Missing catalog ID")?;
                let items = args
                    .get(1)
                    .and_then(Value::as_array)
                    .ok_or("Missing catalog rows")?;
                db.transaction(||{
                    let put=db.prepare("INSERT INTO files(path,bytes,modified,created,info,generation) VALUES(?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET bytes=excluded.bytes,modified=excluded.modified,created=excluded.created,info=max(files.info,excluded.info),generation=coalesce(excluded.generation,CASE WHEN files.bytes=excluded.bytes AND files.modified=excluded.modified THEN files.generation END)")?;
                    for item in items{
                        let i=item["index"].as_u64().ok_or("Missing image index")? as usize;
                        let (dir,row)=browse.rebuild_row(id,i).ok_or("Catalog selection changed")?;
                        let file=dir.join(row["name"].as_str().ok_or("Missing path")?);
                        let metadata=&item["generation"];
                        put.done(&[json!(file),row["bytes"].clone(),row["modified"].clone(),row["created"].clone(),json!(item["info"].as_bool().unwrap_or(false)),if metadata.is_null(){Value::Null}else{json!(metadata.to_string())}])?;
                    }Ok(())
                })?;
                Ok(Value::Null)
            }
            "catalogSearch" => {
                let term = args
                    .first()
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_lowercase();
                let words: Vec<_> = term.split_whitespace().collect();
                let mut sql = "SELECT path,info,generation IS NOT NULL FROM files".to_string();
                if !words.is_empty() {
                    sql.push_str(" WHERE ");
                    sql.push_str(
                        &vec![
                            "(instr(lower(path),?)>0 OR instr(lower(generation),?)>0)";
                            words.len()
                        ]
                        .join(" AND "),
                    );
                }
                sql.push_str(" ORDER BY path");
                let args: Vec<_> = words.iter().flat_map(|w| [json!(w), json!(w)]).collect();
                let stmt = db.prepare(&sql)?;
                Ok(json!(stmt.rows(
                    &args,
                    |s| {
                        let p = s.text(0);
                        browse
                            .accepts(Path::new(&p))
                            .then(|| json!({"path":p,"info":s.integer(1),"generated":s.integer(2)}))
                    },
                    101
                )?))
            }
            "indexDisc" => {
                record_disc(
                    &db,
                    browse,
                    args.first().and_then(Value::as_str).unwrap_or_default(),
                )?;
                Ok(Value::Null)
            }
            "discs" => {
                let st=db.prepare("SELECT d.id,d.label,count(f.name) FROM discs d LEFT JOIN disc_files f ON f.id=d.id GROUP BY d.id ORDER BY d.label")?;
                Ok(json!(st.rows(
                    &[],
                    |s| Some(json!({"id":s.text(0),"label":s.text(1),"count":s.integer(2)})),
                    usize::MAX
                )?))
            }
            "discFiles" => {
                let st=db.prepare("SELECT name,bytes FROM disc_files WHERE id=? AND instr(lower(name),lower(?))>0 ORDER BY name LIMIT 200")?;
                Ok(json!(st.rows(
                    args,
                    |s| Some(json!({"name":s.text(0),"bytes":s.integer(1)})),
                    200
                )?))
            }
            _ => unreachable!(),
        }
    })())
}

pub fn remove_paths(paths: &[std::path::PathBuf]) -> Result<()> {
    if !crate::profile().join("image-catalog.sqlite3").exists() {
        return Ok(());
    }
    let db = Db::open()?;
    db.transaction(|| {
        let del = db.prepare("DELETE FROM files WHERE path=? OR instr(lower(path),lower(?))=1")?;
        for path in paths {
            let s = path.to_string_lossy();
            del.done(&[json!(s), json!(format!("{}\\", s.trim_end_matches('\\')))])?;
        }
        Ok(())
    })
}
pub fn apply_moves(moves: &Value, op: &str) -> Result<()> {
    use std::os::windows::fs::MetadataExt;
    if !crate::profile().join("image-catalog.sqlite3").exists() {
        return Ok(());
    }
    let moves = moves.as_array().ok_or("Missing file operations")?;
    let db = Db::open()?;
    db.transaction(||{
        db.exec("CREATE TABLE IF NOT EXISTS last_rename(singleton INTEGER PRIMARY KEY,operation TEXT NOT NULL);")?;
        let done=db.prepare("SELECT operation FROM last_rename WHERE singleton=1")?.rows(&[],|s|Some(json!(s.text(0))),1)?;
        if done.first().and_then(Value::as_str)==Some(op){return Ok(());}
        db.exec("CREATE TEMP TABLE transfer AS SELECT *,path AS dest FROM files WHERE 0")?;
        let capture=db.prepare("INSERT INTO transfer SELECT *,? || substr(path,length(?)+1) FROM files WHERE path=? OR instr(lower(path),lower(?))=1")?;
        let del=db.prepare("DELETE FROM files WHERE path=? OR instr(lower(path),lower(?))=1")?;
        for m in moves{
            let from=m["from"].as_str().ok_or("Missing source")?;let to=m["to"].as_str().ok_or("Missing destination")?;
            capture.done(&[json!(to),json!(from),json!(from),json!(format!("{from}\\"))])?;
        }
        for m in moves{
            let from=m["from"].as_str().unwrap();let to=m["to"].as_str().unwrap();
            if m["copy"].as_bool()!=Some(true){del.done(&[json!(from),json!(format!("{from}\\"))])?;}
            del.done(&[json!(to),json!(format!("{to}\\"))])?;
        }
        db.exec("INSERT OR REPLACE INTO files(path,bytes,modified,created,info,generation) SELECT dest,bytes,modified,created,info,generation FROM transfer")?;
        let paths=db.prepare("SELECT dest FROM transfer")?.rows(&[],|s|Some(json!(s.text(0))),usize::MAX)?;
        let stamp=db.prepare("UPDATE files SET bytes=?,modified=?,created=? WHERE path=?")?;
        for path in paths{if let Some(p)=path.as_str(){
            if let Ok(m)=std::fs::metadata(p){
                stamp.done(&[json!(m.file_size()),json!(crate::browse::timestamp(m.last_write_time())),json!(crate::browse::timestamp(m.creation_time())),path])?;
            }
        }}
        db.prepare("INSERT OR REPLACE INTO last_rename VALUES(1,?)")?.done(&[json!(op)])?;
        Ok(())
    })
}
