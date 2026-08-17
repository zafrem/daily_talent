/**
 * Triggers.gs — Scheduled batch jobs and the installable edit trigger (§8).
 */

/** 04:00 daily — create today's rows from templates (idempotent, FR-101/102). */
function generateDailyTasks() {
  withLock_(function () {
    var settings = readSettings_();
    ensureDailyTasks_(today_(settings), settings);
  });
}

/**
 * Create daily rows for `dateStr` if they don't already exist. Snapshots title
 * and talent so later template edits never rewrite history (§4.1 note).
 */
function ensureDailyTasks_(dateStr, settings) {
  var existing = {};
  todaysTasks_(dateStr).forEach(function (r) { existing[String(r['템플릿id'])] = true; });

  var dow = isoDow_(new Date(dateStr + 'T12:00:00+09:00'));
  var newRows = [];
  readObjects_(SHEET.TEMPLATES).forEach(function (t) {
    var active = t['활성'] === true || String(t['활성']).toUpperCase() === 'TRUE';
    if (!active) return;
    var rule = String(t['요일규칙'] || '');
    if (rule.indexOf(String(dow)) === -1) return;
    var tid = String(t['템플릿id']);
    if (existing[tid]) return; // FR-102 no duplicates
    var cols = COLUMNS[SHEET.DAILY];
    var obj = {
      '날짜': dateStr,
      '인스턴스id': dateStr + '-' + tid,
      '템플릿id': tid,
      '제목': String(t['제목'] || ''),
      '제목_en': String(t['제목_en'] || ''),
      '카테고리': String(t['카테고리'] || ''),
      '달란트': Number(t['달란트']) || 0,
      '마감시각': String(t['마감시각'] || ''),
      '상태': STATUS.DAILY.PENDING,
      '완료시각_서버': '',
      '완료시각_기기': ''
    };
    newRows.push(cols.map(function (c) { return obj[c]; }));
  });
  if (newRows.length) appendRows_(SHEET.DAILY, newRows);
  return newRows.length;
}

/**
 * 04:05 daily — finalize yesterday: pending/未완료 → 마감초과, then evaluate the
 * consecutive-completion streak and grant the bonus on each 7-day multiple.
 */
function closeYesterday() {
  withLock_(function () {
    var settings = readSettings_();
    var yesterday = shiftDate_(today_(settings), -1);

    var rows = readObjects_(SHEET.DAILY);
    rows.forEach(function (r) {
      if (asDateStr_(r['날짜']) !== yesterday) return;
      if (String(r['상태']) === STATUS.DAILY.PENDING) {
        r['상태'] = STATUS.DAILY.OVERDUE;
        writeObjectRow_(SHEET.DAILY, r);
      }
    });

    grantStreakBonusIfDue_(settings, yesterday);
  });
}

/** Grant the streak bonus once when the streak hits a multiple of 7 (FR-109). */
function grantStreakBonusIfDue_(settings, dayStr) {
  var streak = computeStreak_(settings, dayStr);
  if (streak <= 0 || streak % 7 !== 0) return;

  var ref = 'bonus-' + dayStr;
  var already = find_(readObjects_(SHEET.LEDGER), function (r) { return String(r['참조id']) === ref; });
  if (already) return; // idempotent

  var bonus = settingNum_(settings, '연속달성보너스', 20);
  if (bonus <= 0) return;
  ledgerAppend_({
    kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.BONUS,
    reason: streak + '일 연속 달성 보너스', amount: bonus, ref: ref
  });
}

/**
 * Count consecutive fully-completed days ending at `endDate` (default: today).
 * - 예외-only days maintain the streak without incrementing (FR-603/604).
 * - Days with pending/overdue tasks break it (today is allowed to be in
 *   progress and does not break a prior streak).
 * - Days with no generated rows (before the app existed) stop the walk.
 */
