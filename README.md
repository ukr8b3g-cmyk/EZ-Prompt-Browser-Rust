[日本語](#日本語) · [Windows Setup](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.0.12/EZ-Prompt-Browser-Rust-1.0.12-Windows-x64-Setup.exe) · [Windows ZIP](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.0.12/EZ-Prompt-Browser-Rust-1.0.12-Windows-x64.zip) · [MIT License](LICENSE)

![Manage showing favorites, image thumbnails, and the selected image's prompt](docs/screenshots/manage-overview.png)

# EZ Prompt Browser Rust

A simple, fast Windows image browser built with Rust and WebView2. Open local images, browse folders, and read embedded generation prompts in one window. Keep the app running in the notification area for quick reopening.

## Install and open

1. Download and run **Windows Setup** to install for the current user and add a Start menu shortcut. For the ZIP edition, extract the full archive and run **EZ Prompt Browser Rust.exe** beside its `assets` folder.
2. Open a folder in the **Folder tree**, or paste a path into the address bar. The first launch opens in English with **Folder tree** selected.
3. Choose an image to read its metadata in **Properties**. Press Enter or double-click to open **View**. Use the mouse wheel or Page Up/Page Down to step through images, Ctrl + mouse wheel to zoom, and Enter to return to Manage. In the comparison window, scroll over an image to zoom.

The app requires 64-bit Windows 10 or 11 and the Microsoft Edge WebView2 Runtime. ZIP and RAR browsing and ZIP creation use an installed copy of 7-Zip. [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) · [7-Zip](https://www.7-zip.org/)

Language is the first option in **Settings**. Turn off **Show the folder tree first** in the Manage settings to start in Favorites. Both release packages share a per-user release profile under `%LOCALAPPDATA%\EZ Prompt Browser Rust Release`.

## What is included

- **Manage** — folder tree and favorites, folder covers, adjustable thumbnails, Quick Search with history, sorting, grouping, check marks, ratings, color labels, and side-by-side image viewing with independent rotation.
- **View** — adjustable fit and zoom settings, image navigation with optional wraparound, fullscreen, a collapsible filmstrip, slideshow, and QuickLook.
- **Prompt Viewer** — positive and negative prompts, generation settings, model and LoRA names recorded in the image, and BBox previews where available. Copy the positive prompt or seed from Properties, the image context menu, or Prompt Viewer. The copy buttons in Prompt Viewer use your current edits. Model source lookup can contact Civitai and Hugging Face and can be disabled in Settings.
- **Windows file operations** — copy, cut, paste, drag and drop with Explorer, rename, batch rename, recycle-bin settings, copy or move to a folder, and ZIP creation.
- **Formats and catalog** — common still images, animated GIF/WebP, PSD and PSP previews, optional camera RAW previews, Exif and ICC display, catalog search, and thumbnail cache maintenance.

## How it evolved

EZ Prompt Browser Rust grew out of a tool for reading embedded generation metadata. The first Rust release brings folder browsing, image viewing, and prompt inspection together in one Windows app.

## Screenshots

![Manage with folders, thumbnails, and Properties](docs/screenshots/manage.jpg)

Browse folders and select an image to read its prompt in Properties while staying in Manage.

<img src="docs/screenshots/properties-model-lookup.png" width="385" alt="Properties showing the prompt, generation settings, and a Civitai result">

Expand **Generation settings** for the recorded parameters. A matched model can display its version, sample images, and Civitai link.

### Settings

| Manage and View | Appearance and file handling |
| --- | --- |
| [<img src="docs/screenshots/settings-language-view.png" width="300" alt="Language, Manage, and View settings">](docs/screenshots/settings-language-view.png)<br>Change the interface language, startup folder, and default View zoom. | [<img src="docs/screenshots/settings-files-models.png" width="300" alt="Appearance, file operations, and model lookup settings">](docs/screenshots/settings-files-models.png)<br>Set the theme, deletion behavior, duplicate filename handling, and automatic model lookup. |

| Navigation and preview | Formats and catalog |
| --- | --- |
| [<img src="docs/screenshots/settings-shortcuts-quicklook.png" width="300" alt="Keyboard shortcuts, slideshow, QuickLook, and startup settings">](docs/screenshots/settings-shortcuts-quicklook.png)<br>Change shortcuts, slideshow timing, QuickLook controls, and startup behavior. | [<img src="docs/screenshots/settings-formats-catalog.png" width="300" alt="File types, archive plug-ins, color management, and catalog settings">](docs/screenshots/settings-formats-catalog.png)<br>Enable file formats and archive support, choose a color profile, and decide what the catalog indexes. |

<img src="docs/screenshots/settings-thumbnail-cache.jpg" width="555" alt="Thumbnail cache size and per-folder maintenance controls">

View the cache size by folder, set its limit, or clear and rebuild thumbnails for a selected folder.

## Build from source

Use a Rust MSVC toolchain targeting `x86_64-pc-windows-msvc`, the Windows .NET Framework compiler, and NSIS 3. From a Windows PowerShell session, run:

```powershell
.\scripts\Build-Release.ps1 -NsisCompiler 'C:\Path\To\makensis.exe'
```

This builds the Rust executable and both Windows shell helpers, then writes the installer, ZIP, and SHA-256 checksums to `dist\`. The code is distributed under the MIT license. Generation metadata components come from [EZ Prompt Viewer](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Viewer).

## Startup measurements

On the test PC, v1.0.0 displayed the image in a median of 1.10 s from a fresh launch and 0.20 s with the app already running in the notification area. [Test conditions](docs/performance.md#english) · [Trial data (CSV)](docs/performance.csv)

---

## 日本語

![お気に入り、サムネイル一覧、選択した画像のプロンプトを表示したManage](docs/screenshots/manage-overview.png)

EZ Prompt Browser Rustは、起動と画像表示の速さを重視したシンプルなWindows用画像ブラウザーです。RustとWebView2を使い、フォルダーの閲覧から画像に埋め込まれた生成プロンプトの確認まで、一つの画面で操作できます。通知領域に常駐させて、必要なときにすばやく開けます。

### インストールと基本操作

1. [セットアップ版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.0.12/EZ-Prompt-Browser-Rust-1.0.12-Windows-x64-Setup.exe)を実行すると、現在のWindowsユーザーにインストールされ、スタートメニューに追加されます。[ZIP版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.0.12/EZ-Prompt-Browser-Rust-1.0.12-Windows-x64.zip)は全体を展開し、`assets`と同じ場所にある実行ファイルを起動します。
2. 初回は英語で **Folder tree** が開きます。ツリーからフォルダーを選ぶか、アドレス欄にパスを入力します。
3. 画像を選ぶと右の **Properties** に生成情報が出ます。EnterかダブルクリックでViewに切り替えます。ホイールまたはPage Up／Page Downで画像を送り、Ctrl＋ホイールで拡大・縮小できます。EnterでManageに戻ります。比較画面では画像の上でホイールを回すと拡大・縮小できます。

言語は **Settings** の先頭で切り替えられます。Manageの「ツリーを先頭に表示」をオフにすると、お気に入りが初期表示になります。セットアップ版とZIP版は配布用のユーザープロファイル `%LOCALAPPDATA%\EZ Prompt Browser Rust Release` を共用します。

64ビット版のWindows 10または11とMicrosoft Edge WebView2ランタイムが必要です。ZIP／RARの閲覧とZIP作成には7-Zipを使用します。

### 主な機能

- **Manage** — フォルダーツリー、お気に入り、フォルダー表紙、サムネイルサイズ、履歴付きのクイック検索、並べ替えと絞り込み、チェック・星評価・色ラベル、複数画像の並列表示と個別回転。
- **View** — 画像のフィットと倍率の設定、画像送りとループ設定、全画面、開閉できるフィルムストリップ、スライドショー、QuickLook。
- **プロンプトビューアー** — ポジティブ・ネガティブプロンプト、生成設定、画像に記録されたモデル・LoRA、BBox表示。プロパティ、画像の右クリックメニュー、プロンプトビューアーから、ポジティブプロンプトとシードを個別にコピーできます。ビューアーでは編集中の内容をコピーでき、整形やTXT保存にも対応します。Civitai／Hugging Faceへの照合は設定でオフにできます。
- **ファイル操作** — コピー・切り取り・貼り付け、エクスプローラーとのドラッグ＆ドロップ、名前変更・一括リネーム、ごみ箱の設定、フォルダーへのコピー・移動、ZIP作成。
- **対応画像とカタログ** — 一般的な静止画、アニメーションGIF／WebP、PSD／PSPのプレビュー、設定で有効にできるカメラRAWプレビュー、Exif／ICC表示、カタログ検索、サムネイルキャッシュの整理。

### これまでの経過

画像の生成情報を読み取るツールから始まり、フォルダーの閲覧、画像表示、プロンプトの確認を一つのアプリにまとめました。v1.0.0はRust版の初回配布です。

### スクリーンショット

![フォルダーとサムネイル、プロパティを並べたManage](docs/screenshots/manage.jpg)

Manageで画像を選ぶと、一覧を開いたまま右のプロパティでプロンプトを読めます。

<img src="docs/screenshots/properties-model-lookup.png" width="385" alt="プロンプト、生成設定、Civitaiの照合結果を表示したプロパティ欄">

「生成設定」を開くと、画像に記録されたパラメーターを確認できます。モデルを照合できた場合は、バージョンやサンプル画像、Civitaiへのリンクが表示されます。

#### 設定画面

| ManageとView | 外観とファイル操作 |
| --- | --- |
| [<img src="docs/screenshots/settings-language-view.png" width="300" alt="言語、Manage、Viewの設定">](docs/screenshots/settings-language-view.png)<br>表示言語、起動時に開くフォルダー、Viewの初期倍率を設定できます。 | [<img src="docs/screenshots/settings-files-models.png" width="300" alt="外観、ファイル操作、モデル照合の設定">](docs/screenshots/settings-files-models.png)<br>テーマや削除の動作、同名ファイルがある場合の処理、モデルの自動照合を設定できます。 |

| 操作とプレビュー | ファイル形式とカタログ |
| --- | --- |
| [<img src="docs/screenshots/settings-shortcuts-quicklook.png" width="300" alt="ショートカット、スライドショー、QuickLook、起動の設定">](docs/screenshots/settings-shortcuts-quicklook.png)<br>ショートカット、スライドショーの間隔、QuickLookの起動操作、常駐を設定できます。 | [<img src="docs/screenshots/settings-formats-catalog.png" width="300" alt="対応ファイル形式、書庫、カラー管理、カタログの設定">](docs/screenshots/settings-formats-catalog.png)<br>使うファイル形式と書庫の種類、出力プロファイル、カタログに登録する情報を選べます。 |

<img src="docs/screenshots/settings-thumbnail-cache.jpg" width="555" alt="サムネイルキャッシュの容量とフォルダー別の整理操作">

サムネイルキャッシュは、フォルダー別の使用量を確認でき、上限の変更やフォルダー単位での削除・再構築ができます。

### ライセンスと起動の測定データ

MITライセンスで公開しています。[ライセンス全文](LICENSE)

テストPCでv1.0.0が画像を開くまでの時間を測定しました。中央値はコールド起動で1.10秒、通知領域に常駐した状態で0.20秒でした。[測定条件](docs/performance.md#日本語) · [各回の測定データ（CSV）](docs/performance.csv)
