[日本語](#日本語) · [Windows Setup](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/latest/download/EZ-Prompt-Browser-Rust-1.0.0-Windows-x64-Setup.exe) · [Windows ZIP](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/latest/download/EZ-Prompt-Browser-Rust-1.0.0-Windows-x64.zip)

# EZ Prompt Browser Rust

A Windows image browser for organizing local image collections and reading embedded AI generation metadata. It combines a Rust backend with the Manage, View, and Prompt Viewer interfaces from the earlier EZ Prompt Browser.

## Install and open

1. Download and run **Windows Setup** to install for the current user and add a Start menu shortcut. For the ZIP edition, extract the full archive and run **EZ Prompt Browser Rust.exe** beside its `assets` folder.
2. Open a folder in the **Folder tree**, or paste a path into the address bar. The first launch opens in English with **Folder tree** selected.
3. Choose an image to read its metadata in **Properties**. Press Enter or double-click to open **View**. Use the mouse wheel to step through images and Enter to return to the selected image in Manage.

The app requires 64-bit Windows 10 or 11 and the Microsoft Edge WebView2 Runtime. ZIP and RAR browsing and ZIP creation use an installed copy of 7-Zip. [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) · [7-Zip](https://www.7-zip.org/)

Language is the first option in **Settings**. Turn off **Show the folder tree first** in the Manage settings to start in Favorites. Both release packages share a per-user release profile under `%LOCALAPPDATA%\EZ Prompt Browser Rust Release`.

## What is included

- **Manage** — folder tree and favorites, folder covers, adjustable thumbnails, filename filtering, sorting, grouping, check marks, ratings, color labels, and multi-image comparison with independent rotation.
- **View** — zoom and pan, mouse-wheel navigation, fullscreen, a collapsible filmstrip, slideshow, and QuickLook.
- **Prompt Viewer** — positive and negative prompts, generation settings, model and LoRA names recorded in the image, and BBox previews where available. Format or edit the displayed prompt and copy it or save it as text. Model source lookup can contact Civitai and Hugging Face and can be disabled in Settings.
- **Windows file operations** — copy, cut, paste, drag and drop with Explorer, rename, batch rename, recycle-bin settings, copy or move to a folder, and ZIP creation.
- **Formats and catalog** — common still images, animated GIF/WebP, PSD and PSP previews, optional camera RAW previews, Exif and ICC display, catalog search, and thumbnail cache maintenance.

## How it evolved

The original EZ Prompt Viewer focused on reading generation metadata. The daily Windows browser added an ACDSee-style Manage/View workflow for browsing large folders. This first Rust release keeps that workflow and moves the desktop backend into a separate Windows app. Release validation compared the two editions on the same images and checked file exchange with Windows Explorer using test copies.

## Build from source

Use a Rust MSVC toolchain targeting `x86_64-pc-windows-msvc`, the Windows .NET Framework compiler, and NSIS 3. From a Windows PowerShell session, run:

```powershell
.\scripts\Build-Release.ps1 -NsisCompiler 'C:\Path\To\makensis.exe'
```

This builds the Rust executable and both Windows shell helpers, then writes the installer, ZIP, and SHA-256 checksums to `dist\`. The code is distributed under the MIT license. Generation metadata components come from [EZ Prompt Viewer](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Viewer).

---

## 日本語

EZ Prompt Browser Rustは、ローカルの画像整理と、画像に埋め込まれた生成情報の確認ができるWindows用アプリです。日常版のManage・View・プロンプトビューアーを引き継ぎ、デスクトップ側をRust＋WebView2に移しました。

### インストールと基本操作

1. [セットアップ版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/latest/download/EZ-Prompt-Browser-Rust-1.0.0-Windows-x64-Setup.exe)を実行すると、現在のWindowsユーザーにインストールされ、スタートメニューに追加されます。[ZIP版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/latest/download/EZ-Prompt-Browser-Rust-1.0.0-Windows-x64.zip)は全体を展開し、`assets`と同じ場所にある実行ファイルを起動します。
2. 初回は英語で **Folder tree** が開きます。ツリーからフォルダーを選ぶか、アドレス欄にパスを入力します。
3. 画像を選ぶと右の **Properties** に生成情報が出ます。EnterかダブルクリックでViewに切り替え、ホイールで画像を送り、EnterでManageの選択位置に戻れます。

言語は **Settings** の先頭で切り替えられます。Manageの「ツリーを先頭に表示」をオフにすると、お気に入りが初期表示になります。セットアップ版とZIP版は配布用のユーザープロファイル `%LOCALAPPDATA%\EZ Prompt Browser Rust Release` を共用します。

64ビット版のWindows 10または11とMicrosoft Edge WebView2ランタイムが必要です。ZIP／RARの閲覧とZIP作成には7-Zipを使用します。

### 主な機能

- **Manage** — フォルダーツリー、お気に入り、フォルダー表紙、サムネイルサイズ、ファイル名検索、並べ替えと絞り込み、チェック・星評価・色ラベル、複数画像の比較と個別回転。
- **View** — 拡大とパン、マウスホイールでの画像送り、全画面、開閉できるフィルムストリップ、スライドショー、QuickLook。
- **プロンプトビューアー** — ポジティブ・ネガティブプロンプト、生成設定、画像に記録されたモデル・LoRA、BBox表示。プロンプトの整形、表示内容の編集、コピー、TXT保存に対応します。Civitai／Hugging Faceへの照合は設定でオフにできます。
- **ファイル操作** — コピー・切り取り・貼り付け、エクスプローラーとのドラッグ＆ドロップ、名前変更・一括リネーム、ごみ箱の設定、フォルダーへのコピー・移動、ZIP作成。
- **対応画像とカタログ** — 一般的な静止画、アニメーションGIF／WebP、PSD／PSPのプレビュー、設定で有効にできるカメラRAWプレビュー、Exif／ICC表示、カタログ検索、サムネイルキャッシュの整理。

### これまでの経過

EZ Prompt Viewerで生成情報の読み取りを実装し、日常版の画像ブラウザーでACDSeeを参考にManageとViewを追加しました。v1.0.0はその操作を引き継いだRust版の初回配布です。同じ実画像で両版の表示を見比べ、エクスプローラーとのファイル操作もテスト用コピーで確認しました。
