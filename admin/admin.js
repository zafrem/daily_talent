/**
 * admin.js — Parent read-only stats page (§5.9). Independent bundle (AD-04).
 * ONLY ever calls report.* actions with scope "admin"; it can issue no writes
 * (the server also rejects writes for admin scope). Aggregates only (NFR-403).
 */
(function () {
  var cfg = window.DT_CONFIG || {};

  // ── mini i18n (loads shared ../i18n resources, FR-702/708) ───────────
  var dict = {}, lang = 'ko';
  function t(k, p) {
    var s = dict[k]; if (s === undefined) return k;
    return p ? s.replace(/\{(\w+)\}/g, function (_, x) { return p[x] != null ? p[x] : '{' + x + '}'; }) : s;
  }
  function loadLang(l) { return fetch('../i18n/' + l + '.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }); }
  function locale() { return lang === 'ko' ? 'ko-KR' : 'en-US'; }
  function fmtNum(n) { try { return new Intl.NumberFormat(locale()).format(n); } catch (e) { return String(n); } }
  function fmtDate(d, o) {
    try { var dt = d instanceof Date ? d : new Date(String(d).length <= 10 ? d + 'T12:00:00+09:00' : d);
      return new Intl.DateTimeFormat(locale(), o || { month: 'long', day: 'numeric' }).format(dt); } catch (e) { return String(d); }
  }
  function applyI18n(root) {
    (root || document).querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    document.documentElement.lang = lang;
  }

  // ── mini theme (FR-803/808) ──────────────────────────────────────────
  var THEMES = ['blue', 'mint', 'lavender', 'coral', 'forest', 'sunset'];
  var COLORS = { blue: '#1c50c9', mint: '#0b7a5d', lavender: '#5f3fce', coral: '#c23a26', forest: '#215e2b', sunset: '#a95a06' };
  var theme = localStorage.getItem('dt_theme') || 'blue';
  var mode = localStorage.getItem('dt_mode') || 'system';
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-mode', mode);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', COLORS[theme] || COLORS.blue);
  }

  // ── mini api (admin scope, report.* only) ────────────────────────────
  function call(action, payload) {
    if (!cfg.apiUrl || cfg.apiUrl.indexOf('PASTE_') === 0) return Promise.reject({ code: 'CONFIG' });
    return fetch(cfg.apiUrl, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: cfg.secret, scope: 'admin', action: action, requestId: 'a-' + Date.now() + Math.random(), payload: payload || {} })
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.ok) return res.data; throw { code: (res && res.error) || 'INTERNAL' };
    });
  }

  // ── state ────────────────────────────────────────────────────────────
  var state = { weekOffset: 0, monthOffset: 0, charts: {}, summary: null, weekly: null, monthly: null };
  var MOOD_EMO = { '아주좋음': '😄', '좋음': '🙂', '보통': '😐', '안좋음': '😞' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function chartColor() { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f6df6'; }
  function gridColor() { return getComputedStyle(document.documentElement).getPropertyValue('--border').trim() || '#ddd'; }
  function textColor() { return getComputedStyle(document.documentElement).getPropertyValue('--text-weak').trim() || '#666'; }

  // ── layout scaffold ──────────────────────────────────────────────────
  function scaffold() {
    document.getElementById('content').innerHTML =
      '<div class="cards" id="sec-cards"></div>' +
      '<div class="card" id="sec-week"></div>' +
      '<div class="two"><div class="card" id="sec-weekday"></div><div class="card" id="sec-category"></div></div>' +
      '<div class="card" id="sec-month"></div>' +
      '<div class="card" id="sec-reading"></div>' +
      '<div class="card" id="sec-pending"></div>';
  }

  // ── summary cards + pending ──────────────────────────────────────────
  function renderSummary(s) {
    state.summary = s;
    document.getElementById('subtitle').textContent = s.childName ? t('admin.subtitle', { name: s.childName }) : '';
    document.getElementById('sec-cards').innerHTML = [
      ['admin.summary.monthTalent', fmtNum(s.monthEarned)],
      ['admin.summary.balance', fmtNum(s.balance)],
      ['admin.summary.weekly', s.weeklyCompletionRate == null ? '–' : s.weeklyCompletionRate + '%'],
      ['admin.summary.streak', fmtNum(s.streak) + ' ' + t('admin.unit.day')]
    ].map(function (c) { return '<div class="stat"><div class="v">' + c[1] + '</div><div class="l">' + t(c[0]) + '</div></div>'; }).join('');

    var exAlert = s.pendingExceptions > 0 ? ' alert' : '';
    var puAlert = s.pendingPurchases > 0 ? ' alert' : '';
    document.getElementById('sec-pending').innerHTML =
      '<h3>' + t('admin.pending.title') + '</h3>' +
      '<div class="pending-row"><span>' + t('admin.pending.exceptions') + '</span><span class="n' + exAlert + '">' + t('admin.pending.count', { n: s.pendingExceptions }) + '</span></div>' +
      '<div class="pending-row"><span>' + t('admin.pending.purchases') + '</span><span class="n' + puAlert + '">' + t('admin.pending.count', { n: s.pendingPurchases }) + '</span></div>' +
      (s.spreadsheetUrl ? '<a class="sheet-link" href="' + esc(s.spreadsheetUrl) + '" target="_blank" rel="noopener">📄 ' + t('admin.openSheet') + '</a>' : '');

    updateStamp(s);
  }

  function updateStamp(data) {
    var el = document.getElementById('updated');
    var time = data && data.generatedAt ? fmtDate(data.generatedAt, { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' }) : '';
    el.textContent = t('admin.updatedAt', { time: time }) + (data && data.cached ? ' ' + t('admin.cached') : '');
  }

  // ── weekly grid + mood strip (FR-905) ────────────────────────────────
  function renderWeekly(w) {
    state.weekly = w;
    var el = document.getElementById('sec-week');
    var periods = [['admin.period.thisWeek', 0], ['admin.period.lastWeek', -1]];
    var head = '<h3>' + t('admin.week.title') + '</h3><div class="period">' +
      periods.map(function (p) { return '<button data-woff="' + p[1] + '" aria-pressed="' + (state.weekOffset === p[1]) + '">' + t(p[0]) + '</button>'; }).join('') + '</div>';

    // union of task titles across the week (ordered)
    var titles = [], seen = {};
    w.days.forEach(function (d) { d.tasks.forEach(function (tk) { var key = tk.title; if (!seen[key]) { seen[key] = true; titles.push(tk); } }); });

    var thead = '<tr><th class="task-name"></th>' + w.days.map(function (d) { return '<th>' + t('weekday.' + d.dow) + '</th>'; }).join('') + '</tr>';
    var rows = titles.map(function (tk) {
      var tds = w.days.map(function (d) {
        var found = null;
        d.tasks.forEach(function (x) { if (x.title === tk.title) found = x; });
        var cls = 'wait';
        if (found) {
          if (found.status === '완료') cls = 'done';
          else if (found.status === '예외') cls = 'exc';
          else if (found.status === '마감초과') cls = 'miss';
          else cls = d.future ? 'wait' : 'miss';
        }
        return '<td>' + (found ? '<span class="dot ' + cls + '"></span>' : '') + '</td>';
      }).join('');
      var label = (lang === 'en' && tk.title_en) ? tk.title_en : tk.title;
      return '<tr><td class="task-name">' + esc(label) + '</td>' + tds + '</tr>';
    }).join('');
    var moodRow = '<tr class="mood-strip"><td class="task-name muted">' + t('admin.week.mood') + '</td>' +
      w.days.map(function (d) { return '<td>' + (d.mood ? (MOOD_EMO[d.mood] || '') : '') + '</td>'; }).join('') + '</tr>';

    el.innerHTML = head + '<div class="week-grid"><table>' + thead + rows + moodRow + '</table></div>';
    el.querySelectorAll('[data-woff]').forEach(function (b) {
      b.addEventListener('click', function () { state.weekOffset = Number(b.getAttribute('data-woff')); reloadWeekly(true); });
    });
  }

  // ── weekday pattern chart (FR-906) ───────────────────────────────────
  function renderWeekday(w) {
    var el = document.getElementById('sec-weekday');
    var wp = w.weekdayPattern;
    if (wp.insufficient) {
      el.innerHTML = '<h3>' + t('admin.weekday.title') + '</h3><div class="insufficient">' + t('records.insufficient') + '</div>';
      return;
    }
    el.innerHTML = '<h3>' + t('admin.weekday.title') + '</h3><div class="chart-box"><canvas id="c-weekday"></canvas></div>';
    makeBar('c-weekday', wp.pattern.map(function (p) { return t('weekday.' + p.dow); }), wp.pattern.map(function (p) { return p.rate == null ? 0 : p.rate; }));
  }

  // ── category chart (FR-907) ──────────────────────────────────────────
  function renderCategory(m) {
    var el = document.getElementById('sec-category');
    if (!m.categories.length) { el.innerHTML = '<h3>' + t('admin.category.title') + '</h3><div class="insufficient">' + t('admin.noData') + '</div>'; return; }
    el.innerHTML = '<h3>' + t('admin.category.title') + '</h3><div class="chart-box"><canvas id="c-category"></canvas></div>';
    makeBar('c-category', m.categories.map(function (c) { return c.category; }), m.categories.map(function (c) { return c.rate == null ? 0 : c.rate; }));
  }

  // ── monthly heatmap (FR-907) ─────────────────────────────────────────
  function renderMonth(m) {
    state.monthly = m;
    var el = document.getElementById('sec-month');
    var periods = [['admin.period.thisMonth', 0], ['admin.period.lastMonth', -1]];
    var head = '<h3>' + t('admin.month.title') + '</h3><div class="period">' +
      periods.map(function (p) { return '<button data-moff="' + p[1] + '" aria-pressed="' + (state.monthOffset === p[1]) + '">' + t(p[0]) + '</button>'; }).join('') + '</div>';

    var dowHead = [1, 2, 3, 4, 5, 6, 7].map(function (d) { return '<div class="h">' + t('weekday.' + d) + '</div>'; }).join('');
    var firstDow = (new Date(m.first + 'T12:00:00+09:00').getDay() + 6) % 7;
    var cells = '';
    for (var i = 0; i < firstDow; i++) cells += '<div></div>';
    m.heatmap.forEach(function (d) {
      var day = Number(d.date.slice(-2));
      var bg = 'var(--surface-2)';
      if (!d.future && d.rate != null) bg = 'color-mix(in srgb, var(--accent) ' + Math.max(15, Math.round(d.rate)) + '%, var(--surface-2))';
      cells += '<div class="cell" style="background:' + bg + '" title="' + d.date + ': ' + (d.rate == null ? '–' : d.rate + '%') + '">' + day + '</div>';
    });
    el.innerHTML = head + '<div class="heat">' + dowHead + cells + '</div>';
    el.querySelectorAll('[data-moff]').forEach(function (b) {
      b.addEventListener('click', function () { state.monthOffset = Number(b.getAttribute('data-moff')); reloadMonthly(true); });
    });
  }

  // ── reading summary (FR-908) ─────────────────────────────────────────
  function renderReading(m) {
    var r = m.reading;
    var el = document.getElementById('sec-reading');
    var metrics = '<div class="reading-metrics">' +
      '<div class="m"><div class="v">' + fmtNum(r.count) + '</div><div class="l">' + t('admin.reading.books') + '</div></div>' +
      '<div class="m"><div class="v">' + fmtNum(r.chars) + '</div><div class="l">' + t('admin.reading.chars') + '</div></div>' +
      '<div class="m"><div class="v">' + fmtNum(r.granted) + '</div><div class="l">' + t('admin.reading.talent') + '</div></div></div>';
    var recent = r.recent.length ? '<div>' + r.recent.map(function (x) {
      return '<div class="reflection"><div>' + esc(x.feedback || '—') + '</div>' +
        '<div class="meta">' + esc(fmtDate(x.date)) + ' · ' + esc(x.title) + (x.author ? ' · ' + esc(x.author) : '') + '</div></div>';
    }).join('') + '</div>' : '<div class="muted">' + t('admin.noData') + '</div>';
    el.innerHTML = '<h3>' + t('admin.reading.title') + '</h3>' + metrics +
      '<div class="muted" style="font-size:13px;margin:8px 0 4px">' + t('admin.reading.recent') + '</div>' + recent;
  }

  // ── Chart.js helper ──────────────────────────────────────────────────
  function makeBar(id, labels, data) {
    if (typeof Chart === 'undefined') return;
    var ctx = document.getElementById(id);
    if (state.charts[id]) state.charts[id].destroy();
    state.charts[id] = new Chart(ctx, {
      type: 'bar',
      data: { labels: labels, datasets: [{ data: data, backgroundColor: chartColor(), borderRadius: 6, maxBarThickness: 44 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return c.parsed.y + '%'; } } } },
        scales: {
          y: { beginAtZero: true, max: 100, ticks: { color: textColor(), callback: function (v) { return v + '%'; } }, grid: { color: gridColor() } },
          x: { ticks: { color: textColor() }, grid: { display: false } }
        }
      }
    });
  }

  // ── loaders ──────────────────────────────────────────────────────────
  function reloadWeekly(force) {
    call('report.weekly', { weekOffset: state.weekOffset, force: !!force }).then(function (w) { renderWeekly(w); renderWeekday(w); updateStamp(w); }).catch(showError);
  }
  function reloadMonthly(force) {
    call('report.monthly', { monthOffset: state.monthOffset, force: !!force }).then(function (m) { renderMonth(m); renderCategory(m); renderReading(m); }).catch(showError);
  }
  function reloadAll(force) {
    document.getElementById('content').querySelectorAll('.card, .cards').forEach(function () {});
    Promise.all([
      call('report.summary', { force: !!force }),
      call('report.weekly', { weekOffset: state.weekOffset, force: !!force }),
      call('report.monthly', { monthOffset: state.monthOffset, force: !!force })
    ]).then(function (res) {
      renderSummary(res[0]);
      renderWeekly(res[1]); renderWeekday(res[1]);
      renderMonth(res[2]); renderCategory(res[2]); renderReading(res[2]);
    }).catch(showError);
  }

  function showError(e) {
    var code = e && e.code;
    var msg = code === 'CONFIG' ? t('error.config') : t('admin.error');
    document.getElementById('content').innerHTML = '<div class="card insufficient">' + esc(msg) + '</div>';
  }

  function redrawCharts() {
    // Re-render charts so they pick up new theme colors.
    if (state.weekly) renderWeekday(state.weekly);
    if (state.monthly) { renderCategory(state.monthly); }
  }

  // ── header controls ──────────────────────────────────────────────────
  function buildControls() {
    var segLang = document.getElementById('seg-lang');
    segLang.innerHTML = ['ko', 'en'].map(function (l) { return '<button data-lang="' + l + '" aria-pressed="' + (lang === l) + '">' + (l === 'ko' ? '한국어' : 'EN') + '</button>'; }).join('');
    segLang.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        var l = b.getAttribute('data-lang'); if (l === lang) return;
        loadLang(l).then(function (d) { dict = d; lang = l; localStorage.setItem('dt_lang', l); applyI18n(); buildControls(); scaffold(); reloadAll(false); });
      });
    });
    var segMode = document.getElementById('seg-mode');
    var MODES = [['mode.light', 'light'], ['mode.dark', 'dark'], ['mode.system', 'system']];
    segMode.innerHTML = MODES.map(function (m) { return '<button data-mode="' + m[1] + '" aria-pressed="' + (mode === m[1]) + '">' + t(m[0]) + '</button>'; }).join('');
    segMode.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { mode = b.getAttribute('data-mode'); localStorage.setItem('dt_mode', mode); applyTheme(); buildControls(); redrawCharts(); });
    });
  }

  // ── init ─────────────────────────────────────────────────────────────
  function detectLang() {
    var saved = localStorage.getItem('dt_lang');
    if (saved) return saved;
    return (navigator.language || '').toLowerCase().indexOf('en') === 0 ? 'en' : 'ko';
  }

  function init() {
    applyTheme();
    lang = detectLang();
    loadLang(lang).then(function (d) {
      dict = d; applyI18n(); buildControls(); scaffold();
      document.getElementById('btn-refresh').addEventListener('click', function () { reloadAll(true); });
      reloadAll(false);
    });
    if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (mode === 'system') { applyTheme(); redrawCharts(); } });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
