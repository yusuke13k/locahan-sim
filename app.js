/* ロケハンシム v0.2 — メインロジック
 * 上段：平面図（MapLibre 2D）でカメラ・注視点・人や物を配置
 * 下段：カメラビュー（MapLibre 3D または Google フォトリアル）をレンズ画角どおりにライブ表示
 * 構成: 1) 設定・状態 2) 計算 3) 平面図 4) カメラビュー 5) 描画 6) カメラワーク 7) UI 8) ショット 9) 起動
 */
(() => {
'use strict';
const L = window.LH;
const { rad, deg, clamp, lerp, pad, esc, fmtM, dirName, distance, bearing, dest, offset } = L;
const $ = id => document.getElementById(id);

// ===== 1) 設定・状態 =====
const CONFIG = {
  style: 'https://tiles.openfreemap.org/styles/liberty',
  esri: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  gsi: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
  geocoder: 'https://nominatim.openstreetmap.org/search'
};
const KEY_STATE = 'locahan.state.v2', KEY_SHOTS = 'locahan.shots.v1', KEY_GKEY = 'locahan.gkey';
const FOCAL_MIN = 8, FOCAL_MAX = 800;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できない環境では無視 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* 無視 */ } }
};
let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800); }
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove(); return ok;
  }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function autoTz(lat, lng) {
  let best = null, bd = Infinity;
  for (const c of window.CITY_PRESETS) { const d = distance({ lat, lng }, c); if (d < bd) { bd = d; best = c; } }
  if (best && bd < 400000) return best.tz;
  const n = clamp(Math.round(lng / 15), -12, 14);
  return n === 0 ? 'UTC' : `Etc/GMT${n > 0 ? '-' : '+'}${Math.abs(n)}`;
}
const inJapan = p => p.lat > 20 && p.lat < 46 && p.lng > 122 && p.lng < 154;

function spotState(spot, tz) {
  const tgt = { lat: spot.lat, lng: spot.lng, h: spot.tgtH ?? 1.5 };
  const c = dest(tgt, spot.heading + 180, spot.dist);
  return { tz, cam: { lat: c.lat, lng: c.lng, h: spot.camH ?? 1.6 }, tgt, focal: spot.focal, label: spot.name,
    objects: [{ id: uid(), type: 'person', lat: tgt.lat, lng: tgt.lng, heading: (spot.heading + 180) % 360, hero: true }] };
}
const first = window.CITY_PRESETS[0];
const DEFAULT = Object.assign({ sensor: 'ff', aspect: '16:9', date: L.todayIn(first.tz), minutes: L.nowMinutesIn(first.tz),
  follow: 'target', engine: 'plateau', groundAdj: 0, base: 'auto', light: true, rays: true, split: 0.5, tzManual: false,
  move: { id: 'dollyZoom', dur: 4, amt: 1, loop: false } }, spotState(first.spots[0], first.tz));
let S = Object.assign({}, DEFAULT, store.get(KEY_STATE, {}));
S.move = Object.assign({}, DEFAULT.move, S.move || {});
if (!Array.isArray(S.objects)) S.objects = [];
let shots = store.get(KEY_SHOTS, []);
let placeMode = null, selObj = null, addType = 'person', timePlay = null;
let saveTimer;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.set(KEY_STATE, S), 400); };

function readHash() {
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)/); if (!m) return;
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))));
    if (o && o.cam && o.tgt) S = Object.assign({}, S, o, { tzManual: true });
  } catch { toast('共有リンクを読み込めませんでした'); }
}
function shareUrl() {
  const o = { tz: S.tz, cam: S.cam, tgt: S.tgt, focal: S.focal, sensor: S.sensor, aspect: S.aspect, date: S.date, minutes: S.minutes, label: S.label, objects: S.objects, move: S.move };
  const b = btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return location.href.split('#')[0] + '#s=' + b;
}

// ===== 2) 計算（太陽・月） =====
SunCalc.addTime(-4, 'blueEndAM', 'blueStartPM');
const sunAt = (date, p) => { const s = SunCalc.getPosition(date, p.lat, p.lng); return { alt: deg(s.altitude), az: L.norm360(deg(s.azimuth) + 180) }; };
const moonAt = (date, p) => { const s = SunCalc.getMoonPosition(date, p.lat, p.lng); return { alt: deg(s.altitude), az: L.norm360(deg(s.azimuth) + 180), frac: SunCalc.getMoonIllumination(date).fraction }; };
const sunTimes = () => SunCalc.getTimes(L.localToDate(S.date, 720, S.tz), S.tgt.lat, S.tgt.lng);
const phaseOf = a => a >= 6 ? 'day' : a >= -4 ? 'golden' : a >= -6 ? 'blue' : 'night';
function lightLabel(h, sun) {
  if (sun.alt < -6) return '夜（人工光のみ）';
  if (sun.alt < 0) return 'ブルーアワー／薄明';
  const d = L.angDiff(h, sun.az);
  return d < 30 ? '逆光（フレア注意）' : d < 75 ? '半逆光' : d < 105 ? 'サイド光' : d < 150 ? '斜光（順斜光）' : '順光';
}
const baseV = () => ({ cam: S.cam, tgt: S.tgt, focal: S.focal, sensor: S.sensor, aspect: S.aspect, objects: S.objects, blur: 0 });

// ===== 3) 平面図 =====
const plan = new maplibregl.Map({
  container: 'plan', style: CONFIG.style, center: [S.tgt.lng, S.tgt.lat], zoom: 18.5, pitch: 0, maxPitch: 0,
  maxZoom: 21, attributionControl: { compact: true }, dragRotate: true, pitchWithRotate: false
});
plan.touchZoomRotate.disableRotation();
plan.addControl(new maplibregl.NavigationControl({ showZoom: true, showCompass: true, visualizePitch: false }), 'top-right');
plan.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
plan.on('error', e => { if (e && e.error && /Failed to fetch|style/i.test(String(e.error.message))) toast('地図データを読み込めません。ネットワークを確認してください'); });
let planReady = false;

function htmlMarker(cls, html, opts = {}) {
  const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
  return { el, mk: new maplibregl.Marker(Object.assign({ element: el }, opts)) };
}
const camM = htmlMarker('mk cam', '<svg viewBox="0 0 24 24"><path d="M12 2l5 9h-3v9h-4v-9H7z" fill="currentColor"/></svg>', { draggable: true, rotationAlignment: 'map' });
camM.el.title = 'カメラ（ドラッグで移動）';
const tgtM = htmlMarker('mk tgt', '<b></b>', { draggable: true });
tgtM.el.querySelector('b').title = '注視点（距離ラベルをドラッグで移動）';
camM.mk.setLngLat([S.cam.lng, S.cam.lat]).addTo(plan);
tgtM.mk.setLngLat([S.tgt.lng, S.tgt.lat]).addTo(plan);
let camPrev = null;
camM.mk.on('dragstart', () => { camPrev = { ...S.cam }; stopMove(); });
camM.mk.on('drag', () => {
  const p = camM.mk.getLngLat();
  if (S.follow === 'heading' && camPrev) { const d = L.enu(camPrev, { lat: p.lat, lng: p.lng }); const t = offset(S.tgt, d.e, d.n); S.tgt.lat = t.lat; S.tgt.lng = t.lng; camPrev = { ...camPrev, lat: p.lat, lng: p.lng }; }
  S.cam.lat = p.lat; S.cam.lng = p.lng; S.label = ''; schedule();
});
camM.mk.on('dragend', () => renderAll(true));
tgtM.mk.on('dragstart', stopMove);
tgtM.mk.on('drag', () => { const p = tgtM.mk.getLngLat(); S.tgt.lat = p.lat; S.tgt.lng = p.lng; S.label = ''; schedule(); });
tgtM.mk.on('dragend', () => { if (!S.tzManual) S.tz = autoTz(S.tgt.lat, S.tgt.lng); renderAll(true); });

const sunMarks = {
  rise: htmlMarker('sunlab rise', ''), set: htmlMarker('sunlab set', ''),
  sun: htmlMarker('sundot', ''), moon: htmlMarker('moondot', ''), moonLab: htmlMarker('sunlab moon', '', { offset: [0, 22] })
};
for (const m of Object.values(sunMarks)) m.mk.setLngLat([S.cam.lng, S.cam.lat]);
const objMarkers = new Map();

