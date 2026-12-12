use super::{error, identity, localized, recycle_operation, wide, FileIdentity, OleSession, Out};
use std::{
    fs, io,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use windows::{
    core::{implement, Ref, HRESULT, PCWSTR},
    Win32::{
        Foundation::E_ABORT,
        System::Ole::OleInitialize,
        UI::Shell::{
            IFileOperationProgressSink, IFileOperationProgressSink_Impl, IShellItem,
            SHCreateItemFromParsingName,
        },
    },
};

#[derive(Default)]
struct ResultState {
    recycled: bool,
    error: Option<String>,
}

#[implement(IFileOperationProgressSink)]
struct VerifyDelete {
    path: PathBuf,
    original: FileIdentity,
    state: Arc<Mutex<ResultState>>,
}

impl IFileOperationProgressSink_Impl for VerifyDelete_Impl {
    fn StartOperations(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn FinishOperations(&self, _: HRESULT) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostRenameItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreMoveItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostMoveItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreCopyItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostCopyItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostNewItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: &PCWSTR,
        _: u32,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn UpdateProgress(&self, _: u32, _: u32) -> windows::core::Result<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }

    fn PreDeleteItem(&self, _: u32, _: Ref<IShellItem>) -> windows::core::Result<()> {
        if identity(&self.path).is_ok_and(|now| now == self.original) {
            return Ok(());
        }
        self.state.lock().unwrap().error = Some(format!(
            "{}: {}",
            localized("File changed", "ファイルが変更されました"),
            self.path.display()
        ));
        Err(E_ABORT.into())
    }

    fn PostDeleteItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        hr: HRESULT,
        recycled: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        let mut state = self.state.lock().unwrap();
        if hr.is_ok() && !recycled.is_null() && state.error.is_none() {
            state.recycled = true;
        } else if state.error.is_none() {
            state.error = hr.ok().err().map(error);
        }
        Ok(())
    }
}

pub(super) fn run(
    owner: isize,
    paths: &[PathBuf],
    identities: &[FileIdentity],
) -> Out<(Vec<PathBuf>, String)> {
    unsafe { OleInitialize(None) }.map_err(error)?;
    let _ole = OleSession;
    let op = recycle_operation(owner)?;
    let mut states = Vec::with_capacity(paths.len());
    for (path, &original) in paths.iter().zip(identities) {
        let native = wide(path);
        let item: IShellItem =
            unsafe { SHCreateItemFromParsingName(PCWSTR(native.as_ptr()), None) }.map_err(error)?;
        let state = Arc::new(Mutex::new(ResultState::default()));
        let sink: IFileOperationProgressSink = VerifyDelete {
            path: path.clone(),
            original,
            state: Arc::clone(&state),
        }
        .into();
        unsafe { op.DeleteItem(&item, &sink) }.map_err(error)?;
        states.push(state);
    }
    let performed = unsafe { op.PerformOperations() };
    let aborted = unsafe { op.GetAnyOperationsAborted() };
    let mut removed = Vec::with_capacity(paths.len());
    let mut problem = None;
    for (path, state) in paths.iter().zip(states) {
        let state = state.lock().unwrap();
        if let Some(reason) = &state.error {
            problem.get_or_insert_with(|| reason.clone());
        }
        // A skipped operation or a replacement at the same path must not clear the row.
        if state.recycled
            && fs::symlink_metadata(path).is_err_and(|err| err.kind() == io::ErrorKind::NotFound)
        {
            removed.push(path.clone());
        }
    }
    let issue = problem
        .or_else(|| performed.err().map(error))
        .or_else(|| match aborted {
            Ok(aborted) if !aborted.as_bool() && removed.len() == paths.len() => None,
            Err(err) => Some(error(err)),
            _ => Some(
                localized(
                    "The Recycle Bin operation was cancelled or could not finish.",
                    "ごみ箱への移動が中止されたか、完了できませんでした。",
                )
                .into(),
            ),
        })
        .unwrap_or_default();
    Ok((removed, issue))
}
