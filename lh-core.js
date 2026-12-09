/* ロケハンシム 共通ユーティリティ（地理計算・時刻・オブジェクト形状・投影）
 * window.LH に公開し、app.js と各3Dビュー（view3d-*.js）から使う。
 */
(() => {
'use strict';
const R_EARTH = 6371008.8;
const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const norm360 = a => ((a % 360) + 360) % 360;
const angDiff = (a, b) => { const d = Math.abs(norm360(a) - norm360(b)) % 360; return d > 180 ? 360 - d : d; };
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtM = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 1 : 2) + ' km' : (m < 10 ? m.toFixed(1) : Math.round(m)) + ' m';
const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
const dirName = b => DIRS[Math.round(norm360(b) / 22.5) % 16];

function distance(a, b) {
  const p1 = rad(a.lat), p2 = rad(b.lat), dp = p2 - p1, dl = rad(b.lng - a.lng);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(a, b) {
  const p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lng - a.lng);
  return norm360(deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))));
}
function dest(p, brg, d) {
  const dr = d / R_EARTH, t = rad(brg), p1 = rad(p.lat), l1 = rad(p.lng);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lng: ((deg(l2) + 540) % 360) - 180 };
}
// 近距離用：東 e・北 n [m] だけずらした点
function offset(p, e, n) { return { lat: p.lat + n / 111320, lng: p.lng + e / (111320 * Math.cos(rad(p.lat))) }; }
function enu(from, to) { const d = distance(from, to), b = rad(bearing(from, to)); return { e: d * Math.sin(b), n: d * Math.cos(b) }; }

// --- タイムゾーン ---
const dtfCache = {};
function tzParts(date, tz) {
  const f = dtfCache[tz] || (dtfCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const o = {}; for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second };
}
function tzOffsetMin(tz, date) { const p = tzParts(date, tz); return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - date.getTime()) / 60000); }
function localToDate(dateStr, minutes, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const off = tzOffsetMin(tz, new Date(guess));
  let t = guess - off * 60000;
  const off2 = tzOffsetMin(tz, new Date(t));
  if (off2 !== off) t = guess - off2 * 60000;
  return new Date(t);
}
const validDate = d => d instanceof Date && !isNaN(d.getTime());
const fmtTime = (date, tz) => { if (!validDate(date)) return '—'; const p = tzParts(date, tz); return pad(p.h) + ':' + pad(p.mi); };
const localMinutes = (date, tz) => { if (!validDate(date)) return null; const p = tzParts(date, tz); return p.h * 60 + p.mi; };
const todayIn = tz => { const p = tzParts(new Date(), tz); return `${p.y}-${pad(p.mo)}-${pad(p.d)}`; };
const nowMinutesIn = tz => { const p = tzParts(new Date(), tz); return p.h * 60 + p.mi; };

