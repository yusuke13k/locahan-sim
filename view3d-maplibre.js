/* 標準3Dビュー：MapLibre GL JS（APIキー不要・OSM建物）
 * 自然光の見え方：太陽の色と強さ、空のグラデーション、建物の色かぶり、建物と人・物の地面への影
 */
(() => {
'use strict';
const { clamp, rad, deg, distance, hull, mixHex } = window.LH;
const BASE_BLDG = '#d9d4cc';

class MapLibreView {
  constructor(container, cfg) {
    this.kind = 'maplibre';
    this.cfg = cfg; this.objKey = ''; this.ground = 'map'; this.loaded = false;
    this.objShadows = { type: 'FeatureCollection', features: [] }; this.bldgShadows = [];
    this.shadowKey = ''; this.shadowTimer = 0; this.lastV = null; this.lastSun = null; this.b3d = []; this.bldgSrc = null;
    this.map = new maplibregl.Map({
      container, style: cfg.style, center: [cfg.center.lng, cfg.center.lat], zoom: 18, pitch: 80,
      interactive: false, maxPitch: 100, maxZoom: 24, attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true }, fadeDuration: 0, centerClampedToGround: false
    });
    // 注視点の高さ（elevation）をそのまま使うため、中心を地面に貼り付けない
    if (this.map.setCenterClampedToGround) this.map.setCenterClampedToGround(false);
    this.ready = new Promise(res => this.map.on('load', () => { this.setup(); this.loaded = true; res(this); }));
    this.map.on('error', e => cfg.onError && cfg.onError(e));
    // 建物タイルが読み込まれたら影を計算し直す
    this.map.on('idle', () => { this.shadowKey = ''; this.queueShadows(); });
  }
  setup() {
    const m = this.map, layers = m.getStyle().layers;
    const firstSymbol = (layers.find(l => l.type === 'symbol') || {}).id;
    m.addSource('sat', { type: 'raster', tiles: [this.cfg.satellite], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri' });
    m.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, firstSymbol);
    let b3d = layers.filter(l => l.type === 'fill-extrusion');
    const vsrc = Object.entries(m.getStyle().sources).find(([, v]) => v.type === 'vector');
    if (b3d.length) this.bldgSrc = { source: b3d[0].source, layer: b3d[0]['source-layer'] };
    else if (vsrc) {
      m.addLayer({ id: 'lh-3d', type: 'fill-extrusion', source: vsrc[0], 'source-layer': 'building', minzoom: 13,
        paint: { 'fill-extrusion-color': BASE_BLDG, 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 1 } }, firstSymbol);
      b3d = [{ id: 'lh-3d' }]; this.bldgSrc = { source: vsrc[0], layer: 'building' };
    }
    this.b3d = b3d.map(l => l.id);
    for (const id of this.b3d) { try { m.setPaintProperty(id, 'fill-extrusion-vertical-gradient', true); m.setPaintProperty(id, 'fill-extrusion-opacity', 1); } catch { /* 無視 */ } }
    // 道路名などの文字は地上目線では邪魔なので隠す
    for (const l of layers) if (l.type === 'symbol') m.setLayoutProperty(l.id, 'visibility', 'none');
    const empty = { type: 'FeatureCollection', features: [] };
    m.addSource('lh-obj', { type: 'geojson', data: empty });
    m.addSource('lh-shadow', { type: 'geojson', data: empty });
    // 影は建物（押し出し）より下に描く
    m.addLayer({ id: 'lh-shadow', type: 'fill', source: 'lh-shadow', paint: { 'fill-color': '#1c2436', 'fill-opacity': 0.25, 'fill-antialias': true } }, this.b3d[0] || firstSymbol);
    m.addLayer({ id: 'lh-obj', type: 'fill-extrusion', source: 'lh-obj', paint: {
      'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 1 } });
  }
  setGround(kind) {
    this.ground = kind;
    if (this.loaded) this.map.setLayoutProperty('sat', 'visibility', kind === 'sat' ? 'visible' : 'none');
  }
  render(V, o, frame, sc) {
    if (!this.loaded) return;
    const m = this.map, H = m.getContainer().clientHeight || 1;
    // フレーム幅がレンズの水平画角と一致するよう地図の垂直画角を決める
    const mapV = clamp(2 * deg(Math.atan(Math.tan(rad(o.hfov / 2)) * H / Math.max(frame.w, 1))), 0.5, 150);
    m.setVerticalFieldOfView(mapV);
    try {
      const opts = m.calculateCameraOptionsFromTo([V.cam.lng, V.cam.lat], Math.max(V.cam.h, 0.3), [V.tgt.lng, V.tgt.lat], V.tgt.h);
      m.jumpTo(opts);
    } catch (e) { /* 被写体とカメラが同位置などは描画を見送る */ }
    this.lastV = V; this.lastSun = sc.sun;
    if (sc.objKey !== this.objKey) {
      this.objKey = sc.objKey;
      m.getSource('lh-obj').setData(sc.features.solids);
      this.objShadows = sc.features.shadows; this.pushShadows();
    }
    this.light(sc);
    this.queueShadows();
  }
  // --- 建物の影：表示中の建物タイルから、カメラ周辺の建物の影を地面に落とす ---
  queueShadows() {
    if (!this.loaded || !this.lastV || !this.lastSun || !this.bldgSrc) return;
    const s = this.lastSun, c = this.lastV.cam;
    const key = s.alt > 2 ? `${Math.round(s.az)}|${Math.round(s.alt * 2)}|${c.lat.toFixed(3)}|${c.lng.toFixed(3)}` : 'off';
    if (key === this.shadowKey) return;
    this.shadowKey = key; clearTimeout(this.shadowTimer);
    this.shadowTimer = setTimeout(() => this.computeShadows(), 120);
  }
  computeShadows() {
    const s = this.lastSun, c = this.lastV.cam, out = [];
    if (s.alt > 2) {
      let feats = [];
      try { feats = this.map.querySourceFeatures(this.bldgSrc.source, { sourceLayer: this.bldgSrc.layer }); } catch { feats = []; }
      const k = Math.min(1 / Math.tan(rad(s.alt)), 12), sh = rad(s.az + 180), seen = new Set();
      const cosL = Math.cos(rad(c.lat));
      for (const f of feats) {
        if (out.length > 900) break;
        const g = f.geometry; if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        const h = +(f.properties.render_height ?? f.properties.height ?? 10);
        for (const poly of polys) {
          const ring = poly[0]; if (!ring || ring.length < 3) continue;
          const key = ring[0][0].toFixed(6) + ring[0][1].toFixed(6) + ring.length;
          if (seen.has(key)) continue; seen.add(key);
          if (distance(c, { lat: ring[0][1], lng: ring[0][0] }) > 450) continue;
          const L = h * k, dLat = L * Math.cos(sh) / 111320, dLng = L * Math.sin(sh) / (111320 * cosL);
          const moved = ring.map(([x, y]) => [x + dLng, y + dLat]);
          out.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [hull(ring.concat(moved))] } });
        }
      }
    }
    this.bldgShadows = out; this.pushShadows();
  }
  pushShadows() {
    if (!this.loaded) return;
    this.map.getSource('lh-shadow').setData({ type: 'FeatureCollection', features: this.bldgShadows.concat(this.objShadows.features || []) });
  }
  // --- 自然光：太陽光の色と強さ、空、建物の色かぶり ---
  light(sc) {
    const m = this.map, a = sc.sun.alt, lm = sc.lm;
    try {
      if (!sc.light) {
        m.setLight({ anchor: 'viewport', position: [1.15, 210, 30], color: '#ffffff', intensity: 0.5 });
        m.setSky({ 'sky-color': '#6ea8ef', 'horizon-color': '#d7e8f7', 'fog-color': '#d7e8f7', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0 });
        for (const id of this.b3d) m.setPaintProperty(id, 'fill-extrusion-color', BASE_BLDG);
        m.setPaintProperty('lh-shadow', 'fill-opacity', 0);
        return;
      }
      // 太陽が低いほど横から当たり、色は暖かく、強さは弱くなる
      m.setLight({ anchor: 'map', position: [1.5, sc.sun.az, clamp(90 - Math.max(a, 2), 0, 88)], color: lm.sun, intensity: clamp(0.18 + 0.32 * lm.sunI, 0.15, 0.62) });
      m.setSky({ 'sky-color': lm.skyTop, 'horizon-color': lm.horizon, 'fog-color': mixHex(lm.horizon, lm.skyTop, 0.35),
        'sky-horizon-blend': 0.75, 'horizon-fog-blend': 0.55, 'fog-ground-blend': 0.9, 'atmosphere-blend': 0 });
      // 建物の基本色に、夕方は暖色・夜は暗い青を混ぜる（空の照り返し）
      let col = mixHex(BASE_BLDG, '#f0b27a', 0.25 * lm.warm);
      col = mixHex(col, '#1c2442', 0.8 * lm.night);
      for (const id of this.b3d) m.setPaintProperty(id, 'fill-extrusion-color', col);
      m.setPaintProperty('lh-shadow', 'fill-opacity', a > 2 ? clamp(lm.shadow * 0.6, 0.08, 0.32) : 0);
      m.setPaintProperty('lh-shadow', 'fill-color', '#1c2436');
    } catch (e) { /* 古いブラウザでは光の設定を省略 */ }
  }
  canvas() { return this.map.getCanvas(); }
  resize() { this.map.resize(); }
  destroy() { clearTimeout(this.shadowTimer); this.map.remove(); }
}
window.LHViews = window.LHViews || {};
window.LHViews.MapLibreView = MapLibreView;
})();
