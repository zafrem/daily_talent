/**
 * i18n.js — Runtime translation (§5.7). No build step; plain global `DT.i18n`.
 * Resources live in /i18n/{lang}.json (FR-702). Language is chosen from
 * localStorage → navigator.language → settings default (FR-703/704).
 */
window.DT = window.DT || {};

DT.i18n = (function () {
  var LANGS = ['ko', 'en'];
  var LS_KEY = 'dt_lang';
  var dict = {};
  var lang = 'ko';
  var listeners = [];

  function detect(defaultLang) {
    var saved = localStorage.getItem(LS_KEY);
    if (saved && LANGS.indexOf(saved) !== -1) return saved;
    var nav = (navigator.language || '').toLowerCase();
    if (nav.indexOf('ko') === 0) return 'ko';
    if (nav.indexOf('en') === 0) return 'en';
    return LANGS.indexOf(defaultLang) !== -1 ? defaultLang : 'ko';
  }

  function load(l) {
    return fetch('i18n/' + l + '.json', { cache: 'no-cache' })
      .then(function (r) { return r.json(); });
  }

  function t(key, params) {
    var s = dict[key];
    if (s === undefined) return key;
    if (params) {
      s = s.replace(/\{(\w+)\}/g, function (_, k) {
        return params[k] !== undefined ? params[k] : '{' + k + '}';
      });
    }
    return s;
  }

  /** Apply translations to any element with [data-i18n] / [data-i18n-ph]. */
  function apply(root) {
    (root || document).querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    (root || document).querySelectorAll('[data-i18n-ph]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph')));
    });
    (root || document).querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    document.documentElement.lang = lang;
  }

  function locale() { return lang === 'ko' ? 'ko-KR' : 'en-US'; }

  function fmtNum(n) {
    try { return new Intl.NumberFormat(locale()).format(n); } catch (e) { return String(n); }
  }

  function fmtDate(dateStr, opts) {
    try {
      var d = dateStr instanceof Date ? dateStr : new Date(dateStr + 'T12:00:00+09:00');
      return new Intl.DateTimeFormat(locale(), opts || { month: 'long', day: 'numeric' }).format(d);
    } catch (e) { return String(dateStr); }
  }

  function set(newLang, persist) {
    if (LANGS.indexOf(newLang) === -1 || newLang === lang) return Promise.resolve();
    return load(newLang).then(function (d) {
      dict = d; lang = newLang;
      if (persist !== false) localStorage.setItem(LS_KEY, newLang);
      apply();
      listeners.forEach(function (fn) { fn(lang); });
    });
  }

  /** Whether the user has explicitly saved a language, and whether the
   *  browser language matched a supported one (FR-703 fallback order). */
  function hasSavedLang() { return !!localStorage.getItem(LS_KEY); }
  function navMatched() {
    var nav = (navigator.language || '').toLowerCase();
    return nav.indexOf('ko') === 0 || nav.indexOf('en') === 0;
  }

  function init(defaultLang) {
    lang = detect(defaultLang);
    return load(lang).then(function (d) { dict = d; apply(); return lang; });
  }

  function onChange(fn) { listeners.push(fn); }
  function current() { return lang; }

  return { init: init, set: set, t: t, apply: apply, fmtNum: fmtNum, fmtDate: fmtDate, onChange: onChange, current: current, hasSavedLang: hasSavedLang, navMatched: navMatched };
})();
