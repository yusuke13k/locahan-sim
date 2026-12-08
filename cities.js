// 主要都市・定番撮影スポットのプリセット
// lat/lng = 被写体（ターゲット）の位置。カメラは heading の逆方向へ dist [m] 離れた位置に置かれる。
// 座標は地図上での概算値です。実際の撮影前に必ず現地・許可条件を確認してください。
window.CITY_PRESETS = [
  { city: "東京", country: "日本", tz: "Asia/Tokyo", lat: 35.6812, lng: 139.7671, spots: [
    { name: "東京駅 丸の内駅舎（駅前広場から）", lat: 35.68120, lng: 139.76560, heading: 90, dist: 16, focal: 24, camH: 1.6 },
    { name: "渋谷スクランブル交差点", lat: 35.65950, lng: 139.70055, heading: 330, dist: 90, focal: 24, camH: 12 },
    { name: "東京タワー（増上寺から）", lat: 35.65858, lng: 139.74543, heading: 300, dist: 350, focal: 35, camH: 1.6 },
    { name: "浅草 雷門", lat: 35.71110, lng: 139.79630, heading: 0, dist: 35, focal: 24, camH: 1.6 },
    { name: "新宿 歌舞伎町一番街", lat: 35.69370, lng: 139.70200, heading: 340, dist: 45, focal: 35, camH: 1.6 }
  ]},
  { city: "大阪", country: "日本", tz: "Asia/Tokyo", lat: 34.6937, lng: 135.5023, spots: [
    { name: "道頓堀 グリコサイン", lat: 34.66870, lng: 135.50120, heading: 30, dist: 45, focal: 35, camH: 3 }
  ]},
  { city: "京都", country: "日本", tz: "Asia/Tokyo", lat: 35.0116, lng: 135.7681, spots: [
    { name: "八坂の塔（八坂通から）", lat: 34.99860, lng: 135.77930, heading: 90, dist: 120, focal: 85, camH: 1.6 }
  ]},
  { city: "ソウル", country: "韓国", tz: "Asia/Seoul", lat: 37.5665, lng: 126.9780, spots: [
    { name: "北村韓屋村の路地", lat: 37.58260, lng: 126.98350, heading: 180, dist: 40, focal: 50, camH: 1.6 }
  ]},
  { city: "台北", country: "台湾", tz: "Asia/Taipei", lat: 25.0330, lng: 121.5654, spots: [
    { name: "台北101（象山から）", lat: 25.03390, lng: 121.56450, heading: 300, dist: 1350, focal: 70, camH: 120 }
  ]},
  { city: "香港", country: "香港", tz: "Asia/Hong_Kong", lat: 22.3193, lng: 114.1694, spots: [
    { name: "益昌大廈の中庭（見上げ）", lat: 22.28530, lng: 114.21780, heading: 0, dist: 30, focal: 16, camH: 1.6 }
  ]},
  { city: "シンガポール", country: "シンガポール", tz: "Asia/Singapore", lat: 1.2903, lng: 103.8520, spots: [
    { name: "マリーナベイ・サンズ（マーライオンから）", lat: 1.28340, lng: 103.86070, heading: 118, dist: 760, focal: 35, camH: 2 }
  ]},
  { city: "シドニー", country: "オーストラリア", tz: "Australia/Sydney", lat: -33.8688, lng: 151.2093, spots: [
    { name: "オペラハウス（ミセス・マッコーリーズ・チェアから）", lat: -33.85680, lng: 151.21530, heading: 295, dist: 700, focal: 85, camH: 3 }
  ]},
  { city: "パリ", country: "フランス", tz: "Europe/Paris", lat: 48.8566, lng: 2.3522, spots: [
    { name: "エッフェル塔（トロカデロから）", lat: 48.85837, lng: 2.29448, heading: 130, dist: 650, focal: 50, camH: 8 }
  ]},
  { city: "ロンドン", country: "イギリス", tz: "Europe/London", lat: 51.5074, lng: -0.1278, spots: [
    { name: "タワーブリッジ（南岸から）", lat: 51.50546, lng: -0.07536, heading: 70, dist: 300, focal: 50, camH: 2 }
  ]},
  { city: "ローマ", country: "イタリア", tz: "Europe/Rome", lat: 41.9028, lng: 12.4964, spots: [
    { name: "コロッセオ（フォーリ・インペリアーリ通りから）", lat: 41.89020, lng: 12.49220, heading: 125, dist: 300, focal: 50, camH: 1.6 }
  ]},
  { city: "ニューヨーク", country: "アメリカ", tz: "America/New_York", lat: 40.7128, lng: -74.0060, spots: [
    { name: "タイムズスクエア", lat: 40.75800, lng: -73.98550, heading: 15, dist: 120, focal: 35, camH: 1.6 },
    { name: "DUMBO マンハッタン橋ビュー", lat: 40.70440, lng: -73.98980, heading: 355, dist: 150, focal: 50, camH: 1.6 }
  ]},
  { city: "ロサンゼルス", country: "アメリカ", tz: "America/Los_Angeles", lat: 34.0522, lng: -118.2437, spots: [
    { name: "ハリウッドサイン（グリフィス天文台から）", lat: 34.13410, lng: -118.32150, heading: 310, dist: 2700, focal: 200, camH: 2 }
  ]},
  { city: "サンフランシスコ", country: "アメリカ", tz: "America/Los_Angeles", lat: 37.7749, lng: -122.4194, spots: [
    { name: "ペインテッド・レディース（アラモ・スクエアから）", lat: 37.77620, lng: -122.43280, heading: 80, dist: 120, focal: 50, camH: 1.6 }
  ]}
];

