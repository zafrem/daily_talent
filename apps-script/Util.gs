/**
 * Util.gs — Shared helpers: time/day-boundary math, batch sheet I/O,
 * JSON responses, locking, dedup cache, and logging.
 */

var TZ = 'Asia/Seoul';

/** ISO-8601 with KST offset, e.g. 2026-08-17T09:12:33+09:00. */
function isoNow_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function fmtDate_(date) {
  return Utilities.formatDate(date, TZ, 'yyyy-MM-dd');
}

/**
 * The "logical date" of an instant, applying the day boundary (§1.3, 하루경계).
 * Instants before the boundary time belong to the previous calendar day.
 * @param {Date} instant
 * @param {string} boundary "HH:mm"
 * @return {string} yyyy-MM-dd
 */
function boundaryHM_(boundary) {
  // Google Sheets returns a time cell ("04:00") as a Date, not a string.
  // Reading/formatting both in TZ cancels the historical 1899 offset, so the
  // hour/minute come out as displayed. Fall back to parsing an "HH:mm" string.
  if (boundary instanceof Date && !isNaN(boundary.getTime())) {
    return {
      h: Number(Utilities.formatDate(boundary, TZ, 'H')) || 0,
      m: Number(Utilities.formatDate(boundary, TZ, 'm')) || 0
    };
  }
  var parts = String(boundary || '04:00').split(':');
  return { h: Number(parts[0]) || 0, m: Number(parts[1]) || 0 };
}

/** Normalize a time cell to an "HH:mm" string; '' stays '' (no time set). */
function hhmmStr_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (v instanceof Date && !isNaN(v.getTime())) return Utilities.formatDate(v, TZ, 'HH:mm');
  return String(v).trim();
}

function logicalDate_(instant, boundary) {
  var hm = boundaryHM_(boundary);
  var bh = hm.h;
  var bm = hm.m;
  var h = Number(Utilities.formatDate(instant, TZ, 'H'));
  var m = Number(Utilities.formatDate(instant, TZ, 'm'));
  var shifted = new Date(instant.getTime());
  if (h < bh || (h === bh && m < bm)) {
    shifted = new Date(instant.getTime() - 24 * 60 * 60 * 1000);
  }
  return Utilities.formatDate(shifted, TZ, 'yyyy-MM-dd');
}

/** Today's logical date given a settings map. */
function today_(settings) {
  return logicalDate_(new Date(), settings['하루경계시각'] || '04:00');
}

/** Day-of-week where 월=1 … 일=7 (matches 요일규칙, §4.1). */
function isoDow_(date) {
  var d = date.getDay(); // 0=Sun..6=Sat
  return d === 0 ? 7 : d;
}

function uuid_() {
  return Utilities.getUuid();
}

/** Non-space character count (FR-207). */
function countChars_(s) {
  if (!s) return 0;
  return String(s).replace(/\s/g, '').length;
}

// ── Sheet I/O (batch only, §7.5 배치 I/O) ──────────────────────────────

/** Read a sheet as array of objects keyed by its header row. */
function readObjects_(name) {
  var sh = ensureSheet_(name);
  var range = sh.getDataRange();
  var values = range.getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var obj = { _row: r + 1 }; // 1-based sheet row number
    for (var c = 0; c < headers.length; c++) obj[headers[c]] = row[c];
    out.push(obj);
  }
  return out;
}

/** Auto-create a known schema sheet if it doesn't exist yet (smooth upgrades). */
function ensureSheet_(name) {
  var s = ss_().getSheetByName(name);
  if (s) return s;
  var cols = COLUMNS[name];
  if (!cols) throw new Error('Sheet not found: ' + name);
  s = ss_().insertSheet(name);
  s.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  s.setFrozenRows(1);
  return s;
}

/** Append one object as a row, ordered by the sheet's known column list. */
function appendObject_(name, obj) {
  var cols = COLUMNS[name];
  var row = cols.map(function (c) { return obj[c] === undefined ? '' : obj[c]; });
  ensureSheet_(name).appendRow(row);
  return row;
}

/** Append many rows at once. */
function appendRows_(name, rows) {
  if (!rows.length) return;
  var sh = ensureSheet_(name);
  var start = sh.getLastRow() + 1;
  sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

/** Overwrite a single object's row (by _row) using the sheet column order. */
function writeObjectRow_(name, obj) {
  var cols = COLUMNS[name];
  var row = cols.map(function (c) { return obj[c] === undefined ? '' : obj[c]; });
  ensureSheet_(name).getRange(obj._row, 1, 1, row.length).setValues([row]);
}

/** Settings sheet → { key: value } map. */
function readSettings_() {
  var rows = readObjects_(SHEET.SETTINGS);
  var map = {};
  rows.forEach(function (r) { map[String(r['키'])] = r['값']; });
  return map;
}

// ── Balance (AD-03, FR-301) ────────────────────────────────────────────

/** Current balance = SUM(수량) over the ledger. */
function balance_() {
  var rows = readObjects_(SHEET.LEDGER);
  var sum = 0;
  for (var i = 0; i < rows.length; i++) {
    var n = Number(rows[i]['수량']);
    if (!isNaN(n)) sum += n;
  }
  return sum;
}

function ledgerAppend_(entry) {
  appendObject_(SHEET.LEDGER, {
    '일시': entry.at || isoNow_(),
    '구분': entry.kind,
    '사유': entry.reason || '',
    '출처': entry.source || '',
    '수량': entry.amount,
    '참조id': entry.ref || ''
  });
}

// ── Concurrency & dedup (§7.5) ─────────────────────────────────────────

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new AppError_('LOCK_TIMEOUT', '지금 다른 작업이 진행 중이에요. 잠깐 뒤 다시 해봐요');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Returns true if this requestId was already handled within the window. */
function isDuplicate_(requestId) {
  if (!requestId) return false;
  var cache = CacheService.getScriptCache();
  var key = 'req:' + requestId;
  if (cache.get(key)) return true;
  cache.put(key, '1', 600); // 10 minutes
  return false;
}

// ── Errors & responses (§7.1) ──────────────────────────────────────────

/** Typed application error carrying an API error code. */
function AppError_(code, message) {
  this.code = code;
  this.message = message || code;
  this.isAppError = true;
}

function ok_(data) {
  return json_({ ok: true, data: data || {}, serverTime: isoNow_() });
}

function err_(code, message) {
  return json_({ ok: false, error: code, message: message || code, serverTime: isoNow_() });
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── Event log (§4.1 이벤트로그, NFR-405) ───────────────────────────────

function logEvent_(action, requestId, result, payloadObj) {
  try {
    appendObject_(SHEET.EVENTLOG, {
      '서버시각': isoNow_(),
      '액션': action || '',
      '요청id': requestId || '',
      '결과': result,
      '페이로드': payloadObj ? JSON.stringify(payloadObj) : ''
    });
  } catch (e) {
    // Never let logging failure break the request path.
  }
}
