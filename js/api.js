/* Клиент API бота «Хранители Чача» для мини-аппов (план Cowork, задача 2; ТЗ меню+карта §5.3).
 *
 * Куда можно слать initData — решает ТОЛЬКО константа ALLOWED_API_BASE ниже (домен Railway,
 * вписывается при деплое). Пусто — API на странице выключен, страница живёт на ?d=, как раньше.
 * Поле `api` из ?d= принимается лишь при точном совпадении с константой. Исключение — страница,
 * открытая локально (127.0.0.1/localhost): тогда допускается локальный API.
 * Запрос: `Authorization: tma <initData>`, таймаут 8 с. Любая ошибка → null. Промисы не отклоняются.
 */
(function (root) {
  "use strict";

  /* Адрес API бота: "https://<домен>.up.railway.app" (без пути и без / в конце). Пусто = выключено. */
  var ALLOWED_API_BASE = "https://worker-production-894d0676.up.railway.app";

  var TIMEOUT_MS = 8000;
  var LOCAL_HOST = /^(127\.0\.0\.1|localhost)$/i;

  function norm(b) {
    return typeof b === "string" ? b.trim().replace(/\/+$/, "").toLowerCase() : "";
  }

  function pageIsLocal() {
    try { return LOCAL_HOST.test(String(root.location && root.location.hostname || "")); } catch (e) { return false; }
  }

  /* Адрес API из снимка, если ему можно доверить initData; иначе "". */
  function apiBase(P) {
    var b = norm(P && P.api);
    if (!b) return "";
    var allowed = norm(ALLOWED_API_BASE);
    if (allowed && b === allowed && /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(b)) return b;
    if (pageIsLocal() && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(b)) return b;
    return "";
  }

  function getJSON(base, path, initData, opts) {
    opts = opts || {};
    var f = opts.fetch || root.fetch;
    if (!base || !initData || typeof f !== "function") return Promise.resolve(null);
    var ms = opts.timeoutMs || TIMEOUT_MS;
    var ctrl = typeof root.AbortController === "function" ? new root.AbortController() : null;
    var timer = null;
    var timeout = new Promise(function (resolve) {
      timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        resolve(null);
      }, ms);
    });
    var req;
    try {
      req = Promise.resolve(f(base + path, {
        method: "GET",
        headers: { "Authorization": "tma " + initData },
        credentials: "omit",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      })).then(function (r) {
        if (!r || !r.ok) return null;
        return r.json();
      }).then(function (d) {
        return d && typeof d === "object" && !Array.isArray(d) ? d : null;
      }, function () { return null; });
    } catch (e) {
      req = Promise.resolve(null);
    }
    return Promise.race([req, timeout]).then(function (d) {
      clearTimeout(timer);
      return d;
    }, function () { clearTimeout(timer); return null; });
  }

  /* Payload v2 со всеми полями, которые читает меню; иначе false (напр. голый {v:2}). */
  function isProfile(d) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return false;
    if (typeof d.v !== "number" || d.v < 2) return false;
    if (typeof d.stage !== "number") return false;
    var str = ["mode", "name", "role", "finale", "voice"];
    for (var i = 0; i < str.length; i++) if (typeof d[str[i]] !== "string") return false;
    var arr = ["keys", "abilities", "secrets", "flags", "finales_seen"];
    for (var j = 0; j < arr.length; j++) if (!Array.isArray(d[arr[j]])) return false;
    return true;
  }

  function isEmptyProgress(P) {
    return !P.role && !P.finale && !(+P.stage) && !(+P.route_done) &&
      !(P.keys && P.keys.length) && !(P.secrets && P.secrets.length);
  }

  /* Можно ли заменить снимок ?d= ответом API. Карточку (mode=card) не трогаем: после /start
     игрок пуст, а старая «Моя карточка» должна жить. Непустой путь пустым не затираем
     (обнулилась база), финал не теряем. */
  function acceptProfile(old, fresh) {
    if (!isProfile(fresh)) return false;
    if (!old || typeof old !== "object") return true;
    if (old.mode === "card") return false;
    if (isEmptyProgress(fresh) && !isEmptyProgress(old)) return false;
    if (old.finale && fresh.finale !== old.finale) return false;
    return true;
  }

  /* Свежий профиль (payload v2) или null. P — текущий снимок ?d= (из него берётся адрес API). */
  function fetchProfile(P, initData, opts) {
    opts = opts || {};
    var base = apiBase(P);
    if (!base) return Promise.resolve(null);
    var mode = opts.mode === "card" ? "card" : "live";
    return getJSON(base, "/api/profile?mode=" + mode, initData, opts).then(function (d) {
      return isProfile(d) ? d : null;
    });
  }

  var API = { TIMEOUT_MS: TIMEOUT_MS, ALLOWED_API_BASE: ALLOWED_API_BASE, apiBase: apiBase, getJSON: getJSON,
              isProfile: isProfile, acceptProfile: acceptProfile, fetchProfile: fetchProfile };
  root.ChachaAPI = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
