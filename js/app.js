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
    { id: 'writing', ico: '✍️', key: 'tab.writing' },
    { id: 'shop',    ico: '🛍️', key: 'tab.shop' },
    { id: 'records', ico: '📊', key: 'tab.records' }
  ];
  var MOODS = [
    { key: '아주좋음', emo: '😄', i18n: 'mood.veryhappy' },
    { key: '좋음',     emo: '🙂', i18n: 'mood.happy' },
    { key: '보통',     emo: '😐', i18n: 'mood.ok' },
    { key: '안좋음',   emo: '😞', i18n: 'mood.sad' }
  ];
  var WEATHERS = [
    { key: '맑음', emo: '☀️', i18n: 'diary.weather.sunny' },
    { key: '구름', emo: '⛅', i18n: 'diary.weather.cloudy' },
    { key: '비',   emo: '🌧️', i18n: 'diary.weather.rain' },
    { key: '눈',   emo: '❄️', i18n: 'diary.weather.snow' }
  ];
  var DIARY_PROMPTS_KO = [
    '오늘 나를 가장 웃게 만든 일은 무엇인가요?',
    '오늘 가장 맛있게 먹은 음식과 그 맛을 표현해 볼까요?',
    '오늘 누군가에게 고마웠던 순간이 있었나요?',
    '내일 꼭 해보고 싶은 재미있는 일 한 가지는?',
    '오늘 새롭게 알게 된 사실이나 신기했던 일은?',
    '만약 오늘 하루 중 한 순간으로 다시 돌아갈 수 있다면?'
  ];
  var DIARY_PROMPTS_EN = [
    'What made you smile the most today?',
    'What was the tastiest thing you ate today?',
    'Was there a moment you felt thankful to someone today?',
    'What is one fun thing you really want to do tomorrow?',
    'What is something new or cool you learned today?',
    'If you could replay one moment from today, which would it be?'
  ];
  // Chunk sizes for long AI novels:
  // - Upload chunk size: 12,000 chars per request so POST payload stays well under timeout/size limits
  // - Reader page size: ~2,200 chars split on paragraph boundaries so mobile DOM stays fast
  var NOVEL_UPLOAD_CHUNK = 12000;
  var NOVEL_READER_PAGE_CHARS = 2200;

  var state = {
    boot: null,
    active: 'today',
    viewDate: null,         // Today view's currently shown logical date
    day: null,              // day.load payload when viewing a non-today date
    busyTaskId: null,
    prevBalance: 0,
    loaded: {},           // tab → true once fetched
    cache: {},            // tab data caches
    installPrompt: null,  // stashed beforeinstallprompt event (Android/desktop)
    writing: {
      subtab: 'diary',    // 'diary' | 'novel'
      diaryWeather: '맑음',
      editingDiaryId: null,
      diaryItems: [],
      diaryOffset: 0,
      diaryHasMore: false,
      novelMode: 'shelf', // 'shelf' | 'newNovel' | 'toc' | 'editor' | 'reader'
      novels: [],
      currentNovel: null,
      episodes: [],
      currentEpisode: null,
      episodeCache: {},   // episodeId → full episode object (client-side cache)
      readerPages: [],
      readerPageIdx: 0,
      newNovelColor: 'blue'
    }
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
    // Reading/Writing/Shop need bootstrap data (settings, balance). If the user opens
    // them before boot resolves, show a skeleton; boot() re-invokes this.
    if ((id === 'reading' || id === 'writing' || id === 'shop') && !state.boot) {
      $('#view-' + id).innerHTML =
        '<div class="card"><div class="skeleton sk-line"></div>' +
        '<div class="skeleton sk-line" style="width:70%"></div></div>';
      return;
    }
    if (id === 'reading' && !state.loaded.reading) return loadReading();
    if (id === 'writing' && !state.loaded.writing) return loadWriting();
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
      var readingCta =
        '<button class="cta" id="cta-promo" data-tab="reading"><div class="t" data-i18n="today.reading.title">' + t('today.reading.title') + '</div>' +
        '<div class="d" data-i18n="today.reading.desc">' + t('today.reading.desc') + '</div></button>';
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

  // ── Writing (Diary + Chunked Novel Studio) ─────────────────────────
  function writingSubtabsHtml() {
    var sub = state.writing.subtab;
    return '<div class="writing-switch" role="tablist">' +
      '<button role="tab" data-wsub="diary" aria-selected="' + (sub === 'diary') + '">' + t('writing.tab.diary') + '</button>' +
      '<button role="tab" data-wsub="novel" aria-selected="' + (sub === 'novel') + '">' + t('writing.tab.novel') + '</button>' +
      '</div>';
  }

  function wireWritingSubtabs() {
    $('#view-writing').querySelectorAll('[data-wsub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.getAttribute('data-wsub');
        if (state.writing.subtab === next) return;
        state.writing.subtab = next;
        renderWriting();
      });
    });
  }

  function loadWriting() {
    state.loaded.writing = true;
    renderWriting();
  }

  function renderWriting() {
    if (state.writing.subtab === 'diary') {
      renderDiarySection();
    } else {
      renderNovelSection();
    }
  }

  // ── 1) Diary Sub-section ───────────────────────────────────────────
  function renderDiarySection() {
    var s = (state.boot && state.boot.settings) || {};
    var base = s.diaryBase != null ? s.diaryBase : 2;
    var per100 = s.diaryPer100 != null ? s.diaryPer100 : 5;
    var wKey = state.writing.diaryWeather || '맑음';
    var editId = state.writing.editingDiaryId;
    var editingItem = editId ? state.writing.diaryItems.filter(function (x) { return x.diaryId === editId; })[0] : null;

    var weatherBtns = WEATHERS.map(function (w) {
      return '<button type="button" data-weather="' + w.key + '" aria-pressed="' + (wKey === w.key) + '">' +
        '<span>' + w.emo + '</span><span>' + t(w.i18n) + '</span></button>';
    }).join('');

    var html = writingSubtabsHtml() +
      '<div class="card pad-lg">' +
        '<h2>' + t('diary.title') + '</h2>' +
        '<div class="field"><span>' + t('diary.weather') + '</span>' +
          '<div class="weather-row" id="d-weather-row">' + weatherBtns + '</div></div>' +
        '<label class="field"><span>' + t('diary.entryTitle') + '</span>' +
          '<input type="text" id="d-title" placeholder="' + esc(t('diary.entryTitle.ph')) + '" value="' + esc(editingItem ? editingItem.title : '') + '"></label>' +
        '<div class="field">' +
          '<div class="prompt-bar"><span>' + t('diary.content') + '</span>' +
            '<button type="button" class="btn-mini" id="d-prompt-btn">' + t('diary.prompt.btn') + '</button></div>' +
          '<textarea id="d-content" class="textarea-lg" placeholder="' + esc(t('diary.content.ph')) + '">' + esc(editingItem ? editingItem.content : '') + '</textarea>' +
        '</div>' +
        '<div class="counter"><span id="d-count">' + t('reading.counter.chars', { n: 0 }) + '</span>' +
          '<span id="d-expect"><b>' + t('reading.counter.expect', { n: base }) + '</b></span></div>' +
        '<div class="counter"><span id="d-remain">' + t('reading.counter.remaining', { n: 100 }) + '</span></div>' +
        '<div class="btn-row" style="margin-top:12px">' +
          (editingItem ? '<button class="btn secondary" id="d-cancel-edit">' + t('common.cancel') + '</button>' : '') +
          '<button class="btn block" id="d-save">' + (editingItem ? t('diary.update') : t('diary.save')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div id="diary-list-slot"></div>';

    $('#view-writing').innerHTML = html;
    wireWritingSubtabs();

    // Weather selection
    $('#view-writing').querySelectorAll('[data-weather]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.writing.diaryWeather = b.getAttribute('data-weather');
        $('#view-writing').querySelectorAll('[data-weather]').forEach(function (x) {
          x.setAttribute('aria-pressed', x.getAttribute('data-weather') === state.writing.diaryWeather);
        });
      });
    });

    // Random prompt helper
    $('#d-prompt-btn').addEventListener('click', function () {
      var list = DT.i18n.current() === 'en' ? DIARY_PROMPTS_EN : DIARY_PROMPTS_KO;
      var pick = list[Math.floor(Math.random() * list.length)];
      var ta = $('#d-content');
      var prefix = ta.value && !ta.value.endsWith('\n') ? '\n\n' : '';
      ta.value = ta.value + prefix + 'Q. ' + pick + '\n';
      ta.focus();
      ta.dispatchEvent(new Event('input'));
    });

    // Live character counter
    var ta = $('#d-content');
    function updateDiaryCounter() {
      var chars = (ta.value || '').replace(/\s/g, '').length;
      var expect = base + Math.floor(chars / 100) * per100;
      var remain = 100 - (chars % 100);
      $('#d-count').textContent = t('reading.counter.chars', { n: DT.i18n.fmtNum(chars) });
      $('#d-expect').innerHTML = '<b>' + t('reading.counter.expect', { n: DT.i18n.fmtNum(expect) }) + '</b>';
      $('#d-remain').textContent = t('reading.counter.remaining', { n: remain });
    }
    ta.addEventListener('input', updateDiaryCounter);
    updateDiaryCounter();

    if ($('#d-cancel-edit')) {
      $('#d-cancel-edit').addEventListener('click', function () {
        state.writing.editingDiaryId = null;
        renderDiarySection();
      });
    }
    $('#d-save').addEventListener('click', saveDiary);

    if (state.writing.diaryItems.length === 0) {
      fetchDiaryList(true);
    } else {
      renderDiaryListDom();
    }
  }

  function saveDiary() {
    var content = ($('#d-content').value || '').trim();
    if (!content) { toast(t('diary.needContent')); return; }
    var btn = $('#d-save');
    btn.disabled = true;
    var mood = (state.boot && state.boot.mood && state.boot.mood.mood) || '좋음';
    var payload = {
      diaryId: state.writing.editingDiaryId || undefined,
      weather: state.writing.diaryWeather || '맑음',
      mood: mood,
      title: ($('#d-title').value || '').trim(),
      content: content
    };
    api('diary.save', payload).then(function (data) {
      state.boot.balance = data.balance;
      state.prevBalance = data.balance;
      state.writing.editingDiaryId = null;
      toast(t('diary.saved', { n: data.granted }));
      $('#d-title').value = '';
      $('#d-content').value = '';
      btn.disabled = false;
      fetchDiaryList(true);
      renderToday();
    }).catch(function (e) {
      btn.disabled = false;
      toast(errMsg(e));
    });
  }

  function fetchDiaryList(reset) {
    var slot = $('#diary-list-slot');
    if (reset) {
      state.writing.diaryOffset = 0;
      state.writing.diaryItems = [];
      if (slot) slot.innerHTML = '<div class="card"><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div></div>';
    }
    api('diary.list', { offset: state.writing.diaryOffset, limit: 10 }).then(function (data) {
      var items = data.items || [];
      state.writing.diaryItems = reset ? items : state.writing.diaryItems.concat(items);
      state.writing.diaryOffset = state.writing.diaryItems.length;
      state.writing.diaryHasMore = !!data.hasMore;
      renderDiaryListDom();
    }).catch(function (e) { toast(errMsg(e)); });
  }

  function weatherEmoji(key) {
    var w = WEATHERS.filter(function (x) { return x.key === key; })[0];
    return w ? w.emo : '☀️';
  }

  function renderDiaryListDom() {
    var slot = $('#diary-list-slot');
    if (!slot) return;
    var list = state.writing.diaryItems;
    if (!list.length) {
      slot.innerHTML = '<div class="card empty"><div class="em">📔</div><p>' + t('diary.empty') + '</p></div>';
      return;
    }
    var itemsHtml = list.map(function (d) {
      var replyHtml = d.parentReply
        ? '<div class="parent-reply"><div class="pr-head">' + t('diary.parentReply') + '</div>' + esc(d.parentReply) + '</div>'
        : '';
      return '<div class="list-item">' +
        '<div class="top"><span class="title">' + weatherEmoji(d.weather) + ' ' + esc(d.title || DT.i18n.fmtDate(d.date)) + '</span>' +
          '<span class="talent">+' + DT.i18n.fmtNum(d.granted) + '</span></div>' +
        '<div class="meta" style="color:var(--text-weak);font-size:13px">' +
          esc(DT.i18n.fmtDate(d.date)) + ' · ' + t('reading.counter.chars', { n: DT.i18n.fmtNum(d.charCount) }) +
          ' · <button type="button" class="btn-mini" data-diary-edit="' + esc(d.diaryId) + '">' + t('diary.edit') + '</button>' +
        '</div>' +
        '<div style="margin-top:8px;white-space:pre-wrap;line-height:1.6">' + esc(d.content) + '</div>' +
        replyHtml +
      '</div>';
    }).join('');

    var moreBtn = state.writing.diaryHasMore
      ? '<button class="btn secondary block" id="d-more" style="margin-top:10px">' + t('diary.more') + '</button>'
      : '';

    slot.innerHTML = '<div class="card"><div class="field"><span>' + t('diary.list.title') + '</span></div>' +
      itemsHtml + moreBtn + '</div>';

    slot.querySelectorAll('[data-diary-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-diary-edit');
        var item = state.writing.diaryItems.filter(function (x) { return x.diaryId === id; })[0];
        if (!item) return;
        state.writing.editingDiaryId = item.diaryId;
        state.writing.diaryWeather = item.weather || '맑음';
        renderDiarySection();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    if ($('#d-more')) {
      $('#d-more').addEventListener('click', function () { fetchDiaryList(false); });
    }
  }

  // ── 2) Novel Sub-section (Bookshelf → TOC → Chunked Editor / Reader) ──
  function renderNovelSection() {
    var mode = state.writing.novelMode;
    if (mode === 'newNovel') return renderNewNovelForm();
    if (mode === 'toc') return renderNovelToc();
    if (mode === 'editor') return renderNovelEpisodeEditor();
    if (mode === 'reader') return renderNovelEpisodeReader();
    return renderNovelShelf();
  }

  function renderNovelShelf() {
    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<h2 style="margin:0">' + t('novel.shelf.title') + '</h2>' +
          '<button class="btn" id="nv-new-btn">' + t('novel.new.btn') + '</button>' +
        '</div>' +
        '<div id="nv-shelf-slot" style="margin-top:12px">' +
          '<div class="skeleton sk-card"></div>' +
        '</div>' +
      '</div>';
    wireWritingSubtabs();
    $('#nv-new-btn').addEventListener('click', function () {
      state.writing.novelMode = 'newNovel';
      renderNovelSection();
    });

    api('novel.list', {}).then(function (data) {
      state.writing.novels = data.items || [];
      renderNovelShelfCards();
    }).catch(function (e) { toast(errMsg(e)); });
  }

  function renderNovelShelfCards() {
    var slot = $('#nv-shelf-slot');
    if (!slot) return;
    var novels = state.writing.novels;
    if (!novels.length) {
      slot.innerHTML = '<div class="empty"><div class="em">🪶</div><p>' + t('novel.empty') + '</p></div>';
      return;
    }
    slot.innerHTML = '<div class="novel-grid">' + novels.map(function (nv) {
      var stBadge = nv.status === '완결'
        ? '<span class="badge ok">' + t('novel.status.completed') + '</span>'
        : '<span class="badge wait">' + t('novel.status.ongoing') + '</span>';
      return '<div class="book-card" data-novel="' + esc(nv.novelId) + '" data-color="' + esc(nv.coverColor || 'blue') + '">' +
        '<div>' +
          '<div class="b-top"><span class="b-genre">' + esc(nv.genre || '소설') + '</span>' + stBadge + '</div>' +
          '<div class="b-title">' + esc(nv.title) + '</div>' +
          (nv.description ? '<div class="b-desc">' + esc(nv.description) + '</div>' : '') +
        '</div>' +
        '<div class="b-foot">' +
          '<span>' + t('novel.meta.stats', { eps: nv.episodeCount, chars: DT.i18n.fmtNum(nv.totalChars) }) + '</span>' +
          '<span>→</span>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';

    slot.querySelectorAll('[data-novel]').forEach(function (card) {
      card.addEventListener('click', function () {
        openNovelToc(card.getAttribute('data-novel'));
      });
    });
  }

  function renderNewNovelForm() {
    var colors = ['blue', 'mint', 'lavender', 'coral', 'forest', 'sunset'];
    var curColor = state.writing.newNovelColor || 'blue';
    var swatches = colors.map(function (th) {
      var c = (DT.theme.COLORS[th] && DT.theme.COLORS[th].light) || '#1c50c9';
      return '<button type="button" class="swatch" data-nv-color="' + th + '" style="background:' + c + '" aria-pressed="' + (curColor === th) + '"></button>';
    }).join('');

    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card pad-lg">' +
        '<button class="btn-mini" id="nv-back-shelf" style="margin-bottom:10px">' + t('novel.back.shelf') + '</button>' +
        '<h2>' + t('novel.new.btn') + '</h2>' +
        '<label class="field"><span>' + t('novel.new.title') + '</span>' +
          '<input type="text" id="nv-title" placeholder="' + esc(t('novel.new.title.ph')) + '"></label>' +
        '<label class="field"><span>' + t('novel.new.genre') + '</span>' +
          '<input type="text" id="nv-genre" value="판타지"></label>' +
        '<label class="field"><span>' + t('novel.new.desc') + '</span>' +
          '<textarea id="nv-desc" placeholder="' + esc(t('novel.new.desc.ph')) + '"></textarea></label>' +
        '<div class="field"><span>' + t('novel.new.color') + '</span>' +
          '<div class="swatches">' + swatches + '</div></div>' +
        '<button class="btn block" id="nv-create-submit">' + t('novel.new.create') + '</button>' +
      '</div>';

    wireWritingSubtabs();
    $('#nv-back-shelf').addEventListener('click', function () {
      state.writing.novelMode = 'shelf';
      renderNovelSection();
    });
    $('#view-writing').querySelectorAll('[data-nv-color]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.writing.newNovelColor = b.getAttribute('data-nv-color');
        $('#view-writing').querySelectorAll('[data-nv-color]').forEach(function (x) {
          x.setAttribute('aria-pressed', x.getAttribute('data-nv-color') === state.writing.newNovelColor);
        });
      });
    });
    $('#nv-create-submit').addEventListener('click', function () {
      var title = ($('#nv-title').value || '').trim();
      if (!title) { toast(t('novel.new.title.ph')); return; }
      var btn = $('#nv-create-submit');
      btn.disabled = true;
      api('novel.create', {
        title: title,
        genre: ($('#nv-genre').value || '').trim(),
        description: ($('#nv-desc').value || '').trim(),
        coverColor: state.writing.newNovelColor
      }).then(function (nv) {
        openNovelToc(nv.novelId);
      }).catch(function (e) {
        btn.disabled = false;
        toast(errMsg(e));
      });
    });
  }

  function openNovelToc(novelId) {
    state.writing.novelMode = 'toc';
    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card"><div class="skeleton sk-line"></div><div class="skeleton sk-card"></div></div>';
    wireWritingSubtabs();

    api('novel.episodes', { novelId: novelId }).then(function (data) {
      state.writing.currentNovel = data.novel;
      state.writing.episodes = data.episodes || [];
      renderNovelToc();
    }).catch(function (e) {
      toast(errMsg(e));
      state.writing.novelMode = 'shelf';
      renderNovelShelf();
    });
  }

  function renderNovelToc() {
    var nv = state.writing.currentNovel;
    if (!nv) { state.writing.novelMode = 'shelf'; return renderNovelShelf(); }
    var eps = state.writing.episodes || [];
    var nextEpNum = eps.length ? (eps[eps.length - 1].epNum + 1) : 1;
    var isCompleted = nv.status === '완결';

    var reviewHtml = nv.parentReview
      ? '<div class="parent-reply" style="margin-bottom:12px"><div class="pr-head">' + t('novel.parentReview') + '</div>' + esc(nv.parentReview) + '</div>'
      : '';

    var epListHtml = eps.length ? eps.map(function (ep) {
      var replyBadge = ep.parentReply ? ' · 💌' : '';
      return '<div class="ep-card">' +
        '<div class="ep-top">' +
          '<span class="ep-title">' + ep.epNum + '화. ' + esc(ep.subtitle || '') + '</span>' +
          '<span class="talent">+' + DT.i18n.fmtNum(ep.granted) + '</span>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--text-weak)">' +
          esc(DT.i18n.fmtDate(ep.date)) + ' · ' + t('reading.counter.chars', { n: DT.i18n.fmtNum(ep.charCount) }) + replyBadge +
        '</div>' +
        (ep.summary ? '<div class="ep-summary">' + esc(ep.summary) + (ep.charCount > 150 ? '…' : '') + '</div>' : '') +
        '<div class="ep-actions">' +
          '<button class="btn-mini" data-ep-read="' + esc(ep.episodeId) + '">📖 ' + t('novel.ep.read') + '</button>' +
          '<button class="btn-mini" data-ep-edit="' + esc(ep.episodeId) + '">✏️ ' + t('novel.ep.edit') + '</button>' +
        '</div>' +
      '</div>';
    }).join('') : '<div class="empty"><div class="em">📝</div><p>' + t('novel.ep.empty') + '</p></div>';

    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card pad-lg">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
          '<button class="btn-mini" id="nv-toc-back">' + t('novel.back.shelf') + '</button>' +
          '<button class="btn-mini" id="nv-toggle-status">' +
            (isCompleted ? t('novel.status.toggle.ongoing') : t('novel.status.toggle.complete')) + '</button>' +
        '</div>' +
        '<h2>' + esc(nv.title) + '</h2>' +
        (nv.description ? '<p style="color:var(--text-weak);font-size:14px;margin:4px 0 10px">' + esc(nv.description) + '</p>' : '') +
        '<div style="font-size:13px;font-weight:700;color:var(--accent-strong);margin-bottom:12px">' +
          esc(nv.genre || '소설') + ' · ' + t('novel.meta.stats', { eps: eps.length, chars: DT.i18n.fmtNum(nv.totalChars) }) +
        '</div>' +
        reviewHtml +
        '<div class="btn-row" style="flex-wrap:wrap">' +
          '<button class="btn" id="nv-write-ep">' + t('novel.ep.new', { n: nextEpNum }) + '</button>' +
          (eps.length ? '<button class="btn secondary" id="nv-print-all">' + t('novel.reader.printAll') + '</button>' : '') +
        '</div>' +
      '</div>' +
      '<div class="card">' + epListHtml + '</div>';

    wireWritingSubtabs();
    $('#nv-toc-back').addEventListener('click', function () {
      state.writing.novelMode = 'shelf';
      renderNovelShelf();
    });
    $('#nv-toggle-status').addEventListener('click', function () {
      var nextSt = isCompleted ? '연재중' : '완결';
      api('novel.status', { novelId: nv.novelId, status: nextSt }).then(function (res) {
        nv.status = res.status;
        renderNovelToc();
      }).catch(function (e) { toast(errMsg(e)); });
    });
    $('#nv-write-ep').addEventListener('click', function () {
      state.writing.currentEpisode = {
        episodeId: null,
        novelId: nv.novelId,
        epNum: nextEpNum,
        subtitle: nextEpNum + '화',
        content: ''
      };
      state.writing.novelMode = 'editor';
      renderNovelEpisodeEditor();
    });
    if ($('#nv-print-all')) {
      $('#nv-print-all').addEventListener('click', function () { compileAndPrintFullNovel(nv, eps); });
    }
    $('#view-writing').querySelectorAll('[data-ep-read]').forEach(function (b) {
      b.addEventListener('click', function () {
        openEpisodeReader(b.getAttribute('data-ep-read'));
      });
    });
    $('#view-writing').querySelectorAll('[data-ep-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        openEpisodeEditor(b.getAttribute('data-ep-edit'));
      });
    });
  }

  /** Lazy-fetch episode content (with client cache) before opening editor. */
  function fetchEpisodeFull(episodeId) {
    if (state.writing.episodeCache[episodeId]) {
      return Promise.resolve(state.writing.episodeCache[episodeId]);
    }
    return api('novel.episode.get', { episodeId: episodeId }).then(function (ep) {
      state.writing.episodeCache[episodeId] = ep;
      return ep;
    });
  }

  function openEpisodeEditor(episodeId) {
    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card"><div class="skeleton sk-line"></div><div class="skeleton sk-card"></div></div>';
    wireWritingSubtabs();
    fetchEpisodeFull(episodeId).then(function (ep) {
      state.writing.currentEpisode = {
        episodeId: ep.episodeId,
        novelId: ep.novelId,
        epNum: ep.epNum,
        subtitle: ep.subtitle,
        content: ep.content
      };
      state.writing.novelMode = 'editor';
      renderNovelEpisodeEditor();
    }).catch(function (e) {
      toast(errMsg(e));
      renderNovelToc();
    });
  }

  function renderNovelEpisodeEditor() {
    var nv = state.writing.currentNovel;
    var ep = state.writing.currentEpisode || {};
    var s = (state.boot && state.boot.settings) || {};
    var base = s.novelBase != null ? s.novelBase : 2;
    var per300 = s.novelPer300 != null ? s.novelPer300 : 5;

    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card pad-lg">' +
        '<button class="btn-mini" id="nv-ed-back" style="margin-bottom:10px">' + t('novel.back.toc') + '</button>' +
        '<h2>' + esc(nv ? nv.title : '') + ' · ' + ep.epNum + '화</h2>' +
        '<label class="field"><span>' + t('novel.ep.subtitle') + '</span>' +
          '<input type="text" id="ep-subtitle" placeholder="' + esc(t('novel.ep.subtitle.ph')) + '" value="' + esc(ep.subtitle || '') + '"></label>' +
        '<label class="field"><span>' + t('novel.ep.content') + '</span>' +
          '<textarea id="ep-content" class="textarea-lg" style="min-height:300px" placeholder="' + esc(t('novel.ep.content.ph')) + '">' + esc(ep.content || '') + '</textarea></label>' +
        '<div class="counter"><span id="ep-count">' + t('reading.counter.chars', { n: 0 }) + '</span>' +
          '<span id="ep-expect"><b>' + t('novel.ep.counter.expect', { n: base }) + '</b></span></div>' +
        '<div class="counter"><span id="ep-remain">' + t('novel.ep.counter.remaining', { n: 300 }) + '</span></div>' +
        '<button class="btn block" id="ep-save" style="margin-top:12px">' + t('novel.ep.save') + '</button>' +
      '</div>';

    wireWritingSubtabs();
    $('#nv-ed-back').addEventListener('click', function () {
      state.writing.novelMode = 'toc';
      renderNovelToc();
    });

    var ta = $('#ep-content');
    function updateEpCounter() {
      var chars = (ta.value || '').replace(/\s/g, '').length;
      var expect = base + Math.floor(chars / 300) * per300;
      var remain = 300 - (chars % 300);
      $('#ep-count').textContent = t('reading.counter.chars', { n: DT.i18n.fmtNum(chars) });
      $('#ep-expect').innerHTML = '<b>' + t('novel.ep.counter.expect', { n: DT.i18n.fmtNum(expect) }) + '</b>';
      $('#ep-remain').textContent = t('novel.ep.counter.remaining', { n: remain });
    }
    ta.addEventListener('input', updateEpCounter);
    updateEpCounter();

    $('#ep-save').addEventListener('click', saveNovelEpisodeChunked);
  }

  /**
   * Splits very long AI-assisted story text into 12,000-char chunks and uploads
   * sequentially so neither Google Apps Script payload limits nor execution
   * timeouts are ever exceeded.
   */
  function saveNovelEpisodeChunked() {
    var nv = state.writing.currentNovel;
    var ep = state.writing.currentEpisode;
    var subtitle = ($('#ep-subtitle').value || '').trim() || (ep.epNum + '화');
    var fullText = $('#ep-content').value || '';
    if (!fullText.trim()) { toast(t('novel.ep.content.ph')); return; }

    var btn = $('#ep-save');
    btn.disabled = true;

    var chunks = [];
    for (var i = 0; i < fullText.length; i += NOVEL_UPLOAD_CHUNK) {
      chunks.push(fullText.slice(i, i + NOVEL_UPLOAD_CHUNK));
    }
    if (chunks.length === 0) chunks.push('');

    var assignedEpisodeId = ep.episodeId || null;

    function uploadChunk(idx) {
      if (chunks.length > 1) {
        btn.textContent = t('novel.ep.savingChunk', { cur: idx + 1, total: chunks.length });
      }
      return api('novel.episode.save', {
        novelId: nv.novelId,
        episodeId: assignedEpisodeId,
        subtitle: subtitle,
        content: chunks[idx],
        chunkIndex: idx,
        totalChunks: chunks.length
      }).then(function (res) {
        assignedEpisodeId = res.episodeId;
        if (idx + 1 < chunks.length) {
          return uploadChunk(idx + 1);
        }
        return res;
      });
    }

    uploadChunk(0).then(function (finalRes) {
      delete state.writing.episodeCache[finalRes.episodeId];
      state.boot.balance = finalRes.balance;
      state.prevBalance = finalRes.balance;
      toast(t('novel.ep.saved', { n: finalRes.granted }));
      renderToday();
      openNovelToc(nv.novelId);
    }).catch(function (e) {
      btn.disabled = false;
      btn.textContent = t('novel.ep.save');
      toast(errMsg(e));
    });
  }

  /**
   * Splits a long chapter into reader pages (~2,200 chars each) along paragraph
   * boundaries so rendering and scrolling stay instant even for 30,000+ char AI stories.
   */
  function paginateText(text, pageSize) {
    var clean = String(text || '').trim();
    if (!clean) return [''];
    if (clean.length <= pageSize) return [clean];

    var paragraphs = clean.split(/\n+/);
    var pages = [];
    var current = '';

    paragraphs.forEach(function (p) {
      if (!current) {
        current = p;
      } else if ((current.length + 2 + p.length) <= pageSize) {
        current += '\n\n' + p;
      } else {
        pages.push(current);
        current = p;
      }
      // If a single giant paragraph exceeds pageSize * 1.4, hard-slice it
      while (current.length > pageSize * 1.4) {
        pages.push(current.slice(0, pageSize));
        current = current.slice(pageSize);
      }
    });
    if (current) pages.push(current);
    return pages.length ? pages : [clean];
  }

  function openEpisodeReader(episodeId) {
    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div class="card"><div class="skeleton sk-line"></div><div class="skeleton sk-card"></div></div>';
    wireWritingSubtabs();

    fetchEpisodeFull(episodeId).then(function (ep) {
      state.writing.currentEpisode = ep;
      state.writing.readerPages = paginateText(ep.content, NOVEL_READER_PAGE_CHARS);
      state.writing.readerPageIdx = 0;
      state.writing.novelMode = 'reader';
      renderNovelEpisodeReader();
    }).catch(function (e) {
      toast(errMsg(e));
      renderNovelToc();
    });
  }

  function renderNovelEpisodeReader() {
    var nv = state.writing.currentNovel;
    var ep = state.writing.currentEpisode;
    if (!nv || !ep) { state.writing.novelMode = 'toc'; return renderNovelToc(); }

    var pages = state.writing.readerPages || [''];
    var pageIdx = Math.max(0, Math.min(state.writing.readerPageIdx, pages.length - 1));
    var eps = state.writing.episodes || [];
    var curEpIdx = -1;
    eps.forEach(function (x, i) { if (x.episodeId === ep.episodeId) curEpIdx = i; });
    var prevEp = curEpIdx > 0 ? eps[curEpIdx - 1] : null;
    var nextEp = (curEpIdx >= 0 && curEpIdx + 1 < eps.length) ? eps[curEpIdx + 1] : null;

    var replyHtml = ep.parentReply
      ? '<div class="parent-reply" style="margin-top:16px"><div class="pr-head">' + t('diary.parentReply') + '</div>' + esc(ep.parentReply) + '</div>'
      : '';

    var pagerHtml = pages.length > 1
      ? '<div class="reader-pager">' +
          '<button class="btn-mini" id="rd-prev-page" ' + (pageIdx === 0 ? 'disabled' : '') + '>' + t('novel.reader.prevPage') + '</button>' +
          '<span class="page-indicator">' + t('novel.reader.page', { cur: pageIdx + 1, total: pages.length }) + '</span>' +
          '<button class="btn-mini" id="rd-next-page" ' + (pageIdx + 1 >= pages.length ? 'disabled' : '') + '>' + t('novel.reader.nextPage') + '</button>' +
        '</div>'
      : '';

    $('#view-writing').innerHTML = writingSubtabsHtml() +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap">' +
        '<button class="btn-mini" id="rd-back-toc">' + t('novel.back.toc') + '</button>' +
        '<div style="display:flex;gap:6px">' +
          '<button class="btn-mini" id="rd-edit-ep">✏️ ' + t('novel.ep.edit') + '</button>' +
          '<button class="btn-mini" id="rd-print-ep">' + t('novel.reader.printEp') + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="reader-box">' +
        '<div class="reader-head">' +
          '<div class="r-novel">' + esc(nv.title) + '</div>' +
          '<div class="r-ep">' + ep.epNum + '화. ' + esc(ep.subtitle || '') + '</div>' +
          '<div class="r-meta">' + esc(DT.i18n.fmtDate(ep.date)) + ' · ' +
            t('reading.counter.chars', { n: DT.i18n.fmtNum(ep.charCount) }) +
            (pages.length > 1 ? ' · ' + t('novel.reader.page', { cur: pageIdx + 1, total: pages.length }) : '') +
          '</div>' +
        '</div>' +
        '<div class="reader-body">' + esc(pages[pageIdx]) + '</div>' +
        replyHtml +
        pagerHtml +
      '</div>' +
      '<div class="btn-row" style="justify-content:space-between">' +
        '<button class="btn secondary" id="rd-prev-ep" ' + (!prevEp ? 'disabled' : '') + '>' + t('novel.reader.prevEp') + '</button>' +
        '<button class="btn secondary" id="rd-next-ep" ' + (!nextEp ? 'disabled' : '') + '>' + t('novel.reader.nextEp') + '</button>' +
      '</div>';

    wireWritingSubtabs();
    $('#rd-back-toc').addEventListener('click', function () {
      state.writing.novelMode = 'toc';
      renderNovelToc();
    });
    $('#rd-edit-ep').addEventListener('click', function () {
      openEpisodeEditor(ep.episodeId);
    });
    $('#rd-print-ep').addEventListener('click', function () {
      openPrintableBookWindow(nv, [ep]);
    });
    if ($('#rd-prev-page')) {
      $('#rd-prev-page').addEventListener('click', function () {
        if (state.writing.readerPageIdx > 0) {
          state.writing.readerPageIdx--;
          renderNovelEpisodeReader();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }
    if ($('#rd-next-page')) {
      $('#rd-next-page').addEventListener('click', function () {
        if (state.writing.readerPageIdx + 1 < pages.length) {
          state.writing.readerPageIdx++;
          renderNovelEpisodeReader();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }
    if (prevEp) {
      $('#rd-prev-ep').addEventListener('click', function () { openEpisodeReader(prevEp.episodeId); });
    }
    if (nextEp) {
      $('#rd-next-ep').addEventListener('click', function () { openEpisodeReader(nextEp.episodeId); });
    }
  }

  /**
   * Sequentially fetches all episodes (using client cache) and opens a clean
   * printable / save-as-PDF book window with cover, table of contents, and chapters.
   */
  function compileAndPrintFullNovel(nv, epsMeta) {
    var btn = $('#nv-print-all');
    if (btn) btn.disabled = true;
    var fullEps = [];
    function next(i) {
      if (i >= epsMeta.length) return Promise.resolve(fullEps);
      return fetchEpisodeFull(epsMeta[i].episodeId).then(function (ep) {
        fullEps.push(ep);
        return next(i + 1);
      });
    }
    next(0).then(function (all) {
      if (btn) btn.disabled = false;
      openPrintableBookWindow(nv, all);
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      toast(errMsg(e));
    });
  }

  function openPrintableBookWindow(nv, episodes) {
    var author = (state.boot && state.boot.settings && state.boot.settings.childName) || '';
    var win = window.open('', '_blank');
    if (!win) { toast('팝업 차단을 해제해 주세요'); return; }
    var chHtml = episodes.map(function (ep) {
      return '<section class="ch">' +
        '<h2>' + ep.epNum + '화. ' + esc(ep.subtitle || '') + '</h2>' +
        '<div class="meta">' + esc(ep.date || '') + ' · ' + DT.i18n.fmtNum(ep.charCount || 0) + '자</div>' +
        '<div class="body">' + esc(ep.content || '') + '</div>' +
      '</section>';
    }).join('');
    var doc = '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">' +
      '<title>' + esc(nv.title) + '</title>' +
      '<style>' +
        'body{font-family:"Apple SD Gothic Neo","Noto Sans KR",serif;max-width:680px;margin:40px auto;padding:0 20px;color:#111;line-height:1.85}' +
        '.cover{text-align:center;padding:80px 20px;border:2px solid #222;border-radius:12px;margin-bottom:48px;page-break-after:always}' +
        '.cover h1{font-size:32px;margin:12px 0}.cover .author{font-size:18px;color:#555;margin-top:24px}' +
        '.ch{margin-bottom:56px;page-break-before:always}.ch h2{border-bottom:1px solid #ccc;padding-bottom:8px}' +
        '.ch .meta{font-size:13px;color:#666;margin-bottom:18px}.ch .body{white-space:pre-wrap;font-size:16px}' +
        '.toolbar{position:sticky;top:10px;text-align:right;margin-bottom:16px}@media print{.toolbar{display:none}}' +
        'button{padding:8px 16px;border-radius:8px;border:1px solid #333;background:#1c50c9;color:#fff;font-weight:700;cursor:pointer}' +
      '</style></head><body>' +
      '<div class="toolbar"><button onclick="window.print()">🖨️ 인쇄 / PDF로 저장</button></div>' +
      '<div class="cover"><div>' + esc(nv.genre || '소설') + '</div><h1>' + esc(nv.title) + '</h1>' +
        (nv.description ? '<p>' + esc(nv.description) + '</p>' : '') +
        (author ? '<div class="author">글쓴이: ' + esc(author) + '</div>' : '') +
      '</div>' + chHtml + '</body></html>';
    win.document.open();
    win.document.write(doc);
    win.document.close();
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
    if (state.active === 'writing') loadWriting();
    if (state.active === 'shop') loadShop();
    if (state.active === 'records') loadRecords();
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