plan.on('load', () => {
  const layers = plan.getStyle().layers;
  const firstSymbol = (layers.find(l => l.type === 'symbol') || {}).id;
  plan.addSource('esri', { type: 'raster', tiles: [CONFIG.esri], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
  plan.addSource('gsi', { type: 'raster', tiles: [CONFIG.gsi], tileSize: 256, maxzoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">国土地理院</a>' });
  plan.addLayer({ id: 'esri', type: 'raster', source: 'esri', layout: { visibility: 'none' } }, firstSymbol);
  plan.addLayer({ id: 'gsi', type: 'raster', source: 'gsi', layout: { visibility: 'none' } }, firstSymbol);
  for (const l of layers) if (l.type === 'fill-extrusion') plan.setLayoutProperty(l.id, 'visibility', 'none');
  const empty = { type: 'FeatureCollection', features: [] };
  for (const id of ['lh-fov', 'lh-sun', 'lh-obj', 'lh-path']) plan.addSource(id, { type: 'geojson', data: empty });
  plan.addLayer({ id: 'lh-fov-fill', type: 'fill', source: 'lh-fov', filter: ['==', ['get', 'k'], 'wedge'], paint: { 'fill-color': '#ff4d2e', 'fill-opacity': 0.22 } });
  plan.addLayer({ id: 'lh-fov-line', type: 'line', source: 'lh-fov', filter: ['==', ['get', 'k'], 'wedge'], paint: { 'line-color': '#ff4d2e', 'line-width': 2 } });
  plan.addLayer({ id: 'lh-fov-axis', type: 'line', source: 'lh-fov', filter: ['==', ['get', 'k'], 'axis'], paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
  plan.addLayer({ id: 'lh-sun-path', type: 'line', source: 'lh-sun', filter: ['==', ['get', 'k'], 'path'], paint: { 'line-color': '#f2b632', 'line-width': 3 } });
  plan.addLayer({ id: 'lh-sun-rays', type: 'line', source: 'lh-sun', filter: ['in', ['get', 'k'], ['literal', ['rise', 'set']]], paint: { 'line-color': ['match', ['get', 'k'], 'rise', '#e98a1f', '#c94a2a'], 'line-width': 2, 'line-dasharray': [2, 2] } });
  plan.addLayer({ id: 'lh-sun-now', type: 'line', source: 'lh-sun', filter: ['==', ['get', 'k'], 'now'], paint: { 'line-color': '#ffd34d', 'line-width': 2 } });
  plan.addLayer({ id: 'lh-obj-fill', type: 'fill', source: 'lh-obj', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.85 } });
  plan.addLayer({ id: 'lh-path', type: 'line', source: 'lh-path', paint: { 'line-color': '#ffffff', 'line-width': 2.5, 'line-dasharray': [1, 1.5] } });
  planReady = true;
  applyBase();
  fitToShot(false);
  renderAll(true);
});
plan.on('zoom', () => schedule());
plan.on('click', e => {
  if (!placeMode) return;
  const p = { lat: e.lngLat.lat, lng: e.lngLat.lng };
  if (placeMode === 'obj') { addObject(addType, p); return; }
  Object.assign(S[placeMode], p);
  if (placeMode === 'tgt' && !S.tzManual) S.tz = autoTz(p.lat, p.lng);
  S.label = ''; setPlaceMode(null); renderAll(true);
});
// Google フォトリアル表示中は、規約（Google の地図コンテンツを他社地図と同じ画面で使わない）に合わせ、
// 平面図も Google の 2D 航空写真タイルに切り替える。
let g2d = null, osmLayerIds = [];
async function ensureGoogle2D() {
  const key = store.get(KEY_GKEY, ''); if (!key || !planReady) return false;
  if (g2d && g2d.key === key && g2d.expiry > Date.now() / 1000 + 600) return true;
  try {
    const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapType: 'satellite', language: 'ja-JP', region: 'JP' }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (plan.getLayer('g2d')) plan.removeLayer('g2d');
    if (plan.getSource('g2d')) plan.removeSource('g2d');
    plan.addSource('g2d', { type: 'raster', tileSize: 256, maxzoom: 22, tiles: [`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(j.session)}&key=${encodeURIComponent(key)}`] });
    plan.addLayer({ id: 'g2d', type: 'raster', source: 'g2d' }, 'lh-fov-fill');
    g2d = { key, session: j.session, expiry: +j.expiry || Date.now() / 1000 + 3600 };
    updateGoogleCredit();
    return true;
  } catch (e) { toast('Google の平面図を読み込めません（' + String(e.message || e).slice(0, 40) + '）'); return false; }
}
let creditTimer;
function updateGoogleCredit() {
  clearTimeout(creditTimer);
  creditTimer = setTimeout(async () => {
    const el = $('gCredit'); if (!g2d || S.engine !== 'google') { el.hidden = true; return; }
    const b = plan.getBounds();
    try {
      const r = await fetch(`https://tile.googleapis.com/tile/v1/viewport?session=${encodeURIComponent(g2d.session)}&key=${encodeURIComponent(g2d.key)}&zoom=${Math.round(plan.getZoom())}&north=${b.getNorth()}&south=${b.getSouth()}&east=${b.getEast()}&west=${b.getWest()}`);
      const j = r.ok ? await r.json() : {};
      el.textContent = 'Google' + (j.copyright ? '　' + j.copyright : ''); el.hidden = false;
    } catch { el.textContent = 'Google'; el.hidden = false; }
  }, 400);
}
plan.on('moveend', updateGoogleCredit);
async function applyBase() {
  if (!planReady) return;
  const google = S.engine === 'google' && view && view.kind === 'google';
  if (!osmLayerIds.length) osmLayerIds = plan.getStyle().layers.filter(l => !/^(lh-|esri|gsi|g2d)/.test(l.id) && l.type !== 'fill-extrusion').map(l => l.id);
  $('sBase').disabled = google;
  if (google && await ensureGoogle2D()) {
    for (const id of osmLayerIds) plan.setLayoutProperty(id, 'visibility', 'none');
    for (const id of ['esri', 'gsi']) plan.setLayoutProperty(id, 'visibility', 'none');
    plan.setLayoutProperty('g2d', 'visibility', 'visible'); updateGoogleCredit();
    return;
  }
  if (plan.getLayer('g2d')) plan.setLayoutProperty('g2d', 'visibility', 'none');
  $('gCredit').hidden = true;
  for (const id of osmLayerIds) plan.setLayoutProperty(id, 'visibility', 'visible');
  const b = S.base === 'auto' ? (inJapan(S.tgt) ? 'gsi' : 'esri') : S.base;
  plan.setLayoutProperty('esri', 'visibility', b === 'esri' ? 'visible' : 'none');
  plan.setLayoutProperty('gsi', 'visibility', b === 'gsi' ? 'visible' : 'none');
}
function fitToShot(animate = true) {
  const b = new maplibregl.LngLatBounds([S.cam.lng, S.cam.lat], [S.cam.lng, S.cam.lat]).extend([S.tgt.lng, S.tgt.lat]);
  try { plan.fitBounds(b, { padding: { top: 70, bottom: 80, left: 70, right: 70 }, maxZoom: 19.5, duration: animate ? 900 : 0, bearing: plan.getBearing() }); }
  catch { plan.jumpTo({ center: [S.tgt.lng, S.tgt.lat], zoom: 18 }); }
}
const metersPerPx = () => 156543.03392 * Math.cos(rad(plan.getCenter().lat)) / Math.pow(2, plan.getZoom());

// ===== 4) カメラビュー =====
let view = null, viewErr = false;
function createView(kind) {
  if (view) { try { view.destroy(); } catch { /* 無視 */ } }
  const box = $('view3d'); box.innerHTML = '';
  const cb = { onError: e => onViewError(e), onStatus: s => { $('vStatus').hidden = !s; $('vStatus').textContent = s; }, onGround: () => renderAll(false),
    onInfo: s => { viewInfo = s; setCredit(); } };
  const key = store.get(KEY_GKEY, '');
  viewInfo = ''; $('vStatus').hidden = true;
  if (kind === 'google' && key && window.LHViews.CesiumView) view = new window.LHViews.CesiumView(box, Object.assign({ key, source: 'google' }, cb));
  else if (kind === 'plateau' && window.LHViews.CesiumView) view = new window.LHViews.CesiumView(box, Object.assign({ source: 'plateau' }, cb));
  else view = new window.LHViews.MapLibreView(box, Object.assign({ style: CONFIG.style, satellite: CONFIG.esri, center: S.tgt }, cb));
  viewErr = false; setCredit();
  $('adjRow').hidden = view.kind !== 'plateau';
  view.ready.then(() => { applyBase(); renderAll(true); }).catch(e => onViewError(e));
  applyBase();
}
let viewInfo = '';
function setCredit() {
  const el = $('vCredit'), k = view && view.kind;
  const txt = k === 'plateau' ? '3D都市モデル：国土交通省 PLATEAU（CC BY 4.0）・写真：国土地理院' + (viewInfo ? ' ・ ' + viewInfo : '') : '';
  el.textContent = txt; el.hidden = !txt;
}
function onViewError(e) {
  if (view && (view.kind === 'google' || view.kind === 'plateau') && !viewErr) {
    viewErr = true; toast((view.kind === 'google' ? 'Google フォトリアル3D' : 'PLATEAU') + 'を表示できません（' + String(e && e.message || e).slice(0, 60) + '）。標準3Dに戻します');
    S.engine = 'maplibre'; $('sEngine').value = 'maplibre'; createView('maplibre');
  }
}
function frameRect(aspect) {
  const c = $('camWrap'), W = c.clientWidth, H = c.clientHeight, m = 10;
  let w = Math.min(W - 2 * m, (H - 2 * m) * aspect); w = Math.max(w, 10);
  const h = w / aspect; return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

// ===== 5) 描画 =====
let raf = 0, chartKey = '', lastObjKey = '';
function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderAll(false); }); }
function renderAll(full, Vin) {
  const V = Vin || (moveRun ? moveRun.V : baseV());
  const o = L.optics(V), date = L.localToDate(S.date, S.minutes, S.tz);
  const sun = sunAt(date, V.tgt), moon = moonAt(date, V.cam);
  const fr = frameRect(o.aspect);
  const objKey = JSON.stringify(V.objects.map(x => [x.type, +x.lat.toFixed(7), +x.lng.toFixed(7), x.heading])) + '|' + Math.round(sun.az) + ',' + Math.round(sun.alt);
  const features = objKey !== lastObjKey ? L.objectFeatures(V.objects, sun) : null;
  if (features) lastObjKey = objKey;
  drawPlan(V, o, sun, moon, features);
  // カメラビュー
  const fb = $('fbox'); fb.style.left = fr.x + 'px'; fb.style.top = fr.y + 'px'; fb.style.width = fr.w + 'px'; fb.style.height = fr.h + 'px';
  const lm = L.lightModel(sun.alt);
  if (view) view.render(V, o, fr, { lm, groundAdj: S.groundAdj || 0, sun, date, light: S.light, phase: phaseOf(sun.alt), objKey, objects: V.objects, features: features || view._lastFeatures || L.objectFeatures(V.objects, sun) });
  if (view && features) view._lastFeatures = features;
  const vb = $('view3d'); vb.classList.toggle('blur', V.blur > 0.2); vb.style.setProperty('--blur', (V.blur || 0).toFixed(1) + 'px');
  applyTint(sun);
  drawLabels(V, o, fr);
  $('vInfo').textContent = `${Math.round(V.focal)}mm ${o.sen.name.split(' ')[0]} ${S.aspect} ・ 水平${o.hfov.toFixed(1)}° ・ ${fmtM(o.dist)} ・ ${dirName(o.heading)} ${Math.round(o.heading)}° ・ ${lightLabel(o.heading, sun)}`;
  if (moveRun) return;
  renderCamKv(o); renderSunKv(o, sun, moon); renderLinks(o); renderTimebar();
  const ck = [S.date, S.tz, S.tgt.lat.toFixed(2), S.tgt.lng.toFixed(2)].join('|');
  if (full || ck !== chartKey) { chartKey = ck; renderChart(); } else markChart();
  if (full) { renderLocKv(); syncInputs(); renderObjList(); applyBase(); }
  persist();
}
function drawPlan(V, o, sun, moon, features) {
  camM.mk.setLngLat([V.cam.lng, V.cam.lat]).setRotation(o.heading);
  tgtM.mk.setLngLat([V.tgt.lng, V.tgt.lat]);
  tgtM.el.querySelector('b').textContent = fmtM(o.dist);
  syncObjMarkers(V.objects);
  if (!planReady) return;
  const Rw = Math.max(o.dist * 1.6, 160 * metersPerPx()), n = 28, pts = [[V.cam.lng, V.cam.lat]];
  for (let i = 0; i <= n; i++) { const p = dest(V.cam, o.heading - o.hfov / 2 + o.hfov * i / n, Rw); pts.push([p.lng, p.lat]); }
  pts.push([V.cam.lng, V.cam.lat]);
  plan.getSource('lh-fov').setData({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { k: 'wedge' }, geometry: { type: 'Polygon', coordinates: [pts] } },
    { type: 'Feature', properties: { k: 'axis' }, geometry: { type: 'LineString', coordinates: [[V.cam.lng, V.cam.lat], [V.tgt.lng, V.tgt.lat]] } }] });
  if (features) plan.getSource('lh-obj').setData(features.solids);
  drawSunPlan(V, sun, moon);
}
// 平面図の太陽・月：カメラを中心にした天空図（外周＝地平線、中心＝天頂）
function drawSunPlan(V, sun, moon) {
  const show = S.rays;
  const R = 110 * metersPerPx(), c = V.cam, feats = [];
  const at = (az, alt) => dest(c, az, R * (1 - clamp(alt, 0, 90) / 90));
  const set = (m, p, html) => { if (!p) { m.mk.remove(); return; } if (html !== undefined) m.el.innerHTML = html; m.mk.setLngLat([p.lng, p.lat]); if (!m.mk._map) m.mk.addTo(plan); };
  if (!show) { for (const m of Object.values(sunMarks)) m.mk.remove(); plan.getSource('lh-sun').setData({ type: 'FeatureCollection', features: [] }); return; }
  const t = sunTimes(), path = [];
  const s0 = t.sunrise, s1 = t.sunset;
  if (L.validDate(s0) && L.validDate(s1)) {
    for (let i = 0; i <= 40; i++) { const d = new Date(s0.getTime() + (s1 - s0) * i / 40); const s = sunAt(d, V.tgt); const p = at(s.az, s.alt); path.push([p.lng, p.lat]); }
    feats.push({ type: 'Feature', properties: { k: 'path' }, geometry: { type: 'LineString', coordinates: path } });
    const sr = sunAt(s0, V.tgt), ss = sunAt(s1, V.tgt), pr = dest(c, sr.az, R * 1.18), ps = dest(c, ss.az, R * 1.18);
    feats.push({ type: 'Feature', properties: { k: 'rise' }, geometry: { type: 'LineString', coordinates: [[c.lng, c.lat], [pr.lng, pr.lat]] } });
    feats.push({ type: 'Feature', properties: { k: 'set' }, geometry: { type: 'LineString', coordinates: [[c.lng, c.lat], [ps.lng, ps.lat]] } });
    set(sunMarks.rise, dest(c, sr.az, R * 1.32), '日の出 ' + L.fmtTime(s0, S.tz));
    set(sunMarks.set, dest(c, ss.az, R * 1.32), '日の入り ' + L.fmtTime(s1, S.tz));
  } else { set(sunMarks.rise, null); set(sunMarks.set, null); }
  if (sun.alt > -1) { const p = at(sun.az, sun.alt); feats.push({ type: 'Feature', properties: { k: 'now' }, geometry: { type: 'LineString', coordinates: [[c.lng, c.lat], [p.lng, p.lat]] } }); set(sunMarks.sun, p); }
  else set(sunMarks.sun, null);
  if (moon.alt > 0) { const p = at(moon.az, moon.alt); set(sunMarks.moon, p); set(sunMarks.moonLab, p, `月・高さ${Math.round(moon.alt)}°`); }
  else { set(sunMarks.moon, null); set(sunMarks.moonLab, null); }
  plan.getSource('lh-sun').setData({ type: 'FeatureCollection', features: feats });
}
function syncObjMarkers(objs) {
  const ids = new Set(objs.map(o => o.id));
  for (const [id, m] of objMarkers) if (!ids.has(id)) { m.mk.remove(); objMarkers.delete(id); }
  for (const ob of objs) {
    let m = objMarkers.get(ob.id);
    if (!m) {
      const t = L.typeOf(ob.type);
      m = htmlMarker('mk obj', esc(t.icon), { draggable: true });
      m.el.style.background = t.parts[0].color; m.el.title = t.name + '（ドラッグで移動）';
      m.mk.setLngLat([ob.lng, ob.lat]).addTo(plan);
      m.mk.on('dragstart', () => { stopMove(); selectObj(ob.id); });
      m.mk.on('drag', () => { const o2 = S.objects.find(x => x.id === ob.id); if (!o2) return; const p = m.mk.getLngLat(); o2.lat = p.lat; o2.lng = p.lng; schedule(); });
      m.mk.on('dragend', () => renderAll(true));
      m.el.addEventListener('click', e => { e.stopPropagation(); selectObj(ob.id); setTab('obj'); });
      objMarkers.set(ob.id, m);
    }
    m.mk.setLngLat([ob.lng, ob.lat]);
    m.el.classList.toggle('sel', ob.id === selObj);
  }
}
// 画面全体の色かぶり（自然光モデル）。実写系の3D表示は空や陰影が自前で変わるので、夕方の暖色は弱めにかける
function applyTint(sun) {
  const tint = $('tint'), lm = L.lightModel(sun.alt), real = view && view.kind !== 'maplibre';
  if (!S.light || !lm.tint) { tint.style.background = 'none'; tint.style.mixBlendMode = 'normal'; return; }
  let col = lm.tint.color;
  if (real && lm.tint.blend === 'soft-light') col = col.replace(/,([\d.]+)\)$/, (m0, a) => ',' + (a * 0.5).toFixed(3) + ')');
  tint.style.background = col; tint.style.mixBlendMode = lm.tint.blend;
}
function drawLabels(V, o, fr) {
  const out = [];
  for (const ob of V.objects) {
    const t = L.typeOf(ob.type), p = L.project(V, o, fr, { lat: ob.lat, lng: ob.lng, h: t.h });
    if (!p || p.x < fr.x || p.x > fr.x + fr.w || p.y < fr.y + 8 || p.y > fr.y + fr.h) continue;
    out.push(`<div class="lab" style="left:${p.x.toFixed(1)}px;top:${(p.y - 4).toFixed(1)}px">${esc(t.label)} ${t.h}m</div>`);
  }
  $('labels').innerHTML = out.join('');
}
function kv(el, rows) { el.innerHTML = rows.map(([k, v, hl]) => `<dt>${esc(k)}</dt><dd${hl ? ' class="hl"' : ''}>${esc(v)}</dd>`).join(''); }
function renderCamKv(o) {
  kv($('camKv'), [['水平画角', o.hfov.toFixed(1) + '°'], ['垂直画角', o.vfov.toFixed(1) + '°'], ['35mm換算', Math.round(o.eq) + ' mm'],
    ['注視点までの距離', fmtM(o.dist)], ['カメラの向き', `${Math.round(o.heading)}°（${dirName(o.heading)}）`], ['チルト', (o.tilt >= 0 ? '+' : '') + o.tilt.toFixed(1) + '°'],
    ['注視点での画幅', fmtM(o.frameW) + ' × ' + fmtM(o.frameH)]]);
}
function renderSunKv(o, sun, moon) {
  const t = sunTimes(), f = d => L.fmtTime(d, S.tz);
  kv($('sunKv'), [['太陽の方位', `${Math.round(sun.az)}°（${dirName(sun.az)}）`, 1], ['太陽高度', sun.alt.toFixed(1) + '°', 1],
    ['光の向き（構図に対し）', lightLabel(o.heading, sun), 1], ['1m の物体の影', sun.alt > 0.5 ? (1 / Math.tan(rad(sun.alt))).toFixed(2) + ' m' : '—'],
    ['日の出 / 日の入り', f(t.sunrise) + ' / ' + f(t.sunset)], ['南中', f(t.solarNoon)],
    ['ゴールデンアワー 朝', f(t.blueEndAM) + '–' + f(t.goldenHourEnd)], ['ゴールデンアワー 夕', f(t.goldenHour) + '–' + f(t.blueStartPM)],
    ['ブルーアワー 朝', f(t.dawn) + '–' + f(t.blueEndAM)], ['ブルーアワー 夕', f(t.blueStartPM) + '–' + f(t.dusk)],
    ['月', moon.alt > 0 ? `${dirName(moon.az)}・高さ${Math.round(moon.alt)}°・輝面${Math.round(moon.frac * 100)}%` : '地平線の下']]);
}
function renderLinks(o) {
  const c = S.cam, pitch = clamp(Math.round(o.tilt), -90, 90), fov = clamp(Math.round(o.hfov), 10, 100);
  $('extLinks').innerHTML = [
    ['Googleマップ', `https://www.google.com/maps/@?api=1&map_action=map&center=${c.lat.toFixed(6)},${c.lng.toFixed(6)}&zoom=19&basemap=satellite`],
    ['ストリートビュー', `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c.lat.toFixed(6)},${c.lng.toFixed(6)}&heading=${Math.round(o.heading)}&pitch=${pitch}&fov=${fov}`],
    ['Google Earth', `https://earth.google.com/web/@${c.lat.toFixed(6)},${c.lng.toFixed(6)},${Math.max(1, Math.round(c.h))}a,${Math.max(30, Math.round(o.dist))}d,35y,${Math.round(o.heading)}h,80t,0r`]
  ].map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('');
}
function renderLocKv() {
  kv($('locKv'), [['注視点', `${S.tgt.lat.toFixed(6)}, ${S.tgt.lng.toFixed(6)}`], ['カメラ', `${S.cam.lat.toFixed(6)}, ${S.cam.lng.toFixed(6)}`],
    ['地点名', S.label || 'カスタム地点'], ['現地時刻', L.fmtTime(new Date(), S.tz) + '（現在）']]);
}
function renderTimebar() {
  $('oTime').textContent = `${pad(Math.floor(S.minutes / 60))}:${pad(S.minutes % 60)}`; $('oTime').title = S.tz;
  if (+$('iTime').value !== S.minutes) $('iTime').value = S.minutes;
  if ($('iDate').value !== S.date) $('iDate').value = S.date;
}
// 太陽高度チャート
const chart = $('sunChart'); let chartData = null;
function renderChart() {
  const W = chart.clientWidth || 340, H = chart.clientHeight || 170, pl = 26, pb = 18, pt = 8;
  const x = m => pl + (W - pl - 6) * m / 1440, y = a => pt + (H - pt - pb) * (1 - (a + 30) / 120);
  const pts = []; for (let m = 0; m <= 1440; m += 10) pts.push([m, sunAt(L.localToDate(S.date, m, S.tz), S.tgt).alt]);
  const t = sunTimes(), mm = d => L.localMinutes(d, S.tz);
  const band = (a, b, col) => { const s = mm(a), e = mm(b); return s == null || e == null || e <= s ? '' : `<rect x="${x(s)}" y="${pt}" width="${x(e) - x(s)}" height="${H - pt - pb}" fill="${col}"/>`; };
  const gold = 'rgba(255,194,61,.22)', blue = 'rgba(79,124,255,.25)';
  let svg = band(t.dawn, t.blueEndAM, blue) + band(t.blueEndAM, t.goldenHourEnd, gold) + band(t.goldenHour, t.blueStartPM, gold) + band(t.blueStartPM, t.dusk, blue);
  for (const a of [0, 30, 60]) svg += `<line x1="${pl}" x2="${W - 6}" y1="${y(a)}" y2="${y(a)}" stroke="${a === 0 ? '#5a626d' : '#2a2f37'}" ${a ? 'stroke-dasharray="2 3"' : ''}/><text x="${pl - 4}" y="${y(a) + 4}" fill="#9aa3ad" font-size="10" text-anchor="end">${a}°</text>`;
  for (let h = 0; h <= 24; h += 6) svg += `<text x="${x(h * 60)}" y="${H - 4}" fill="#9aa3ad" font-size="10" text-anchor="middle">${h}時</text>`;
  svg += `<path d="${pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('')}" fill="none" stroke="#ffc23d" stroke-width="2"/><g id="chartMark"></g>`;
  chart.innerHTML = svg; chartData = { x, y, W, H, pl }; markChart();
}
function markChart() {
  const g = chart.querySelector('#chartMark'); if (!chartData || !g) return;
  const { x, y, H } = chartData, a = sunAt(L.localToDate(S.date, S.minutes, S.tz), S.tgt).alt;
  g.innerHTML = `<line x1="${x(S.minutes)}" x2="${x(S.minutes)}" y1="8" y2="${H - 18}" stroke="#ff4d2e" stroke-width="1.5"/><circle cx="${x(S.minutes)}" cy="${y(a)}" r="5" fill="#ff4d2e" stroke="#fff" stroke-width="1.5"/>`;
}
chart.addEventListener('click', e => { if (!chartData) return; const r = chart.getBoundingClientRect(); S.minutes = clamp(Math.round(((e.clientX - r.left) - chartData.pl) / (chartData.W - chartData.pl - 6) * 1440), 0, 1439); schedule(); });
new ResizeObserver(() => { if (chart.clientWidth) renderChart(); }).observe(chart);

