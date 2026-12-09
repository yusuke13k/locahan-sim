/* 3D都市モデルのカメラビュー（CesiumJS）
 *  source: 'google'  … Google Photorealistic 3D Tiles（利用者の APIキーが必要・海外対応）
 *  source: 'plateau' … 国土交通省 PLATEAU 3D都市モデル（キー不要・日本国内の整備済み都市）
 */
(() => {
'use strict';
const L = window.LH;
const { rad, deg, offset, typeOf, distance, geoidAt, demAt, angDiff } = L;
const CESIUM_VER = '1.147.0';
const BASE = `https://cdn.jsdelivr.net/npm/cesium@${CESIUM_VER}/Build/Cesium/`;
const PLATEAU_CATALOG = 'https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets';
const PLATEAU_CITYGML = 'https://api.plateauview.mlit.go.jp/datacatalog/citygml/';
const GSI_REVERSE = 'https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress';
const GSI_PHOTO = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg';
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

// --- PLATEAU のデータカタログ（建築物モデルの 3D Tiles だけを残す。セッション中は再取得しない） ---
let catalog = null;
function plateauCatalog() {
  if (catalog) return catalog;
  catalog = (async () => {
    try { const c = sessionStorage.getItem('locahan.plateau.v1'); if (c) return JSON.parse(c); } catch { /* 無視 */ }
    const r = await fetch(PLATEAU_CATALOG); if (!r.ok) throw new Error('PLATEAU カタログ HTTP ' + r.status);
    const j = await r.json();
    const list = (j.datasets || j || []).filter(d => d && d.type_en === 'bldg' && d.format === '3D Tiles' && (d.url || d.composite_url))
      .map(d => ({ city: d.city, city_code: d.city_code, ward: d.ward, ward_code: d.ward_code, lod: +d.lod || 0, texture: !!d.texture, year: +d.year || 0, url: d.url || d.composite_url }));
    try { sessionStorage.setItem('locahan.plateau.v1', JSON.stringify(list)); } catch { /* 容量不足は無視 */ }
    return list;
  })();
  catalog.catch(() => { catalog = null; });
  return catalog;
}
// 地点の市区町村コード（5桁）。国土地理院の逆ジオコーダ → PLATEAU API の順に試す
async function muniCode(p) {
  try {
    const r = await fetch(`${GSI_REVERSE}?lat=${p.lat}&lon=${p.lng}`);
    if (r.ok) { const j = await r.json(); const c = j && j.results && j.results.muniCd; if (c) return String(c).padStart(5, '0'); }
  } catch { /* 次の方法へ */ }
  try {
    const r = await fetch(`${PLATEAU_CITYGML}r:${p.lng},${p.lat}?types=bldg`);
    if (r.ok) { const s = JSON.stringify(await r.json()); const m = s.match(/"cityCode"\s*:\s*"(\d{5})"/); if (m) return m[1]; }
  } catch { /* 見つからない */ }
  return null;
}
// 1 自治体につき 1 つ：テクスチャ付き LOD2 を優先し、なければ高い LOD、同条件なら新しい年度
function pickDataset(list, code) {
  const c = list.filter(d => d.ward_code === code || (!d.ward_code && d.city_code === code));
  if (!c.length) return null;
  const score = d => (d.texture ? 100 : 0) + (d.lod === 2 ? 50 : d.lod * 10) + d.year / 10000;
  return c.sort((a, b) => score(b) - score(a))[0];
}

class CesiumView {
  constructor(container, cfg) {
    this.cfg = cfg; this.container = container; this.source = cfg.source || 'google'; this.kind = this.source;
    this.ground = new Map(); this.groundVer = 0; this.builtKey = ''; this.entities = [];
    this.pending = new Set(); this.sampleTimer = 0; this.viewer = null; this.tilesReady = false;
    this.tilesets = new Map(); this.areaAt = null; this.baseGround = null; this.adj = 0; this.terrainH = null;
    this.ready = this.init();
  }
  async init() {
    await loadCesium();
    const C = window.Cesium, plateau = this.source === 'plateau';
    if (!plateau) C.GoogleMaps.defaultApiKey = this.cfg.key;
    const opts = {
      baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
      navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false, infoBox: false,
      selectionIndicator: false, shadows: true, contextOptions: { webgl: { preserveDrawingBuffer: true } }
    };
    if (!plateau) opts.globe = false;
    const v = this.viewer = new C.Viewer(this.container, opts);
    v.scene.screenSpaceCameraController.enableInputs = false;
    v.scene.skyAtmosphere.show = true;
    v.clock.shouldAnimate = false;
    v.shadowMap.softShadows = true; v.shadowMap.maximumDistance = 400;
    this.setupLighting(v, C, plateau);
    if (plateau) {
      v.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({ url: GSI_PHOTO, maximumLevel: 18, credit: '国土地理院' }));
      v.scene.globe.depthTestAgainstTerrain = true;
      v.scene.globe.showGroundAtmosphere = false;
      v.scene.globe.baseColor = C.Color.fromCssColorString('#8d9196');
      v.terrainShadows = C.ShadowMode.RECEIVE_ONLY;
      return this;
    }
    try {
      // Google の規約に従い、データ提供元の表記（クレジット）を画面上に常に表示する
      const ts = await C.createGooglePhotorealistic3DTileset({ key: this.cfg.key }, { showCreditsOnScreen: true });
      this.tileset = ts; v.scene.primitives.add(ts);
      ts.initialTilesLoaded.addEventListener(() => { this.tilesReady = true; this.flushSamples(true); });
      ts.tileFailed.addEventListener(e => this.cfg.onError && this.cfg.onError(new Error('3Dタイル取得エラー: ' + (e && e.message || ''))));
    } catch (e) { this.cfg.onError && this.cfg.onError(e); throw e; }
    return this;
  }

  // ===== PLATEAU：表示する自治体の建物と、地面の高さ =====
  async updateArea(V) {
    const C = window.Cesium, v = this.viewer; if (!v) return;
    this.areaAt = { lat: V.tgt.lat, lng: V.tgt.lng };
    const gid = geoidAt(V.tgt.lat, V.tgt.lng);
    if (gid === null) { this.status('PLATEAU は日本国内のデータです。海外は「Google フォトリアル」をお使いください'); this.baseGround = 0; this.setTerrain(); this.ping(); return; }
    this.baseGround = gid; this.setTerrain(); this.ping();
    demAt(V.tgt.lat, V.tgt.lng).then(h => { if (h !== null) { this.baseGround = gid + h; this.setTerrain(); this.ping(); } });
    this.status('PLATEAU の建物を探しています…');
    try {
      const codes = [...new Set((await Promise.all([V.tgt, V.cam].map(muniCode))).filter(Boolean))];
      if (!codes.length) { this.status('この地点の市区町村を特定できませんでした'); return; }
      const list = await plateauCatalog();
      const picks = codes.map(c => pickDataset(list, c)).filter(Boolean);
      if (!picks.length) { this.status('この地点は PLATEAU の建物データがまだ整備されていません'); return; }
      const want = new Set(picks.map(d => d.url));
      for (const [url, ts] of this.tilesets) if (!want.has(url) && this.tilesets.size > 4) { v.scene.primitives.remove(ts); this.tilesets.delete(url); }
      const info = [];
      for (const d of picks) {
        info.push(`${d.city}${d.ward || ''} LOD${d.lod}${d.texture ? '・テクスチャ付き' : ''}（${d.year}年度）`);
        if (this.tilesets.has(d.url)) continue;
        const ts = await C.Cesium3DTileset.fromUrl(d.url, { maximumScreenSpaceError: window.innerWidth < 820 ? 12 : 6, shadows: C.ShadowMode.ENABLED });
        if (!this.viewer) return;
        if (this.ambient) ts.customShader = this.ambient;
        v.scene.primitives.add(ts); this.tilesets.set(d.url, ts);
      }
      this.cfg.onInfo && this.cfg.onInfo(info.join(' ／ '));
      this.status('');
    } catch (e) {
      this.status('PLATEAU を読み込めませんでした'); this.cfg.onError && this.cfg.onError(e);
    }
  }
  ping() { this.groundVer++; this.cfg.onGround && this.cfg.onGround(); }
  setAdj(m) { if (m !== this.adj) { this.adj = m; this.setTerrain(); this.groundVer++; } }
  // 平坦な地面（その地点の楕円体高）を地形として敷き、航空写真を貼る
  setTerrain() {
    const C = window.Cesium, v = this.viewer; if (!v || this.baseGround === null) return;
    const h = this.baseGround + this.adj; if (this.terrainH !== null && Math.abs(h - this.terrainH) < 0.01) return;
    this.terrainH = h; const arr = new Float32Array(16 * 16).fill(h);
    v.terrainProvider = new C.CustomHeightmapTerrainProvider({ width: 16, height: 16, callback: () => arr });
  }
  // ===== 自然光：HDR・大気の散乱・太陽光の色・環境の陰（AO）・逆光のフレア =====
  setupLighting(v, C, plateau) {
    const sc = v.scene, desktop = window.innerWidth >= 820;
    try {
      if (sc.highDynamicRangeSupported !== false) sc.highDynamicRange = true;
      if (C.Tonemapper && C.Tonemapper.PBR_NEUTRAL !== undefined) sc.postProcessStages.tonemapper = C.Tonemapper.PBR_NEUTRAL;
      if (sc.atmosphere && C.DynamicAtmosphereLightingType) sc.atmosphere.dynamicLighting = C.DynamicAtmosphereLightingType.SUNLIGHT;
      sc.skyAtmosphere.perFragmentAtmosphere = true;
      sc.light = new C.SunLight({ color: C.Color.WHITE, intensity: 2.0 });
      sc.sun.show = true; sc.sun.glowFactor = 1.4;
      sc.fog.enabled = true; sc.fog.density = 0.00025;
      v.shadowMap.size = desktop ? 4096 : 2048; v.shadowMap.normalOffset = true;
      if (plateau) {
        const g = sc.globe;
        g.enableLighting = true; g.dynamicAtmosphereLighting = true; g.dynamicAtmosphereLightingFromSun = true;
        g.lightingFadeOutDistance = 1e7; g.lightingFadeInDistance = 2e7; g.nightFadeOutDistance = 1; g.nightFadeInDistance = 2;
      }
      // 日陰の面にも空からの光（天空光）が回り込むよう、建物に環境光を足すシェーダー
      this.ambient = new C.CustomShader({
        uniforms: { u_ambient: { type: C.UniformType.VEC3, value: new C.Cartesian3(0.25, 0.3, 0.38) } },
        fragmentShaderText: 'void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) { material.emissive += material.diffuse * u_ambient; }'
      });
      // 建物の入り隅や足元に落ちる柔らかい陰（負荷が高いのでPCのみ）
      const ao = sc.postProcessStages.ambientOcclusion;
      if (ao && desktop) { ao.enabled = true; ao.uniforms.intensity = 2.2; ao.uniforms.bias = 0.1; ao.uniforms.lengthCap = 0.3; ao.uniforms.stepSize = 1.6; ao.uniforms.blurStepSize = 0.86; }
      // 太陽が画面に入るときのレンズフレア
      if (C.PostProcessStageLibrary.isLensFlareSupported ? C.PostProcessStageLibrary.isLensFlareSupported(sc) : true) {
        this.flare = sc.postProcessStages.add(C.PostProcessStageLibrary.createLensFlareStage());
        this.flare.uniforms.intensity = 3.0; this.flare.uniforms.distortion = 8.0; this.flare.uniforms.ghostDispersal = 0.4;
        this.flare.uniforms.haloWidth = 0.4; this.flare.uniforms.dirtAmount = 0.25; this.flare.uniforms.earthRadius = C.Ellipsoid.WGS84.maximumRadius;
        this.flare.enabled = false;
      }
    } catch (e) { /* 対応していない環境では標準の光のまま */ }
  }
  applyLight(sc, o) {
    const C = window.Cesium, v = this.viewer, lm = sc.lm; if (!lm) return;
    try {
      const on = !!sc.light;
      v.scene.light.color = on ? C.Color.fromCssColorString(lm.sun) : C.Color.WHITE;
      v.scene.light.intensity = on ? 0.6 + 1.6 * lm.sunI : 2.0;
      // 太陽が低い・夜は露出を上げすぎない。夕方はわずかに明るめにして色を残す
      v.scene.postProcessStages.exposure = on ? 1.0 + 0.25 * lm.warm - 0.35 * lm.night : 1.0;
      v.shadows = on && sc.sun.alt > 0.5;
      v.shadowMap.darkness = 0.3 + 0.35 * (1 - lm.shadow / 0.55);
      // 天空光：昼は青みの柔らかい光、夕方は暖色、夜はほぼなし
      if (this.ambient) {
        const k = on ? 0.6 * (1 - 0.8 * lm.night) : 0.45, sky = C.Color.fromCssColorString(on ? L.mixHex(lm.skyTop, lm.horizon, 0.5) : '#9fb4cc');
        this.ambient.setUniform('u_ambient', new C.Cartesian3(sky.red * k, sky.green * k, sky.blue * k));
      }
      // 空：日没前後までは太陽の位置から計算した大気の色。日没後は大気を暗く青く寄せ、星は深夜だけ出す
      const sa = v.scene.skyAtmosphere, alt = sc.sun.alt;
      if (C.DynamicAtmosphereLightingType && v.scene.atmosphere) {
        const twilight = on && alt < -1.5;
        v.scene.atmosphere.dynamicLighting = twilight ? C.DynamicAtmosphereLightingType.NONE : C.DynamicAtmosphereLightingType.SUNLIGHT;
        if (v.scene.globe) { v.scene.globe.dynamicAtmosphereLighting = !twilight; v.scene.globe.enableLighting = !twilight; }
        sa.brightnessShift = twilight ? -Math.min(0.85, 0.25 + 0.6 * lm.night) : 0;
        sa.saturationShift = twilight ? -0.2 : 0;
        sa.hueShift = twilight ? 0.02 : 0;
      }
      v.scene.skyBox.show = on && alt < -10;
      if (this.flare) {
        const inView = sc.sun.alt > -0.5 && angDiff(o.heading, sc.sun.az) < o.hfov / 2 + 5 && Math.abs(sc.sun.alt - o.tilt) < o.vfov / 2 + 5;
        this.flare.enabled = on && inView;
      }
    } catch (e) { /* 無視 */ }
  }
  status(s) { this.cfg.onStatus && this.cfg.onStatus(s); }

  // ===== Google：地面の高さをタイルから取得 =====
  key(p) { return p.lat.toFixed(6) + ',' + p.lng.toFixed(6); }
  heightAt(p) {
    if (this.source === 'plateau') return this.baseGround === null ? undefined : this.baseGround + this.adj;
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
      if (got) this.ping();
      if (this.pending.size) setTimeout(() => this.flushSamples(true), 1500);
    } catch (e) { keys.forEach(k => this.pending.add(k)); setTimeout(() => this.flushSamples(true), 2000); }
  }

  render(V, o, frame, sc) {
    const v = this.viewer; if (!v) return;
    const C = window.Cesium;
    if (this.source === 'plateau') {
      this.setAdj(sc.groundAdj || 0);
      if (!this.areaAt || distance(this.areaAt, V.tgt) > 400) this.updateArea(V);
    }
    const gC = this.heightAt(V.cam), gT = this.heightAt(V.tgt);
    const W = this.container.clientWidth || 1, H = this.container.clientHeight || 1;
    const hfovC = 2 * Math.atan(Math.tan(rad(o.hfov / 2)) * W / Math.max(frame.w, 1));
    v.camera.frustum.fov = W >= H ? hfovC : 2 * Math.atan(Math.tan(hfovC / 2) * H / W);
    if (gC === undefined || gT === undefined) {
      // 地面の高さが分かるまでは上空から見下ろしてタイルを読み込む
      v.camera.setView({ destination: C.Cartesian3.fromDegrees(V.tgt.lng, V.tgt.lat, 400), orientation: { heading: rad(o.heading), pitch: rad(-60), roll: 0 } });
      this.status('地面の高さを取得中…');
    } else {
      const cAbs = gC + V.cam.h, tAbs = gT + V.tgt.h;
      v.camera.setView({ destination: C.Cartesian3.fromDegrees(V.cam.lng, V.cam.lat, cAbs),
        orientation: { heading: rad(o.heading), pitch: Math.atan2(tAbs - cAbs, o.dist), roll: 0 } });
      if (this.source === 'google') this.status('');
    }
    v.clock.currentTime = C.JulianDate.fromDate(sc.date);
    this.applyLight(sc, o);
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
  setGround() { /* 3D都市モデル表示では地面の切替なし */ }
  destroy() { clearTimeout(this.sampleTimer); if (this.viewer) this.viewer.destroy(); this.viewer = null; }
}
window.LHViews = window.LHViews || {};
window.LHViews.CesiumView = CesiumView;
})();
