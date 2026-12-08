# ロケハンシム v0.3（構図チェック・シミュレータ）

緯度経度や地図UIで世界の主要都市をバーチャルにロケハンするWebシミュレータです。
ビルド不要の静的サイト（HTML/CSS/JS）です。

## 起動

ローカル:
```bash
cd locahan-sim
python3 -m http.server 8080
# → http://localhost:8080 を開く
```
※ 必ずHTTPサーバー経由で開いてください（Googleフォトリアル3Dは `file://` では動きません）。

公開（いずれも静的ホスティングでOK）:
- GitHub Pages：リポジトリにこのフォルダを置き、Settings → Pages で公開
- Vercel / Netlify / Cloudflare Pages：フォルダをそのままデプロイ

## ファイル構成
| ファイル | 役割 |
|---|---|
| index.html | 画面構造 |
| style.css | デザイン（PC：右パネル／スマホ：下パネル） |
| app.js | 平面図・カメラビュー制御、カメラワーク、録画、UI、ショットリスト |
| lh-core.js | 地理計算・時刻・光学・オブジェクト形状・投影の共通関数 |
| view3d-maplibre.js | 標準3Dビュー（MapLibre・キー不要） |
| view3d-cesium.js | 3D都市モデルビュー（CesiumJS 1.147.0 をCDNから読込）。PLATEAU（キー不要）と Google フォトリアル（APIキー必須） |
| geoid-jp.js | 日本周辺のジオイド高（EGM96、0.25°格子）。PLATEAU表示で地面の高さを求めるのに使用 |
| cities.js | 都市プリセット、センサー、アスペクト比、タイムゾーン、人・物の形状、カメラワーク定義 |
| vendor/ | MapLibre GL JS 5.24.1、SunCalc 1.9.0（同梱） |

## 外部サービス（プロトタイプ用・差し替え前提）
- 地図タイル：OpenFreeMap（`CONFIG.style`）
- 航空写真：Esri World Imagery（`CONFIG.satellite`）※商用利用時は契約条件を確認
- 住所検索：Nominatim（`CONFIG.geocoder`）※1リクエスト/秒まで。本番は自前ホストか商用ジオコーダへ

設定は `app.js` 冒頭の `CONFIG` にまとまっています。

## ライセンス表記
地図データ © OpenStreetMap contributors（ODbL）／ OpenMapTiles ／ OpenFreeMap。
MapLibre GL JS（BSD-3-Clause）、SunCalc（BSD-2-Clause）。

## Googleフォトリアル3D（任意）
- Google Cloud で Map Tiles API を有効化したAPIキーを画面の「3D → Google フォトリアル」で入力します（キーはブラウザ内のみに保存）。
- このモードでは規約に合わせて平面図もGoogleの2D航空写真に切り替わり、データ提供元の表記を画面に表示します。
- 公開URLで使う場合は、APIキーにHTTPリファラー制限をかけてください。

## PLATEAU（国内・無料、既定）
- 国土交通省 PLATEAU の建築物モデル（3D Tiles）を、注視点とカメラがある市区町村ぶん自動で読み込みます。テクスチャ付き LOD2 を優先します。
- 使うサービス：PLATEAU データカタログAPI（api.plateauview.mlit.go.jp）、国土地理院の逆ジオコーダ・標高タイル・航空写真。
- 地面の高さ＝国土地理院の標高＋ジオイド高（EGM96）。数十cmずれる場合は「カメラ」タブの「地面の高さ補正」で調整します。
- 出典表記：3D都市モデル（Project PLATEAU）国土交通省（CC BY 4.0）、地理院タイル（国土地理院）。
- PLATEAU 配信サービスは国の試験運用で、提供期間やサービスレベルは保証されていません。