// ===== 6) カメラワーク =====
let moveRun = null;
const ease = t => t * t * (3 - 2 * t);
function aimFrom(cam, H, Tdeg, d) { const p = dest(cam, H, d); return { lat: p.lat, lng: p.lng, h: cam.h + d * Math.tan(rad(Tdeg)) }; }
// t: 0〜1、k: 強さ。元の構図 b から、その瞬間のカメラ・注視点・焦点距離・オブジェクトを返す
function applyMove(id, b, t, k, dur) {
  const d0 = Math.max(distance(b.cam, b.tgt), 0.5), H0 = bearing(b.cam, b.tgt), T0 = deg(Math.atan2(b.tgt.h - b.cam.h, d0)), e = ease(t);
  const V = { cam: { ...b.cam }, tgt: { ...b.tgt }, focal: b.focal, sensor: b.sensor, aspect: b.aspect, objects: b.objects, blur: 0 };
  const back = (d) => { const c = dest(b.tgt, H0 + 180, d); V.cam = { lat: c.lat, lng: c.lng, h: b.cam.h }; };
  switch (id) {
    case 'zoomIn': V.focal = b.focal * lerp(1, 1 + 1.5 * k, e); break;
    case 'zoomOut': V.focal = b.focal * lerp(1 + 1.5 * k, 1, e); break;
    case 'quickZoom': { const q = clamp(t / 0.12, 0, 1); V.focal = b.focal * lerp(1, 1 + 2 * k, 1 - Math.pow(1 - q, 3)); break; }
    case 'dollyZoom': { const s = lerp(1, 1 + 1.2 * k, e); back(d0 * s); V.focal = b.focal * s; break; }
    case 'pan': V.tgt = aimFrom(b.cam, H0 + lerp(-30, 30, e) * k, T0, d0); break;
    case 'tilt': V.tgt = aimFrom(b.cam, H0, T0 + lerp(-15, 15, e) * k, d0); break;
    case 'tracking': {
      const Lm = Math.max(1.5, d0 * 0.6) * k, m = lerp(-Lm, Lm, e), side = H0 + 90;
      const sh = p => { const q = dest(p, m >= 0 ? side : side + 180, Math.abs(m)); return { ...p, lat: q.lat, lng: q.lng }; };
      V.cam = sh(b.cam); V.tgt = sh(b.tgt); V.objects = b.objects.map(o => o.hero ? sh(o) : o); break;
    }
    case 'arc': { const c = dest(b.tgt, bearing(b.tgt, b.cam) + lerp(-35, 35, e) * k, d0); V.cam = { lat: c.lat, lng: c.lng, h: b.cam.h }; break; }
    case 'handheld': {
      const s = t * dur * 2 * Math.PI;
      const dH = 0.7 * k * (0.6 * Math.sin(s * 1.7) + 0.3 * Math.sin(s * 3.9 + 1) + 0.4 * Math.sin(s * 0.6 + 2));
      const dT = 0.5 * k * (0.5 * Math.sin(s * 2.3 + 0.5) + 0.3 * Math.sin(s * 4.7 + 2) + 0.3 * Math.sin(s * 0.9));
      V.cam = { ...b.cam, h: b.cam.h + 0.02 * k * Math.sin(s * 2.1) };
      V.tgt = aimFrom(V.cam, H0 + dH, T0 + dT, d0); break;
    }
    case 'pedestal': { const dh = lerp(0, 2.5 * k, e); V.cam = { ...b.cam, h: b.cam.h + dh }; V.tgt = { ...b.tgt, h: b.tgt.h + dh }; break; }
    case 'dollyIn': back(d0 * lerp(1, Math.max(0.15, 1 - 0.55 * k), e)); break;
    case 'whipPan': {
      const s = clamp((t - 0.35) / 0.18, 0, 1);
      V.tgt = aimFrom(b.cam, H0 + 90 * Math.min(k, 1.5) * ease(s), T0, d0);
      V.blur = s > 0 && s < 1 ? 12 * Math.sin(Math.PI * s) : 0; break;
    }
  }
  V.focal = clamp(V.focal, FOCAL_MIN, FOCAL_MAX);
  return V;
}
function movePath(id) {
  const b = baseV(), pts = [];
  for (let i = 0; i <= 30; i++) { const v = applyMove(id, b, i / 30, S.move.amt, S.move.dur); pts.push([v.cam.lng, v.cam.lat]); }
  const span = distance({ lat: pts[0][1], lng: pts[0][0] }, { lat: pts[30][1], lng: pts[30][0] });
  const feats = span > 0.2 || id === 'arc' ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } }] : [];
  if (planReady) plan.getSource('lh-path').setData({ type: 'FeatureCollection', features: feats });
}
function startMove(record) {
  stopMove();
  const id = S.move.id, meta = window.CAMERA_MOVES.find(m => m.id === id);
  const b = { ...baseV(), cam: { ...S.cam }, tgt: { ...S.tgt }, objects: S.objects.map(o => ({ ...o })) };
  moveRun = { id, b, t0: performance.now(), V: b, rec: record ? startRecorder() : null, name: meta.name };
  if (record && !moveRun.rec) { moveRun = null; return; }
  $('bMovePlay').textContent = '■ 停止';
  const hud = $('moveHud'); hud.hidden = false;
  const tick = now => {
    if (!moveRun) return;
    let t = (now - moveRun.t0) / (S.move.dur * 1000);
    if (t >= 1) { if (S.move.loop && !moveRun.rec) { moveRun.t0 = now; t = 0; } else { finishMove(); return; } }
    moveRun.V = applyMove(id, b, t, S.move.amt, S.move.dur);
    renderAll(false, moveRun.V);
    hud.innerHTML = `${moveRun.rec ? '<span class="rec">● REC</span>' : ''}${esc(moveRun.name)} ${(t * S.move.dur).toFixed(1)}s / ${S.move.dur}s`;
    if (moveRun.rec) moveRun.rec.draw();
    moveRun.raf = requestAnimationFrame(tick);
  };
  moveRun.raf = requestAnimationFrame(tick);
}
function finishMove() {
  const r = moveRun; if (!r) return;
  if (r.rec) { r.rec.draw(); r.rec.stop(); }
  stopMove();
}
function stopMove() {
  if (!moveRun) return;
  cancelAnimationFrame(moveRun.raf);
  if (moveRun.rec && moveRun.rec.state() === 'recording') moveRun.rec.stop();
  moveRun = null; $('moveHud').hidden = true; $('bMovePlay').textContent = '▶ 再生';
  renderAll(true);
}
// フレーム内を描き写した canvas から動画を録画（WebM / 対応ブラウザは MP4）
function startRecorder() {
  const src = view && view.canvas();
  if (!src || !window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('このブラウザは録画に対応していません'); return null; }
  const fr = frameRect(L.optics(baseV()).aspect), dpr = src.width / src.clientWidth;
  const scale = Math.min(1, 1920 / (fr.w * dpr));
  const cv = document.createElement('canvas'); cv.width = Math.round(fr.w * dpr * scale / 2) * 2; cv.height = Math.round(fr.h * dpr * scale / 2) * 2;
  const ctx = cv.getContext('2d');
  const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  let rec;
  try { rec = new MediaRecorder(cv.captureStream(30), mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : undefined); }
  catch { toast('録画を開始できませんでした'); return null; }
  const chunks = []; rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    download(`locahan_${S.move.id}_${S.date.replace(/-/g, '')}.${ext}`, new Blob(chunks, { type: mime || 'video/webm' }));
    toast('カメラワークの動画を保存しました');
  };
  rec.start(200);
  return {
    state: () => rec.state, stop: () => { if (rec.state === 'recording') rec.stop(); },
    draw: () => { try { composeFrame(ctx, cv.width, cv.height, src, fr, dpr, false); } catch { /* 描画失敗時は前フレームのまま */ } }
  };
}
// フレーム部分を切り出し、ラベルと影の色味を重ねる（画像保存・録画で共通）
function composeFrame(ctx, w, h, src, fr, dpr, withBar) {
  const barH = withBar ? Math.round(44 * dpr) : 0, ih = h - barH;
  ctx.filter = $('view3d').classList.contains('blur') ? `blur(${parseFloat($('view3d').style.getPropertyValue('--blur')) * w / fr.w}px)` : 'none';
  ctx.drawImage(src, fr.x * dpr, fr.y * dpr, fr.w * dpr, fr.h * dpr, 0, 0, w, ih);
  ctx.filter = 'none';
  const tint = getComputedStyle($('tint'));
  if (S.light && tint.backgroundColor && tint.backgroundColor !== 'rgba(0, 0, 0, 0)') {
    ctx.globalCompositeOperation = tint.mixBlendMode === 'multiply' ? 'multiply' : 'soft-light';
    ctx.fillStyle = tint.backgroundColor; ctx.fillRect(0, 0, w, ih); ctx.globalCompositeOperation = 'source-over';
  }
  const k = w / fr.w;
  ctx.font = `500 ${Math.round(12 * k)}px "IBM Plex Sans JP", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0,0,0,.9)'; ctx.shadowBlur = 3 * k; ctx.fillStyle = '#fff';
  for (const el of $('labels').children) ctx.fillText(el.textContent, (parseFloat(el.style.left) - fr.x) * k, (parseFloat(el.style.top) - fr.y) * k);
  ctx.shadowBlur = 0; ctx.textAlign = 'left';
  if (withBar) {
    ctx.fillStyle = '#121417'; ctx.fillRect(0, ih, w, barH);
    ctx.fillStyle = '#fff'; ctx.font = `${Math.round(13 * dpr)}px "IBM Plex Mono", monospace`; ctx.textBaseline = 'middle';
    const o = L.optics(baseV());
    ctx.fillText(`${S.label || 'Custom'} | ${S.date} ${$('oTime').textContent} ${S.tz} | ${Math.round(S.focal)}mm ${S.aspect} | ${S.cam.lat.toFixed(5)},${S.cam.lng.toFixed(5)} → ${Math.round(o.heading)}°`, 12 * dpr, ih + barH / 2, w - 24 * dpr);
  }
}
function snapshot() {
  const src = view && view.canvas(); if (!src) { toast('カメラビューの準備中です'); return; }
  const fr = frameRect(L.optics(baseV()).aspect), dpr = src.width / src.clientWidth;
  const cv = document.createElement('canvas'); cv.width = Math.round(fr.w * dpr); cv.height = Math.round(fr.h * dpr) + Math.round(44 * dpr);
  try {
    composeFrame(cv.getContext('2d'), cv.width, cv.height, src, fr, dpr, true);
    cv.toBlob(b => b ? download(`locahan_${S.date.replace(/-/g, '')}_${$('oTime').textContent.replace(':', '')}.png`, b) : toast('画像を作成できませんでした'), 'image/png');
  } catch { toast('画像を保存できませんでした'); }
}

// ===== 7) UI =====
function syncInputs() {
  $('iFocal').value = Math.round(1000 * Math.log(S.focal / FOCAL_MIN) / Math.log(FOCAL_MAX / FOCAL_MIN));
  $('oFocal').textContent = Math.round(S.focal) + ' mm';
  $('sSensor').value = S.sensor; $('sAspect').value = S.aspect; $('sFollow').value = S.follow;
  $('iCamH').value = +S.cam.h.toFixed(2); $('iTgtH').value = +S.tgt.h.toFixed(2);
  if (![...$('sTz').options].some(op => op.value === S.tz)) $('sTz').add(new Option(S.tz, S.tz));
  $('sTz').value = S.tz; $('sEngine').value = S.engine; $('sBase').value = S.base;
  $('tLight').classList.toggle('on', S.light); $('cRays').checked = S.rays;
  document.querySelectorAll('#focalChips button').forEach(b => b.classList.toggle('on', +b.dataset.f === Math.round(S.focal)));
  $('iDur').value = S.move.dur; $('oDur').textContent = S.move.dur + ' 秒';
  $('iAmt').value = S.move.amt; $('oAmt').textContent = '×' + (+S.move.amt).toFixed(1);
  $('cLoop').checked = S.move.loop;
  $('iAdj').value = S.groundAdj || 0; $('oAdj').textContent = ((S.groundAdj || 0) >= 0 ? '+' : '') + (+(S.groundAdj || 0)).toFixed(1) + ' m';
  document.querySelectorAll('.mcard').forEach(c => c.classList.toggle('on', c.dataset.id === S.move.id));
  movePath(S.move.id);
}
function setPlaceMode(m) {
  placeMode = m; const h = $('modeHint');
  h.hidden = !m; h.textContent = { cam: '平面図をクリックしてカメラ位置を指定', tgt: '平面図をクリックして注視点を指定', obj: '平面図をクリックして配置（Escで終了）' }[m] || '';
  plan.getCanvas().style.cursor = m ? 'crosshair' : '';
  $('cObjClick').checked = m === 'obj';
}
function setTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.dataset.pane === name));
  if (name === 'sun') renderChart();
}
function moveTo(p, which) {
  const o = L.optics(baseV()), d = Math.max(o.dist, 12), far = distance(p, which === 'tgt' ? S.tgt : S.cam) > 300;
  stopMove();
  if (which === 'tgt') { S.tgt = { ...S.tgt, lat: p.lat, lng: p.lng }; const c = dest(S.tgt, o.heading + 180, d); S.cam = { ...S.cam, lat: c.lat, lng: c.lng }; }
  else { S.cam = { ...S.cam, lat: p.lat, lng: p.lng }; const t = dest(S.cam, o.heading, d); S.tgt = { ...S.tgt, lat: t.lat, lng: t.lng }; }
  if (far) S.objects = [{ id: uid(), type: 'person', lat: S.tgt.lat, lng: S.tgt.lng, heading: (o.heading + 180) % 360, hero: true }];
  if (!S.tzManual) S.tz = autoTz(S.tgt.lat, S.tgt.lng);
  renderAll(true); fitToShot(true);
}
// --- 人・物 ---
function addObject(type, at) {
  const o = L.optics(baseV());
  // 注視点の横・少し奥に、左右交互に並べる（車や木は人と重ならないよう大きめに離す）
  const n = S.objects.length, side = n % 2 ? 1 : -1, big = /car|van|tree/.test(type);
  const lat = side * (big ? 3.2 + 0.6 * Math.floor(n / 2) : 1.0 + 0.8 * Math.floor(n / 2)), depth = big ? 2 : 0.5;
  const p = at || dest(dest(S.tgt, o.heading, depth), o.heading + 90 * Math.sign(lat), Math.abs(lat));
  const ob = { id: uid(), type, lat: p.lat, lng: p.lng, heading: L.norm360(o.heading + 180), hero: type.match(/person|child/) && !S.objects.some(x => x.hero) ? true : false };
  if (type === 'car' || type === 'van') ob.heading = L.norm360(o.heading + 90);
  S.objects.push(ob); selectObj(ob.id); renderAll(true);
  toast(`${L.typeOf(type).name}を置きました`);
}
function selectObj(id) { selObj = id; renderObjList(); syncObjMarkers(S.objects); }
function renderObjList() {
  const ul = $('objList');
  if (!S.objects.length) { ul.innerHTML = '<li class="empty">まだありません。上のボタンで人や車を置けます。</li>'; return; }
  ul.innerHTML = S.objects.map(ob => {
    const t = L.typeOf(ob.type);
    return `<li class="${ob.id === selObj ? 'sel' : ''}" data-id="${esc(ob.id)}"><div class="h"><b>${esc(t.name)}</b><small>高さ${t.h}m・カメラから${fmtM(distance(S.cam, ob))}</small></div>
      <div class="c"><label>向き<input type="range" min="0" max="359" step="1" value="${Math.round(ob.heading)}" data-a="rot"></label>
      <label><input type="checkbox" data-a="hero" ${ob.hero ? 'checked' : ''}>主役</label>
      <button data-a="aim">注視点にする</button><button data-a="del">削除</button></div></li>`;
  }).join('');
}
// --- カメラビューのドラッグ操作 ---
function bindViewDrag() {
  const w = $('camWrap'); let st = null;
  w.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    stopMove(); const o = L.optics(baseV());
    st = { x: e.clientX, y: e.clientY, H: o.heading, T: o.tilt, d: o.dist, hf: o.hfov, fw: frameRect(o.aspect).w };
    w.setPointerCapture(e.pointerId); w.classList.add('drag');
  });
  w.addEventListener('pointermove', e => {
    if (!st) return;
    const dpp = st.hf / st.fw;
    S.tgt = aimFrom(S.cam, st.H - (e.clientX - st.x) * dpp, clamp(st.T + (e.clientY - st.y) * dpp, -85, 85), st.d);
    S.label = ''; schedule();
  });
  const end = () => { if (st) { st = null; w.classList.remove('drag'); renderAll(true); } };
  w.addEventListener('pointerup', end); w.addEventListener('pointercancel', end);
  w.addEventListener('wheel', e => { e.preventDefault(); stopMove(); S.focal = clamp(S.focal * Math.pow(1.0015, -e.deltaY), FOCAL_MIN, FOCAL_MAX); schedule(); clearTimeout(w._t); w._t = setTimeout(() => renderAll(true), 250); }, { passive: false });
}
function bindSplitter() {
  const sp = $('splitter'), stage = $('stage'); let drag = false;
  const apply = () => { stage.style.gridTemplateRows = `${S.split}fr 10px ${1 - S.split}fr`; plan.resize(); if (view) view.resize(); schedule(); };
  sp.addEventListener('pointerdown', e => { drag = true; sp.setPointerCapture(e.pointerId); });
  sp.addEventListener('pointermove', e => { if (!drag) return; const r = stage.getBoundingClientRect(); S.split = clamp((e.clientY - r.top) / r.height, 0.2, 0.8); apply(); });
  sp.addEventListener('pointerup', () => { drag = false; persist(); });
  apply();
}
function buildUi() {
  const sc = $('sCity');
  sc.innerHTML = window.CITY_PRESETS.map((c, i) => `<option value="${i}">${esc(c.city)}（${esc(c.country)}）</option>`).join('');
  const showSpots = () => {
    const c = window.CITY_PRESETS[+sc.value];
    $('spots').innerHTML = c.spots.map((s, i) => `<button data-i="${i}">${esc(s.name)}<small>${s.focal}mm ・ 距離 ${fmtM(s.dist)} ・ ${dirName(s.heading)}向き</small></button>`).join('') +
      `<button data-i="-1">${esc(c.city)}の中心へ移動<small>${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}</small></button>`;
  };
  sc.onchange = showSpots; showSpots();
  $('spots').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const c = window.CITY_PRESETS[+sc.value], i = +b.dataset.i;
    stopMove(); S.tzManual = false;
    if (i < 0) { moveTo({ lat: c.lat, lng: c.lng }, 'tgt'); S.label = c.city; S.tz = c.tz; renderAll(true); return; }
    Object.assign(S, spotState(c.spots[i], c.tz)); selObj = null;
    renderAll(true); fitToShot(true); toast(`${c.spots[i].name} を読み込みました`);
  };
  $('sTz').innerHTML = window.TIMEZONES.map(z => `<option>${esc(z)}</option>`).join('');
  $('sTz').onchange = () => { S.tz = $('sTz').value; S.tzManual = true; renderAll(true); };
  let lastQ = 0;
  $('fSearch').onsubmit = async e => {
    e.preventDefault(); const q = $('iQuery').value.trim(); if (!q) return;
    const direct = L.parseCoord(q); if (direct) { S.label = ''; moveTo(direct, 'tgt'); return; }
    const wait = 1100 - (Date.now() - lastQ); if (wait > 0) await new Promise(r => setTimeout(r, wait)); lastQ = Date.now();
    const ul = $('results'); ul.innerHTML = '<li class="note">検索中…</li>';
    try {
      const res = await fetch(`${CONFIG.geocoder}?format=jsonv2&limit=8&accept-language=ja&q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error(res.status);
      const list = await res.json();
      ul.innerHTML = list.length ? list.map((r, i) => `<li><button data-i="${i}">${esc(r.name || String(r.display_name).split(',')[0])}<small>${esc(r.display_name)}</small></button></li>`).join('') : '<li class="note">見つかりませんでした</li>';
      ul.onclick = ev => { const b = ev.target.closest('button'); if (!b) return; const r = list[+b.dataset.i]; moveTo({ lat: +r.lat, lng: +r.lon }, 'tgt'); S.label = r.name || ''; renderAll(true); };
    } catch { ul.innerHTML = '<li class="note">検索できませんでした。時間をおいて再試行してください</li>'; }
  };
  const coordGo = w => { const p = L.parseCoord($('iCoord').value); if (!p) { toast('座標を読み取れませんでした'); return; } S.label = ''; moveTo(p, w); };
  $('bToTgt').onclick = () => coordGo('tgt'); $('bToCam').onclick = () => coordGo('cam');
  $('iCoord').onkeydown = e => { if (e.key === 'Enter') coordGo('tgt'); };
  // カメラ
  $('sSensor').innerHTML = window.SENSORS.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  $('sAspect').innerHTML = window.ASPECTS.map(a => `<option>${a.id}</option>`).join('');
  $('focalChips').innerHTML = [14, 24, 35, 50, 85, 135, 200, 400].map(f => `<button data-f="${f}">${f}</button>`).join('');
  $('focalChips').onclick = e => { const b = e.target.closest('button'); if (b) { S.focal = +b.dataset.f; renderAll(true); } };
  $('iFocal').oninput = () => { S.focal = Math.round(FOCAL_MIN * Math.pow(FOCAL_MAX / FOCAL_MIN, $('iFocal').value / 1000)); $('oFocal').textContent = S.focal + ' mm'; schedule(); };
  $('sSensor').onchange = () => { S.sensor = $('sSensor').value; renderAll(true); };
  $('sAspect').onchange = () => { S.aspect = $('sAspect').value; renderAll(true); };
  $('sFollow').onchange = () => { S.follow = $('sFollow').value; persist(); };
  $('iAdj').oninput = () => { S.groundAdj = +$('iAdj').value; $('oAdj').textContent = (S.groundAdj >= 0 ? '+' : '') + S.groundAdj.toFixed(1) + ' m'; schedule(); };
  $('iCamH').onchange = () => { S.cam.h = clamp(+$('iCamH').value || 0, 0, 2000); renderAll(true); };
  $('iTgtH').onchange = () => { S.tgt.h = clamp(+$('iTgtH').value || 0, -50, 2000); renderAll(true); };
  $('bPlaceCam').onclick = () => setPlaceMode(placeMode === 'cam' ? null : 'cam');
  $('bPlaceTgt').onclick = () => setPlaceMode(placeMode === 'tgt' ? null : 'tgt');
  $('bShot').onclick = snapshot;
  // 人・物
  $('objAdd').innerHTML = window.OBJECT_TYPES.map(t => `<button data-t="${t.id}"><i style="background:${t.parts[0].color}">${esc(t.icon)}</i>${esc(t.name)}</button>`).join('');
  $('objAdd').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; addType = b.dataset.t;
    document.querySelectorAll('#objAdd button').forEach(x => x.classList.toggle('on', x === b));
    if (placeMode === 'obj') return; addObject(addType);
  };
  $('cObjClick').onchange = () => setPlaceMode($('cObjClick').checked ? 'obj' : null);
  $('objList').addEventListener('input', e => {
    const li = e.target.closest('li'); const ob = li && S.objects.find(x => x.id === li.dataset.id); if (!ob) return;
    if (e.target.dataset.a === 'rot') { ob.heading = +e.target.value; selObj = ob.id; schedule(); }
  });
  $('objList').addEventListener('change', e => {
    const li = e.target.closest('li'); const ob = li && S.objects.find(x => x.id === li.dataset.id); if (!ob) return;
    if (e.target.dataset.a === 'hero') { ob.hero = e.target.checked; renderAll(true); }
    if (e.target.dataset.a === 'rot') renderAll(true);
  });
  $('objList').addEventListener('click', e => {
    const li = e.target.closest('li'); const ob = li && S.objects.find(x => x.id === li.dataset.id); if (!ob) return;
    const a = e.target.dataset.a;
    if (a === 'del') { S.objects = S.objects.filter(x => x !== ob); if (selObj === ob.id) selObj = null; renderAll(true); return; }
    if (a === 'aim') { S.tgt = { lat: ob.lat, lng: ob.lng, h: +(L.typeOf(ob.type).h * 0.85).toFixed(2) }; renderAll(true); return; }
    if (!a) selectObj(ob.id);
  });
  // カメラワーク
  const groups = [...new Set(window.CAMERA_MOVES.map(m => m.group))];
  $('moveCards').innerHTML = groups.map(g => `<div class="mgroup"><h4>${esc(g)}</h4><div class="mcards">${window.CAMERA_MOVES.filter(m => m.group === g).map(m =>
    `<button class="mcard" data-id="${m.id}"><b>${esc(m.name)}</b><span>${esc(m.desc)}</span><em>${esc(m.use)}</em></button>`).join('')}</div></div>`).join('');
  $('moveCards').onclick = e => { const c = e.target.closest('.mcard'); if (!c) return; S.move.id = c.dataset.id; syncInputs(); persist(); startMove(false); };
  $('iDur').oninput = () => { S.move.dur = +$('iDur').value; $('oDur').textContent = S.move.dur + ' 秒'; persist(); };
  $('iAmt').oninput = () => { S.move.amt = +$('iAmt').value; $('oAmt').textContent = '×' + S.move.amt.toFixed(1); movePath(S.move.id); persist(); };
  $('cLoop').onchange = () => { S.move.loop = $('cLoop').checked; persist(); };
  $('bMovePlay').onclick = () => moveRun ? stopMove() : startMove(false);
  $('bMoveRec').onclick = () => startMove(true);
  // ヘッダー
  $('tLight').onclick = () => { S.light = !S.light; renderAll(true); };
  $('cRays').onchange = () => { S.rays = $('cRays').checked; renderAll(true); };
  $('sBase').onchange = () => { S.base = $('sBase').value; applyBase(); persist(); };
  $('sEngine').onchange = () => {
    const v = $('sEngine').value;
    if (v === 'google' && !store.get(KEY_GKEY, '')) { $('sEngine').value = S.engine; openKeyDlg(); return; }
    S.engine = v; persist(); createView(v);
  };
  $('keyForm').onsubmit = e => { e.preventDefault(); const k = $('iKey').value.trim(); if (!k) { toast('APIキーを入力してください'); return; } store.set(KEY_GKEY, k); $('keyDlg').hidden = true; S.engine = 'google'; $('sEngine').value = 'google'; persist(); createView('google'); };
  $('bKeyCancel').onclick = () => { $('keyDlg').hidden = true; };
  $('bKeyClear').onclick = () => { store.del(KEY_GKEY); $('iKey').value = ''; toast('保存したキーを削除しました'); if (S.engine === 'google') { S.engine = 'maplibre'; $('sEngine').value = 'maplibre'; createView('maplibre'); } $('keyDlg').hidden = true; };
  // 時刻
  $('iTime').oninput = () => { S.minutes = +$('iTime').value; schedule(); };
  $('iDate').onchange = () => { if ($('iDate').value) { S.date = $('iDate').value; renderAll(true); } };
  $('bPlay').onclick = () => {
    if (timePlay) { clearInterval(timePlay); timePlay = null; $('bPlay').textContent = '▶'; return; }
    $('bPlay').textContent = '❚❚'; timePlay = setInterval(() => { S.minutes = (S.minutes + 3) % 1440; schedule(); }, 50);
  };
  const jumps = [['日の出', 'sunrise'], ['朝ゴールデン', 'blueEndAM'], ['南中', 'solarNoon'], ['夕ゴールデン', 'goldenHour'], ['日の入り', 'sunset'], ['夕ブルー', 'blueStartPM']];
  $('sunJumps').innerHTML = jumps.map(([n, k]) => `<button data-k="${k}">${n}</button>`).join('');
  $('sunJumps').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const m = L.localMinutes(sunTimes()[b.dataset.k], S.tz);
    if (m == null) { toast('この日・場所では該当する時刻がありません（白夜・極夜）'); return; }
    S.minutes = m; renderAll(false);
  };
  document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); };
  // ショット
  $('bSaveShot').onclick = saveShot;
  $('shotList').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; const s = shots.find(x => x.id === b.dataset.id); if (!s) return;
    if (b.dataset.a === 'load') loadShot(s);
    if (b.dataset.a === 'del') { shots = shots.filter(x => x !== s); store.set(KEY_SHOTS, shots); renderShots(); toast('削除しました'); }
  };
  $('bExpJson').onclick = () => download('locahan_shots.json', JSON.stringify({ app: 'locahan-sim', version: 2, shots }, null, 2), 'application/json');
  $('bExpCsv').onclick = () => download('locahan_shots.csv', '﻿' + toCsv(), 'text/csv');
  $('iImport').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const o = JSON.parse(await f.text()); const arr = Array.isArray(o) ? o : o.shots;
      if (!Array.isArray(arr)) throw new Error('format');
      const valid = arr.filter(s => s && s.cam && s.tgt && isFinite(s.cam.lat) && isFinite(s.tgt.lat));
      const ids = new Set(shots.map(s => s.id));
      for (const s of valid) { if (ids.has(s.id)) s.id = uid(); shots.push(s); }
      store.set(KEY_SHOTS, shots); renderShots(); toast(`${valid.length} 件を読み込みました`);
    } catch { toast('JSONを読み込めませんでした'); }
    e.target.value = '';
  };
  $('bShare').onclick = async () => { const u = shareUrl(); toast(await copyText(u) ? '共有リンクをコピーしました' : u); };
  document.addEventListener('keydown', e => {
    if (e.target.matches('input,textarea,select') || !$('keyDlg').hidden) return;
    const o = L.optics(baseV());
    const act = {
      ArrowLeft: () => { S.tgt = aimFrom(S.cam, o.heading - 1, o.tilt, o.dist); }, ArrowRight: () => { S.tgt = aimFrom(S.cam, o.heading + 1, o.tilt, o.dist); },
      ArrowUp: () => { S.tgt = aimFrom(S.cam, o.heading, clamp(o.tilt + 1, -85, 85), o.dist); }, ArrowDown: () => { S.tgt = aimFrom(S.cam, o.heading, clamp(o.tilt - 1, -85, 85), o.dist); },
      '+': () => { S.focal = clamp(S.focal * 1.1, FOCAL_MIN, FOCAL_MAX); }, '-': () => { S.focal = clamp(S.focal / 1.1, FOCAL_MIN, FOCAL_MAX); },
      ' ': () => { moveRun ? stopMove() : startMove(false); }, Escape: () => { setPlaceMode(null); stopMove(); }
    }[e.key];
    if (act) { e.preventDefault(); if (e.key !== ' ' && e.key !== 'Escape') stopMove(); act(); renderAll(true); }
  });
  window.addEventListener('resize', () => { plan.resize(); if (view) view.resize(); schedule(); });
  new ResizeObserver(() => { if (view) view.resize(); schedule(); }).observe($('camWrap'));
}
function openKeyDlg() { $('keyDlg').hidden = false; $('iKey').value = store.get(KEY_GKEY, ''); setTimeout(() => $('iKey').focus(), 50); }

