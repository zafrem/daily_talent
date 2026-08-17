/**
 * Actions_Report.gs — Read-only aggregation for the 기록 tab and /admin/ (§5.9).
 * All results are cached 10 minutes (FR-912). Results are aggregates only —
 * never raw rows for admin summary cards (NFR-403).
 */

/** Cache wrapper. `force` (payload.force) bypasses and refreshes the cache. */
function cachedReport_(key, force, fn) {
  var cache = CacheService.getScriptCache();
  if (!force) {
    var hit = cache.get(key);
    if (hit) {
      var obj = JSON.parse(hit);
      obj.cached = true;
      return obj;
    }
  }
  var data = fn();
  data.generatedAt = isoNow_();
  data.cached = false;
  cache.put(key, JSON.stringify(data), 600);
  return data;
}

/** Monday-based start of the logical week containing dateStr, shifted by weeks. */
function weekStart_(dateStr, weekOffset) {
  var dow = isoDow_(new Date(dateStr + 'T12:00:00+09:00')); // 1=Mon
  var monday = shiftDate_(dateStr, -(dow - 1));
  return shiftDate_(monday, (weekOffset || 0) * 7);
}

/** Group daily rows by date string for O(1) lookup. */
function dailyByDate_() {
  var map = {};
  readObjects_(SHEET.DAILY).forEach(function (r) {
    var d = asDateStr_(r['날짜']);
    (map[d] = map[d] || []).push(r);
  });
  return map;
}

function moodByDate_() {
  var map = {};
  readObjects_(SHEET.MOOD).forEach(function (r) { map[asDateStr_(r['날짜'])] = String(r['기분']); });
  return map;
}

/** done/total(excl. 예외)/rate for a day's rows. rate is null when total is 0. */
function progressOf_(rows) {
  var total = 0, done = 0;
  (rows || []).forEach(function (r) {
    if (String(r['상태']) === STATUS.DAILY.EXCEPTION) return;
    total++;
    if (String(r['상태']) === STATUS.DAILY.DONE) done++;
  });
  return { done: done, total: total, rate: total ? Math.round((done / total) * 100) : null };
}

// ── report.weekly ─────────────────────────────────────────────────────────

function action_reportWeekly(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var offset = payload.weekOffset || 0;
  var key = 'rpt:weekly:' + today + ':' + offset;
  return cachedReport_(key, payload.force, function () {
    var start = weekStart_(today, offset);
    var byDate = dailyByDate_();
    var moods = moodByDate_();
    var ledger = readObjects_(SHEET.LEDGER);
    var boundary = settings['하루경계시각'] || '04:00';

    var days = [];
    var doneSum = 0, totalSum = 0;
    for (var i = 0; i < 7; i++) {
      var d = shiftDate_(start, i);
      var rows = byDate[d] || [];
      var p = progressOf_(rows);
      doneSum += p.done; totalSum += p.total;
      days.push({
        date: d,
        dow: i + 1,
        tasks: rows.map(function (r) {
          return { title: String(r['제목']), title_en: String(r['제목_en'] || ''), status: String(r['상태']) };
        }),
        mood: moods[d] || null,
        done: p.done, total: p.total, rate: p.rate,
        earned: earnedOnDate_(ledger, d, boundary),
        future: d > today
      });
    }

    return {
      start: start,
      end: shiftDate_(start, 6),
      days: days,
      completionRate: totalSum ? Math.round((doneSum / totalSum) * 100) : null,
      weekdayPattern: weekdayPattern_(byDate, today)
    };
  });
}

/** Weekday completion-rate pattern over the last 14 logical days (FR-906). */
function weekdayPattern_(byDate, today) {
  var buckets = {}; // dow → {done,total}
  for (var i = 1; i <= 7; i++) buckets[i] = { done: 0, total: 0 };
  var daysWithData = 0;
  for (var k = 0; k < 14; k++) {
    var d = shiftDate_(today, -k);
    var rows = byDate[d];
    if (!rows || !rows.length) continue;
    var p = progressOf_(rows);
    if (p.total === 0) continue;
    daysWithData++;
    var dow = isoDow_(new Date(d + 'T12:00:00+09:00'));
    buckets[dow].done += p.done;
    buckets[dow].total += p.total;
  }
  var insufficient = daysWithData < 14; // less than ~2 weeks of data
  var pattern = [];
  for (var w = 1; w <= 7; w++) {
    var b = buckets[w];
    pattern.push({ dow: w, rate: b.total ? Math.round((b.done / b.total) * 100) : null });
  }
  return { insufficient: insufficient, pattern: pattern };
}

// ── report.monthly ────────────────────────────────────────────────────────

