/* 標準3Dビュー：MapLibre GL JS（APIキー不要・OSM建物） */
(() => {
'use strict';
const { clamp, rad, deg } = window.LH;

class MapLibreView {
  constructor(container, cfg) {
    this.kind = 'maplibre';
    this.cfg = cfg; this.objKey = ''; this.ground = 'map'; this.loaded = false;
    this.map = new maplibregl.Map({
      container, style: cfg.style, center: [cfg.center.lng, cfg.center.lat], zoom: 18, pitch: 80,
      interactive: false, maxPitch: 100, maxZoom: 24, attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true }, fadeDuration: 0, centerClampedToGround: false
    });
    // 注視点の高さ（elevation）をそのまま使うため、中心を地面に貼り付けない
    if (this.map.setCenterClampedToGround) this.map.setCenterClampedToGround(false);
    this.ready = new Promise(res => this.map.on('load', () => { this.setup(); this.loaded = true; res(this); }));
    this.map.on('error', e => cfg.onError && cfg.onError(e));
  }
  setup() {
    const m = this.map, layers = m.getStyle().layers;
    const firstSymbol = (layers.find(l => l.type === 'symbol') || {}).id;
    m.addSource('sat', { type: 'raster', tiles: [this.cfg.satellite], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri' });
    m.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, firstSymbol);
    let b3d = layers.filter(l => l.type === 'fill-extrusion').map(l => l.id);
    if (!b3d.length) {
      const src = Object.entries(m.getStyle().sources).find(([, v]) => v.type === 'vector');
      if (src) {
        m.addLayer({ id: 'lh-3d', type: 'fill-extrusion', source: src[0], 'source-layer': 'building', minzoom: 13,
          paint: { 'fill-extrusion-color': '#d8d3cb', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 1 } }, firstSymbol);
        b3d = ['lh-3d'];
      }
    }
    // 道路名などの文字は地上目線では邪魔なので隠す
    for (const l of layers) if (l.type === 'symbol') m.setLayoutProperty(l.id, 'visibility', 'none');
    const empty = { type: 'FeatureCollection', features: [] };
    m.addSource('lh-obj', { type: 'geojson', data: empty });
    m.addSource('lh-shadow', { type: 'geojson', data: empty });
    m.addLayer({ id: 'lh-shadow', type: 'fill', source: 'lh-shadow', paint: { 'fill-color': '#000', 'fill-opacity': 0.28 } });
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
    if (sc.objKey !== this.objKey) {
      this.objKey = sc.objKey;
      m.getSource('lh-obj').setData(sc.features.solids);
      m.getSource('lh-shadow').setData(sc.features.shadows);
    }
    m.setPaintProperty('lh-shadow', 'fill-opacity', sc.sun.alt > 2 ? clamp(0.12 + sc.sun.alt / 120, 0.12, 0.4) : 0);
    this.light(sc);
  }
  light(sc) {
    const m = this.map, a = sc.sun.alt;
    try {
      if (!sc.light) { m.setLight({ anchor: 'viewport', position: [1.15, 210, 30], color: '#ffffff', intensity: 0.5 }); m.setSky({ 'sky-color': '#7fb2ef', 'horizon-color': '#d7e8f7', 'fog-color': '#d7e8f7', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0 }); return; }
      const color = a > 20 ? '#ffffff' : a > 6 ? '#fff0d4' : a > 0 ? '#ffbe80' : '#8090c8';
      m.setLight({ anchor: 'map', position: [1.5, sc.sun.az, clamp(90 - a, 0, 89)], color, intensity: a > 0 ? 0.35 + 0.3 * Math.min(a, 40) / 40 : 0.18 });
      const sky = { day: ['#6ea8ef', '#d7e8f7'], golden: ['#7c86c9', '#ffb27a'], blue: ['#1d2c66', '#5a6fb3'], night: ['#05070f', '#1a2240'] }[sc.phase];
      m.setSky({ 'sky-color': sky[0], 'horizon-color': sky[1], 'fog-color': sky[1], 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0 });
    } catch (e) { /* 古いブラウザでは光の設定を省略 */ }
  }
  canvas() { return this.map.getCanvas(); }
  resize() { this.map.resize(); }
  destroy() { this.map.remove(); }
}
window.LHViews = window.LHViews || {};
window.LHViews.MapLibreView = MapLibreView;
})();