// ===== 8) ショットリスト =====
function saveShot() {
  const o = L.optics(baseV());
  const s = { id: uid(), name: $('iShotName').value.trim() || `ショット ${shots.length + 1}`, memo: $('iShotMemo').value.trim(), createdAt: new Date().toISOString(),
    label: S.label || '', cam: { ...S.cam }, tgt: { ...S.tgt }, sensor: S.sensor, focal: S.focal, aspect: S.aspect, date: S.date, minutes: S.minutes, tz: S.tz,
    heading: Math.round(o.heading), hfov: +o.hfov.toFixed(1), dist: +o.dist.toFixed(1), objects: S.objects.map(x => ({ ...x })), move: { ...S.move } };
  shots.push(s); store.set(KEY_SHOTS, shots);
  $('iShotName').value = ''; $('iShotMemo').value = ''; renderShots(); toast('ショットを保存しました');
}
function loadShot(s) {
  stopMove();
  Object.assign(S, { cam: { ...s.cam }, tgt: { ...s.tgt }, sensor: s.sensor, focal: s.focal, aspect: s.aspect, date: s.date, minutes: s.minutes, tz: s.tz, label: s.name, tzManual: true,
    objects: (s.objects || []).map(x => ({ ...x })), move: Object.assign({}, S.move, s.move || {}) });
  renderAll(true); fitToShot(true); toast(`「${s.name}」を呼び出しました`);
}
function renderShots() {
  $('shotCount').textContent = shots.length ? ' ' + shots.length : '';
  $('shotList').innerHTML = shots.length ? shots.map(s => `<li><div class="t">${esc(s.name)}</div>
    <div class="m">${esc(s.date)} ${pad(Math.floor(s.minutes / 60))}:${pad(s.minutes % 60)} ${esc(s.tz)}<br>${Math.round(s.focal)}mm ${esc(s.aspect)} ・ ${esc(dirName(s.heading ?? 0))}向き ・ ${esc(fmtM(s.dist ?? 0))}${s.objects && s.objects.length ? ' ・ 人・物 ' + s.objects.length : ''}</div>
    ${s.memo ? `<div class="memo">${esc(s.memo)}</div>` : ''}
    <div class="a"><button data-a="load" data-id="${esc(s.id)}">呼び出す</button><button data-a="del" data-id="${esc(s.id)}">削除</button></div></li>`).join('')
    : '<li class="empty">まだショットがありません。構図を決めたら名前を付けて保存しましょう。</li>';
}
function toCsv() {
  const head = ['name', 'memo', 'date', 'time', 'timezone', 'cam_lat', 'cam_lng', 'cam_h_m', 'tgt_lat', 'tgt_lng', 'tgt_h_m', 'heading_deg', 'distance_m', 'focal_mm', 'sensor', 'aspect', 'hfov_deg', 'objects', 'camera_move'];
  const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const objs = s => (s.objects || []).map(o => L.typeOf(o.type).label).join(' / ');
  const mv = s => { const m = s.move && window.CAMERA_MOVES.find(x => x.id === s.move.id); return m ? m.name : ''; };
  return [head.join(',')].concat(shots.map(s => [s.name, s.memo, s.date, `${pad(Math.floor(s.minutes / 60))}:${pad(s.minutes % 60)}`, s.tz, s.cam.lat, s.cam.lng, s.cam.h, s.tgt.lat, s.tgt.lng, s.tgt.h, s.heading, s.dist, s.focal, s.sensor, s.aspect, s.hfov, objs(s), mv(s)].map(q).join(','))).join('\n');
}

// ===== 9) 起動 =====
window.LHApp = { get view() { return view; }, get plan() { return plan; }, get state() { return S; } }; // デバッグ・拡張用
readHash();
buildUi();
bindViewDrag();
bindSplitter();
if (S.engine === 'google' && !store.get(KEY_GKEY, '')) S.engine = 'plateau';
createView(S.engine);
syncInputs();
renderShots();
renderAll(true);
})();
