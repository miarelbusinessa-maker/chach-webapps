/* Хранители Чача — настоящая карта Ташкента в тумане (ТЗ «меню+карта» §4).
 * MapLibre GL + tiles/tashkent.pmtiles + styles/parchment.json + FogLayer (js/fog.js).
 * Карта создаётся один раз и переставляется между перерисовками вкладки (RealMap.mount).
 * Зависит от: maplibregl, pmtiles, FogCells, FogLayer.
 */
(function (global) {
  "use strict";
  const BASE = new URL(".", location.href).href;
  const abs = (p) => new URL(p, BASE).href;
  const tr = (s) => (global.ChachaI18n ? global.ChachaI18n.T(s) : s);   // L1: подписи на языке игрока (js/i18n.js)
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));

  // подписи подложки, которые выдают места раньше времени (Т4 до stage 5; ненайденные секреты)
  const HIDE_T4 = ["Хазрат", "Hazrat", "Hazrati", "Имам", "Imom", "Imam", "Хастимам", "Xastimom", "Khastimam"];
  const HIDE_SECRET = {
    kok_masjid: ["Масджид", "Масжид", "masjid", "Masjid", "mosque"],
    saucer: ["Цирк", "Sirk", "Circus"],
  };
  const POINT_STAGE = { t1: 1, t2: 3, t3: 4, t4: 5 };

  let ROUTE = null, OLD_RING = null, OLD_CELLS = null, dataPromise = null;
  function loadData() {
    if (!dataPromise) {
      dataPromise = Promise.all([
        fetch(abs("data/route.json")).then((r) => r.json()),
        fetch(abs("data/oldcity.geojson")).then((r) => r.json()),
      ]).then(([route, old]) => {
        ROUTE = route;
        OLD_RING = old.features[0].geometry.coordinates[0];
        OLD_CELLS = FogCells.polygonCells(OLD_RING);
        return ROUTE;
      });
    }
    return dataPromise;
  }

  function supported() {
    if (!global.maplibregl || !global.pmtiles || !global.FogLayer) return false;
    try {
      if (maplibregl.supported) return maplibregl.supported({ failIfMajorPerformanceCaveat: false });
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch (e) { return false; }
  }

  let map = null, fog = null, el = null, markers = [], ready = null, meMarker = null, expiry = null, fitDone = false, lastKey = "";

  function createMap() {
    el = document.createElement("div");
    el.className = "realmap";
    const protocol = new pmtiles.Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    ready = fetch(abs("styles/parchment.json")).then((r) => r.json()).then((style) => {
      style.sources.protomaps.url = "pmtiles://" + abs("tiles/tashkent.pmtiles");
      style.glyphs = BASE + "fonts/{fontstack}/{range}.pbf";   // не через URL(): он экранирует { }
      map = new maplibregl.Map({
        container: el, style, center: [69.2385, 41.3225], zoom: 15,
        minZoom: 12, maxZoom: 19, maxBounds: [[69.15, 41.24], [69.36, 41.40]],
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        cooperativeGestures: false,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.AttributionControl({ compact: false }), "bottom-right");
      fog = new FogLayer(map, { noiseUrl: abs("img/fog_noise.png") });
      const zc = () => el.classList.toggle("lowzoom", map.getZoom() < 15);   // мелкий зум — без подписей маркеров
      map.on("zoom", zc); zc();
      // масштабная линейка «в верстах», как на старой карте (1 верста = 1066,8 м)
      const sb = document.createElement("div"); sb.className = "scalebar"; el.appendChild(sb);
      const NICE = [[0.1, "0,1"], [0.25, "¼"], [0.5, "½"], [1, "1"], [2, "2"], [5, "5"]];
      const scale = () => {
        const mpp = 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * Math.pow(2, map.getZoom()));
        let pick = NICE[0];
        for (const n of NICE) if (n[0] * 1066.8 / mpp <= 110) pick = n;
        const w = Math.round(pick[0] * 1066.8 / mpp);
        sb.innerHTML = `<div class="nums"><span>0</span><span>${pick[1]}</span></div><div class="bar" style="width:${w}px"></div><div>в верстах</div>`;
      };
      map.on("move", scale); scale();
      // маркерам и туману тайлы не нужны — достаточно стиля (быстрее, чем ждать "load")
      // гравюрная штриховка: здания — косая штриховка тушью, сады — пунктирная «гравюрная» точка
      const engrave = () => {
        const pat = (draw) => { const c = document.createElement("canvas"); c.width = c.height = 8; const g = c.getContext("2d"); draw(g);
          return g.getImageData(0, 0, 8, 8); };
        try {
          if (!map.hasImage("hatch")) map.addImage("hatch", pat((g) => { g.strokeStyle = "rgba(75,56,38,.55)"; g.lineWidth = 1;
            g.beginPath(); g.moveTo(0, 8); g.lineTo(8, 0); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(6, 10); g.lineTo(10, 6); g.stroke(); }), { pixelRatio: 2 });
          if (!map.hasImage("stipple")) map.addImage("stipple", pat((g) => { g.fillStyle = "rgba(75,56,38,.45)"; g.fillRect(1, 1, 1.4, 1.4); g.fillRect(5, 5, 1.4, 1.4); }), { pixelRatio: 2 });
          map.setPaintProperty("buildings", "fill-pattern", "hatch");
          map.setPaintProperty("buildings", "fill-opacity", 0.75);
          map.setPaintProperty("landuse-park", "fill-pattern", "stipple");
        } catch (e) { /* стиль без этих слоёв — оставляем как есть */ }
      };
      // макет А: рисованная карта старого города поверх подложки (картинка привязана к координатам, 2:3)
      const art = () => {
        // бесшовная текстура (рисунок, отражённый 2×2) постоянного масштаба: дома на рисунке не раздуваются при приближении
        if (map.getLayer("art")) return;
        map.loadImage(abs("img/ui/map-art.jpg")).then((r) => {
          if (map.getLayer("art")) return;
          if (!map.hasImage("art")) map.addImage("art", r.data, { pixelRatio: 2 });
          map.addLayer({ id: "art", type: "background", paint: { "background-pattern": "art", "background-opacity": 1 } });
          if (map.getLayer("route-line")) map.moveLayer("route-line");
          map.triggerRepaint();
        }).catch((e) => console.warn("map-art", e));
      };
      const onStyle = () => { engrave(); art(); };
      if (map.isStyleLoaded()) onStyle(); else map.once("style.load", onStyle);
      return new Promise((res) => { if (map.isStyleLoaded()) res(map); else map.once("style.load", () => res(map)); });
    });
    return ready;
  }

  /* ───────── маркеры ───────── */
  function mk(html, lngLat, cls, o) {
    const d = document.createElement("div");
    d.className = "mk " + (cls || "");
    d.innerHTML = html;
    const m = new maplibregl.Marker(Object.assign({ element: d, anchor: "center" }, o || {})).setLngLat(lngLat).addTo(map);
    markers.push(m);
    return m;
  }
  /* каплевидный пин старой карты: острие — точно в координате */
  const PIN_H = 40;
  const PLACE_IMG = { t1: "abulkasym", t2: "kukeldash", t3: "chorsu" };
  function pin(kind) {
    return `<svg class="pin pin-${kind}" width="30" height="${PIN_H}" viewBox="0 0 30 40" aria-hidden="true">
      <path d="M15 39C15 39 2.5 24.5 2.5 14.5a12.5 12.5 0 0 1 25 0C27.5 24.5 15 39 15 39Z"/><circle cx="15" cy="14.5" r="4.6"/></svg>`;
  }
  /* гекс вершиной вверх (Дизайн-правила §6.3): done 28, cur 36, secret 32, found 28 */
  const HEX = { done: 28, cur: 36, secret: 32, found: 28 };
  function hex(kind, label, icon) {
    const s = HEX[kind], r = s / 2, h = (r * Math.sqrt(3)) / 2;
    const pts = [[r, 0], [r + h, r / 2], [r + h, r * 1.5], [r, s], [r - h, r * 1.5], [r - h, r / 2]]
      .map((q) => q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" ");
    const inner = icon
      ? `<svg class="hx-ic" viewBox="0 0 24 24"><use href="img/ui/icons.svg#i-${icon}"/></svg>`
      : `<span class="hx-n">${label}</span>`;
    return `<div class="hx hx-${kind}" style="width:${s}px;height:${s}px"><svg class="hx-bg" viewBox="0 0 ${s} ${s}"><polygon points="${pts}"/><circle cx="${r}" cy="${r}" r="${(r-1).toFixed(1)}"/></svg>${inner}</div>`;
  }
  /* пройденный путь — пунктир тушью; будущий не рисуется: он в тумане */
  function drawRoute(st) {
    const lines = Object.keys(ROUTE.segments || {}).map((k) => ROUTE.segments[k])
      .filter((g) => st >= g.min_stage)
      .map((g) => g.coords);
    const data = { type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: lines } };
    const src = map.getSource("route-done");
    if (src) { src.setData(data); return; }
    map.addSource("route-done", { type: "geojson", data });
    // пройденный путь — пунктир тушью, как от руки на старой карте
    map.addLayer({ id: "route-line", type: "line", source: "route-done",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#8b3022", "line-width": 3, "line-dasharray": [1.6, 1.4] } });
  }
  function clearPosition() {
    clearTimeout(expiry);
    if (meMarker) meMarker.remove();
    meMarker = null;
  }
  function clearMarkers() {
    clearPosition();
    markers.forEach((m) => m.remove());
    markers = [];
  }
  function inMap(lng, lat) {
    return Number.isFinite(lng) && Number.isFinite(lat)
      && lng >= 69.15 && lng <= 69.36 && lat >= 41.24 && lat <= 41.40;
  }
  function showPosition(pos, ttl) {
    clearPosition();
    const d = document.createElement("div");
    d.className = "mk me-wrap";
    d.innerHTML = '<div class="me"><i></i></div>';
    meMarker = new maplibregl.Marker({element:d}).setLngLat(pos).addTo(map);
    if (ttl) expiry = setTimeout(clearPosition, ttl);
  }

  function nextTarget(st) {
    const order = ["t1", "t2", "t3", "t4"];
    const reached = order.map((id) => st >= POINT_STAGE[id]);
    const i = reached.indexOf(false);
    return i < 0 ? null : order[i];
  }

  function drawMarkers(P, st, names) {
    clearMarkers();
    const R = ROUTE, sec = P.secrets || [];
    const nxt = nextTarget(st);
    // макет А: гравюра здания на месте точки (пройденные и текущая цель; Т4 — никогда), сверху каплевидный пин и табличка
    const lastDone = ["t4", "t3", "t2", "t1"].find((id) => st >= POINT_STAGE[id]);
    ["t1", "t2", "t3", "t4"].forEach((id, i) => {
      const p = R.points[id], done = st >= POINT_STAGE[id], cur = !done && id === nxt;
      if (!done && !cur) return;
      if (PLACE_IMG[id]) mk(`<img class="vign" src="img/ui/places/${PLACE_IMG[id]}.jpg" alt="">`, [p.lng, p.lat], "vign-wrap", { anchor: "bottom", offset: [0, 6] });
      const lab = id === "t4" && !done ? tr("Последняя дверь") : names[i];
      const tag = done && id === lastDone ? `<div class="tag">${tr("Пройден")}</div>` : "";
      mk(`${pin(done ? "done" : "cur")}<div class="plq${cur ? " keep" : ""}">${esc(lab)}</div>${tag}`, [p.lng, p.lat],
        cur ? "cur-wrap" : "", { anchor: "top", offset: [0, -PIN_H] });
    });
    // секреты (§3.5): найденный — сразу знак и имя; ненайденный — «?» без имени, пока игрок на его отрезке
    Object.keys(R.secrets).forEach((id) => {
      const s = R.secrets[id];
      if (typeof s.lat !== "number") return;                 // quran_13c и пр. — без координат
      const meta = (global.SECRETS_META || {})[id] || {};
      if (sec.includes(id)) {
        mk(`${hex("found", "", meta.ic || "star8")}<div class="lb sec">${esc(meta.nm || s.name)}</div>`, [s.lng, s.lat]);
      } else if (st === s.seg - 1) {
        mk(`${hex("secret", "?")}<div class="lb2 fog keep">${tr("секрет")}</div>`, [s.lng, s.lat]);
      }
    });
    const f = R.extras && R.extras.fountain;
    if (f && st >= f.min_stage) mk(`<div class="ex"></div><div class="lb sec">${esc(tr(f.name))}</div>`, [f.lng, f.lat]);
    // A recent fix from the authenticated profile expires even if this tab stays open.
    if (P._demo) showPosition(demoPos(st));
    else if (P.last && Number.isFinite(P.last.ts) && inMap(P.last.lng, P.last.lat)) {
      const age = Date.now() - P.last.ts * 1000;
      if (age >= 0 && age < 600000) showPosition([P.last.lng, P.last.lat], 600000 - age);
    }
  }
  function demoPos(st) {
    const R = ROUTE, p = R.points, k = R.secrets.kok_masjid, f = R.extras.fountain;
    return [[p.t1.lng, p.t1.lat - 0.0012], [p.t1.lng, p.t1.lat], [k.lng, k.lat], [p.t2.lng, p.t2.lat], [f.lng, f.lat], [p.t4.lng, p.t4.lat], [p.t4.lng, p.t4.lat]][st];
  }

  /* подписи подложки: прятать Т4 до stage 5 и ненайденные секреты */
  function applyLabelFilter(P, st) {
    const hide = [];
    if (st < 4) hide.push(...HIDE_T4);
    Object.keys(HIDE_SECRET).forEach((id) => { if (!(P.secrets || []).includes(id)) hide.push(...HIDE_SECRET[id]); });
    const nm = ["coalesce", ["get", "name:ru"], ["get", "name"], ""];
    const nm2 = ["coalesce", ["get", "name"], ""];
    const ok = ["all", ["has", "name"], ...hide.flatMap((w) => [["!", ["in", w, nm]], ["!", ["in", w, nm2]]])];
    [["label-roads", null],
     ["label-water", ["==", ["geometry-type"], "Polygon"]],
     ["label-water-line", ["==", ["geometry-type"], "LineString"]],
     ["label-mahalla", ["in", ["get", "kind"], ["literal", ["neighbourhood", "macrohood"]]]]].forEach(([id, base]) => {
      if (map.getLayer(id)) map.setFilter(id, base ? ["all", base, ok] : ok);
    });
  }

  /* ───────── показатели ───────── */
  function stats(cells) {
    let n = 0;
    OLD_CELLS.forEach((k) => { if (cells.has(k)) n++; });
    return Math.round((100 * n) / Math.max(1, OLD_CELLS.size));
  }

  function fitAll(cells, st) {
    const b = new maplibregl.LngLatBounds();
    let any = false;
    cells.forEach((k) => { b.extend(FogCells.cellCenter(k)); any = true; });
    const nxt = nextTarget(st);
    if (nxt) { const p = ROUTE.points[nxt]; b.extend([p.lng, p.lat]); any = true; }
    if (any) map.fitBounds(b, { padding: { top: 70, bottom: 64, left: 56, right: 70 }, maxZoom: 16.5, duration: 600 });
  }

  /**
   * Вставить карту в host и показать снимок P на этапе st.
   * opts: {names:[4 названия точек], onStats(pct)}
   */
  function mount(host, P, st, opts) {
    if (!map && !ready) createMap();
    host.appendChild(el);
    const names = (opts && opts.names) || ["Т1", "Т2", "Т3", "Т4"];
    Promise.all([ready, loadData()]).then(() => {
      if (host.isConnected === false) return;
      map.resize();
      const cells = FogCells.openCells(ROUTE, P, st, P.fog_cells || null);
      fog.setCells(cells, P.voice === "faded");
      applyLabelFilter(P, st);
      drawRoute(st);
      drawMarkers(P, st, names);
      if (opts && opts.onStats) opts.onStats(stats(cells), cells);
      const k = st + "|" + P.role;
      if (!fitDone || k !== lastKey) {             // начальный вид: текущая/следующая точка, зум 16
        const tgt = ROUTE.points[nextTarget(st) || "t4"];
        const cur = st >= 1 ? ROUTE.points[["t1", "t1", "t1", "t2", "t3", "t4", "t4"][st]] : tgt;
        const c = st === 0 ? tgt : cur;
        if (c === tgt) map.jumpTo({ center: [tgt.lng, tgt.lat], zoom: 16 });
        else map.fitBounds([[Math.min(c.lng, tgt.lng), Math.min(c.lat, tgt.lat)], [Math.max(c.lng, tgt.lng), Math.max(c.lat, tgt.lat)]],
          { padding: { top: 64, bottom: 64, left: 60, right: 70 }, maxZoom: 16.5, duration: 0 });   // обе метки с подписями целиком
        fitDone = true; lastKey = k;
      }
      bindButtons(host, cells, st, P._demo);
    }).catch((e) => {
      console.warn("realmap", e);
      if (opts && opts.onFail) opts.onFail(e);
    });
  }

  function bindButtons(host, cells, st, demo) {
    const me = host.querySelector("[data-map=me]"), all = host.querySelector("[data-map=all]");
    if (me) me.onclick = () => {
      if (demo) { map.flyTo({center:demoPos(st), zoom:17}); return; }
      if (me.disabled) return;
      me.disabled = true;
      const fail = () => {
        me.disabled = false;
        if (host.isConnected !== false && global.toast)
          global.toast(tr("Не удалось определить место. Можно идти по карте без геопозиции."));
      };
      try {
        // Only a tap may request a single fix. Do not persist, send it or unlock fog.
        if (!global.navigator?.geolocation) return fail();
        global.navigator.geolocation.getCurrentPosition(({coords}) => {
          me.disabled = false;
          if (host.isConnected === false) return;
          if (!inMap(coords.longitude, coords.latitude)) {
            if (global.toast) global.toast(tr("Ты за пределами карты старого Чача."));
            return;
          }
          const pos = [coords.longitude, coords.latitude];
          showPosition(pos, 600000);
          map.flyTo({center:pos, zoom:17});
        }, fail, {maximumAge:0, timeout:10000, enableHighAccuracy:true});
      } catch (_) { fail(); }
    };
    if (all) all.onclick = () => fitAll(cells, st);
    const tg = host.querySelector("[data-map=art]");
    if (tg) tg.onclick = () => {                // рисунок ↔ обычная карта улиц
      const on = map.getLayer("art") && map.getLayoutProperty("art", "visibility") !== "none";
      if (map.getLayer("art")) map.setLayoutProperty("art", "visibility", on ? "none" : "visible");
      tg.classList.toggle("on", on);
      tg.setAttribute("aria-label", tr(on ? "Рисованная карта" : "Карта улиц"));
    };
  }

  function destination(st) {
    if (!ROUTE) return null;
    const id = nextTarget(st);
    return id ? ROUTE.points[id] : null;
  }

  global.RealMap = { supported, mount, loadData, destination, nextTarget, get map() { return map; }, get fog() { return fog; } };
})(window);
