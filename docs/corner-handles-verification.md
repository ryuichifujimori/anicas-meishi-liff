# 写真の四隅の持ち手の検証

名刺プレビューの写真の四隅に持ち手を出し、写真を触れることが見て分かるようにした改修の検証記録。

## やり方

- `next build → next start` し、headless Chromium で Step1〜5 を実際に操作した（スクリプト: [corner-handles-run.js](corner-handles-run.js)）。
  - PC: 1280×900（マウス）
  - スマホ: Pixel 7 の画面サイズ・タッチ操作（CDP のタッチイベント）
- GAS と ops の受け口は Playwright で横取りし、送られた `adjust` と入稿PDFを保存した。
- 入稿PDFは PyMuPDF で 300dpi の画像にした。

## 結果（33項目すべて PASS）

| # | 受入基準 | 結果 |
|---|---|---|
| 1 | 開いた時点で四隅に持ち手（PC・スマホ） | 1枚=4つ、2枚=8つ |
| 2 | PCで持ち手をドラッグ→拡大 | 右下を外へ50px → scale 1.18 |
| 3 | スマホで持ち手を指で引く→拡大 | 持ち手の中心から14px外れた所を押しても取れる → scale 1.14 |
| 4 | 枠より小さくならない | 持ち手を内へ引き切っても scale 1（今と同じ制限） |
| 5 | PCのカーソル | 写真の上 `grab`、ドラッグ中 `grabbing`、離すと `grab`、持ち手の上 `nwse-resize` |
| 6 | ホイール・Ctrl+ホイール・2本指・ドラッグ | 4つとも写真が変わる |
| 7 | PDF・確認画面・完了画面に持ち手なし | 持ち手の要素 0 個／PDF画像に写らない |
| 8 | 2枚・3枚で別々に動く | 2枚目の持ち手だけ引く → 1枚目は scale 1 のまま。隣り合う角はそれぞれ自分の写真に付く |
| 9 | `?edit=` でも同じ | PC・スマホとも持ち手8つ、2枚目だけ拡大して差し替え |
| 10 | 説明文 | 足していない |
| 11 | 印刷の決まり | PDF 61.0×97.0mm、写真 350dpi、フォント埋め込み、`lib/print.ts` は触っていない |

## 画面

| | 開いた時点 | 持ち手で拡大した後 |
|---|---|---|
| PC 1枚 | ![](corner-handles-pc-1-open.png) | ![](corner-handles-pc-1-grown.png) |
| PC 2枚 | ![](corner-handles-pc-2-open.png) | ![](corner-handles-pc-2-grown.png) |
| スマホ 1枚 | ![](corner-handles-sp-1-open.png) | ![](corner-handles-sp-1-grown.png) |
| スマホ 2枚 | ![](corner-handles-sp-2-open.png) | ![](corner-handles-sp-2-grown.png) |
| `?edit=` PC／スマホ | ![](corner-handles-pc-edit-grown.png) | ![](corner-handles-sp-edit-grown.png) |

## 入稿PDF（持ち手で拡大した状態）と完了画面

| PC 1枚のPDF | PC 2枚のPDF | `?edit=` 完了画面 |
|---|---|---|
| ![](corner-handles-pc-1-pdf.png) | ![](corner-handles-pc-2-pdf.png) | ![](corner-handles-sp-edit-done.png) |
