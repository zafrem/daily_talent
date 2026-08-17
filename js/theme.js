/**
 * theme.js — Color theme + light/dark/system mode (§5.8). Values persist in
 * localStorage only; never sent to the server (FR-808).
 */
window.DT = window.DT || {};

DT.theme = (function () {
  var LS_THEME = 'dt_theme';
  var LS_MODE = 'dt_mode';
  var THEMES = ['blue', 'mint', 'lavender', 'coral', 'forest', 'sunset'];
  var MODES = ['light', 'dark', 'system'];

  // Swatch + theme-color values (accent-strong), per mode.
  var COLORS = {
    blue:     { light: '#2f6df6', dark: '#1c50c9' },
    mint:     { light: '#0f9d78', dark: '#0b7a5d' },
    lavender: { light: '#7c5ce6', dark: '#5f3fce' },
    coral:    { light: '#e0533d', dark: '#c23a26' },
    forest:   { light: '#2f7d3a', dark: '#215e2b' },
    sunset:   { light: '#d1730a', dark: '#a95a06' }
  };

  var theme = 'blue';
  var mode = 'system';
  var listeners = [];

  function effectiveDark() {
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function updateMeta() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    var c = COLORS[theme] || COLORS.blue;
    meta.setAttribute('content', effectiveDark() ? c.dark : c.light);
  }

  function applyDom() {
    var el = document.documentElement;
    el.setAttribute('data-theme', theme);
    el.setAttribute('data-mode', mode);
    updateMeta();
    listeners.forEach(function (fn) { fn(theme, mode); });
  }

  function setTheme(t, persist) {
    if (THEMES.indexOf(t) === -1) return;
    theme = t; if (persist !== false) localStorage.setItem(LS_THEME, t); applyDom();
  }
  function setMode(m, persist) {
    if (MODES.indexOf(m) === -1) return;
    mode = m; if (persist !== false) localStorage.setItem(LS_MODE, m); applyDom();
  }
  /** True only when the user has never explicitly picked a theme. */
  function hasSavedTheme() { return !!localStorage.getItem(LS_THEME); }

  function init(defaultTheme) {
    theme = localStorage.getItem(LS_THEME) || (THEMES.indexOf(defaultTheme) !== -1 ? defaultTheme : 'blue');
    mode = localStorage.getItem(LS_MODE) || 'system';
    applyDom();
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if (mode === 'system') updateMeta();
      });
    }
  }

  function onChange(fn) { listeners.push(fn); }

  return {
    init: init, setTheme: setTheme, setMode: setMode, onChange: onChange,
    hasSavedTheme: hasSavedTheme,
    THEMES: THEMES, MODES: MODES, COLORS: COLORS,
    current: function () { return { theme: theme, mode: mode }; }
  };
})();
