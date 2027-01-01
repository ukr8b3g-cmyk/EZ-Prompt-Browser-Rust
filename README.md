# EZ Prompt Browser Rust

[日本語の使い方](#日本語)　·　[Windows Setup](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/EZ-Prompt-Browser-Rust-1.1.1-Windows-x64-Setup.exe)　·　[Windows ZIP](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/EZ-Prompt-Browser-Rust-1.1.1-Windows-x64.zip)　·　[SHA-256](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/SHA256SUMS.txt)　·　[MIT](LICENSE)

A fast Windows image browser and prompt viewer. Select an image to see how it was generated, then copy the settings you want to reuse.

![English interface with Favorites, a six-column thumbnail grid and the status bar](docs/screenshots/overview-en.png)

## What you can do

| Task | Features |
| --- | --- |
| [Browse images](#open-your-first-folder) | Scan thumbnails across subfolders, zoom in, compare images side by side or start a slideshow. |
| [Inspect details](#inspect-and-copy) | Check the histogram and Exif data, see the model and LoRAs, and look up their sources. |
| [Reuse prompts](#inspect-and-copy) | Copy the positive prompt or seed in one click, or pick individual words in Prompt Viewer. |
| [Find images](#search-a-folder) | Search by prompt, model, LoRA or seed. Group images by shared settings. |
| [Compare prompts](#compare-two-prompts) | See which words and settings changed. Copy just the additions or the shared text. |
| [Organize files](#organize-and-export) | Rate, label, tag and annotate images. Collect picks from different folders in Image Basket. |
| [Batch process](#organize-and-export) | Resize, convert, rename or adjust timestamps. Save generation data as JSON. |
| [Manage history](#choose-what-to-keep) | Pin frequent copies, set retention periods, clear histories and limit the thumbnail cache. |

## Supported formats

| Use | Formats and limits |
| --- | --- |
| View images | PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF (first page), TGA, ICO |
| Play animations | GIF, WebP, APNG in View |
| Preview files | PSD, PSP/PSPIMAGE and 18 camera RAW formats including DNG, CR2, NEF and ARW. RAW previews use the embedded JPEG. |
| Windows codec required | HEIC/HEIF, JPEG XL and JPEG 2000. JPEG XL and JPEG 2000 did not open on our test PC. |
| Browse archives | ZIP and RAR with [7-Zip](https://www.7-zip.org/). Create ZIP archives only. |
| Batch export | PNG, JPEG, WebP, BMP, TIFF. Only the first frame or page is saved. |

**Embedded data** · Read A1111-style Stable Diffusion parameters (including compatible Forge files), ComfyUI prompts and workflows, Exif and ICC profiles when present.

**Requirements** · Windows 10/11 x64 and [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). Enable PSP, camera RAW and codec-dependent formats under **Alt + O → File formats**.

## Open your first folder

1. Run **Windows Setup** for your user account. For the ZIP edition, extract the entire archive and open `EZ Prompt Browser Rust.exe` beside the `assets` folder.
2. Choose a folder in the tree or paste its path into the address bar. Select an image that contains generation metadata. The examples below use sample PNGs with A1111 parameters. Available fields depend on what the original app saved.
3. Press **Enter** to switch between Manage and View. Use the wheel to step through images and **Ctrl + wheel** to zoom. Drag the rectangle in the navigator to move around a magnified image. Right-click the status bar to choose which fields appear there.

Launch the app again to open another window. Each window keeps its own folder and selection. Favorites are shared. If the app is hidden in the notification area, launching it restores that window first.

## Inspect and copy

Choose **Copy all generation data** in Properties, the image context menu, the Prompts menu or Prompt Viewer. This copies the prompt, negative prompt and generation settings together as plain text. Prompt Viewer copies your current edits.

Open **Properties** to view the selected image’s prompt and seed. For a quick copy, right-click a thumbnail and choose **Copy Positive Prompt** or **Copy Seed**. For individual words or settings, open **Prompt Viewer**. The model section lists recorded resources separately from the prompt. Online lookup can contact Civitai and Hugging Face. Turn off automatic lookup in Settings to keep it local.

![Prompt Viewer with model, positive and negative prompts and clickable generation parameters](docs/screenshots/details-en.png)

| Default shortcut | Action |
| --- | --- |
| Ctrl + Alt + G | Copy all generation data |
| Ctrl + Shift + C | Copy the positive prompt |
| Ctrl + Alt + C | Copy the seed |
| Ctrl + Shift + P | Open Prompt Viewer |
| Ctrl + Shift + F | Search generation data |
| Ctrl + Shift + D | Compare selected prompts |
| Ctrl + Shift + H | Open copy history |
| Alt + O | Open settings |

## Search a folder

Press **Ctrl + Shift + F**, choose both prompts and type `amber`. Six of the fifteen sample images match. Add a second word to require both terms, or refine those six results by model, LoRA or exact seed. Choose **Find matching settings** on one image to use it as your starting point.

![Six results for amber in the current list](docs/screenshots/find-en.png)

## Compare two prompts

Ctrl-click two images in Manage and press **Ctrl + Shift + D**. The left side shows words removed from the baseline in red. The right side shows additions in green. Here, the lighting changed from “amber sunset” to “blue hour” and the seed changed by one. Copy the additions to try the new lighting, or copy the shared words to keep the landscape description.

![Prompt comparison showing the changes in lighting and seed](docs/screenshots/compare-en.png)

## Organize and export

Use ratings, color labels, categories, tags and notes to mark keepers. Add images from several folders to **Image Basket** to work with them together. Batch rename supports patterns such as `{model}_{seed}_###`. Check the proposed names before applying changes.

Select images and choose **Convert format**. Pick a destination, choose whether to resize, and set which metadata to carry over. Outside PNG, generation data uses EZ Browser’s own format. Save JSON for use in other apps. Check the results before sharing files that may contain prompts or Exif.

![Batch output size, metadata and destination controls](docs/screenshots/export-en.png)

## Choose what to keep

Open **Alt + O → History**. Set a separate count and retention period for copies, searches, destinations and navigation. Use **Clear histories** to remove existing entries. Disabling recording stops new entries. Pinned copies survive exit. Up to 100 pins share the 5 MiB copy history budget with ordinary copies.

![History settings with retention periods, memory options and cleanup controls](docs/screenshots/retention-en.png)

By default, browsing and searching do not keep prompt text in the metadata cache. Explicit copies and the catalog have separate controls. For a smaller catalog, index settings only. Include prompts for text search across indexed files. Full records over 256 KiB are skipped and counted. Thumbnail cache limits are managed separately.

## Build from source

Use Rust for `x86_64-pc-windows-msvc`, the Windows .NET Framework compiler and NSIS 3. In PowerShell run

```powershell
.\scripts\Build-Release.ps1 -NsisCompiler 'C:\Path\To\makensis.exe'
```

The installer, ZIP and checksums are written to `dist`. Generation metadata components come from [EZ Prompt Viewer](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Viewer). [Historical startup measurements for v1.0.0](docs/performance.md#english) · [Trial data](docs/performance.csv)

---

## 日本語

**EZ Prompt Browser Rust** は、Windows用の高速画像ブラウザー兼プロンプトビューアーです。画像を選ぶと、生成に使ったプロンプトやシードを確認してコピーできます。

[セットアップ版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/EZ-Prompt-Browser-Rust-1.1.1-Windows-x64-Setup.exe)　·　[ZIP版](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/EZ-Prompt-Browser-Rust-1.1.1-Windows-x64.zip)　·　[SHA-256](https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust/releases/download/v1.1.1/SHA256SUMS.txt)

![日本語の画像一覧画面。左にお気に入り、中央に6列のサムネイル、下部にステータスバー](docs/screenshots/overview-ja.png)

### できること

| 目的 | 主な機能 |
| --- | --- |
| [画像を見る](#最初のフォルダーを開く) | サブフォルダーも含めて一覧表示。拡大、横並び比較、スライドショーにも対応 |
| [画像情報を確認する](#プロンプトやシードをコピーする) | ヒストグラムやExif、使用モデル、LoRAを表示。配布元も検索 |
| [プロンプトを再利用する](#プロンプトやシードをコピーする) | プロンプトやシードをワンクリックでコピー。必要な単語だけのコピーも可能 |
| [画像を探す](#夕焼けの画像を探す) | プロンプト、モデル名、LoRA、シードで検索。同じ生成条件の画像をグループ化 |
| [違いを比べる](#2枚の違いを見つける) | 変更した単語や生成設定を色分け。追加した語句や共通部分だけをコピー |
| [画像を整理する](#画像をまとめて整理する) | 星、色、タグ、メモで分類。別々のフォルダーから気になる画像をバスケットに集める |
| [まとめて処理する](#画像をまとめて整理する) | リサイズ、形式変換、名前や日時の変更を一括で実行。生成情報をJSONで保存 |
| [履歴を管理する](#履歴とカタログの容量を管理する) | よく使うコピーを固定。履歴の保存期間を設定し、不要な履歴を一括削除 |

### 対応フォーマット

| 用途 | 形式と注意点 |
| --- | --- |
| 画像表示 | PNG、JPEG、WebP、GIF、BMP、AVIF、TIFF（先頭ページ）、TGA、ICO |
| アニメーション再生 | ビューアーでGIF、WebP、APNGを再生 |
| プレビュー | PSD、PSP／PSPIMAGE、カメラRAW 18形式（DNG、CR2、NEF、ARWなど）。RAWは埋め込みJPEGを表示 |
| Windowsの対応コーデックが必要 | HEIC／HEIF、JPEG XL、JPEG 2000。検証環境ではJPEG XLとJPEG 2000は読み込めませんでした |
| 書庫 | [7-Zip](https://www.7-zip.org/) でZIP・RARを閲覧。作成はZIPのみ |
| 一括書き出し | PNG、JPEG、WebP、BMP、TIFF。先頭のフレームまたはページだけを保存 |

**埋め込み情報**　Stable DiffusionやForgeの生成設定（A1111形式）、ComfyUIのプロンプトとワークフロー、Exif、ICCプロファイルを読み取れます。

**動作環境**　Windows 10／11（64ビット）と [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) が必要です。PSP、カメラRAW、追加コーデックを使う形式は **Alt + O → 対応形式** で有効にします。

### 最初のフォルダーを開く

1. セットアップ版を実行します。ZIP版はフォルダーごと展開し、`assets` と同じ場所にある `EZ Prompt Browser Rust.exe` を起動します。
2. 初回は英語表示です。**Alt + O** で設定を開き、**General → Language** で日本語を選びます。
3. 左のツリーからフォルダーを選ぶか、アドレス欄にパスを貼り付けます。下の例では、生成条件を埋め込んだ風景画像を15枚使っています。表示できる項目は画像に記録された内容によって変わります。
4. **Enter** で一覧とビューアーを切り替えます。ホイールで前後の画像に移動し、**Ctrl＋ホイール** で拡大します。拡大中はナビゲーターの枠をドラッグして表示位置を調整できます。下部のステータスバーは右クリックで表示項目を選べます。

アプリをもう一度起動すると、別のウィンドウが開きます。フォルダーと選択画像はウィンドウごとに独立し、お気に入りは共有します。通知領域に常駐して画面を閉じている場合は、先にその画面が開きます。

### プロンプトやシードをコピーする

「生成情報をすべてコピー」を選ぶと、プロンプト、ネガティブプロンプト、生成設定をまとめてテキストでコピーできます。プロパティ、画像の右クリック、上部の「生成情報」メニュー、プロンプトビューアーから使えます。プロンプトビューアーでは編集中の内容をコピーします。

右上の「プロパティ」を開くと、選んだ画像の生成情報が表示されます。画像を右クリックすると「ポジティブプロンプトをコピー」「シードをコピー」を選べます。一部の単語だけ使いたいときは、プロンプトビューアーの「部分コピー」を開きます。下部の生成設定は値ごとにコピーできます。

![プロンプトビューアーの上部にコピー操作と使用モデル、下部に生成設定](docs/screenshots/details-ja.png)

「使用モデル・リソース」には、画像に記録されたモデルやLoRAを本文と分けて表示します。配布元の照合にはCivitaiやHugging Faceへの通信が発生する場合があります。自動照合は設定でオフにできます。

| 初期ショートカット | 操作 |
| --- | --- |
| Ctrl + Alt + G | 生成情報をすべてコピー |
| Ctrl + Shift + C | ポジティブプロンプトをコピー |
| Ctrl + Alt + C | シードをコピー |
| Ctrl + Shift + P | プロンプトビューアーを開く |
| Ctrl + Shift + F | プロンプト検索 |
| Ctrl + Shift + D | プロンプト差分比較 |
| Ctrl + Shift + H | コピー履歴 |
| Alt + O | 設定を開く |

### 夕焼けの画像を探す

**Ctrl + Shift + F** を押し、検索対象を「両方のプロンプト」にして `amber` と入力すると、作例15枚のうち6枚が見つかります。スペースで区切ると、すべての語を含む画像に絞れます。

![amber の検索結果。15枚のうち6枚が一致し、各行から差分比較を開ける](docs/screenshots/find-ja.png)

さらに絞るには「前の検索結果だけを再検索」をオンにし、モデル名やLoRA、シードを指定します。シードは数値全体で一致します。画像から探す場合は「同じ生成条件の画像を検索」、条件別にまとめて見る場合は「生成条件でグループ化」を使います。

### 2枚の違いを見つける

一覧で **Ctrl** を押しながら2枚を選び、**Ctrl + Shift + D** を押します。「変更点のみ」をオンにすると、左に削除された語、右に追加された語が並びます。

![赤い欄に夕焼けの語句、緑の欄に青い時間帯の語句。下段にはシードの違い](docs/screenshots/compare-ja.png)

この例では `amber sunset` が `blue hour` に変わり、シードも72461から72462に変わっています。光の表現だけ試すなら「追加部分をコピー」、山と森の描写を再利用するなら「共通部分をコピー」を選びます。

### 画像をまとめて整理する

星評価、色ラベル、カテゴリー、タグ、メモで候補を整理できます。別々のフォルダーから集めるときは「バスケットに追加」を使います。一括リネームでは `{model}_{seed}_###` のようにモデル名、シード、連番を組み合わせ、変更後の名前を確認してから実行できます。

![ファイル形式変換の出力サイズ、生成情報・Exif・ICCの保持、JSON保存と保存先](docs/screenshots/export-ja.png)

画像を複数選び「ファイル形式変換」を開きます。出力サイズ、形式、残すメタデータ、保存先の順に指定します。PNG以外の生成情報は本アプリ専用の形式です。他のアプリでも使う場合は「JSONも保存」を選びます。配布前にはプロンプトやExifが含まれていないか確認してください。

### 履歴とカタログの容量を管理する

**Alt + O → 履歴管理** で、コピー履歴、検索履歴、移動・出力先、戻る・進むの件数と保存期間を個別に指定します。記録をオフにすると新規追加が止まります。すでに保存した履歴は「個別に整理」または「履歴を一括クリア」から削除できます。

![履歴管理の設定。上半分に件数と期間、下半分に保存の選択とクリア操作](docs/screenshots/retention-ja.png)

- **よく使うコピーだけ残す**　コピー履歴を「終了まで」にして、必要な項目だけ固定します。固定は最大100件、コピー履歴全体の上限は固定分を含めて5 MiBです。
- **閲覧時のメモリ使用量を抑える**　初期設定では「閲覧・検索後にプロンプト本文をメモリに保持しない」がオンです。明示的なコピーとカタログ登録は別に管理されます。
- **カタログを小さくする**　「カタログ・キャッシュ」で生成設定だけを登録します。登録済みの画像を本文でも検索したい場合はプロンプトを含めます。全文登録で256 KiBを超えるレコードはスキップされ、件数が表示されます。

[ビルド手順](#build-from-source) · [MITライセンス](LICENSE) · [旧版の起動時間と測定条件](docs/performance.md#日本語)
