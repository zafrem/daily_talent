/**
 * Setup.gs — One-time / idempotent setup helpers (NFR-505).
 *
 * Run `setupSheets` once from the Apps Script editor after setting the
 * SPREADSHEET_ID and SHARED_SECRET script properties. It (re)creates every
 * sheet with the correct headers and seeds default settings + sample rows.
 */

function setupSheets() {
  var ss = ss_();
  Object.keys(COLUMNS).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    var cols = COLUMNS[name];
    // Ensure header row matches the schema (non-destructive to data rows).
    var header = sh.getRange(1, 1, 1, cols.length).getValues()[0];
    var needsHeader = false;
    for (var i = 0; i < cols.length; i++) {
      if (header[i] !== cols[i]) { needsHeader = true; break; }
    }
    if (needsHeader) {
      sh.getRange(1, 1, 1, cols.length).setValues([cols]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, cols.length).setFontWeight('bold');
    }
  });

  seedSettings_();
  seedSamples_();

  // Remove the default "Sheet1" if empty and unused.
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);

  SpreadsheetApp.getActiveSpreadsheet && Logger.log('setupSheets complete.');
}

/** Seed default settings only for keys that are missing. */
function seedSettings_() {
  var existing = readSettings_();
  var toAdd = DEFAULT_SETTINGS.filter(function (row) {
    return !(row[0] in existing);
  }).map(function (row) { return row; });
  if (toAdd.length) appendRows_(SHEET.SETTINGS, toAdd);
}

/** Seed a couple of example templates and shop items if those sheets are empty. */
function seedSamples_() {
  if (readObjects_(SHEET.TEMPLATES).length === 0) {
    appendRows_(SHEET.TEMPLATES, [
      ['T001', '이불 정리하기', 'Make the bed', '생활', '1234567', 5, '', true],
      ['T002', '수학 숙제', 'Math homework', '숙제', '12345', 10, '19:00', true],
      ['T003', '책 읽기', 'Read a book', '독서', '1234567', 5, '', true],
      ['T004', '방 정리', 'Tidy the room', '할일', '1357', 5, '', true]
    ]);
  }
  if (readObjects_(SHEET.SHOP).length === 0) {
    appendRows_(SHEET.SHOP, [
      ['S001', '아이스크림 쿠폰', 'Ice cream coupon', 30, -1, true],
      ['S002', '게임 30분', '30 min game time', 50, -1, true],
      ['S003', '주말 영화', 'Weekend movie', 120, -1, true]
    ]);
  }
}

/**
 * Install the time-based and edit triggers (§8). Safe to re-run; it clears
 * previously installed project triggers for these handlers first.
 */
function installTriggers() {
  var handlers = {
    'generateDailyTasks': true,
    'closeYesterday': true,
    'backupSpreadsheet': true,
    'onParentEdit': true
  };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('generateDailyTasks').timeBased().atHour(4).everyDays(1).create();
  ScriptApp.newTrigger('closeYesterday').timeBased().atHour(4).nearMinute(5).everyDays(1).create();
  ScriptApp.newTrigger('backupSpreadsheet').timeBased().onMonthDay(1).atHour(3).create();
  ScriptApp.newTrigger('onParentEdit')
    .forSpreadsheet(requireProp_(PROP.SPREADSHEET_ID))
    .onEdit()
    .create();

  Logger.log('installTriggers complete.');
}
