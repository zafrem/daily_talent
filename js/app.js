/**
 * app.js — Child PWA controller (§6). Vanilla JS, no build step.
 * Owns tab navigation, rendering of all five views, the settings sheet, and
 * all interactions (§6.5: no optimistic updates, spinner-then-confirm).
 */
(function () {
  var t = DT.i18n.t;
  var api = DT.api.call;

  var TABS = [
    { id: 'today',   ico: '📋', key: 'tab.today' },
    { id: 'reading', ico: '📖', key: 'tab.reading' },
    { id: 'doodle',  ico: '🎨', key: 'tab.doodle' },
    { id: 'shop',    ico: '🛍️', key: 'tab.shop' },
    { id: 'records', ico: '📊', key: 'tab.records' }
  ];
  var MOODS = [
    { key: '아주좋음', emo: '😄', i18n: 'mood.veryhappy' },
    { key: '좋음',     emo: '🙂', i18n: 'mood.happy' },
    { key: '보통',     emo: '😐', i18n: 'mood.ok' },
    { key: '안좋음',   emo: '😞', i18n: 'mood.sad' }
  ];
  var DOODLE_COLORS = ['#1a1f2e', '#e0533d', '#d1730a', '#f2c200', '#2f7d3a', '#2f6df6', '#7c5ce6', '#ffffff'];

  var state = {
    boot: null,
    active: 'today',
    busyTaskId: null,
    prevBalance: 0,
    loaded: {},           // tab → true once fetched
    cache: {},            // tab data caches
    wb: null,             // whiteboard controller
    wbColor: DOODLE_COLORS[0]
  };

  // ── helpers ────────────────────────────────────────────────────────
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /** Localized sheet content: use *_en when English and present (FR-706). */
  function L(ko, en) {
    return (DT.i18n.current() === 'en' && en) ? en : ko;
  }
  function errMsg(e) {
    var code = e && e.code;
    if (code === 'CONFIG') return t('error.config');
    if (code === 'NETWORK') return t('error.network');
    var k = 'error.' + code;
    var m = t(k);
    return m === k ? t('error.generic') : m;
  }
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._tm);
    el._tm = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }
  function animateNumber(el, from, to) {
    if (from === to) { el.textContent = DT.i18n.fmtNum(to); return; }
    var start = performance.now(), dur = 600;
    function step(now) {
      var p = Math.min(1, (now - start) / dur);
      var v = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      el.textContent = DT.i18n.fmtNum(v);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // ── navigation ─────────────────────────────────────────────────────
  function buildTabs() {
    ['#tabbar', '#tabs-top'].forEach(function (sel) {
      var nav = $(sel);
      nav.innerHTML = TABS.map(function (tab) {
        return '<button role="tab" data-tab="' + tab.id + '" aria-selected="' + (tab.id === state.active) + '">' +
          '<span class="ico">' + tab.ico + '</span>' +
          '<span data-i18n="' + tab.key + '">' + t(tab.key) + '</span></button>';
      }).join('');
      nav.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
      });
    });
  }

  function switchTab(id) {
    // Warn on leaving the doodle with unsaved work (FR-512).
    if (state.active === 'doodle' && id !== 'doodle' && state.wb && state.wb.isDirty()) {
      if (!confirm(t('doodle.leaveConfirm'))) return;
    }
    state.active = id;
    document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
    $('#view-' + id).classList.add('active');
    document.querySelectorAll('[data-tab]').forEach(function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-tab') === id);
    });
    window.scrollTo(0, 0);
    onTabShown(id);
  }

  function onTabShown(id) {
    if (id === 'doodle') return initDoodle();
    // Reading/Shop need bootstrap data (settings, balance). If the user opens
    // them before boot resolves, show a skeleton; boot() re-invokes this.
    if ((id === 'reading' || id === 'shop') && !state.boot) {
      $('#view-' + id).innerHTML =
        '<div class="card"><div class="skeleton sk-line"></div>' +
        '<div class="skeleton sk-line" style="width:70%"></div></div>';
      return;
    }
    if (id === 'reading' && !state.loaded.reading) return loadReading();
    if (id === 'shop' && !state.loaded.shop) return loadShop();
    if (id === 'records' && !state.loaded.records) return loadRecords();
  }

  // ── bootstrap / Today ──────────────────────────────────────────────
  function boot() {
    renderTodaySkeleton();
    api('bootstrap', {}).then(function (data) {
      state.boot = data;
      state.prevBalance = data.balance;
      applyServerDefaults(data.settings);
      renderToday();
      // A tab may have been opened while bootstrap was still in flight; now
      // that boot data exists, (re)load whatever tab is active.
      if (state.active !== 'today') onTabShown(state.active);
    }).catch(function (e) {
      $('#view-today').innerHTML = '<div class="card empty"><div class="em">😵</div>' +
        '<p>' + esc(errMsg(e)) + '</p>' +
        '<button class="btn" id="retry-boot" data-i18n="common.retry">' + t('common.retry') + '</button></div>';
      var r = $('#retry-boot'); if (r) r.addEventListener('click', boot);
    });
  }

  function renderTodaySkeleton() {
    $('#view-today').innerHTML =
      '<div class="card"><div class="skeleton sk-line" style="width:60%"></div>' +
      '<div class="skeleton sk-line" style="width:40%"></div></div>' +
      '<div class="skeleton sk-card"></div><div class="skeleton sk-card"></div>';
  }

  function renderToday() {
    var b = state.boot, s = b.settings;
    var tasks = b.tasks || [];
    var allDone = tasks.length > 0 && tasks.every(function (x) {
      return x.status === '완료' || x.status === '예외';
    }) && tasks.some(function (x) { return x.status === '완료'; });
    var todayEarned = tasks.filter(function (x) { return x.status === '완료'; })
      .reduce(function (a, x) { return a + x.talent; }, 0);

    var hello = s.childName ? t('today.hello', { name: esc(s.childName) }) : t('today.hello.noname');
    var dateLabel = DT.i18n.fmtDate(b.today, { weekday: 'long', month: 'long', day: 'numeric' });

    var streakHtml = b.streak > 0
      ? '<div class="streak-badge">🔥 ' + t('today.streak', { n: b.streak }) + '</div>' : '';

    var header =
      '<div class="card hero">' +
        '<div class="greet"><div class="date">' + esc(dateLabel) + '</div>' +
          '<div class="hello">' + hello + '</div>' + streakHtml + '</div>' +
        '<div class="balance"><div class="num" id="bal-num">' + DT.i18n.fmtNum(b.balance) + '</div>' +
          '<div class="label" data-i18n="today.balance">' + t('today.balance') + '</div></div>' +
      '</div>';

    var mood =
      '<div class="card"><div class="field"><span data-i18n="today.mood.title">' + t('today.mood.title') + '</span></div>' +
      '<div class="mood-row">' + MOODS.map(function (m) {
        var on = b.mood && b.mood.mood === m.key;
        return '<button data-mood="' + m.key + '" aria-pressed="' + (!!on) + '">' +
          '<span class="emo">' + m.emo + '</span><span>' + t(m.i18n) + '</span></button>';
      }).join('') + '</div></div>';

    var taskArea;
    if (tasks.length === 0) {
      taskArea = '<div class="card empty"><div class="em">🌈</div><p data-i18n="today.empty">' + t('today.empty') + '</p></div>';
    } else if (allDone) {
      taskArea = '<div class="card celebrate"><div class="big">🎉</div>' +
        '<div class="msg">' + t('today.alldone.title') + '</div>' +
        '<div class="sum">' + t('today.alldone.sum', { n: DT.i18n.fmtNum(todayEarned) }) + '</div></div>';
    } else {
      taskArea = '<div class="card"><div class="field"><span data-i18n="today.tasks.title">' + t('today.tasks.title') + '</span></div>' +
        tasks.map(taskHtml).join('') + '</div>';
    }

    var readingCta =
      '<button class="cta" id="cta-reading"><div class="t" data-i18n="today.reading.title">' + t('today.reading.title') + '</div>' +
      '<div class="d">' + t('today.reading.desc') + '</div></button>';

    var recent =
      '<div class="card"><div class="field"><span data-i18n="today.recent.title">' + t('today.recent.title') + '</span></div>' +
      '<div class="recent3">' + (b.last3 || []).slice().map(function (d) {
        return '<div class="d"><div class="dow">' + t('weekday.' + d.dow) + '</div>' +
          '<div class="frac">' + d.done + '/' + d.total + '</div>' +
          '<div class="earn">+' + DT.i18n.fmtNum(d.earned) + '</div></div>';
      }).join('') + '</div></div>';

    $('#view-today').innerHTML =
      '<div class="col-main">' + header + mood + taskArea + '</div>' +
      '<div class="col-side">' + readingCta + recent + '</div>';

    // Wire interactions
    $('#view-today').querySelectorAll('[data-mood]').forEach(function (btn) {
      btn.addEventListener('click', function () { setMood(btn.getAttribute('data-mood')); });
    });
    $('#view-today').querySelectorAll('[data-task]').forEach(function (el) {
      el.addEventListener('click', function () { toggleTask(el.getAttribute('data-task')); });
    });
    var cta = $('#cta-reading');
    if (cta) cta.addEventListener('click', function () { switchTab('reading'); });

    if (state.prevBalance !== b.balance) {
      animateNumber($('#bal-num'), state.prevBalance, b.balance);
      state.prevBalance = b.balance;
    }
  }

  function taskHtml(x) {
    var busy = state.busyTaskId === x.instanceId;
    var cls = 'task' + (x.status === '완료' ? ' done' : '') +
      (x.status === '마감초과' ? ' overdue' : '') +
      (x.status === '예외' ? ' exception' : '') + (busy ? ' busy' : '');
    var meta = [];
    meta.push('<span class="chip">' + esc(x.category) + '</span>');
    if (x.deadline) meta.push('<span>' + t('task.deadline', { time: esc(x.deadline) }) + '</span>');
    if (x.status === '마감초과') meta.push('<span style="color:var(--danger)">' + t('task.overdue') + '</span>');
    if (x.status === '예외') meta.push('<span>' + t('task.exception') + '</span>');
    var check = busy ? '<span class="spinner"></span>' : (x.status === '완료' ? '✓' : '');
    var interactive = (x.status === '대기' || x.status === '완료') && !busy;
    return '<div class="' + cls + '"' + (interactive ? ' data-task="' + esc(x.instanceId) + '" role="button" tabindex="0"' : '') + '>' +
      '<div class="check">' + check + '</div>' +
      '<div class="body"><div class="title">' + esc(L(x.title, x.title_en)) + '</div>' +
      '<div class="meta">' + meta.join('') + '</div></div>' +
      '<div class="talent">+' + DT.i18n.fmtNum(x.talent) + '</div></div>';
  }

  function toggleTask(instanceId) {
    var task = state.boot.tasks.filter(function (x) { return x.instanceId === instanceId; })[0];
    if (!task) return;
    var complete = task.status !== '완료';
    state.busyTaskId = instanceId;
    renderToday();

    var action = complete ? 'task.complete' : 'task.uncomplete';
    var payload = { instanceId: instanceId };
    if (complete) payload.deviceTime = new Date().toISOString();

    api(action, payload).then(function (data) {
      state.busyTaskId = null;
      task.status = data.status;
      state.boot.balance = data.balance;
      renderToday();
      if (complete && data.status === '완료' && data.granted > 0) toast('+' + data.granted + ' ' + t('common.talent'));
      else if (data.status === '마감초과') toast(t('error.PAST_DEADLINE'));
    }).catch(function (e) {
      state.busyTaskId = null;
      renderToday();
      toast(errMsg(e));
    });
  }

  function setMood(mood) {
    var prev = state.boot.mood;
    state.boot.mood = { mood: mood, note: '' };
    renderToday();
    api('mood.set', { mood: mood }).catch(function (e) {
      state.boot.mood = prev; renderToday(); toast(errMsg(e));
    });
  }

  // ── Reading ────────────────────────────────────────────────────────
  function renderReadingForm() {
    var s = state.boot ? state.boot.settings : { readingBase: 1, readingPer100: 10 };
    return '<div class="card pad-lg"><h2 data-i18n="reading.title">' + t('reading.title') + '</h2>' +
      '<label class="field"><span data-i18n="reading.book">' + t('reading.book') + '</span>' +
        '<input type="text" id="r-title"></label>' +
      '<label class="field"><span data-i18n="reading.author">' + t('reading.author') + '</span>' +
        '<input type="text" id="r-author"></label>' +
      '<label class="field"><span data-i18n="reading.pages">' + t('reading.pages') + '</span>' +
        '<input type="text" id="r-pages"></label>' +
      '<label class="field"><span data-i18n="reading.feedback">' + t('reading.feedback') + '</span>' +
        '<textarea id="r-feedback" data-i18n-ph="reading.feedback.ph" placeholder="' + t('reading.feedback.ph') + '"></textarea></label>' +
      '<div class="counter"><span id="r-count">' + t('reading.counter.chars', { n: 0 }) + '</span>' +
        '<span id="r-expect"><b>' + t('reading.counter.expect', { n: s.readingBase }) + '</b></span></div>' +
      '<div class="counter"><span id="r-remain">' + t('reading.counter.remaining', { n: 100 }) + '</span></div>' +
      '<button class="btn block" id="r-save" style="margin-top:12px" data-i18n="reading.save">' + t('reading.save') + '</button>' +
      '</div><div id="reading-list"></div>';
  }

  function loadReading() {
    $('#view-reading').innerHTML = renderReadingForm() +
      '<div class="card"><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div></div>';
    wireReadingForm();
    refreshReadingList();
  }

  function wireReadingForm() {
    var s = state.boot.settings;
    var fb = $('#r-feedback');
    function update() {
      var chars = (fb.value || '').replace(/\s/g, '').length;
      var expect = s.readingBase + Math.floor(chars / 100) * s.readingPer100;
      var remain = 100 - (chars % 100);
      $('#r-count').textContent = t('reading.counter.chars', { n: DT.i18n.fmtNum(chars) });
      $('#r-expect').innerHTML = '<b>' + t('reading.counter.expect', { n: DT.i18n.fmtNum(expect) }) + '</b>';
      $('#r-remain').textContent = t('reading.counter.remaining', { n: remain });
    }
    fb.addEventListener('input', update);
    $('#r-save').addEventListener('click', saveReading);
  }

  function saveReading() {
    var title = $('#r-title').value.trim();
    if (!title) { toast(t('reading.needTitle')); return; }
    var btn = $('#r-save'); btn.disabled = true;
    var payload = {
      title: title, author: $('#r-author').value.trim(),
      pages: $('#r-pages').value.trim(), feedback: $('#r-feedback').value
    };
    api('reading.create', payload).then(function (data) {
      state.boot.balance = data.balance;
      state.prevBalance = data.balance;
      toast(t('reading.saved', { n: data.granted }));
      if (data.granted === 0 && data.dailyCap > 0) toast(t('reading.counter.capped'));
      $('#r-title').value = ''; $('#r-author').value = ''; $('#r-pages').value = ''; $('#r-feedback').value = '';
      $('#r-count').textContent = t('reading.counter.chars', { n: 0 });
      btn.disabled = false;
      refreshReadingList();
      renderToday();
    }).catch(function (e) { btn.disabled = false; toast(errMsg(e)); });
  }

  function refreshReadingList() {
    api('reading.list', { limit: 20 }).then(function (data) {
      var el = $('#reading-list');
      if (!data.items.length) {
        el.innerHTML = '<div class="card empty"><div class="em">📚</div><p>' + t('reading.empty') + '</p></div>';
        return;
      }
      el.innerHTML = '<div class="card"><div class="field"><span data-i18n="reading.list.title">' + t('reading.list.title') + '</span></div>' +
        data.items.map(function (r) {
          return '<div class="list-item"><div class="top"><span class="title">' + esc(r.title) + '</span>' +
            '<span class="talent">+' + DT.i18n.fmtNum(r.granted) + '</span></div>' +
            '<div class="meta" style="color:var(--text-weak);font-size:13px">' +
            esc(DT.i18n.fmtDate(r.date)) + (r.author ? ' · ' + esc(r.author) : '') +
            (r.charCount ? ' · ' + t('reading.counter.chars', { n: r.charCount }) : '') + '</div>' +
            (r.feedback ? '<div style="margin-top:6px">' + esc(r.feedback) + '</div>' : '') + '</div>';
        }).join('') + '</div>';
      state.loaded.reading = true;
    }).catch(function (e) { toast(errMsg(e)); });
  }

  // ── Shop ───────────────────────────────────────────────────────────
  function loadShop() {
    $('#view-shop').innerHTML = '<h2 data-i18n="shop.title">' + t('shop.title') + '</h2>' +
      '<div class="skeleton sk-card"></div>';
    api('shop.list', {}).then(function (data) {
      state.boot.balance = data.balance;
      renderShop(data);
      state.loaded.shop = true;
    }).catch(function (e) { toast(errMsg(e)); });
  }

  function renderShop(data) {
    var head = '<div class="card hero"><div class="greet"><div class="hello" data-i18n="shop.title">' + t('shop.title') + '</div></div>' +
      '<div class="balance"><div class="num">' + DT.i18n.fmtNum(data.balance) + '</div>' +
      '<div class="label" data-i18n="today.balance">' + t('today.balance') + '</div></div></div>';
    if (!data.items.length) {
      $('#view-shop').innerHTML = head + '<div class="card empty"><div class="em">🛒</div><p>' + t('shop.empty') + '</p></div>';
      return;
    }
    var grid = '<div class="shop-grid">' + data.items.map(function (it) {
      var status = it.soldOut ? '<div class="soldout">' + t('shop.soldout') + '</div>'
        : (it.affordable ? '' : '<div class="short">' + t('shop.short', { n: it.shortfall }) + '</div>');
      var disabled = it.soldOut || !it.affordable;
      return '<div class="shop-item' + (disabled ? ' locked' : '') + '">' +
        '<div class="name">' + esc(L(it.name, it.name_en)) + '</div>' +
        '<div class="price">' + DT.i18n.fmtNum(it.price) + ' <small>' + t('common.talent') + '</small></div>' +
        status +
        '<button class="btn' + (disabled ? ' secondary' : '') + '" ' + (disabled ? 'disabled' : '') +
        ' data-buy="' + esc(it.id) + '" data-name="' + esc(L(it.name, it.name_en)) + '" data-price="' + it.price + '">' +
        t('shop.buy') + '</button></div>';
    }).join('') + '</div>';
    $('#view-shop').innerHTML = head + grid;
    $('#view-shop').querySelectorAll('[data-buy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        buy(btn.getAttribute('data-buy'), btn.getAttribute('data-name'), Number(btn.getAttribute('data-price')));
      });
    });
  }

  function buy(id, name, price) {
    if (!confirm(t('shop.confirm', { name: name, price: price }))) return;
    api('shop.purchase', { productId: id }).then(function (data) {
      state.boot.balance = data.balance;
      state.prevBalance = data.balance;
      toast(t('shop.bought'));
      loadShop();
    }).catch(function (e) { toast(errMsg(e)); });
  }

  // ── Doodle ─────────────────────────────────────────────────────────
  function initDoodle() {
    if (state.wb) { state.wb.resize(); return; }
    var cap = state.boot ? state.boot.settings.doodleDailyCap : 10;
    $('#view-doodle').innerHTML =
      '<div class="card" style="padding:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
          '<div class="tools" id="doodle-tools"></div>' +
          '<span id="doodle-count" style="font-size:13px;color:var(--text-weak)"></span>' +
        '</div>' +
        '<canvas id="wb" style="width:100%;aspect-ratio:4/3;border:1px solid var(--border);border-radius:12px;touch-action:none;background:#fff"></canvas>' +
        '<input type="text" id="doodle-title" style="margin-top:10px" data-i18n-ph="doodle.title.ph" placeholder="' + t('doodle.title.ph') + '">' +
        '<div class="btn-row" style="margin-top:10px">' +
          '<button class="btn secondary" id="d-undo">↩ ' + t('doodle.undo') + '</button>' +
          '<button class="btn danger" id="d-clear">🗑 ' + t('doodle.clear') + '</button>' +
          '<button class="btn" id="d-save" style="flex:1">💾 ' + t('doodle.save') + '</button>' +
        '</div>' +
      '</div>';

    var canvas = $('#wb');
    state.wb = DT.whiteboard(canvas);
    requestAnimationFrame(function () { state.wb.resize(); });
    buildDoodleTools();
    updateDoodleCount(null, cap);

    $('#d-undo').addEventListener('click', function () { state.wb.undo(); });
    $('#d-clear').addEventListener('click', function () {
      if (confirm(t('doodle.clear.confirm'))) state.wb.clear();
    });
    $('#d-save').addEventListener('click', saveDoodle);
  }

  function buildDoodleTools() {
    var tools = $('#doodle-tools');
    var html = '<button class="icon-btn" id="tool-pen" aria-pressed="true" title="' + t('doodle.pen') + '">✏️</button>' +
      '<button class="icon-btn" id="tool-eraser" aria-pressed="false" title="' + t('doodle.eraser') + '">🧽</button>';
    // color chips
    html += DOODLE_COLORS.map(function (c, i) {
      return '<button class="swatch" data-color="' + c + '" style="width:28px;height:28px;background:' + c +
        ';border:2px solid var(--border);border-radius:8px" aria-pressed="' + (i === 0) + '"></button>';
    }).join('');
    // widths
    [3, 6, 12].forEach(function (w) {
      html += '<button class="icon-btn" data-width="' + w + '" aria-pressed="' + (w === 6) + '">' +
        '<span style="display:block;width:' + w + 'px;height:' + w + 'px;border-radius:50%;background:currentColor"></span></button>';
    });
    tools.innerHTML = html;
    tools.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center';

    function press(sel, el) { tools.querySelectorAll(sel).forEach(function (b) { b.setAttribute('aria-pressed', b === el); }); }

    $('#tool-pen').addEventListener('click', function () {
      state.wb.setTool('pen'); state.wb.setColor(state.wbColor);
      $('#tool-pen').setAttribute('aria-pressed', 'true'); $('#tool-eraser').setAttribute('aria-pressed', 'false');
    });
    $('#tool-eraser').addEventListener('click', function () {
      state.wb.setTool('eraser');
      $('#tool-pen').setAttribute('aria-pressed', 'false'); $('#tool-eraser').setAttribute('aria-pressed', 'true');
    });
    tools.querySelectorAll('[data-color]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.wbColor = b.getAttribute('data-color');
        state.wb.setColor(state.wbColor);
        press('[data-color]', b);
        $('#tool-pen').setAttribute('aria-pressed', 'true'); $('#tool-eraser').setAttribute('aria-pressed', 'false');
      });
    });
    tools.querySelectorAll('[data-width]').forEach(function (b) {
      b.addEventListener('click', function () { state.wb.setWidth(Number(b.getAttribute('data-width'))); press('[data-width]', b); });
    });
  }

  function updateDoodleCount(used, cap) {
    var el = $('#doodle-count');
    if (!el) return;
    if (used == null) { api('doodle.list', { withImages: false, limit: 40 }).then(function (d) {
      var today = state.boot.today;
      var n = d.items.filter(function (x) { return x.date === today; }).length;
      el.textContent = t('doodle.count', { n: n, max: cap });
    }).catch(function () {}); return; }
    el.textContent = t('doodle.count', { n: used, max: cap });
  }

  function saveDoodle() {
    var out;
    try { out = state.wb.exportPng(); }
    catch (e) { toast(t('doodle.tooLarge')); return; }
    var btn = $('#d-save'); btn.disabled = true;
    api('doodle.save', { title: $('#doodle-title').value.trim(), imageBase64: out.base64 }).then(function (data) {
      toast(t('doodle.saved'));
      state.wb.reset();
      $('#doodle-title').value = '';
      updateDoodleCount(data.dailyTotal, data.dailyCap);
      state.loaded.records = false; // gallery is stale
      btn.disabled = false;
    }).catch(function (e) { btn.disabled = false; toast(errMsg(e)); });
  }

  // ── Records ────────────────────────────────────────────────────────
  function loadRecords() {
    $('#view-records').innerHTML = '<h2 data-i18n="records.title">' + t('records.title') + '</h2>' +
      '<div class="skeleton sk-card"></div><div class="skeleton sk-card"></div>';
    Promise.all([
      api('report.weekly', {}),
      api('report.monthly', {}),
      api('exception.list', { limit: 20 }),
      api('doodle.list', { limit: 12 })
    ]).then(function (res) {
      renderRecords(res[0], res[1], res[2], res[3]);
      state.loaded.records = true;
    }).catch(function (e) {
      $('#view-records').innerHTML = '<div class="card empty"><div class="em">😵</div><p>' + esc(errMsg(e)) +
        '</p><button class="btn" id="rec-retry">' + t('common.retry') + '</button></div>';
      $('#rec-retry').addEventListener('click', loadRecords);
    });
  }

  function renderRecords(weekly, monthly, exceptions, doodles) {
    var html = '<h2 data-i18n="records.title">' + t('records.title') + '</h2>';

    // Weekly metrics + grid
    html += '<div class="card"><div class="field"><span data-i18n="records.week.title">' + t('records.week.title') + '</span></div>' +
      '<div class="metric-row"><div class="metric"><div class="v">' +
        (weekly.completionRate == null ? '–' : weekly.completionRate + '%') + '</div><div class="l">' + t('records.completion') + '</div></div>' +
      '<div class="metric"><div class="v">' + DT.i18n.fmtNum(monthly.monthEarned) + '</div><div class="l">' + t('records.monthTalent') + '</div></div></div>' +
      '<div class="week-grid" style="margin-top:12px">' + weekly.days.map(function (d) {
        var r = d.future ? '·' : (d.rate == null ? '–' : d.rate + '%');
        return '<div class="cell"><div>' + t('weekday.' + d.dow) + '</div><div class="r">' + r + '</div></div>';
      }).join('') + '</div></div>';

    // Weekday pattern
    var wp = weekly.weekdayPattern;
    html += '<div class="card"><div class="field"><span data-i18n="records.weekday.title">' + t('records.weekday.title') + '</span></div>';
    if (wp.insufficient) {
      html += '<div class="empty" style="padding:16px">' + t('records.insufficient') + '</div>';
    } else {
      html += '<div class="bars">' + wp.pattern.map(function (p) {
        var v = p.rate == null ? 0 : p.rate;
        return '<div class="bar-row"><span class="lab">' + t('weekday.' + p.dow) + '</span>' +
          '<span class="track"><span class="fill" style="width:' + v + '%"></span></span>' +
          '<span class="val">' + (p.rate == null ? '–' : p.rate + '%') + '</span></div>';
      }).join('') + '</div>';
    }
    html += '</div>';

    // Monthly heatmap
    html += '<div class="card"><div class="field"><span data-i18n="records.month.title">' + t('records.month.title') + '</span></div>' +
      '<div class="week-grid" style="margin-bottom:6px">' + [1,2,3,4,5,6,7].map(function (d) {
        return '<div style="font-size:11px;color:var(--text-weak)">' + t('weekday.' + d) + '</div>';
      }).join('') + '</div>' + monthHeatHtml(monthly) + '</div>';

    // Category rates
    if (monthly.categories.length) {
      html += '<div class="card"><div class="bars">' + monthly.categories.map(function (c) {
        var v = c.rate == null ? 0 : c.rate;
        return '<div class="bar-row"><span class="lab" style="width:52px">' + esc(c.category) + '</span>' +
          '<span class="track"><span class="fill" style="width:' + v + '%"></span></span>' +
          '<span class="val">' + (c.rate == null ? '–' : c.rate + '%') + '</span></div>';
      }).join('') + '</div></div>';
    }

    // Doodle gallery
    html += '<div class="card"><div class="field"><span data-i18n="records.gallery.title">' + t('records.gallery.title') + '</span></div>';
    if (doodles.items.length) {
      html += '<div class="gallery">' + doodles.items.filter(function (d) { return d.dataUrl; }).map(function (d) {
        return '<img src="' + d.dataUrl + '" alt="' + esc(d.title || '') + '" loading="lazy">';
      }).join('') + '</div>';
    } else {
      html += '<div class="empty" style="padding:16px">' + t('doodle.empty') + '</div>';
    }
    html += '</div>';

    // Exceptions
    html += renderExceptions(exceptions);

    $('#view-records').innerHTML = html;
    wireExceptionForm();
  }

  function monthHeatHtml(monthly) {
    var firstDow = ((new Date(monthly.first + 'T12:00:00+09:00').getDay()) + 6) % 7; // 0=Mon
    var cells = '';
    for (var i = 0; i < firstDow; i++) cells += '<div class="cell" style="background:transparent"></div>';
    monthly.heatmap.forEach(function (d) {
      var day = Number(d.date.slice(-2));
      var bg = 'var(--surface-2)';
      if (!d.future && d.rate != null) {
        var a = Math.max(0.15, d.rate / 100);
        bg = 'color-mix(in srgb, var(--accent) ' + Math.round(a * 100) + '%, var(--surface-2))';
      }
      cells += '<div class="cell" style="background:' + bg + '" title="' + d.date + ': ' +
        (d.rate == null ? '–' : d.rate + '%') + '">' + day + '</div>';
    });
    return '<div class="heat">' + cells + '</div>';
  }

  function renderExceptions(exceptions) {
    var today = state.boot.today;
    var list = exceptions.items.length ? exceptions.items.map(function (x) {
      var cls = x.status === '승인' ? 'ok' : (x.status === '거절' ? 'no' : 'wait');
      return '<div class="list-item"><div class="top"><span class="title">' + esc(DT.i18n.fmtDate(x.date)) + '</span>' +
        '<span class="badge ' + cls + '">' + t('status.' + x.status) + '</span></div>' +
        (x.reason ? '<div style="color:var(--text-weak);font-size:13px;margin-top:2px">' + esc(x.reason) + '</div>' : '') + '</div>';
    }).join('') : '<div class="empty" style="padding:16px">' + t('records.exception.empty') + '</div>';

    return '<div class="card"><div class="field"><span data-i18n="records.exception.title">' + t('records.exception.title') + '</span></div>' +
      '<label class="field"><span data-i18n="records.exception.date">' + t('records.exception.date') + '</span>' +
        '<input type="date" id="ex-date" max="' + today + '" value="' + today + '"></label>' +
      '<label class="field"><span data-i18n="records.exception.reason">' + t('records.exception.reason') + '</span>' +
        '<input type="text" id="ex-reason" data-i18n-ph="records.exception.reason.ph" placeholder="' + t('records.exception.reason.ph') + '"></label>' +
      '<button class="btn block" id="ex-submit" data-i18n="records.exception.submit">' + t('records.exception.submit') + '</button>' +
      '<div style="margin-top:12px">' + list + '</div></div>';
  }

  function wireExceptionForm() {
    var btn = $('#ex-submit');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var date = $('#ex-date').value;
      if (!date) { toast(t('records.exception.needDate')); return; }
      btn.disabled = true;
      api('exception.request', { date: date, reason: $('#ex-reason').value.trim() }).then(function () {
        toast(t('records.exception.sent'));
        state.loaded.records = false;
        loadRecords();
      }).catch(function (e) { btn.disabled = false; toast(errMsg(e)); });
    });
  }

  // ── Settings sheet ─────────────────────────────────────────────────
  function buildSettings() {
    // language segment
    $('#seg-lang').innerHTML = ['ko', 'en'].map(function (l) {
      return '<button data-lang="' + l + '" aria-pressed="' + (DT.i18n.current() === l) + '">' + t('lang.' + l) + '</button>';
    }).join('');
    $('#seg-lang').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        DT.i18n.set(b.getAttribute('data-lang')).then(function () { rerenderAll(); buildSettings(); });
      });
    });

    // theme swatches
    $('#swatches').innerHTML = DT.theme.THEMES.map(function (th) {
      var c = DT.theme.COLORS[th].light;
      var on = DT.theme.current().theme === th;
      return '<button class="swatch" data-theme="' + th + '" style="background:' + c + '" aria-pressed="' + on + '" title="' + t('theme.' + th) + '"></button>';
    }).join('');
    $('#swatches').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { DT.theme.setTheme(b.getAttribute('data-theme')); buildSettings(); });
    });

    // mode segment
    $('#seg-mode').innerHTML = DT.theme.MODES.map(function (m) {
      return '<button data-mode="' + m + '" aria-pressed="' + (DT.theme.current().mode === m) + '">' + t('mode.' + m) + '</button>';
    }).join('');
    $('#seg-mode').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { DT.theme.setMode(b.getAttribute('data-mode')); buildSettings(); });
    });
  }

  function openSettings() { $('#sheet-backdrop').classList.add('open'); $('#settings-sheet').classList.add('open'); buildSettings(); }
  function closeSettings() { $('#sheet-backdrop').classList.remove('open'); $('#settings-sheet').classList.remove('open'); }

  /** Re-render whatever view is active after a language change. */
  function rerenderAll() {
    DT.i18n.apply();
    buildTabs();
    if (state.boot) renderToday();
    state.loaded = {};              // force reload of localized lists
    if (state.active === 'reading') loadReading();
    if (state.active === 'shop') loadShop();
    if (state.active === 'records') loadRecords();
    if (state.active === 'doodle' && state.wb) initDoodle();
  }

  // ── init ───────────────────────────────────────────────────────────
  /**
   * First-run defaults from the 설정 sheet (FR-703/805): apply only when the
   * user has not explicitly chosen, and don't persist (so a later sheet change
   * still takes effect). Theme falls back to 기본테마; language falls back to
   * 기본언어 only when the browser language didn't match a supported one.
   */
  function applyServerDefaults(s) {
    if (!s) return;
    if (!DT.theme.hasSavedTheme() && s.defaultTheme) DT.theme.setTheme(s.defaultTheme, false);
    if (!DT.i18n.hasSavedLang() && !DT.i18n.navMatched() && s.defaultLang && s.defaultLang !== DT.i18n.current()) {
      DT.i18n.set(s.defaultLang, false).then(function () { rerenderAll(); });
    }
  }

  function init() {
    var cfg = window.DT_CONFIG || {};
    // Theme/lang init uses local defaults; server defaults applied if unset.
    DT.theme.init('blue');
    DT.i18n.init('ko').then(function () {
      buildTabs();
      DT.i18n.apply();
      $('#btn-settings').addEventListener('click', openSettings);
      $('#btn-close-settings').addEventListener('click', closeSettings);
      $('#sheet-backdrop').addEventListener('click', closeSettings);
      boot();
    });

    // Register the service worker (app shell only, AD-05).
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