// --- 座標文字列の解析（10進数・度分秒・GoogleマップURL） ---
function parseCoord(str) {
  const s = String(str).trim(); if (!s) return null;
  const ok = (a, b) => isFinite(a) && isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b } : null;
  let m = s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/); if (m) return ok(+m[1], +m[2]);
  m = s.match(/[?&](?:q|query|ll|center|viewpoint|destination)=(-?\d+(?:\.\d+)?)\s*(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i); if (m) return ok(+m[1], +m[2]);
  m = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/); if (m) return ok(+m[1], +m[2]);
  const dms = [...s.matchAll(/(\d+(?:\.\d+)?)\s*[°度]\s*(?:(\d+(?:\.\d+)?)\s*['′’分]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″”]|''|秒)\s*)?/g)];
  if (dms.length >= 2) {
    const val = (mm, isLat) => {
      let v = +mm[1] + (+mm[2] || 0) / 60 + (+mm[3] || 0) / 3600;
      const around = s.slice(Math.max(0, mm.index - 3), mm.index + mm[0].length + 2);
      if (isLat ? /[S南]/i.test(around) : /[W西]/i.test(around)) v = -v;
      return v;
    };
    return ok(val(dms[0], true), val(dms[1], false));
  }
  m = s.match(/(-?\d+(?:\.\d+)?)\s*[,，、\s]\s*(-?\d+(?:\.\d+)?)/);
  if (m) { let a = +m[1], b = +m[2]; if (Math.abs(a) > 90 && Math.abs(b) <= 90) [a, b] = [b, a]; return ok(a, b); }
  return null;
}

// --- カメラ光学 ---
function optics(V) {
  const sen = window.SENSORS.find(x => x.id === V.sensor) || window.SENSORS[0];
  const a = (window.ASPECTS.find(x => x.id === V.aspect) || window.ASPECTS[0]).v;
  let w, h;
  if (a >= sen.w / sen.h) { w = sen.w; h = sen.w / a; } else { h = sen.h; w = sen.h * a; }
  const f = V.focal, hfov = 2 * Math.atan(w / (2 * f)), vfov = 2 * Math.atan(h / (2 * f));
  const d = Math.max(distance(V.cam, V.tgt), 0.05), hd = bearing(V.cam, V.tgt);
  return { sen, aspect: a, hfov: deg(hfov), vfov: deg(vfov), eq: f * 43.267 / Math.hypot(sen.w, sen.h), dist: d, heading: hd,
    tilt: deg(Math.atan2(V.tgt.h - V.cam.h, d)), frameW: 2 * d * Math.tan(hfov / 2), frameH: 2 * d * Math.tan(vfov / 2) };
}

// --- オブジェクト形状 ---
const typeOf = id => window.OBJECT_TYPES.find(t => t.id === id) || window.OBJECT_TYPES[0];
// パーツの足元形状（ローカル x=右, y=前 [m]）を緯度経度の輪に
function partRing(obj, part, n = 16) {
  const H = rad(obj.heading || 0), cx = part.dx || 0, cy = part.dy || 0, pts = [];
  const toLL = (x, y) => { const e = x * Math.cos(H) + y * Math.sin(H), nn = -x * Math.sin(H) + y * Math.cos(H); const p = offset(obj, e, nn); return [p.lng, p.lat]; };
  if (part.shape === 'circle') for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; pts.push(toLL(cx + part.r * Math.cos(a), cy + part.r * Math.sin(a))); }
  else { const w = part.w / 2, l = part.l / 2; for (const [x, y] of [[-w, -l], [w, -l], [w, l], [-w, l]]) pts.push(toLL(cx + x, cy + y)); }
  pts.push(pts[0]);
  return pts;
}
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1)); h.push(h[0]); return h;
}
// 3D押し出し用の GeoJSON（MapLibre）と地面に落ちる影
function objectFeatures(objs, sun) {
  const solids = [], shadows = [];
  const shadowOn = sun && sun.alt > 2;
  const k = shadowOn ? Math.min(1 / Math.tan(rad(sun.alt)), 25) : 0, sh = rad(sun ? sun.az + 180 : 0);
  for (const o of objs) {
    const t = typeOf(o.type);
    for (const part of t.parts) {
      const ring = partRing(o, part);
      solids.push({ type: 'Feature', properties: { base: part.base, top: part.top, color: part.color }, geometry: { type: 'Polygon', coordinates: [ring] } });
      if (shadowOn) {
        const L = part.top * k, e = L * Math.sin(sh), n = L * Math.cos(sh);
        const moved = ring.map(([lng, lat]) => { const q = offset({ lat, lng }, e, n); return [q.lng, q.lat]; });
        shadows.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [hull(ring.concat(moved))] } });
      }
    }
  }
  return { solids: { type: 'FeatureCollection', features: solids }, shadows: { type: 'FeatureCollection', features: shadows } };
}

// --- 撮影フレームへの投影（ピンホールモデル）。どの3D描画エンジンでも同じ結果になる ---
function project(V, o, frame, p) {
  const v = enu(V.cam, p), u = (p.h ?? 0) - V.cam.h;
  const H = rad(o.heading), T = rad(o.tilt);
  const f = [Math.sin(H) * Math.cos(T), Math.cos(H) * Math.cos(T), Math.sin(T)];
  const r = [Math.cos(H), -Math.sin(H), 0];
  const up = [-Math.sin(H) * Math.sin(T), -Math.cos(H) * Math.sin(T), Math.cos(T)];
  const w = [v.e, v.n, u];
  const z = w[0] * f[0] + w[1] * f[1] + w[2] * f[2]; if (z < 0.3) return null;
  const x = w[0] * r[0] + w[1] * r[1], y = w[0] * up[0] + w[1] * up[1] + w[2] * up[2];
  const fp = (frame.w / 2) / Math.tan(rad(o.hfov / 2));
  return { x: frame.x + frame.w / 2 + x * fp / z, y: frame.y + frame.h / 2 - y * fp / z, z };
}

