/* Хранители Чача — движок тумана (ТЗ «меню+карта» §4.3).
 * Клетка — тайл Web Mercator z20 (≈29 м в Ташкенте), ключ = x·2^20 + y (< 2^40).
 * Чистые функции клеток (FogCells) должны совпадать с будущим fog.py — общие тест-векторы.
 * Отрисовка (FogLayer) — canvas поверх MapLibre: туман + облака, клетки «вырезаются» мягкой кистью.
 * Подход по образцу Fogwalk (MIT); код написан заново.
 */
(function (global) {
  "use strict";
  const Z = 20, N = 1 << Z;           // 2^20 клеток по оси
  const R_EARTH = 6378137;

  /* ───────── клетки ───────── */
  function lngToX(lng) { return ((lng + 180) / 360) * N; }
  function latToY(lat) {
    const r = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N;
  }
  function xToLng(x) { return (x / N) * 360 - 180; }
  function yToLat(y) { const n = Math.PI - (2 * Math.PI * y) / N; return (180 / Math.PI) * Math.atan(Math.sinh(n)); }

  const key = (x, y) => x * N + y;
  const keyX = (k) => Math.floor(k / N);
  const keyY = (k) => k % N;
  function cellOf(lng, lat) { return key(Math.floor(lngToX(lng)), Math.floor(latToY(lat))); }
  function cellCenter(k) { return [xToLng(keyX(k) + 0.5), yToLat(keyY(k) + 0.5)]; }
  /** размер клетки в метрах на широте lat */
  function cellMeters(lat) { return (2 * Math.PI * R_EARTH * Math.cos((lat * Math.PI) / 180)) / N; }

  function distM(lng1, lat1, lng2, lat2) {
    const toR = Math.PI / 180, dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /** все клетки, центр которых в радиусе r_m от точки → добавить в set */
  function addCircle(set, lng, lat, r_m) {
    const cm = cellMeters(lat), span = Math.ceil(r_m / cm) + 1;
    const cx = Math.floor(lngToX(lng)), cy = Math.floor(latToY(lat));
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) {
      const k = key(cx + dx, cy + dy), c = cellCenter(k);
      if (distM(lng, lat, c[0], c[1]) <= r_m) set.add(k);
    }
    return set;
  }

  /** линия [[lng,lat],...] → точки каждые step_m, вокруг каждой круг r_m */
  function addLine(set, coords, step_m, r_m) {
    for (let i = 0; i + 1 < coords.length; i++) {
      const [x1, y1] = coords[i], [x2, y2] = coords[i + 1];
      const d = distM(x1, y1, x2, y2), n = Math.max(1, Math.ceil(d / step_m));
      for (let j = 0; j <= n; j++) { const t = j / n; addCircle(set, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, r_m); }
    }
    return set;
  }

  /** «тусклый голос» на следе с сервера: срезать клетки края (нет хотя бы одного из 4 соседей) */
  function erode(set) {
    const out = new Set();
    set.forEach((k) => {
      const x = keyX(k), y = keyY(k);
      if (set.has(key(x + 1, y)) && set.has(key(x - 1, y)) && set.has(key(x, y + 1)) && set.has(key(x, y - 1))) out.add(k);
    });
    return out;
  }

  /** точка внутри полигона (кольцо [[lng,lat],...]) */
  function inRing(lng, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  /** все клетки полигона — один раз, для «% старого Чача открыто» */
  function polygonCells(ring) {
    let w = 180, e = -180, s = 90, n = -90;
    ring.forEach(([x, y]) => { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); });
    const out = new Set();
    for (let x = Math.floor(lngToX(w)); x <= Math.floor(lngToX(e)); x++)
      for (let y = Math.floor(latToY(n)); y <= Math.floor(latToY(s)); y++) {
        const k = key(x, y), c = cellCenter(k);
        if (inRing(c[0], c[1], ring)) out.add(k);
      }
    return out;
  }

  const VOICE_MULT = { bright: 1.15, normal: 1.0, faded: 0.6 };
  const POINT_STAGE = { t1: 1, t2: 3, t3: 4, t4: 5 };

  /**
   * Открытые клетки для отрисовки (§4.3):
   *  1) вехи — точки 60 м, фонтан/Эски Жува 40 м, найденные секреты 35 м;
   *  2) отрезки маршрута — только если нет следа с сервера;
   *  3) след — клетки с сервера (Этап 3).
   * «Память» меняет только отрисовку: радиусы вех/коридоров ×mult, след при faded — эрозия края.
   */
  function openCells(route, P, st, trail) {
    const mult = VOICE_MULT[P.voice] || 1;
    const set = new Set();
    Object.keys(POINT_STAGE).forEach((id) => {
      const p = route.points[id];
      if (p && st >= POINT_STAGE[id]) addCircle(set, p.lng, p.lat, 60 * mult);
    });
    Object.values(route.extras || {}).forEach((x) => {
      if (st >= (x.min_stage || 99)) addCircle(set, x.lng, x.lat, (x.radius_m || 40) * mult);
    });
    (P.secrets || []).forEach((id) => {
      const s = route.secrets[id];
      if (s && typeof s.lat === "number") addCircle(set, s.lng, s.lat, 35 * mult);
    });
    // A malformed or empty trail must not mask the stage-based fallback.
    const t = new Set(Array.isArray(trail) ? trail.slice(0, 50000)
      .filter(k => Number.isSafeInteger(k) && k >= 0 && k < N * N) : []);
    if (t.size) {
      (P.voice === "faded" ? erode(t) : t).forEach((k) => set.add(k));
    } else {
      Object.values(route.segments || {}).forEach((sg) => {
        if (st >= sg.min_stage) addLine(set, sg.coords, 8, 40 * mult);
      });
    }
    return set;
  }

  /* ───────── отрисовка ───────── */
  const FOG = "rgba(234,236,231,0.65)";      // прохладный туман на тёплой бумаге атласа
  const HAZE = "rgba(214,201,178,0.08)";     // дымка «тусклого голоса»
  const MAX_CIRCLES = 3000;
  const SCALE = 3;                            // offscreen в 1/3 разрешения

  function makeBrush(size) {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const g = c.getContext("2d"), r = size / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, "rgba(0,0,0,1)"); grad.addColorStop(0.55, "rgba(0,0,0,0.9)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad; g.fillRect(0, 0, size, size);
    return c;
  }

  class FogLayer {
    constructor(map, opts) {
      this.map = map;
      this.cells = new Set();
      this.faded = false;
      this.canvas = document.createElement("canvas");
      this.canvas.className = "fog-canvas";
      Object.assign(this.canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
      map.getContainer().appendChild(this.canvas);
      this.off = document.createElement("canvas");
      this.brush = makeBrush(64);
      this.noise = null;
      if (opts && opts.noiseUrl) {
        const img = new Image();
        img.onload = () => { this.noise = img; this.request(); };
        img.src = opts.noiseUrl;
      }
      this._raf = 0;
      this._agg = { zoomBand: null, src: null, list: null };
      const req = () => this.request();
      map.on("move", req); map.on("resize", req);
    }
    setCells(cells, faded) { this.cells = cells; this.faded = !!faded; this._agg.src = null; this.request(); }
    request() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
    }
    /** при зуме < 15 — агрегировать до z17, и дальше, пока кругов > 3000 */
    _list(zoom) {
      let shift = zoom < 15 ? 3 : 0;
      const band = shift + ":" + this.cells.size;
      if (this._agg.src === this.cells && this._agg.zoomBand === band) return this._agg.list;
      let list;
      for (;;) {
        const seen = new Map();
        this.cells.forEach((k) => {
          const x = keyX(k) >> shift, y = keyY(k) >> shift, a = x * (N >> shift) + y;
          if (!seen.has(a)) seen.set(a, [xToLng(((x + 0.5) * (1 << shift))), yToLat(((y + 0.5) * (1 << shift)))]);
        });
        list = { shift, pts: [...seen.values()] };
        if (list.pts.length <= MAX_CIRCLES || shift >= 8) break;
        shift++;
      }
      this._agg = { src: this.cells, zoomBand: band, list };
      return list;
    }
    draw() {
      const map = this.map, cont = map.getContainer();
      const w = cont.clientWidth, h = cont.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
      }
      const ow = Math.ceil(w / SCALE), oh = Math.ceil(h / SCALE);
      if (this.off.width !== ow || this.off.height !== oh) { this.off.width = ow; this.off.height = oh; }
      const g = this.off.getContext("2d");
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, ow, oh);
      g.fillStyle = FOG; g.fillRect(0, 0, ow, oh);
      if (this.noise) {                       // облака двигаются вместе с картой
        const pat = g.createPattern(this.noise, "repeat");
        const o = map.project(map.getCenter()), c0 = map.project([69.24, 41.32]);
        g.save(); g.translate(((c0.x - o.x) / SCALE) % 256, ((c0.y - o.y) / SCALE) % 256);
        g.globalAlpha = 0.38; g.fillStyle = pat; g.fillRect(-256, -256, ow + 512, oh + 512); g.restore();
      }
      // Лёгкая тонировка сохраняет контраст с открытой частью карты.
      g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgba(214,184,138,.12)"; g.fillRect(0, 0, ow, oh);   // source-atop сохраняет прозрачность тумана
      g.globalCompositeOperation = "source-over";
      // вырезаем открытые клетки
      const zoom = map.getZoom(), lat = map.getCenter().lat;
      const mpp = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom)); // метров на CSS-пиксель
      const L = this._list(zoom);
      const cellM = cellMeters(lat) * (1 << L.shift);
      const rpx = Math.max(1.5, (cellM * 1.5) / mpp / SCALE);   // мягкая кисть шире клетки: открытое место «расходится» облаком, как на рисованной карте (подсчёт % не меняется)
      g.globalCompositeOperation = "destination-out";
      const m = rpx * 2;
      for (const p of L.pts) {
        const s = map.project(p), x = s.x / SCALE, y = s.y / SCALE;
        if (x < -m || y < -m || x > ow + m || y > oh + m) continue;
        g.drawImage(this.brush, x - rpx, y - rpx, rpx * 2, rpx * 2);
      }
      const ctx = this.canvas.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      // Never hide the underlying city. Visited cells are clear, unknown streets softly tinted.
      ctx.globalAlpha = 0.34;
      ctx.drawImage(this.off, 0, 0, ow, oh, 0, 0, ow * SCALE * dpr, oh * SCALE * dpr);
      ctx.globalAlpha = 1;
      if (this.faded) { ctx.fillStyle = HAZE; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); }
    }
  }

  global.FogCells = { Z, key, keyX, keyY, cellOf, cellCenter, cellMeters, distM, addCircle, addLine, erode, inRing, polygonCells, openCells, VOICE_MULT };
  global.FogLayer = FogLayer;
})(window);
