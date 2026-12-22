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
        // Match the bot's walking destination at the Centre, including the visible pin.
        const centre = {lat:41.33521, lng:69.24050};
        Object.assign(route.points.t4, centre);
        // End the travelled corridor at the nearest point on the recorded street.
        const leg = route.segments?.d?.coords;
        if (leg?.length) {
          const dist = p => FogCells.distM(...p, centre.lng, centre.lat);
          const end = leg.reduce((best,p,i) => dist(p) < dist(leg[best]) ? i : best, 0);
          if (end > 0) leg.length = end + 1;
        }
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
  let findMarkers=[],drawnFindSignature="";

  function createMap() {
    el = document.createElement("div");
    el.className = "realmap";
    const protocol = new pmtiles.Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    ready = fetch(abs("styles/parchment.json?walk=20261221")).then((r) => r.json()).then((style) => {
      style.sources.protomaps.url = "pmtiles://" + abs("tiles/tashkent.pmtiles");
      style.glyphs = BASE + "fonts/{fontstack}/{range}.pbf";   // не через URL(): он экранирует { }
      map = new maplibregl.Map({
        container: el, style, center: [69.2385, 41.3225], zoom: 15,
        minZoom: 10, maxZoom: 19, maxBounds: [[69.15, 41.24], [69.36, 41.40]],
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        cooperativeGestures: false,
      });
      map.touchZoomRotate.disableRotation();
      map.on("dragstart", () => { followLive = false; });
      map.addControl(new maplibregl.AttributionControl({ compact: false }), "bottom-right");
      fog = new FogLayer(map, { noiseUrl: abs("img/fog_noise.png") });
      const zc = () => el.classList.toggle("lowzoom", map.getZoom() < 15);   // мелкий зум — без подписей маркеров
      map.on("zoom", zc); zc();
      map.on("moveend", ()=>drawFindMarkers());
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
      // Keep streets and buildings geographically anchored at every zoom.
      const onStyle = engrave;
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
    if (ttl) expiry = setTimeout(() => {
      fix = null; clearPosition(); geoUI();
    }, ttl);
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
    // Keep the footprint under the pin visible.
    const lastDone = ["t4", "t3", "t2", "t1"].find((id) => st >= POINT_STAGE[id]);
    ["t1", "t2", "t3", "t4"].forEach((id, i) => {
      const p = R.points[id], done = st >= POINT_STAGE[id], cur = !done && id === nxt;
      if (!done && !cur) return;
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
    drawnFindSignature="";
    drawFindMarkers();
    const f = R.extras && R.extras.fountain;
    if (f && st >= f.min_stage) mk(`<div class="ex"></div><div class="lb sec">${esc(tr(f.name))}</div>`, [f.lng, f.lat]);
    // A recent fix from the authenticated profile expires even if this tab stays open.
    if (P._demo) showPosition(demoPos(st));
    else syncPosition(P.last);
  }
  // Group overlapping question-mark pins when zoomed out. A group zooms in;
  // individual items remain discoverable on the current path at street zoom.
  function drawFindMarkers(){
    if(!map || !global.MapFinds || !activeHost || activeHost.isConnected===false)return;
    const items=global.MapFinds.items();
    const center=map.getCenter(), zoom=map.getZoom();
    const sig=[zoom.toFixed(2),center.lng.toFixed(4),center.lat.toFixed(4),
      ...items.map(i=>i.id+":"+i.available+":"+i.collected)].join("|");
    if(sig===drawnFindSignature)return;
    drawnFindSignature=sig;
    findMarkers.forEach(m=>m.remove());
    const old=new Set(findMarkers);markers=markers.filter(m=>!old.has(m));findMarkers=[];
    const groups=[];
    for(const it of items){
      const pt=map.project([it.lng,it.lat]);
      let group=zoom<18.8?groups.find(g=>Math.hypot(g.x-pt.x,g.y-pt.y)<40):null;
      if(group){
        const n=group.items.length;
        group.x=(group.x*n+pt.x)/(n+1);group.y=(group.y*n+pt.y)/(n+1);
        group.items.push(it);
      }else groups.push({x:pt.x,y:pt.y,items:[it]});
    }
    for(const g of groups){
      if(g.items.length>1){
        const allHidden=g.items.every(i=>i.hidden);
        const c=map.unproject([g.x,g.y]);
        const label=tr("Находки")+" · "+g.items.length;
        const m=mk(`<button type="button" class="find-pin find-cluster${allHidden?" hidden-cache":""}" aria-label="${esc(label)}">?<small>${g.items.length}</small></button>`,[c.lng,c.lat],"find-wrap cluster-wrap",{offset:zoom<13?[28,-30]:[0,-13]});
        findMarkers.push(m);
        m.getElement().querySelector("button").onclick=e=>{
          e.stopPropagation();followLive=false;
          map.easeTo({center:[c.lng,c.lat],zoom:Math.min(19,zoom+2),duration:300});
        };
      }else{
        const it=g.items[0],label=global.MapFinds.label(it);
        const marker=mk(`<button type="button" class="find-pin${it.hidden?" hidden-cache":""}${it.collected?" collected":""}${!it.available&&!it.collected?" locked":""}" aria-label="${esc(label)}">${it.collected?`<img alt="" src="img/rpg/item/${esc(it.id)}.webp">`:global.MapFinds.buttonLabel(it)}</button>`,
          [it.lng,it.lat],"find-wrap");
        findMarkers.push(marker);
        const button=marker.getElement().querySelector("button");
        button.addEventListener("click",e=>{e.stopPropagation();global.MapFinds.open(it.id,button);});
      }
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
    [["label-roads", ["!=", ["get","kind"], "rail"]],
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
    return 100 * n / Math.max(1, OLD_CELLS.size);
  }

  function fitAll(cells, st) {
    const b = new maplibregl.LngLatBounds();
    let any = false;
    if (fix) { b.extend(fix.pos); any = true; }
    cells.forEach((k) => { const p = FogCells.cellCenter(k); if (inMap(...p)) { b.extend(p); any = true; } });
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
    bindButtons(host, null, st, P._demo);
    const names = (opts && opts.names) || ["Т1", "Т2", "Т3", "Т4"];
    Promise.all([ready, loadData()]).then(() => {
      if (host !== activeHost || host.isConnected === false) return;
      map.resize();
      const cells = FogCells.openCells(ROUTE, P, st, P.fog_cells || null);
      fog.setCells(cells, P.voice === "faded");
      applyLabelFilter(P, st);
      drawRoute(st);
      drawMarkers(P, st, names);
      if (opts && opts.onStats) opts.onStats(stats(cells), cells);
      const previousKey = lastKey, k = st + "|" + P.role;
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

      if (fix && !P._demo && k !== previousKey) focusNext = true;
      focusFix();
    }).catch((e) => {
      console.warn("realmap", e);
      if (opts && opts.onFail) opts.onFail(e);
    });
  }

  // One WebView, one position. A profile refresh replaces the DOM, not this request.
  // A tap never writes coordinates to the profile, the fog, storage or the network.
  const LIFE = 600000;
  let activeHost = null, activeStage = 0, job = null, fix = null;
  let notice = "", settings = null, focusNext = false, followLive = true;
  function control(selector) {
    return activeHost && activeHost.isConnected !== false ? activeHost.querySelector(selector) : null;
  }
  function where(pos) {
    const target = destination(activeStage);
    if (!target) return "";
    const d = FogCells.distM(pos[0], pos[1], target.lng, target.lat);
    const length = d >= 1000 ? (d / 1000).toFixed(1) + tr(" км") : Math.round(d) + tr(" м");
    return tr("До цели по прямой ≈ ") + length;
  }
  function geoUI() {
    const button = control("[data-map=me]");
    if (button) button.disabled = !!job;
    const line = control("[data-geo-text]");
    const pref = control("[data-geo-settings]");
    if (pref) pref.hidden = !settings;
    if (!line) return;
    let summary = notice, detail = "";
    if (job) summary = tr("Определяю место…");
    else if (fix && !notice) {
      summary = fix.local ? tr("Ты здесь") : tr("Метка из чата");
      if (fix.accuracy > 0) summary += " · ±" + Math.ceil(fix.accuracy) + tr(" м");
      detail = where(fix.pos);
    }
    line.textContent = [summary,detail].filter(Boolean).join("\n");
    line.parentElement.hidden = !summary;
  }
  function drawFix() {
    clearPosition();
    if (!fix) return geoUI();
    const ttl = LIFE - (Date.now() - fix.time);
    if (ttl <= 0 || ttl > LIFE) { fix = null; return geoUI(); }
    showPosition(fix.pos, ttl);
    geoUI();
  }
  function focusFix() {
    if (!fix || !focusNext || !map || !ROUTE || !control("[data-map=me]")) return;
    focusNext = false;
    map.flyTo({center:fix.pos, zoom:17, duration:500});
  }
  function syncPosition(last) {
    const now = Date.now(), time = last && last.ts * 1000;
    const recent = last && Number.isFinite(last.ts) && time <= now && now - time < LIFE;
    if (fix && (!fix.local && !recent || now - fix.time >= LIFE)) fix = null;
    if (recent && (!fix || time > fix.time)) {
      if (inMap(last.lng, last.lat)) {
        focusNext = followLive;
        fix = {pos:[last.lng, last.lat], time, local:false};
        if (!settings) notice = "";
      } else if (Number.isFinite(last.lng) && Number.isFinite(last.lat)) {
        fix = null;
        notice = tr("Метка из чата за пределами карты.");
      }
    }
    drawFix();
  }
  function locate() {
    if (job) return;
    const ticket = {};
    job = ticket;
    notice = ""; settings = null;
    geoUI();
    const timeoutText = tr("GPS не ответил. Выйди на открытое место и нажми «Ко мне» ещё раз.");
    const unavailable = tr("Проверь геолокацию телефона и доступ Telegram. Затем нажми «Ко мне».");
    const denied = tr("Разреши доступ к геопозиции в Telegram и нажми «Ко мне».");
    const timer = setTimeout(() => fail(timeoutText), 18000);
    function finish() {
      if (job !== ticket) return false;
      clearTimeout(timer);
      job = null;
      return true;
    }
    function fail(message, manager) {
      if (!finish()) return;
      fix = null; focusNext = false; clearPosition();
      notice = message;
      settings = manager && typeof manager.openSettings === "function" ? manager : null;
      geoUI();
      if (!control("[data-geo-text]") && global.toast) global.toast(message);
    }
    function success(c) {
      if (job !== ticket) return;
      if (!c || !Number.isFinite(c.longitude) || !Number.isFinite(c.latitude) ||
          Math.abs(c.longitude) > 180 || Math.abs(c.latitude) > 90) return fail(unavailable);
      const pos = [c.longitude, c.latitude];
      if (!inMap(...pos)) {
        return fail([tr("Место найдено за пределами карты."),where(pos)].filter(Boolean).join("\n"));
      }
      finish();
      const acc = c.horizontal_accuracy ?? c.accuracy;
      fix = {pos, time:Date.now(), accuracy:Number.isFinite(acc) ? acc : null, local:true};
      focusNext = followLive = true;
      if (map && ROUTE && control("[data-map=me]")) { drawFix(); focusFix(); }
      else geoUI();
    }
    function browser() {
      if (!global.navigator?.geolocation) return fail(unavailable);
      global.navigator.geolocation.getCurrentPosition(
        p => success(p && p.coords), e => fail(e?.code === 1
          ? tr("Разреши геопозицию для этого окна в настройках телефона и повтори.")
          : e?.code === 3 ? timeoutText : unavailable),
        {maximumAge:0, timeout:14000, enableHighAccuracy:true});
    }
    try {
      const app = global.Telegram?.WebApp, lm = app?.LocationManager;
      if (!lm || typeof lm.getLocation !== "function" || typeof lm.init !== "function" ||
          (app.isVersionAtLeast && !app.isVersionAtLeast("8.0"))) return browser();
      const read = () => {
        if (job !== ticket) return;
        try {
          if (lm.isLocationAvailable === false) return fail(unavailable);
          lm.getLocation(data => {
            if (data) return success(data);
            if (lm.isAccessRequested && !lm.isAccessGranted) return fail(denied, lm);
            fail(unavailable);
          });
        } catch (_) { fail(unavailable); }
      };
      if (lm.isInited) read(); else lm.init(read);
    } catch (_) { fail(unavailable); }
  }

  function bindButtons(host, cells, st, demo) {
    activeHost = host; activeStage = st;
    const me = control("[data-map=me]"), all = control("[data-map=all]");
    if (me) me.onclick = () => {
      if (demo) { if (map && ROUTE) map.flyTo({center:demoPos(st), zoom:17}); return; }
      locate();
    };
    const pref = control("[data-geo-settings]");
    if (pref) pref.onclick = () => {
      try { settings?.openSettings(); }
      catch (_) {
        settings = null;
        notice = tr("Проверь геолокацию телефона и доступ Telegram. Затем нажми «Ко мне».");
        geoUI();
      }
    };
    if (all) all.onclick = () => {
      if (!cells) return;
      followLive = false;
      // Display the entire available offline tile area, not just explored cells.
      map.fitBounds([[69.15,41.24],[69.36,41.40]],{
        padding:{top:12,bottom:12,left:12,right:12},duration:500,maxZoom:12
      });
    };
    geoUI();
  }
  function destination(st) {
    if (!ROUTE) return null;
    const id = nextTarget(st);
    return id ? ROUTE.points[id] : null;
  }

  global.RealMap = { supported, mount, loadData, destination, nextTarget, get map() { return map; }, get fog() { return fog; } };
})(window);
