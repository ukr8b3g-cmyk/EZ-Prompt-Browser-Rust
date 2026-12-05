# Startup measurements

## English

Windows build 26300, AMD Ryzen 9 3900X, EZ Prompt Browser Rust v1.0.0, and a local 880 × 1184 WebP image.

| Launch state | Trials | Median | Range |
| --- | ---: | ---: | ---: |
| Cold launch with the app stopped | 5 | 1,101 ms | 1,067–1,167 ms |
| Reopen with the app running in the notification area | 5 | 202 ms | 188–209 ms |

Timing starts when the executable is launched with the image path and ends at the first screen capture in which the target image is visible. The runs use the same WebView2 profile after one warm-up per scenario, with normal Windows file caching. For the resident runs, the app first displays a different image and then closes to the notification area before the target image is opened.

[Trial data (CSV)](performance.csv)

## 日本語

Windows ビルド26300、AMD Ryzen 9 3900Xで、EZ Prompt Browser Rust v1.0.0とローカルのWebP画像（880 × 1184）を使って測定しました。

| 起動方法 | 回数 | 中央値 | 最小–最大 |
| --- | ---: | ---: | ---: |
| アプリを終了した状態から起動 | 5 | 1,101 ms | 1,067–1,167 ms |
| 通知領域に常駐した状態から再表示 | 5 | 202 ms | 188–209 ms |

実行ファイルに画像のパスを渡した時点から、対象画像を画面キャプチャーで最初に確認できるまでの時間です。各条件で1回ずつ予備実行し、本測定では同じWebView2プロファイルを使用しました。Windowsのファイルキャッシュは通常どおりです。常駐時は別の画像を表示してから通知領域に格納し、対象画像を開き直しました。

[各回の測定データ（CSV）](performance.csv)