function computeStreak_(settings, endDate) {
  var today = today_(settings);
  var end = endDate || today;
  var streak = 0;
  for (var i = 0; i < 90; i++) {
    var d = shiftDate_(end, -i);
    var rows = todaysTasks_(d);
    if (rows.length === 0) {
      if (d === today) continue; // today may not be generated yet
      break;
    }
    var nonEx = rows.filter(function (r) { return String(r['상태']) !== STATUS.DAILY.EXCEPTION; });
    if (nonEx.length === 0) continue; // exception-only day: maintain
    var allDone = nonEx.every(function (r) { return String(r['상태']) === STATUS.DAILY.DONE; });
    if (allDone) { streak++; continue; }
    if (d === today) continue; // in-progress today doesn't break the past
    break;
  }
  return streak;
}

/** 1st of month 03:00 — copy the spreadsheet into 백업/, prune >12 months. */
function backupSpreadsheet() {
  var settings = readSettings_();
  var name = '백업_' + Utilities.formatDate(new Date(), TZ, 'yyyyMM');
  var folder = driveSub_('백업');

  // Skip if this month's backup already exists (idempotent).
  if (folder.getFilesByName(name).hasNext()) return;

  var src = DriveApp.getFileById(requireProp_(PROP.SPREADSHEET_ID));
  src.makeCopy(name, folder);

  // Prune backups older than 12 months (FR-1003).
  var cutoff = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000);
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (/^백업_\d{6}$/.test(f.getName()) && f.getDateCreated() < cutoff) {
      f.setTrashed(true);
    }
  }
}

/**
 * Installable edit trigger (§8). Reacts to the parent editing status columns:
 *  - 구매내역.상태 → 취소  : refund to ledger (FR-307)
 *  - 예외요청.상태 → 승인  : flip that date's daily rows to 예외 (FR-603)
 */
function onParentEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var name = sh.getName();

  if (name === SHEET.PURCHASE) return handlePurchaseEdit_(e, sh);
  if (name === SHEET.EXCEPTION) return handleExceptionEdit_(e, sh);
}

function handlePurchaseEdit_(e, sh) {
  var statusCol = COLUMNS[SHEET.PURCHASE].indexOf('상태') + 1;
  if (e.range.getColumn() !== statusCol) return;
  var newVal = String(e.value || '');
  if (newVal !== STATUS.PURCHASE.CANCELLED) return;

  var rowNum = e.range.getRow();
  if (rowNum < 2) return;
  var values = sh.getRange(rowNum, 1, 1, COLUMNS[SHEET.PURCHASE].length).getValues()[0];
  var rec = {};
  COLUMNS[SHEET.PURCHASE].forEach(function (c, i) { rec[c] = values[i]; });

  // Refund only once: skip if a refund row for this purchase already exists.
  var ref = 'refund-' + String(rec['구매id']);
  var already = find_(readObjects_(SHEET.LEDGER), function (r) { return String(r['참조id']) === ref; });
  if (already) return;

  ledgerAppend_({
    kind: STATUS.LEDGER.CANCEL, source: STATUS.SOURCE.SHOP,
    reason: '구매 취소 환급: ' + String(rec['상품명'] || ''),
    amount: Number(rec['가격']) || 0, ref: ref
  });
}

function handleExceptionEdit_(e, sh) {
  var statusCol = COLUMNS[SHEET.EXCEPTION].indexOf('상태') + 1;
  if (e.range.getColumn() !== statusCol) return;
  if (String(e.value || '') !== STATUS.EXCEPTION.APPROVED) return;

  var rowNum = e.range.getRow();
  if (rowNum < 2) return;
  var values = sh.getRange(rowNum, 1, 1, COLUMNS[SHEET.EXCEPTION].length).getValues()[0];
  var rec = {};
  COLUMNS[SHEET.EXCEPTION].forEach(function (c, i) { rec[c] = values[i]; });
  var target = rec['대상날짜'] instanceof Date ? fmtDate_(rec['대상날짜']) : String(rec['대상날짜']);

  // Flip that date's daily rows to 예외 (FR-603).
  var rows = readObjects_(SHEET.DAILY);
  rows.forEach(function (r) {
    if (asDateStr_(r['날짜']) !== target) return;
    if (String(r['상태']) === STATUS.DAILY.EXCEPTION) return;
    r['상태'] = STATUS.DAILY.EXCEPTION;
    writeObjectRow_(SHEET.DAILY, r);
  });
}