// カメラ・センサー（mm）
window.SENSORS = [
  { id: "ff", name: "フルサイズ (36×24)", w: 36, h: 24 },
  { id: "s35", name: "Super35 (24.89×18.66)", w: 24.89, h: 18.66 },
  { id: "alexa35", name: "ARRI ALEXA 35 (27.99×19.22)", w: 27.99, h: 19.22 },
  { id: "apsc", name: "APS-C (23.5×15.6)", w: 23.5, h: 15.6 },
  { id: "mft", name: "マイクロフォーサーズ (17.3×13)", w: 17.3, h: 13 },
  { id: "1in", name: "1インチ (13.2×8.8)", w: 13.2, h: 8.8 },
  { id: "phone", name: "スマホ（35mm換算で指定）", w: 36, h: 24 }
];

window.ASPECTS = [
  { id: "16:9", v: 16 / 9 }, { id: "2.39:1", v: 2.39 }, { id: "1.85:1", v: 1.85 },
  { id: "3:2", v: 1.5 }, { id: "4:3", v: 4 / 3 }, { id: "1:1", v: 1 }, { id: "9:16", v: 9 / 16 }
];

window.TIMEZONES = [
  "Asia/Tokyo", "Asia/Seoul", "Asia/Taipei", "Asia/Hong_Kong", "Asia/Shanghai", "Asia/Singapore",
  "Asia/Bangkok", "Asia/Dubai", "Australia/Sydney", "Europe/London", "Europe/Paris", "Europe/Rome",
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Pacific/Honolulu", "UTC"
];

// 配置オブジェクト（寸法 m）。parts: circle(r) / rect(w=左右, l=前後), base〜top の高さ, dx/dy=前後左右のずれ
window.OBJECT_TYPES = [
  { id: "person", name: "人（大人）", label: "人", h: 1.7, icon: "人", parts: [
    { shape: "circle", r: 0.19, base: 0, top: 1.44, color: "#e2572b" },
    { shape: "circle", r: 0.12, base: 1.48, top: 1.72, color: "#e2572b", head: true } ] },
  { id: "child", name: "人（子ども）", label: "子ども", h: 1.2, icon: "子", parts: [
    { shape: "circle", r: 0.15, base: 0, top: 0.98, color: "#f08a3c" },
    { shape: "circle", r: 0.1, base: 1.01, top: 1.21, color: "#f08a3c", head: true } ] },
  { id: "car", name: "乗用車", label: "車", h: 1.45, icon: "車", parts: [
    { shape: "rect", w: 1.8, l: 4.5, base: 0.25, top: 0.95, color: "#3d6fd6" },
    { shape: "rect", w: 1.6, l: 2.4, dy: -0.2, base: 0.95, top: 1.45, color: "#2c4f9e" } ] },
  { id: "van", name: "ロケバス・ワゴン", label: "ロケバス", h: 2.0, icon: "バ", parts: [
    { shape: "rect", w: 1.7, l: 4.7, base: 0.25, top: 2.0, color: "#d9dde3" } ] },
  { id: "tree", name: "木（中木）", label: "木", h: 5.5, icon: "木", parts: [
    { shape: "circle", r: 0.15, base: 0, top: 2.2, color: "#7a5a3a" },
    { shape: "circle", r: 1.6, base: 2.2, top: 5.5, color: "#3f8f4f", head: true } ] },
  { id: "sign", name: "立て看板", label: "看板", h: 1.2, icon: "看", parts: [
    { shape: "rect", w: 0.6, l: 0.08, base: 0, top: 1.2, color: "#f2c230" } ] }
];

// カメラワーク（説明文は用途の目安）
window.CAMERA_MOVES = [
  { id: "zoomIn", group: "寄り引きで見せる", name: "ズームイン", desc: "じわっと寄る", use: "注目させたい時に" },
  { id: "zoomOut", group: "寄り引きで見せる", name: "ズームアウト", desc: "引いて全体を見せる", use: "状況説明・締めに" },
  { id: "quickZoom", group: "寄り引きで見せる", name: "クイックズーム", desc: "一瞬でグッと寄る", use: "驚き・ツッコミに" },
  { id: "dollyZoom", group: "寄り引きで見せる", name: "ドリーズーム", desc: "背景だけ迫ってくる", use: "不安・衝撃の演出" },
  { id: "pan", group: "向きと移動で見せる", name: "パン", desc: "横に首を振る", use: "広さを伝える" },
  { id: "tilt", group: "向きと移動で見せる", name: "ティルト", desc: "縦に首を振る", use: "高さ・全身を見せる" },
  { id: "tracking", group: "向きと移動で見せる", name: "トラッキング", desc: "被写体と一緒に動く", use: "臨場感を出す" },
  { id: "arc", group: "向きと移動で見せる", name: "アーク", desc: "周りを回り込む", use: "主役を引き立てる" },
  { id: "handheld", group: "演出で見せる", name: "手持ちブレ", desc: "わざと揺らす", use: "臨場感・生っぽさ" },
  { id: "pedestal", group: "演出で見せる", name: "ペデスタル", desc: "カメラごと上下する", use: "目線の高さを変える" },
  { id: "dollyIn", group: "演出で見せる", name: "ドリーイン", desc: "カメラが近づく", use: "没入感を高める" },
  { id: "whipPan", group: "演出で見せる", name: "ウィップパン", desc: "素早く振って流す", use: "場面転換に便利" }
];
