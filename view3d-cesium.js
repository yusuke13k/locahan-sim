/* 高画質3Dビュー：CesiumJS ＋ Google Photorealistic 3D Tiles（利用者の Google Maps Platform APIキーが必要） */
(() => {
'use strict';
const { rad, deg, offset, typeOf } = window.LH;
const CESIUM_VER = '1.147.0';
const BASE = `https://cdn.jsdelivr.net/npm/cesium@${CESIUM_VER}/Build/Cesium/`;
let loading = null;
function loadCesium() {
  if (window.Cesium) return Promise.resolve();
  if (loading) return loading;
  window.CESIUM_BASE_URL = BASE;
  loading = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = BASE + 'Widgets/widgets.css'; document.head.appendChild(css);
    const s = document.createElement('script'); s.src = BASE + 'Cesium.js'; s.onload = res; s.onerror = () => rej(new Error('CesiumJS を読み込めませんでした'));
    document.head.appendChild(s);
  });
  return loading;
}

class CesiumView {
  constructor(container, cfg) {
    this.kind = 'google'; this.cfg = cfg; this.container = container;
    this.ground = new Map(); this.groundVer = 0; this.builtKey = ''; this.entities = [];
    this.pending = new Set(); this.sampleTimer = 0; this.viewer = null; this.tilesReady = false;
    this.ready = this.init();
  }
  async init() {
    await loadCesium();
    const C = window.Cesium;
    C.GoogleMaps.defaultApiKey = this.cfg.key;
    const v = this.viewer = new C.Viewer(this.container, {
      baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
      navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false, infoBox: false,
      selectionIndicator: false, globe: false, shadows: true, contextOptions: { webgl: { preserveDrawingBuffer: true } }
    });
    v.scene.screenSpaceCameraController.enableInputs = false;
    v.scene.skyAtmosphere.show = true;
    v.clock.shouldAnimate = false;
    v.shadowMap.softShadows = true; v.shadowMap.maximumDistance = 400;
    try {
      // Google の規約に従い、データ提供元の表記（クレジット）を画面上に常に表示する
      const ts = await C.createGooglePhotorealistic3DTileset({ key: this.cfg.key }, { showCreditsOnScreen: true });
      this.tileset = ts; v.scene.primitives.add(ts);
      ts.initialTilesLoaded.addEventListener(() => { this.tilesReady = true; this.flushSamples(true); });
      ts.tileFailed.addEventListener(e => this.cfg.onError && this.cfg.onError(new Error('3Dタイル取得エラー: ' + (e && e.message || ''))));
    } catch (e) { this.cfg.onError && this.cfg.onError(e); throw e; }
    return this;
  }
  key(p) { return p.lat.toFixed(6) + ',' + p.lng.toFixed(6); }
  heightAt(p) {
    const k = this.key(p);
    if (this.ground.has(k)) return this.ground.get(k);
    this.pending.add(k); this.scheduleSample();
    return undefined;
  }
  scheduleSample() { clearTimeout(this.sampleTimer); this.sampleTimer = setTimeout(() => this.flushSamples(), 250); }
  async flushSamples(force) {
    if (!this.viewer || !this.tileset || (!this.tilesReady && !force) || !this.pending.size) return;
    const C = window.Cesium, keys = [...this.pending]; this.pending.clear();
    const carts = keys.map(k => { const [la, ln] = k.split(',').map(Number); return C.Cartographic.fromDegrees(ln, la); });
    try {
      const res = await this.viewer.scene.sampleHeightMostDetailed(carts, this.entities);
      let got = 0;
      res.forEach((c, i) => { if (c && isFinite(c.height)) { this.ground.set(keys[i], c.height); got++; } else this.pending.add(keys[i]); });
      if (got) { this.groundVer++; this.cfg.onGround && this.cfg.onGround(); }
      if (this.pending.size) setTimeout(() => this.flushSamples(true), 1500);
    } catch (e) { keys.forEach(k => this.pending.add(k)); setTimeout(() => this.flushSamples(true), 2000); }
  }
  render(V, o, frame, sc) {
    const v = this.viewer; if (!v) return;
    const C = window.Cesium;
    const gC = this.heightAt(V.cam), gT = this.heightAt(V.tgt);
    const W = this.container.clientWidth || 1, H = this.container.clientHeight || 1;
    const hfovC = 2 * Math.atan(Math.tan(rad(o.hfov / 2)) * W / Math.max(frame.w, 1));
    v.camera.frustum.fov = W >= H ? hfovC : 2 * Math.atan(Math.tan(hfovC / 2) * H / W);
    if (gC === undefined || gT === undefined) {
      // 地面の高さが分かるまでは上空から見下ろしてタイルを読み込む
      v.camera.setView({ destination: C.Cartesian3.fromDegrees(V.tgt.lng, V.tgt.lat, 400), orientation: { heading: rad(o.heading), pitch: rad(-60), roll: 0 } });
      this.cfg.onStatus && this.cfg.onStatus('地面の高さを取得中…');
    } else {
      const cAbs = gC + V.cam.h, tAbs = gT + V.tgt.h;
      v.camera.setView({ destination: C.Cartesian3.fromDegrees(V.cam.lng, V.cam.lat, cAbs),
        orientation: { heading: rad(o.heading), pitch: Math.atan2(tAbs - cAbs, o.dist), roll: 0 } });
      this.cfg.onStatus && this.cfg.onStatus('');
    }
    v.clock.currentTime = C.JulianDate.fromDate(sc.date);
    v.shadows = !!sc.light && sc.sun.alt > 0;
    const k = sc.objKey + '|' + this.groundVer;
    if (k !== this.builtKey) { this.builtKey = k; this.buildObjects(sc.objects); }
    v.scene.requestRender();
  }
  buildObjects(objs) {
    const C = window.Cesium, v = this.viewer;
    for (const e of this.entities) v.entities.remove(e);
    this.entities = [];
    for (const ob of objs) {
      const g = this.heightAt(ob); if (g === undefined) continue;
      const t = typeOf(ob.type), Hd = rad(ob.heading || 0);
      for (const p of t.parts) {
        const x = p.dx || 0, y = p.dy || 0;
        const c = offset(ob, x * Math.cos(Hd) + y * Math.sin(Hd), -x * Math.sin(Hd) + y * Math.cos(Hd));
        const hgt = p.top - p.base, pos = C.Cartesian3.fromDegrees(c.lng, c.lat, g + p.base + hgt / 2);
        const mat = C.Color.fromCssColorString(p.color);
        let ent;
        if (p.shape === 'circle' && p.head) ent = { position: pos, ellipsoid: { radii: new C.Cartesian3(p.r, p.r, hgt / 2), material: mat, shadows: C.ShadowMode.ENABLED } };
        else if (p.shape === 'circle') ent = { position: pos, cylinder: { length: hgt, topRadius: p.r, bottomRadius: p.r, material: mat, shadows: C.ShadowMode.ENABLED } };
        else ent = { position: pos, orientation: C.Transforms.headingPitchRollQuaternion(pos, new C.HeadingPitchRoll(Hd, 0, 0)),
          box: { dimensions: new C.Cartesian3(p.w, p.l, hgt), material: mat, shadows: C.ShadowMode.ENABLED } };
        this.entities.push(v.entities.add(ent));
      }
    }
  }
  canvas() { return this.viewer ? this.viewer.scene.canvas : null; }
  resize() { if (this.viewer) this.viewer.resize(); }
  setGround() { /* フォトリアル表示では地面の切替なし */ }
  destroy() { clearTimeout(this.sampleTimer); if (this.viewer) this.viewer.destroy(); this.viewer = null; }
}
window.LHViews = window.LHViews || {};
window.LHViews.CesiumView = CesiumView;
})();
