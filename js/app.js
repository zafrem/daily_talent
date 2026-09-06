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
    { id: 'english', ico: '🔤', key: 'tab.english' },
    { id: 'shop',    ico: '🛍️', key: 'tab.shop' },
    { id: 'records', ico: '📊', key: 'tab.records' }
  ];
  var MOODS = [
    { key: '아주좋음', emo: '😄', i18n: 'mood.veryhappy' },
    { key: '좋음',     emo: '🙂', i18n: 'mood.happy' },
    { key: '보통',     emo: '😐', i18n: 'mood.ok' },
    { key: '안좋음',   emo: '😞', i18n: 'mood.sad' }
  ];

  var state = {
    boot: null,
    active: 'today',
    viewDate: null,         // Today view's currently shown logical date
    day: null,              // day.load payload when viewing a non-today date
    busyTaskId: null,
    prevBalance: 0,
    loaded: {},           // tab → true once fetched
    cache: {},            // tab data caches
    wordBank: null,       // { byId } loaded once from study/english/word_bank.json
    english: null,        // english.dayLoad payload: { date, weekNumber, streak, earnedToday, dailyCap, remainingToday, reading, essay } — reading/essay merged into one queue on screen, child never sees which is which
    englishBusy: null,    // wordId currently being submitted
    englishFeedback: null, // { wordId, correct } shown while a submission is in flight/settling
    englishHints: {},     // wordId → wrong-answer count today (2nd wrong reveals first letter, 4th reveals last)
    englishTileInput: {}, // wordId → array of tapped letter-tile indices (in tap order), for the letter-tile quiz mode
    ctaTick: 0,            // increments each Today render, alternates the reading/English promo card
    installPrompt: null   // stashed beforeinstallprompt event (Android/desktop)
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
    if (id === 'english') return initEnglish();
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
      state.viewDate = data.today;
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

  // ── date navigation (review yesterday / plan tomorrow) ─────────────────
  function addDays(dateStr, n) {
    var d = new Date(dateStr + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function goToDate(dateStr) {
    if (!state.boot) return;
    state.viewDate = dateStr;
    if (dateStr === state.boot.today) { state.day = null; renderToday(); return; }
    state.day = null;              // triggers skeleton body while loading
    renderToday();
    api('day.load', { date: dateStr }).then(function (d) {
      if (state.viewDate !== dateStr) return; // user navigated away
      state.day = d; renderToday();
    }).catch(function (e) {
      toast(errMsg(e)); state.viewDate = state.boot.today; state.day = null; renderToday();
    });
  }
  function shiftViewDay(n) { goToDate(addDays(state.viewDate, n)); }

  function dayNavHtml() {
    var d = state.viewDate;
    var label = DT.i18n.fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' });
    var badge = d === state.boot.today
      ? '<span class="daynav-badge today" data-i18n="today.badge.today">' + t('today.badge.today') + '</span>'
      : (d > state.boot.today
          ? '<span class="daynav-badge plan" data-i18n="today.badge.plan">' + t('today.badge.plan') + '</span>'
          : '<span class="daynav-badge past" data-i18n="today.badge.past">' + t('today.badge.past') + '</span>');
    return '<div class="daynav">' +
      '<button class="daynav-btn" id="day-prev" aria-label="' + esc(t('today.nav.prev')) + '">‹</button>' +
      '<div class="daynav-label">' + esc(label) + badge + '</div>' +
      '<button class="daynav-btn" id="day-next" aria-label="' + esc(t('today.nav.next')) + '">›</button>' +
      '</div>';
  }

  function renderToday() {
    if (!state.boot) { renderTodaySkeleton(); return; }
    var b = state.boot, s = b.settings;
    var viewingToday = state.viewDate === b.today;

    // Body still loading for a non-today date.
    if (!viewingToday && !state.day) {
      $('#view-today').innerHTML = dayNavHtml() +
        '<div class="skeleton sk-card"></div><div class="skeleton sk-card"></div>';
      wireDayNav();
      return;
    }

    var view = viewingToday
      ? { date: b.today, tasks: b.tasks || [], mood: b.mood, editable: true, isFuture: false }
      : state.day;
    var tasks = view.tasks || [];
    var editable = !!view.editable;        // tasks: today + past
    var moodEditable = viewingToday;       // mood is "today's feeling" only

    var allDone = tasks.length > 0 && tasks.every(function (x) {
      return x.status === '완료' || x.status === '예외';
    }) && tasks.some(function (x) { return x.status === '완료'; });
    var dayEarned = viewingToday
      ? tasks.filter(function (x) { return x.status === '완료'; }).reduce(function (a, x) { return a + x.talent; }, 0)
      : (view.earned || 0);

    var header;
    if (viewingToday) {
      var hello = s.childName ? t('today.hello', { name: esc(s.childName) }) : t('today.hello.noname');
      var streakHtml = b.streak > 0
        ? '<div class="streak-badge">🔥 ' + t('today.streak', { n: b.streak }) + '</div>' : '';
      header =
        '<div class="card hero">' +
          '<div class="greet"><div class="hello">' + hello + '</div>' + streakHtml + '</div>' +
          '<div class="balance"><div class="num" id="bal-num">' + DT.i18n.fmtNum(b.balance) + '</div>' +
            '<div class="label" data-i18n="today.balance">' + t('today.balance') + '</div></div>' +
        '</div>';
    } else {
      // Lighter summary for other days: that day's earned + a read-only note.
      var note = view.isFuture ? t('today.plan.note') : t('today.past.note');
      header =
        '<div class="card hero readonly">' +
          '<div class="greet"><div class="hello">' + esc(note) + '</div></div>' +
          '<div class="balance"><div class="num">+' + DT.i18n.fmtNum(dayEarned) + '</div>' +
            '<div class="label" data-i18n="today.dayEarned">' + t('today.dayEarned') + '</div></div>' +
        '</div>';
    }

    var mood =
      '<div class="card"><div class="field"><span data-i18n="today.mood.title">' + t('today.mood.title') + '</span></div>' +
      '<div class="mood-row' + (moodEditable ? '' : ' readonly') + '">' + MOODS.map(function (m) {
        var on = view.mood && view.mood.mood === m.key;
        return '<button data-mood="' + m.key + '" aria-pressed="' + (!!on) + '"' + (moodEditable ? '' : ' disabled') + '>' +
          '<span class="emo">' + m.emo + '</span><span>' + t(m.i18n) + '</span></button>';
      }).join('') + '</div></div>';

    var taskArea;
    if (tasks.length === 0) {
      taskArea = '<div class="card empty"><div class="em">🌈</div><p data-i18n="today.empty">' + t('today.empty') + '</p></div>';
    } else if (viewingToday && allDone) {
      taskArea = '<div class="card celebrate"><div class="big">🎉</div>' +
        '<div class="msg">' + t('today.alldone.title') + '</div>' +
        '<div class="sum">' + t('today.alldone.sum', { n: DT.i18n.fmtNum(dayEarned) }) + '</div></div>';
    } else {
      var title = view.isFuture ? t('today.plan.title') : t('today.tasks.title');
      taskArea = '<div class="card"><div class="field"><span>' + esc(title) + '</span></div>' +
        tasks.map(function (x) { return taskHtml(x, editable); }).join('') + '</div>';
    }

    var side = '';
    if (viewingToday) {
      state.ctaTick = (state.ctaTick || 0) + 1;
      var promos = [
        { tab: 'reading', title: 'today.reading.title', desc: 'today.reading.desc' },
        { tab: 'english', title: 'today.english.title', desc: 'today.english.desc' }
      ];
      var promo = promos[state.ctaTick % promos.length];
      var readingCta =
        '<button class="cta" id="cta-promo" data-tab="' + promo.tab + '"><div class="t" data-i18n="' + promo.title + '">' + t(promo.title) + '</div>' +
        '<div class="d" data-i18n="' + promo.desc + '">' + t(promo.desc) + '</div></button>';
      var recent =
        '<div class="card"><div class="field"><span data-i18n="today.recent.title">' + t('today.recent.title') + '</span></div>' +
        '<div class="recent3">' + (b.last3 || []).slice().map(function (d) {
          return '<button class="d" data-goto="' + esc(d.date) + '"><div class="dow">' + t('weekday.' + d.dow) + '</div>' +
            '<div class="frac">' + d.done + '/' + d.total + '</div>' +
            '<div class="earn">+' + DT.i18n.fmtNum(d.earned) + '</div></button>';
        }).join('') + '</div></div>';
      side = '<div class="col-side">' + readingCta + recent + '</div>';
    }

    $('#view-today').innerHTML =
      dayNavHtml() +
      '<div class="col-main">' + header + (view.isFuture ? '' : mood) + taskArea + '</div>' + side;

    // Wire interactions
    wireDayNav();
    if (moodEditable) {
      $('#view-today').querySelectorAll('[data-mood]').forEach(function (btn) {
        btn.addEventListener('click', function () { setMood(btn.getAttribute('data-mood')); });
      });
    }
    if (editable) {
      $('#view-today').querySelectorAll('[data-task]').forEach(function (el) {
        el.addEventListener('click', function () { toggleTask(el.getAttribute('data-task')); });
      });
    }
    $('#view-today').querySelectorAll('[data-goto]').forEach(function (el) {
      el.addEventListener('click', function () { goToDate(el.getAttribute('data-goto')); });
    });
    var cta = $('#cta-promo');
    if (cta) cta.addEventListener('click', function () { switchTab(cta.getAttribute('data-tab')); });

    if (viewingToday && state.prevBalance !== b.balance) {
      animateNumber($('#bal-num'), state.prevBalance, b.balance);
      state.prevBalance = b.balance;
    }
  }

  function wireDayNav() {
    var prev = $('#day-prev'), next = $('#day-next');
    if (prev) prev.addEventListener('click', function () { shiftViewDay(-1); });
    if (next) next.addEventListener('click', function () { shiftViewDay(1); });
    // Horizontal swipe on the Today view.
    var v = $('#view-today');
    if (v && !v._swipeWired) {
      v._swipeWired = true;
      var sx = 0, sy = 0, tracking = false;
      v.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 1) { tracking = false; return; }
        sx = e.touches[0].clientX; sy = e.touches[0].clientY; tracking = true;
      }, { passive: true });
      v.addEventListener('touchend', function (e) {
        if (!tracking) return; tracking = false;
        var t0 = e.changedTouches[0];
        var dx = t0.clientX - sx, dy = t0.clientY - sy;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          shiftViewDay(dx < 0 ? 1 : -1); // swipe left → next day
        }
      }, { passive: true });
    }
  }

  function taskHtml(x, editable) {
    var busy = state.busyTaskId === x.instanceId;
    var cls = 'task' + (x.status === '완료' ? ' done' : '') +
      (x.status === '마감초과' ? ' overdue' : '') +
      (x.status === '예외' ? ' exception' : '') + (busy ? ' busy' : '') +
      (editable ? '' : ' readonly');
    var meta = [];
    meta.push('<span class="chip">' + esc(x.category) + '</span>');
    if (x.deadline) meta.push('<span>' + t('task.deadline', { time: esc(x.deadline) }) + '</span>');
    if (x.status === '마감초과') meta.push('<span>' + t('task.overdue') + '</span>');
    if (x.status === '예외') meta.push('<span>' + t('task.exception') + '</span>');
    var check = busy ? '<span class="spinner"></span>' : (x.status === '완료' ? '✓' : '');
    var interactive = editable && (x.status === '대기' || x.status === '완료') && !busy;
    return '<div class="' + cls + '"' + (interactive ? ' data-task="' + esc(x.instanceId) + '" role="button" tabindex="0"' : '') + '>' +
      '<div class="check">' + check + '</div>' +
      '<div class="body"><div class="title">' + esc(L(x.title, x.title_en)) + '</div>' +
      '<div class="meta">' + meta.join('') + '</div></div>' +
      '<div class="talent">+' + DT.i18n.fmtNum(x.talent) + '</div></div>';
  }

  /** Tasks of the currently-viewed day (today from boot, else the loaded day). */
  function viewTasks() {
    if (state.viewDate === state.boot.today) return state.boot.tasks || [];
    return state.day ? (state.day.tasks || []) : [];
  }

  function toggleTask(instanceId) {
    var task = viewTasks().filter(function (x) { return x.instanceId === instanceId; })[0];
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
      state.boot.balance = data.balance;   // balance is global regardless of day
      // Keep the viewed day's earned tally in sync (non-today view).
      if (state.day && state.viewDate !== state.boot.today) {
        state.day.earned = (state.day.earned || 0) + (complete ? (data.granted || 0) : -(task.talent || 0));
      }
      renderToday();
      if (complete && data.status === '완료' && data.granted > 0) toast('+' + data.granted + ' ' + t('common.talent'));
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

  // ── English quiz: weekly reading(화)/essay(목) exam prep, replaces Doodle ──
  function loadWordBank_() {
    return fetch('study/english/word_bank.json').then(function (r) {
      if (!r.ok) throw new Error('word_bank fetch failed');
      return r.json();
    }).then(function (list) {
      var byId = {};
      list.forEach(function (e) { byId[e.id] = e; });
      state.wordBank = { byId: byId, list: list };
    });
  }

  // Small deterministic PRNG (seeded by word id) so a word's quiz mode and
  // its multiple-choice options stay stable across re-renders/requeues
  // within the same day, without any backend involvement.
  function hashStr_(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h >>> 0;
  }

  function seededRng_(seed) {
    var s = seed >>> 0 || 1;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // Three quiz modes, roughly a third each, so kids aren't stuck typing
  // every single word: 'choice' (pick the whole word among 4), 'tiles'
  // (tap the word's own letters in order — spelling, but no keyboard),
  // and 'typing' (type it out).
  function englishMode_(wordId) {
    var r = seededRng_(hashStr_(wordId + '|mode'))();
    if (r < 0.34) return 'choice';
    if (r < 0.67) return 'tiles';
    return 'typing';
  }

  // Shuffled letter tiles for the letter-tile mode: each tile keeps the
  // word's original character index as its identity, so duplicate letters
  // (e.g. the two e's in "tremendous") are distinct, tappable tiles.
  function englishTileLetters_(entry) {
    var rng = seededRng_(hashStr_(entry.id + '|tiles'));
    var tiles = entry.word.split('').map(function (ch, i) { return { ch: ch, idx: i }; });
    for (var i = tiles.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = tiles[i]; tiles[i] = tiles[j]; tiles[j] = tmp;
    }
    return tiles;
  }

  function englishChoiceOptions_(entry) {
    var rng = seededRng_(hashStr_(entry.id + '|choices'));
    // Some words repeat verbatim across different weekly sets — dedupe by
    // lowercased word text so distractors (and the pool itself) never
    // collide with the correct answer or with each other.
    var seen = {};
    var pool = (state.wordBank.list || []).filter(function (w) {
      var key = w.word.toLowerCase();
      if (key === entry.word.toLowerCase() || seen[key]) return false;
      seen[key] = true;
      return true;
    });
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    var options = pool.slice(0, 3).map(function (w) { return w.word; }).concat([entry.word]);
    for (i = options.length - 1; i > 0; i--) {
      j = Math.floor(rng() * (i + 1));
      tmp = options[i]; options[i] = options[j]; options[j] = tmp;
    }
    return options;
  }

  function initEnglish() {
    if (state.wordBank) return loadEnglishDay();
    $('#view-english').innerHTML =
      '<div class="card"><div class="skeleton sk-line" style="width:60%"></div>' +
      '<div class="skeleton sk-line" style="width:40%"></div></div><div class="skeleton sk-card"></div>';
    loadWordBank_().then(loadEnglishDay).catch(function () {
      $('#view-english').innerHTML = '<div class="card empty"><div class="em">😵</div><p>' + t('error.generic') + '</p></div>';
    });
  }

  function loadEnglishDay() {
    api('english.dayLoad', {}).then(function (data) {
      if (!state.english || state.english.date !== data.date) { state.englishHints = {}; state.englishTileInput = {}; }
      state.english = data;
      state.englishFeedback = null;
      renderEnglish();
    }).catch(function (e) {
      $('#view-english').innerHTML = '<div class="card empty"><div class="em">😵</div><p>' + esc(errMsg(e)) +
        '</p><button class="btn" id="eng-retry">' + t('common.retry') + '</button></div>';
      var r = $('#eng-retry'); if (r) r.addEventListener('click', loadEnglishDay);
    });
  }

  // builtStr (letter-tile mode only): letters tapped so far, in tap order —
  // filled into the blanks left-to-right as they're typed/tapped.
  function englishBlanks_(word, wrongCount, builtStr) {
    var chars = word.split('');
    return chars.map(function (ch, i) {
      if (i === 0 && wrongCount >= 2) return ch;
      if (i === chars.length - 1 && wrongCount >= 4) return ch;
      if (builtStr && i < builtStr.length) return builtStr[i];
      return '_';
    }).join(' ');
  }

  function englishMerged_(d) {
    // The child never sees which subject a word belongs to — reading and
    // essay are separate tracks server-side (for scheduling/records), but
    // shown here as one combined queue in their natural daily order.
    return (d.reading.items || []).concat(d.essay.items || [])
      .sort(function (a, b) { return a.order - b.order; });
  }

  function renderEnglish() {
    var d = state.english;
    if (!d) return;
    var items = englishMerged_(d);
    var activeIndex = -1;
    for (var i = 0; i < items.length; i++) { if (items[i].status !== '완료') { activeIndex = i; break; } }

    var streakHtml = d.streak > 0
      ? '<div class="streak-badge">🔥 ' + t('english.streak', { n: d.streak }) + '</div>' : '';
    var header =
      '<div class="card hero"><div class="greet"><div class="hello" data-i18n="english.title">' + t('english.title') + '</div>' + streakHtml + '</div>' +
      '<div class="balance"><div class="num">' + DT.i18n.fmtNum(d.earnedToday) + ' / ' + DT.i18n.fmtNum(d.dailyCap) + '</div>' +
      '<div class="label">' + t('common.talent') + '</div></div></div>';

    var dots = items.length ? '<div class="eq-dots">' + items.map(function (it, idx) {
      var cls = it.status === '완료' ? (it.correct ? 'done ok' : 'done no') : (idx === activeIndex ? 'active' : '');
      return '<span class="eq-dot ' + cls + '"></span>';
    }).join('') + '</div>' : '';

    var body;
    if (!items.length) {
      body = '<div class="card empty"><div class="em">📭</div><p data-i18n="english.empty">' + t('english.empty') + '</p></div>';
    } else if (activeIndex === -1) {
      body = '<div class="card celebrate"><div class="big">🎉</div>' +
        '<div class="msg" data-i18n="english.allDone">' + t('english.allDone') + '</div>' +
        '<div class="sum">' + t('today.alldone.sum', { n: DT.i18n.fmtNum(d.earnedToday) }) + '</div></div>';
    } else {
      var item = items[activeIndex];
      var entry = state.wordBank.byId[item.wordId];
      var busy = state.englishBusy === item.wordId;
      var fb = state.englishFeedback && state.englishFeedback.wordId === item.wordId ? state.englishFeedback : null;
      var wrongCount = state.englishHints[item.wordId] || 0;
      var mode = englishMode_(item.wordId);
      var tileIndices = mode === 'tiles' ? (state.englishTileInput[item.wordId] || []) : null;
      var tileBuilt = tileIndices ? tileIndices.map(function (idx) { return entry.word.charAt(idx); }).join('') : null;
      var blanks = englishBlanks_(entry.word, wrongCount, tileBuilt);
      var feedbackHtml = fb
        ? '<div class="quiz-feedback ' + (fb.correct ? 'ok' : 'no') + '">' +
          (fb.correct ? '✅' : ('❌ ' +
            (mode !== 'choice' && fb.picked ? t('english.yourSpelling', { word: fb.picked }) + ' · ' : '') +
            t('english.correctAnswer', { word: entry.word }))) + '</div>'
        : '';
      var answerHtml;
      if (mode === 'choice') {
        var options = englishChoiceOptions_(entry);
        answerHtml = '<div class="quiz-choices" id="eng-choices">' + options.map(function (opt) {
          var picked = fb && fb.picked === opt;
          var cls = picked ? (fb.correct ? ' correct' : ' wrong') : (fb && fb.correct && opt === entry.word ? ' correct' : '');
          return '<button type="button" class="quiz-choice' + cls + '" data-choice="' + esc(opt) + '"' +
            (busy ? ' disabled' : '') + '>' + esc(opt) + '</button>';
        }).join('') + '</div>';
      } else if (mode === 'tiles') {
        var tiles = englishTileLetters_(entry);
        var tileFull = tileIndices.length === entry.word.length;
        answerHtml = '<div class="quiz-tiles" id="eng-tiles">' + tiles.map(function (tl) {
          var used = tileIndices.indexOf(tl.idx) !== -1;
          return '<button type="button" class="quiz-tile' + (used ? ' used' : '') + '" data-idx="' + tl.idx + '"' +
            (used || busy ? ' disabled' : '') + '>' + esc(tl.ch) + '</button>';
        }).join('') + '</div>' +
        '<div class="quiz-tile-actions">' +
          '<button type="button" class="quiz-tile-back" id="eng-tile-back"' + ((busy || !tileIndices.length) ? ' disabled' : '') + '>' + esc(t('english.backspace')) + '</button>' +
          '<button type="button" class="quiz-submit" id="eng-tile-submit"' + ((busy || !tileFull) ? ' disabled' : '') + '>' + esc(t('english.submit')) + '</button>' +
        '</div>';
      } else {
        answerHtml = '<form class="quiz-input-row" id="eng-form">' +
          '<input type="text" class="quiz-input' + (fb ? (fb.correct ? ' correct' : ' wrong') : '') + '"' +
            ' id="eng-input" maxlength="' + entry.word.length + '"' +
            ' autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"' +
            (busy ? ' disabled' : '') + '>' +
          '<button type="submit" class="quiz-submit"' + (busy ? ' disabled' : '') + '>' + esc(t('english.submit')) + '</button>' +
        '</form>';
      }
      body = '<div class="card quiz-card' + (busy ? ' busy' : '') + '">' +
        (entry.icon ? '<img class="quiz-icon" src="' + esc(entry.icon) + '" alt="">' : '') +
        '<div class="quiz-pos">' + esc(entry.pos || '') + '</div>' +
        '<div class="quiz-def">' + esc(entry.definition_en) + '</div>' +
        '<div class="quiz-example">' + esc(entry.example_ko) + '</div>' +
        '<div class="quiz-blanks">' + esc(blanks) + '</div>' +
        answerHtml +
        feedbackHtml +
      '</div>';
    }

    $('#view-english').innerHTML = header + dots + body;

    if (activeIndex !== -1 && state.englishBusy == null) {
      var form = $('#eng-form');
      var input = $('#eng-input');
      if (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          answerEnglish(items[activeIndex].wordId, input ? input.value : '');
        });
      }
      if (input) input.focus();
      var choices = $('#eng-choices');
      if (choices) {
        choices.querySelectorAll('[data-choice]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            answerEnglish(items[activeIndex].wordId, btn.getAttribute('data-choice'));
          });
        });
      }
      var tilesEl = $('#eng-tiles');
      if (tilesEl) {
        var wid = items[activeIndex].wordId;
        tilesEl.querySelectorAll('[data-idx]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var arr = state.englishTileInput[wid] || (state.englishTileInput[wid] = []);
            arr.push(Number(btn.getAttribute('data-idx')));
            renderEnglish();
          });
        });
        var back = $('#eng-tile-back');
        if (back) back.addEventListener('click', function () {
          var arr = state.englishTileInput[wid];
          if (arr && arr.length) arr.pop();
          renderEnglish();
        });
        var tileSubmit = $('#eng-tile-submit');
        if (tileSubmit) tileSubmit.addEventListener('click', function () {
          var arr = state.englishTileInput[wid] || [];
          var entry = state.wordBank.byId[wid];
          var built = arr.map(function (idx) { return entry.word.charAt(idx); }).join('');
          answerEnglish(wid, built);
        });
      }
    }
  }

  function answerEnglish(wordId, typedWord) {
    if (state.englishBusy) return;
    var typed = String(typedWord || '').trim();
    if (!typed) return;
    var entry = state.wordBank.byId[wordId];
    var correct = !!entry && entry.word.toLowerCase() === typed.toLowerCase();
    state.englishBusy = wordId;
    state.englishFeedback = { wordId: wordId, correct: correct, picked: typed };
    if (!correct) state.englishHints[wordId] = (state.englishHints[wordId] || 0) + 1;
    renderEnglish();

    api('english.answer', { wordId: wordId, correct: correct, word: entry ? entry.word : '' }).then(function (data) {
      if (state.boot && data.balance != null) state.boot.balance = data.balance;
      if (data.granted > 0) toast('+' + data.granted + ' ' + t('common.talent'));
      return api('english.dayLoad', {});
    }).then(function (data) {
      state.english = data;
      setTimeout(function () {
        state.englishBusy = null; state.englishFeedback = null;
        delete state.englishTileInput[wordId];
        renderEnglish();
      }, 900);
    }).catch(function (e) {
      state.englishBusy = null;
      state.englishFeedback = null;
      delete state.englishTileInput[wordId];
      toast(errMsg(e));
      renderEnglish();
    });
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

    // install (PWA)
    var installSlot = $('#install-slot');
    if (installSlot) {
      installSlot.innerHTML = installSectionHtml();
      var ib = $('#btn-install');
      if (ib) ib.addEventListener('click', promptInstall);
    }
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
    if (state.active === 'english' && state.english) renderEnglish();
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

    // PWA install: capture the deferred prompt (Chrome/Android/desktop) so the
    // settings sheet can offer an explicit "Install" button. iOS has no such
    // event — we show Add-to-Home-Screen instructions there instead.
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.installPrompt = e;
      if ($('#settings-sheet').classList.contains('open')) buildSettings();
    });
    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      if ($('#settings-sheet').classList.contains('open')) buildSettings();
    });
  }

  // ── PWA install helpers ────────────────────────────────────────────────
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  function isIOS() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
  }
  function promptInstall() {
    var e = state.installPrompt;
    if (!e) return;
    state.installPrompt = null;
    e.prompt();
    if (e.userChoice && e.userChoice.then) e.userChoice.then(function () { buildSettings(); });
    else buildSettings();
  }
  /** HTML for the install row in settings; '' when nothing to offer. */
  function installSectionHtml() {
    if (isStandalone()) {
      return '<div class="field"><span data-i18n="settings.install">' + t('settings.install') + '</span>' +
        '<div class="install-note ok" data-i18n="install.done">' + t('install.done') + '</div></div>';
    }
    if (state.installPrompt) {
      return '<div class="field"><span data-i18n="settings.install">' + t('settings.install') + '</span>' +
        '<button class="btn block" id="btn-install" data-i18n="install.button">' + t('install.button') + '</button></div>';
    }
    if (isIOS()) {
      return '<div class="field"><span data-i18n="settings.install">' + t('settings.install') + '</span>' +
        '<div class="install-note" data-i18n="install.ios">' + t('install.ios') + '</div></div>';
    }
    return '';
  }

  document.addEventListener('DOMContentLoaded', init);
})();
