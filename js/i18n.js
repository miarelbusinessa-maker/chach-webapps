/* Языки мини-аппов «Хранители Чача» (задача L1).
   Бот передаёт язык игрока в ?d= — URL-safe base64 JSON с полем lang (меню «Мой путь» — в общем снимке).
   Нет ?d=, нет поля lang, мусор → русский: страница работает как до L1.
   Словари — js/i18n.<lang>.js: ChachaI18n.add("en", {"русская строка": "перевод", ...}).
   Ключ — русская строка как в коде страницы; переменные — {name}: T("{a} / {b} линий", {a: 1, b: 8}).
   Нет перевода → русская строка. Узбекский (L2) — тем же способом, файлом i18n.uz.js. */
(function (root) {
  "use strict";
  var LANGS = ["ru", "en", "uz"];

  function b64(s) {
    s = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = root.atob(s);
    if (typeof root.TextDecoder === "function") {
      return new root.TextDecoder("utf-8").decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); }));
    }
    return decodeURIComponent(bin.split("").map(function (c) {
      return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(""));
  }

  function detect(search) {
    try {
      var q = new root.URLSearchParams(search != null ? search : (root.location && root.location.search) || "");
      var d = q.get("d");
      if (!d) return "ru";
      var o = JSON.parse(b64(d));
      var l = String((o && o.lang) || "").toLowerCase();
      return LANGS.indexOf(l) >= 0 ? l : "ru";
    } catch (e) {
      return "ru";
    }
  }

  var dicts = {};
  var I = {
    LANGS: LANGS,
    lang: detect(),
    detect: detect,
    add: function (lang, dict) {
      dicts[lang] = dicts[lang] || {};
      for (var k in dict) if (Object.prototype.hasOwnProperty.call(dict, k)) dicts[lang][k] = dict[k];
    },
    has: function (ru) { var d = dicts[I.lang]; return !!(d && typeof d[ru] === "string" && d[ru]); },
    T: function (ru, vars) {
      var d = dicts[I.lang];
      var s = (I.lang !== "ru" && d && typeof d[ru] === "string" && d[ru]) ? d[ru] : ru;
      if (vars) s = String(s).replace(/\{(\w+)\}/g, function (m, k) { return k in vars ? vars[k] : m; });
      return s;
    },
    /* Статичная вёрстка: текстовые узлы и атрибуты (placeholder, title, aria-label) по точному совпадению. */
    translateDOM: function (el) {
      if (I.lang === "ru" || !dicts[I.lang]) return;
      var doc = root.document;
      if (!doc) return;
      el = el || doc.body;
      if (doc.title && I.has(doc.title.trim())) doc.title = I.T(doc.title.trim());
      if (doc.documentElement) doc.documentElement.lang = I.lang;
      if (!el || !doc.createTreeWalker) return;
      var w = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
      var n;
      while ((n = w.nextNode())) {
        var raw = n.nodeValue, t = raw.trim();
        if (t && I.has(t)) n.nodeValue = raw.replace(t, I.T(t));
      }
      var attrs = ["placeholder", "title", "aria-label", "data-tip", "alt"];
      var all = el.querySelectorAll ? el.querySelectorAll("*") : [];
      for (var i = 0; i < all.length; i++) {
        for (var j = 0; j < attrs.length; j++) {
          var v = all[i].getAttribute && all[i].getAttribute(attrs[j]);
          if (v && I.has(v.trim())) all[i].setAttribute(attrs[j], I.T(v.trim()));
        }
      }
    }
  };
  root.ChachaI18n = I;
  root.T = root.T || I.T;
  if (root.document && root.addEventListener) {
    root.addEventListener("DOMContentLoaded", function () { I.translateDOM(); });
  }
})(typeof window !== "undefined" ? window : globalThis);