// --- 地面の高さ（日本国内）：国土地理院の標高タイル ＋ ジオイド高 = 楕円体高 ---
let geoidGrid = null;
function geoidAt(lat, lng) {
  const G = window.GEOID_JP; if (!G) return null;
  if (!geoidGrid) { const bin = atob(G.b64), a = new Int16Array(bin.length / 2); for (let i = 0; i < a.length; i++) a[i] = (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) << 16 >> 16; geoidGrid = a; }
  const y = (lat - G.lat0) / G.step, x = (lng - G.lng0) / G.step;
  if (y < 0 || x < 0 || y > G.rows - 1 || x > G.cols - 1) return null;
  const i = Math.min(Math.floor(y), G.rows - 2), j = Math.min(Math.floor(x), G.cols - 2), fy = y - i, fx = x - j;
  const v = (r, c) => geoidGrid[r * G.cols + c] / 100;
  return (v(i, j) * (1 - fx) + v(i, j + 1) * fx) * (1 - fy) + (v(i + 1, j) * (1 - fx) + v(i + 1, j + 1) * fx) * fy;
}
const demCache = new Map();
function demTile(url) {
  if (demCache.has(url)) return demCache.get(url);
  const p = new Promise(res => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 256; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); res(ctx.getImageData(0, 0, 256, 256).data); } catch { res(null); } };
    img.onerror = () => res(null); img.src = url;
  });
  demCache.set(url, p); return p;
}
// 国土地理院 標高タイル（PNG）の画素値 → 標高[m]。無効値は null
async function demAt(lat, lng) {
  for (const [z, kind] of [[15, 'dem5a_png'], [14, 'dem_png']]) {
    const n = 2 ** z, xt = (lng + 180) / 360 * n, yt = (1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * n;
    const tx = Math.floor(xt), ty = Math.floor(yt), px = Math.floor((xt - tx) * 256), py = Math.floor((yt - ty) * 256);
    const d = await demTile(`https://cyberjapandata.gsi.go.jp/xyz/${kind}/${z}/${tx}/${ty}.png`); if (!d) continue;
    const k = (py * 256 + px) * 4, x = d[k] * 65536 + d[k + 1] * 256 + d[k + 2];
    if (x === 8388608) continue;
    return (x < 8388608 ? x : x - 16777216) * 0.01;
  }
  return null;
}

// --- 自然光のモデル：太陽高度から光の色・強さ・空の色・色かぶりを連続的に決める ---
// 実際の空の見え方（昼の白色光 → 夕方の橙 → 日没後の青 → 夜）を参考にしたキーフレームを線形補間する
const LKEYS = [
  //  高度,  太陽光の色,  強さ, 空(天頂), 空(地平),  影の濃さ, 暖色度, 夜度
  [-18, '#2a3560', 0.05, '#03050c', '#0a1024', 0.00, 0.0, 1.0],
  [-9,  '#3a4a86', 0.08, '#0b1430', '#25346a', 0.00, 0.0, 0.85],
  [-6,  '#5868b0', 0.12, '#16245a', '#4a5aa0', 0.00, 0.1, 0.62],
  [-3,  '#c07a78', 0.22, '#2c3f86', '#d0806a', 0.05, 0.6, 0.38],
  [0,   '#ff8a4a', 0.45, '#4c64a8', '#ff9e64', 0.15, 1.0, 0.16],
  [3,   '#ffa95e', 0.75, '#5f80c4', '#ffc08a', 0.30, 0.9, 0.05],
  [8,   '#ffcf9a', 1.00, '#6693d6', '#f6d9b8', 0.42, 0.55, 0.0],
  [20,  '#fff0dc', 1.25, '#5b95e2', '#d6e6f4', 0.50, 0.15, 0.0],
  [45,  '#ffffff', 1.40, '#4a8be0', '#dbe9f6', 0.55, 0.0, 0.0]
];
const hex2rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgb2hex = c => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
const mixHex = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => lerp(v, B[i], t))); };
function lightModel(alt) {
  const a = clamp(alt, -18, 45);
  let i = 0; while (i < LKEYS.length - 2 && a > LKEYS[i + 1][0]) i++;
  const k0 = LKEYS[i], k1 = LKEYS[i + 1], t = clamp((a - k0[0]) / (k1[0] - k0[0]), 0, 1);
  const m = { sun: mixHex(k0[1], k1[1], t), sunI: lerp(k0[2], k1[2], t), skyTop: mixHex(k0[3], k1[3], t), horizon: mixHex(k0[4], k1[4], t),
    shadow: lerp(k0[5], k1[5], t), warm: lerp(k0[6], k1[6], t), night: lerp(k0[7], k1[7], t) };
  // 画面全体の色かぶり：夜〜薄明は青く暗く（乗算）、夕方は橙（ソフトライト）
  if (m.night > 0.02) { const c = hex2rgb(mixHex('#5a6fb8', '#0b1230', clamp((m.night - 0.3) / 0.7, 0, 1))); m.tint = { color: `rgba(${c[0]},${c[1]},${c[2]},${(0.15 + 0.55 * m.night).toFixed(3)})`, blend: 'multiply' }; }
  else if (m.warm > 0.05) m.tint = { color: `rgba(255,140,60,${(0.22 * m.warm).toFixed(3)})`, blend: 'soft-light' };
  else m.tint = null;
  return m;
}

window.LH = { R_EARTH, rad, deg, clamp, lerp, norm360, angDiff, pad, esc, fmtM, dirName, distance, bearing, dest, offset, enu,
  tzParts, tzOffsetMin, localToDate, validDate, fmtTime, localMinutes, todayIn, nowMinutesIn, parseCoord, optics, typeOf, partRing, hull, objectFeatures, project, geoidAt, demAt, lightModel, mixHex };
})();