function action_reportMonthly(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var offset = payload.monthOffset || 0;
  var key = 'rpt:monthly:' + today + ':' + offset;
  return cachedReport_(key, payload.force, function () {
    // Determine month anchor.
    var anchor = new Date(today + 'T12:00:00+09:00');
    anchor.setMonth(anchor.getMonth() + offset);
    var year = Number(Utilities.formatDate(anchor, TZ, 'yyyy'));
    var month = Number(Utilities.formatDate(anchor, TZ, 'MM'));
    var first = year + '-' + pad2_(month) + '-01';
    var daysInMonth = new Date(year, month, 0).getDate();

    var byDate = dailyByDate_();
    var ledger = readObjects_(SHEET.LEDGER);
    var boundary = settings['하루경계시각'] || '04:00';

    // Daily heatmap + monthly totals.
    var heatmap = [];
    var monthEarned = 0;
    for (var day = 1; day <= daysInMonth; day++) {
      var d = year + '-' + pad2_(month) + '-' + pad2_(day);
      var p = progressOf_(byDate[d] || []);
      heatmap.push({ date: d, rate: p.rate, done: p.done, total: p.total, future: d > today });
      monthEarned += earnedOnDate_(ledger, d, boundary);
    }

    // Category completion (FR-907).
    var cat = {};
    Object.keys(byDate).forEach(function (d) {
      if (d.indexOf(year + '-' + pad2_(month)) !== 0) return;
      byDate[d].forEach(function (r) {
        var c = String(r['카테고리'] || '기타');
        if (String(r['상태']) === STATUS.DAILY.EXCEPTION) return;
        cat[c] = cat[c] || { done: 0, total: 0 };
        cat[c].total++;
        if (String(r['상태']) === STATUS.DAILY.DONE) cat[c].done++;
      });
    });
    var categories = Object.keys(cat).map(function (c) {
      return { category: c, done: cat[c].done, total: cat[c].total,
        rate: cat[c].total ? Math.round((cat[c].done / cat[c].total) * 100) : null };
    });

    return {
      year: year, month: month, first: first, daysInMonth: daysInMonth,
      heatmap: heatmap, monthEarned: monthEarned, categories: categories,
      reading: readingSummary_(year, month)
    };
  });
}

/** Reading summary for a month (FR-908). */
function readingSummary_(year, month) {
  var prefix = year + '-' + pad2_(month);
  var count = 0, chars = 0, granted = 0;
  var recent = [];
  readObjects_(SHEET.READING).forEach(function (r) {
    if (asDateStr_(r['날짜']).indexOf(prefix) !== 0) return;
    count++;
    chars += Number(r['글자수']) || 0;
    granted += Number(r['지급달란트']) || 0;
    recent.push({
      date: asDateStr_(r['날짜']), title: String(r['책제목'] || ''),
      author: String(r['저자'] || ''), feedback: String(r['피드백'] || ''),
      charCount: Number(r['글자수']) || 0
    });
  });
  recent = recent.reverse().slice(0, 5);
  return { count: count, chars: chars, granted: granted, recent: recent };
}

// ── report.summary (admin) ──────────────────────────────────────────────

function action_reportSummary(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var key = 'rpt:summary:' + today;
  return cachedReport_(key, payload.force, function () {
    var boundary = settings['하루경계시각'] || '04:00';
    var ledger = readObjects_(SHEET.LEDGER);
    var yearMonth = today.slice(0, 7);

    // Month earned (구분 획득) and balance.
    var monthEarned = 0, bal = 0;
    ledger.forEach(function (r) {
      bal += Number(r['수량']) || 0;
      if (String(r['구분']) === STATUS.LEDGER.EARN) {
        var at = r['일시'] instanceof Date ? r['일시'] : new Date(r['일시']);
        if (!isNaN(at.getTime()) && logicalDate_(at, boundary).indexOf(yearMonth) === 0) {
          monthEarned += Number(r['수량']) || 0;
        }
      }
    });

    // This week's completion rate.
    var byDate = dailyByDate_();
    var start = weekStart_(today, 0);
    var doneSum = 0, totalSum = 0;
    for (var i = 0; i < 7; i++) {
      var p = progressOf_(byDate[shiftDate_(start, i)] || []);
      doneSum += p.done; totalSum += p.total;
    }

    // Pending queues (FR-909).
    var pendingExceptions = readObjects_(SHEET.EXCEPTION).filter(function (r) {
      return String(r['상태']) === STATUS.EXCEPTION.PENDING;
    }).length;
    var pendingPurchases = readObjects_(SHEET.PURCHASE).filter(function (r) {
      return String(r['상태']) === STATUS.PURCHASE.PENDING;
    }).length;

    return {
      childName: settings['아이이름'] || '',
      monthEarned: monthEarned,
      balance: bal,
      weeklyCompletionRate: totalSum ? Math.round((doneSum / totalSum) * 100) : null,
      streak: computeStreak_(settings),
      pendingExceptions: pendingExceptions,
      pendingPurchases: pendingPurchases,
      spreadsheetUrl: ss_().getUrl()
    };
  });
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
