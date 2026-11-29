/**
 * Actions_Child.gs — Handlers for the child PWA (§7.2).
 * Each handler receives (payload, body) and returns a plain object (the `data`
 * field). Throw AppError_ to produce an API error response.
 */

// ── helpers local to actions ──────────────────────────────────────────

function asDateStr_(v) {
  if (v instanceof Date) return fmtDate_(v);
  return String(v || '');
}

/** Ledger timestamp for a completion: real now for today, else the task day's
 *  noon so a past check-off is attributed to its own logical date. */
function ledgerAt_(dateStr, today) {
  return dateStr === today ? isoNow_() : dateStr + 'T12:00:00+09:00';
}

function deadlinePassed_(dateStr, hhmm) {
  hhmm = hhmmStr_(hhmm);
  if (!hhmm) return false;
  var deadline = new Date(dateStr + 'T' + hhmm + ':00+09:00');
  if (isNaN(deadline.getTime())) return false;
  return Date.now() > deadline.getTime();
}

/** Serialize a daily row for the client. */
function serializeTask_(row) {
  return {
    instanceId: String(row['인스턴스id']),
    templateId: String(row['템플릿id']),
    title: String(row['제목'] || ''),
    title_en: String(row['제목_en'] || ''),
    category: String(row['카테고리'] || ''),
    talent: Number(row['달란트']) || 0,
    deadline: hhmmStr_(row['마감시각']),
    status: String(row['상태'] || STATUS.DAILY.PENDING),
    completedAt: row['완료시각_서버'] ? String(row['완료시각_서버']) : null
  };
}

function todaysTasks_(dateStr) {
  return readObjects_(SHEET.DAILY).filter(function (r) {
    return asDateStr_(r['날짜']) === dateStr;
  });
}

/** Sum of ledger 획득 amounts on a given logical date. */
function earnedOnDate_(ledgerRows, dateStr, boundary) {
  var sum = 0;
  ledgerRows.forEach(function (r) {
    if (String(r['구분']) !== STATUS.LEDGER.EARN) return;
    var at = r['일시'] instanceof Date ? r['일시'] : new Date(r['일시']);
    if (isNaN(at.getTime())) return;
    if (logicalDate_(at, boundary) === dateStr) sum += Number(r['수량']) || 0;
  });
  return sum;
}

/** done / total (excluding 예외) for a date's daily rows. */
function dayProgress_(dateStr) {
  var rows = todaysTasks_(dateStr);
  var total = 0, done = 0;
  rows.forEach(function (r) {
    var st = String(r['상태']);
    if (st === STATUS.DAILY.EXCEPTION) return; // excluded from denominator (FR-604)
    total++;
    if (st === STATUS.DAILY.DONE) done++;
  });
  return { total: total, done: done };
}

// ── bootstrap ──────────────────────────────────────────────────────────

function action_bootstrap(payload, body) {
  var settings = readSettings_();
  var boundary = settings['하루경계시각'] || '04:00';
  var today = today_(settings);

  // Self-heal: make sure today's rows exist even if the 04:00 trigger hasn't
  // run yet (idempotent — respects FR-102). Locked so two concurrent bootstraps
  // can't both create the rows.
  withLock_(function () { ensureDailyTasks_(today, settings); });

  var tasks = todaysTasks_(today).map(serializeTask_);
  var ledger = readObjects_(SHEET.LEDGER);
  var bal = 0;
  ledger.forEach(function (r) { bal += Number(r['수량']) || 0; });

  // today's mood
  var mood = null;
  readObjects_(SHEET.MOOD).forEach(function (r) {
    if (asDateStr_(r['날짜']) === today) mood = { mood: String(r['기분']), note: String(r['메모'] || '') };
  });

  // last 3 logical days (including today)
  var last3 = [];
  for (var i = 0; i < 3; i++) {
    var d = shiftDate_(today, -i);
    var prog = dayProgress_(d);
    last3.push({
      date: d,
      dow: isoDow_(new Date(d + 'T12:00:00+09:00')),
      done: prog.done,
      total: prog.total,
      earned: earnedOnDate_(ledger, d, boundary)
    });
  }

  return {
    settings: publicSettings_(settings),
    today: today,
    tasks: tasks,
    balance: bal,
    mood: mood,
    last3: last3,
    streak: computeStreak_(settings)
  };
}

/** Only expose settings the child UI needs — never dump the whole sheet. */
function publicSettings_(settings) {
  return {
    childName: settings['아이이름'] || '',
    dayBoundary: hhmmStr_(settings['하루경계시각']) || '04:00',
    readingBase: settingNum_(settings, '독서기본달란트', 1),
    readingPer100: settingNum_(settings, '독서100자당달란트', 10),
    readingDailyCap: settingNum_(settings, '독서일일상한', 30),
    diaryBase: settingNum_(settings, '일기기본달란트', 2),
    diaryPer100: settingNum_(settings, '일기100자당달란트', 5),
    diaryDailyCap: settingNum_(settings, '일기일일상한', 15),
    novelBase: settingNum_(settings, '소설기본달란트', 2),
    novelPer300: settingNum_(settings, '소설300자당달란트', 5),
    novelDailyCap: settingNum_(settings, '소설일일상한', 20),
    doodleDailyCap: settingNum_(settings, '낙서일일상한', 10),
    defaultLang: settings['기본언어'] || 'ko',
    defaultTheme: settings['기본테마'] || 'blue',
    streakBonus: settingNum_(settings, '연속달성보너스', 20)
  };
}

// ── day.load (date navigation: review yesterday / plan tomorrow) ─────────

/**
 * Load one logical day's tasks. Past/today read the materialized rows; future
 * dates return a non-persisted preview built from templates so the child can
 * plan ahead. Only today is editable (FR: no completing other days).
 */
function action_dayLoad(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var boundary = settings['하루경계시각'] || '04:00';
  var date = String(payload.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError_('BAD_REQUEST', '날짜 형식이 올바르지 않아요');

  var isToday = date === today;
  var isFuture = date > today;
  var tasks, mood = null;

  if (isFuture) {
    tasks = previewTasks_(date);
  } else {
    if (isToday) withLock_(function () { ensureDailyTasks_(date, settings); });
    tasks = todaysTasks_(date).map(serializeTask_);
    readObjects_(SHEET.MOOD).forEach(function (r) {
      if (asDateStr_(r['날짜']) === date) mood = { mood: String(r['기분']), note: String(r['메모'] || '') };
    });
  }

  return {
    date: date,
    isToday: isToday,
    isFuture: isFuture,
    isPast: date < today,
    editable: !isFuture,        // today + past: checkable; future: view-only
    moodEditable: isToday,      // mood is "today's feeling" only
    dow: isoDow_(new Date(date + 'T12:00:00+09:00')),
    tasks: tasks,
    mood: mood,
    earned: earnedOnDate_(readObjects_(SHEET.LEDGER), date, boundary)
  };
}

/** Non-persisted preview rows from active templates matching a date's weekday. */
function previewTasks_(dateStr) {
  var dow = isoDow_(new Date(dateStr + 'T12:00:00+09:00'));
  var out = [];
  readObjects_(SHEET.TEMPLATES).forEach(function (t) {
    var active = t['활성'] === true || String(t['활성']).toUpperCase() === 'TRUE';
    if (!active) return;
    if (String(t['요일규칙'] || '').indexOf(String(dow)) === -1) return;
    var tid = String(t['템플릿id']);
    out.push(serializeTask_({
      '인스턴스id': dateStr + '-' + tid, '템플릿id': tid,
      '제목': t['제목'], '제목_en': t['제목_en'], '카테고리': t['카테고리'],
      '달란트': t['달란트'], '마감시각': t['마감시각'],
      '상태': STATUS.DAILY.PENDING, '완료시각_서버': ''
    }));
  });
  return out;
}

// ── task.complete / uncomplete ─────────────────────────────────────────

function action_taskComplete(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var rows = readObjects_(SHEET.DAILY);
  var row = find_(rows, function (r) { return String(r['인스턴스id']) === String(payload.instanceId); });
  if (!row) throw new AppError_('NOT_FOUND', '할일을 찾지 못했어요');

  var dateStr = asDateStr_(row['날짜']);
  // Future tasks are view-only — they can't be checked off ahead of time.
  if (dateStr > today) throw new AppError_('FORBIDDEN', '아직 하지 않은 날의 할일이에요');

  var st = String(row['상태']);
  if (st === STATUS.DAILY.DONE) {
    return { instanceId: String(row['인스턴스id']), status: st, granted: 0, balance: balance_() };
  }

  // Deadline is informational only (for notifications) — it never blocks
  // completion or withholds talent. Completing always earns. Past days may be
  // checked off later; the earn is dated to the task's own day.
  var talent = Number(row['달란트']) || 0;
  var now = isoNow_();
  row['상태'] = STATUS.DAILY.DONE;
  row['완료시각_서버'] = now;
  row['완료시각_기기'] = payload.deviceTime || '';
  writeObjectRow_(SHEET.DAILY, row);

  if (talent > 0) {
    ledgerAppend_({
      kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.TASK,
      reason: String(row['제목'] || ''), amount: talent, ref: String(row['인스턴스id']),
      at: ledgerAt_(dateStr, today)
    });
  }

  return {
    instanceId: String(row['인스턴스id']),
    status: STATUS.DAILY.DONE,
    granted: talent,
    balance: balance_(),
    completedAt: now
  };
}

function action_taskUncomplete(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var rows = readObjects_(SHEET.DAILY);
  var row = find_(rows, function (r) { return String(r['인스턴스id']) === String(payload.instanceId); });
  if (!row) throw new AppError_('NOT_FOUND', '할일을 찾지 못했어요');

  // Today or past completions may be undone; future days are view-only.
  var dateStr = asDateStr_(row['날짜']);
  if (dateStr > today) throw new AppError_('FORBIDDEN', '아직 하지 않은 날의 할일이에요');
  if (String(row['상태']) !== STATUS.DAILY.DONE) {
    return { instanceId: String(row['인스턴스id']), status: String(row['상태']), balance: balance_() };
  }

  var talent = Number(row['달란트']) || 0;
  row['상태'] = STATUS.DAILY.PENDING;
  row['완료시각_서버'] = '';
  row['완료시각_기기'] = '';
  writeObjectRow_(SHEET.DAILY, row);

  if (talent > 0) {
    ledgerAppend_({
      kind: STATUS.LEDGER.CANCEL, source: STATUS.SOURCE.TASK,
      reason: '완료 취소: ' + String(row['제목'] || ''), amount: -talent, ref: String(row['인스턴스id']),
      at: ledgerAt_(dateStr, today)
    });
  }

  return { instanceId: String(row['인스턴스id']), status: STATUS.DAILY.PENDING, balance: balance_() };
}

// ── mood ────────────────────────────────────────────────────────────────

function action_moodSet(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var valid = { '아주좋음': 1, '좋음': 1, '보통': 1, '안좋음': 1 };
  if (!valid[payload.mood]) throw new AppError_('BAD_REQUEST', '기분 값이 올바르지 않아요');

  var rows = readObjects_(SHEET.MOOD);
  var row = find_(rows, function (r) { return asDateStr_(r['날짜']) === today; });
  if (row) {
    row['기분'] = payload.mood;
    row['메모'] = payload.note || '';
    writeObjectRow_(SHEET.MOOD, row);
  } else {
    appendObject_(SHEET.MOOD, { '날짜': today, '기분': payload.mood, '메모': payload.note || '' });
  }
  return { date: today, mood: payload.mood };
}

// ── reading ──────────────────────────────────────────────────────────────

function action_readingCreate(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var base = settingNum_(settings, '독서기본달란트', 1);
  var per100 = settingNum_(settings, '독서100자당달란트', 10);
  var cap = settingNum_(settings, '독서일일상한', 30);

  var charCount = countChars_(payload.feedback);
  var computed = base + Math.floor(charCount / 100) * per100;

  // Apply daily cap (FR-204/205: record still saved even at/over cap).
  var todayTotal = 0;
  readObjects_(SHEET.READING).forEach(function (r) {
    if (asDateStr_(r['날짜']) === today) todayTotal += Number(r['지급달란트']) || 0;
  });
  var granted = computed;
  if (cap > 0) granted = Math.max(0, Math.min(computed, cap - todayTotal));

  var recordId = uuid_();
  appendObject_(SHEET.READING, {
    '기록id': recordId, '일시': isoNow_(), '날짜': today,
    '책제목': payload.title || '', '저자': payload.author || '',
    '페이지': payload.pages || '', '피드백': payload.feedback || '',
    '글자수': charCount, '지급달란트': granted
  });

  if (granted > 0) {
    ledgerAppend_({
      kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.READING,
      reason: '독서: ' + (payload.title || ''), amount: granted, ref: recordId
    });
  }

  return {
    recordId: recordId,
    charCount: charCount,
    granted: granted,
    dailyTotal: todayTotal + granted,
    dailyCap: cap,
    balance: balance_()
  };
}

function action_readingList(payload) {
  var limit = payload.limit || 30;
  var rows = readObjects_(SHEET.READING);
  var items = rows.map(function (r) {
    return {
      recordId: String(r['기록id']),
      at: String(r['일시']),
      date: asDateStr_(r['날짜']),
      title: String(r['책제목'] || ''),
      author: String(r['저자'] || ''),
      pages: String(r['페이지'] || ''),
      feedback: String(r['피드백'] || ''),
      charCount: Number(r['글자수']) || 0,
      granted: Number(r['지급달란트']) || 0
    };
  }).reverse().slice(0, limit);
  return { items: items };
}

// ── diary ────────────────────────────────────────────────────────────────

function action_diarySave(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var base = settingNum_(settings, '일기기본달란트', 2);
  var per100 = settingNum_(settings, '일기100자당달란트', 5);
  var cap = settingNum_(settings, '일기일일상한', 15);

  var content = String(payload.content || '');
  var charCount = countChars_(content);
  if (charCount === 0) throw new AppError_('BAD_REQUEST', '일기 내용을 적어주세요');

  var computed = base + Math.floor(charCount / 100) * per100;
  var rows = readObjects_(SHEET.DIARY);
  var todayTotal = 0;
  rows.forEach(function (r) {
    if (asDateStr_(r['날짜']) === today) todayTotal += Number(r['지급달란트']) || 0;
  });

  var existing = payload.diaryId
    ? find_(rows, function (r) { return String(r['일기id']) === String(payload.diaryId); })
    : null;

  var granted = 0;
  var diaryId;
  if (existing) {
    diaryId = String(existing['일기id']);
    var prevGranted = Number(existing['지급달란트']) || 0;
    var otherToday = Math.max(0, todayTotal - prevGranted);
    var newTotalForEntry = cap > 0 ? Math.max(0, Math.min(computed, cap - otherToday)) : computed;
    var delta = Math.max(0, newTotalForEntry - prevGranted);
    granted = delta;

    existing['일시'] = isoNow_();
    existing['날씨'] = payload.weather || existing['날씨'] || '맑음';
    existing['기분'] = payload.mood || existing['기분'] || '좋음';
    existing['제목'] = payload.title || '';
    existing['내용'] = content;
    existing['글자수'] = charCount;
    existing['지급달란트'] = prevGranted + delta;
    writeObjectRow_(SHEET.DIARY, existing);
  } else {
    diaryId = uuid_();
    granted = cap > 0 ? Math.max(0, Math.min(computed, cap - todayTotal)) : computed;
    appendObject_(SHEET.DIARY, {
      '일기id': diaryId,
      '일시': isoNow_(),
      '날짜': payload.date || today,
      '날씨': payload.weather || '맑음',
      '기분': payload.mood || '좋음',
      '제목': payload.title || '',
      '내용': content,
      '글자수': charCount,
      '지급달란트': granted,
      '부모답글': ''
    });
  }

  if (granted > 0) {
    ledgerAppend_({
      kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.DIARY,
      reason: '일기: ' + (payload.title || today), amount: granted, ref: diaryId
    });
  }

  return {
    diaryId: diaryId,
    charCount: charCount,
    granted: granted,
    dailyTotal: todayTotal + granted,
    dailyCap: cap,
    balance: balance_()
  };
}

function action_diaryList(payload) {
  var limit = Math.min(Number(payload.limit) || 15, 50);
  var offset = Math.max(Number(payload.offset) || 0, 0);
  var all = readObjects_(SHEET.DIARY).reverse();
  var slice = all.slice(offset, offset + limit);
  var items = slice.map(function (r) {
    return {
      diaryId: String(r['일기id']),
      at: String(r['일시']),
      date: asDateStr_(r['날짜']),
      weather: String(r['날씨'] || '맑음'),
      mood: String(r['기분'] || ''),
      title: String(r['제목'] || ''),
      content: String(r['내용'] || ''),
      charCount: Number(r['글자수']) || 0,
      granted: Number(r['지급달란트']) || 0,
      parentReply: String(r['부모답글'] || '')
    };
  });
  return {
    items: items,
    total: all.length,
    hasMore: offset + limit < all.length
  };
}

// ── novel (chunked / Drive-backed storage for long AI stories) ───────────

function action_novelList() {
  var novels = readObjects_(SHEET.NOVEL).map(function (r) {
    return {
      novelId: String(r['소설id']),
      createdAt: String(r['생성일시'] || ''),
      updatedAt: String(r['수정일시'] || ''),
      title: String(r['제목'] || ''),
      genre: String(r['장르'] || ''),
      description: String(r['설명'] || ''),
      coverColor: String(r['표지색상'] || 'blue'),
      status: String(r['상태'] || STATUS.NOVEL.ONGOING),
      episodeCount: Number(r['총회차']) || 0,
      totalChars: Number(r['총글자수']) || 0,
      parentReview: String(r['부모감상평'] || '')
    };
  }).reverse();
  return { items: novels };
}

function action_novelCreate(payload) {
  var title = String(payload.title || '').trim();
  if (!title) throw new AppError_('BAD_REQUEST', '소설 제목을 적어주세요');
  var novelId = uuid_();
  var now = isoNow_();
  var item = {
    '소설id': novelId,
    '생성일시': now,
    '수정일시': now,
    '제목': title,
    '장르': String(payload.genre || '판타지').trim(),
    '설명': String(payload.description || '').trim(),
    '표지색상': String(payload.coverColor || 'blue'),
    '상태': STATUS.NOVEL.ONGOING,
    '총회차': 0,
    '총글자수': 0,
    '부모감상평': ''
  };
  appendObject_(SHEET.NOVEL, item);
  return {
    novelId: novelId,
    title: item['제목'],
    genre: item['장르'],
    description: item['설명'],
    coverColor: item['표지색상'],
    status: item['상태'],
    episodeCount: 0,
    totalChars: 0
  };
}

function action_novelStatus(payload) {
  var rows = readObjects_(SHEET.NOVEL);
  var row = find_(rows, function (r) { return String(r['소설id']) === String(payload.novelId); });
  if (!row) throw new AppError_('NOT_FOUND', '소설을 찾지 못했어요');
  var nextStatus = payload.status === STATUS.NOVEL.COMPLETED
    ? STATUS.NOVEL.COMPLETED
    : STATUS.NOVEL.ONGOING;
  row['상태'] = nextStatus;
  row['수정일시'] = isoNow_();
  writeObjectRow_(SHEET.NOVEL, row);
  return { novelId: String(row['소설id']), status: nextStatus };
}

/**
 * Returns only episode metadata + 150-char summary (never loads full Drive text)
 * so the table of contents renders instantaneously even for 50+ long chapters.
 */
function action_novelEpisodes(payload) {
  var novelId = String(payload.novelId || '');
  var novels = readObjects_(SHEET.NOVEL);
  var novel = find_(novels, function (r) { return String(r['소설id']) === novelId; });
  if (!novel) throw new AppError_('NOT_FOUND', '소설을 찾지 못했어요');

  var eps = readObjects_(SHEET.NOVEL_EP)
    .filter(function (r) { return String(r['소설id']) === novelId; })
    .map(function (r) {
      return {
        episodeId: String(r['회차id']),
        novelId: String(r['소설id']),
        epNum: Number(r['회차번호']) || 1,
        at: String(r['일시'] || ''),
        date: asDateStr_(r['날짜']),
        subtitle: String(r['소제목'] || ''),
        summary: String(r['요약'] || ''),
        charCount: Number(r['글자수']) || 0,
        granted: Number(r['지급달란트']) || 0,
        parentReply: String(r['부모답글'] || '')
      };
    });
  eps.sort(function (a, b) { return a.epNum - b.epNum; });

  return {
    novel: {
      novelId: String(novel['소설id']),
      title: String(novel['제목'] || ''),
      genre: String(novel['장르'] || ''),
      description: String(novel['설명'] || ''),
      coverColor: String(novel['표지색상'] || 'blue'),
      status: String(novel['상태'] || STATUS.NOVEL.ONGOING),
      episodeCount: Number(novel['총회차']) || eps.length,
      totalChars: Number(novel['총글자수']) || 0,
      parentReview: String(novel['부모감상평'] || '')
    },
    episodes: eps
  };
}

/**
 * Lazy-load a single episode's full text from Drive (or inline fallback).
 */
function action_novelEpisodeGet(payload) {
  var epId = String(payload.episodeId || '');
  var eps = readObjects_(SHEET.NOVEL_EP);
  var ep = find_(eps, function (r) { return String(r['회차id']) === epId; });
  if (!ep) throw new AppError_('NOT_FOUND', '회차를 찾지 못했어요');

  var fileId = String(ep['파일id'] || '');
  var content = fileId ? readNovelTextFile_(fileId) : '';
  if (!content) content = String(ep['요약'] || '');

  return {
    episodeId: String(ep['회차id']),
    novelId: String(ep['소설id']),
    epNum: Number(ep['회차번호']) || 1,
    date: asDateStr_(ep['날짜']),
    subtitle: String(ep['소제목'] || ''),
    content: content,
    charCount: Number(ep['글자수']) || 0,
    granted: Number(ep['지급달란트']) || 0,
    parentReply: String(ep['부모답글'] || '')
  };
}

/**
 * Save or update a novel episode. Supports both single-shot save and multi-part
 * chunked upload (`chunkIndex` / `totalChunks`) for very long AI novels.
 * Full text is stored in Google Drive (`소설/` folder), while only a 150-char
 * summary is kept in Google Sheets so spreadsheet I/O stays fast.
 */
function action_novelEpisodeSave(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var base = settingNum_(settings, '소설기본달란트', 2);
  var per300 = settingNum_(settings, '소설300자당달란트', 5);
  var cap = settingNum_(settings, '소설일일상한', 20);

  var novelId = String(payload.novelId || '');
  var novels = readObjects_(SHEET.NOVEL);
  var novel = find_(novels, function (r) { return String(r['소설id']) === novelId; });
  if (!novel) throw new AppError_('NOT_FOUND', '소설을 찾지 못했어요');

  var chunkIndex = Number(payload.chunkIndex) || 0;
  var totalChunks = Number(payload.totalChunks) || 1;
  var isAppend = chunkIndex > 0;
  var isFinalChunk = (chunkIndex + 1) >= totalChunks;

  var eps = readObjects_(SHEET.NOVEL_EP);
  var existing = payload.episodeId
    ? find_(eps, function (r) { return String(r['회차id']) === String(payload.episodeId); })
    : null;

  var episodeId = existing ? String(existing['회차id']) : (payload.episodeId || uuid_());
  var epNum = existing ? (Number(existing['회차번호']) || 1) : 0;
  if (!epNum) {
    var maxEp = 0;
    eps.forEach(function (r) {
      if (String(r['소설id']) === novelId) {
        var n = Number(r['회차번호']) || 0;
        if (n > maxEp) maxEp = n;
      }
    });
    epNum = maxEp + 1;
  }

  var existingFileId = existing ? String(existing['파일id'] || '') : '';
  var fileName = 'novel_' + novelId.slice(0, 8) + '_ep' + epNum + '_' + episodeId.slice(0, 8) + '.txt';
  var savedFile = saveNovelTextFile_(payload.content || '', fileName, existingFileId, isAppend);
  var fullText = savedFile.fullText;
  var charCount = countChars_(fullText);
  var summary = fullText.replace(/\s+/g, ' ').trim().slice(0, 150);

  // Talent calculation only runs on the final chunk so multi-chunk saves don't double-count.
  var granted = 0;
  var todayTotal = 0;
  eps.forEach(function (r) {
    if (asDateStr_(r['날짜']) === today) todayTotal += Number(r['지급달란트']) || 0;
  });

  var prevGranted = existing ? (Number(existing['지급달란트']) || 0) : 0;
  if (isFinalChunk && charCount > 0) {
    var computed = base + Math.floor(charCount / 300) * per300;
    var otherToday = Math.max(0, todayTotal - prevGranted);
    var allowedForEp = cap > 0 ? Math.max(0, Math.min(computed, cap - otherToday)) : computed;
    granted = Math.max(0, allowedForEp - prevGranted);
  }

  var now = isoNow_();
  if (existing) {
    if (payload.subtitle !== undefined) existing['소제목'] = String(payload.subtitle || '');
    existing['일시'] = now;
    existing['요약'] = summary;
    existing['파일id'] = savedFile.fileId;
    existing['글자수'] = charCount;
    existing['지급달란트'] = prevGranted + granted;
    writeObjectRow_(SHEET.NOVEL_EP, existing);
  } else {
    var newEp = {
      '회차id': episodeId,
      '소설id': novelId,
      '회차번호': epNum,
      '일시': now,
      '날짜': today,
      '소제목': String(payload.subtitle || (epNum + '화')),
      '요약': summary,
      '파일id': savedFile.fileId,
      '글자수': charCount,
      '지급달란트': granted,
      '부모답글': ''
    };
    appendObject_(SHEET.NOVEL_EP, newEp);
    eps.push(newEp);
  }

  if (isFinalChunk) {
    // Recompute novel aggregate stats (episodeCount & totalChars)
    var epCount = 0, totalChars = 0;
    eps.forEach(function (r) {
      if (String(r['소설id']) === novelId) {
        epCount++;
        if (String(r['회차id']) === episodeId) totalChars += charCount;
        else totalChars += Number(r['글자수']) || 0;
      }
    });
    novel['총회차'] = epCount;
    novel['총글자수'] = totalChars;
    novel['수정일시'] = now;
    writeObjectRow_(SHEET.NOVEL, novel);

    if (granted > 0) {
      ledgerAppend_({
        kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.NOVEL,
        reason: '소설: ' + String(novel['제목'] || '') + ' (' + epNum + '화)',
        amount: granted, ref: episodeId
      });
    }
  }

  return {
    episodeId: episodeId,
    novelId: novelId,
    epNum: epNum,
    chunkIndex: chunkIndex,
    totalChunks: totalChunks,
    done: isFinalChunk,
    charCount: charCount,
    granted: granted,
    dailyTotal: todayTotal + granted,
    dailyCap: cap,
    balance: balance_()
  };
}

// ── shop ─────────────────────────────────────────────────────────────────

function action_shopList() {
  var bal = balance_();
  var items = readObjects_(SHEET.SHOP)
    .filter(function (r) { return r['활성'] === true || String(r['활성']).toUpperCase() === 'TRUE'; })
    .map(function (r) {
      var price = Number(r['가격']) || 0;
      var stock = Number(r['재고']);
      var soldOut = stock === 0;
      return {
        id: String(r['상품id']),
        name: String(r['상품명'] || ''),
        name_en: String(r['상품명_en'] || ''),
        price: price,
        stock: stock,
        soldOut: soldOut,
        affordable: !soldOut && bal >= price,
        shortfall: Math.max(0, price - bal)
      };
    });
  return { balance: bal, items: items };
}

function action_shopPurchase(payload) {
  var rows = readObjects_(SHEET.SHOP);
  var row = find_(rows, function (r) { return String(r['상품id']) === String(payload.productId); });
  var active = row && (row['활성'] === true || String(row['활성']).toUpperCase() === 'TRUE');
  if (!row || !active) throw new AppError_('NOT_FOUND', '상품을 찾지 못했어요');

  var stock = Number(row['재고']);
  if (stock === 0) throw new AppError_('OUT_OF_STOCK', '이 상품은 다 팔렸어요');

  var price = Number(row['가격']) || 0;
  var bal = balance_();
  if (bal < price) throw new AppError_('INSUFFICIENT_BALANCE', '달란트가 부족해요');

  var purchaseId = uuid_();
  ledgerAppend_({
    kind: STATUS.LEDGER.SPEND, source: STATUS.SOURCE.SHOP,
    reason: '구매: ' + String(row['상품명'] || ''), amount: -price, ref: purchaseId
  });
  appendObject_(SHEET.PURCHASE, {
    '구매id': purchaseId, '일시': isoNow_(), '상품id': String(row['상품id']),
    '상품명': String(row['상품명'] || ''), '가격': price,
    '상태': STATUS.PURCHASE.PENDING, '부모메모': ''
  });

  if (stock > 0) { // -1 means unlimited
    row['재고'] = stock - 1;
    writeObjectRow_(SHEET.SHOP, row);
  }

  return { purchaseId: purchaseId, balance: bal - price };
}

// ── doodle ───────────────────────────────────────────────────────────────

function action_doodleSave(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var cap = settingNum_(settings, '낙서일일상한', 10);

  var todayCount = 0;
  readObjects_(SHEET.DOODLE).forEach(function (r) {
    if (asDateStr_(r['날짜']) === today) todayCount++;
  });
  if (cap > 0 && todayCount >= cap) throw new AppError_('DAILY_LIMIT_REACHED', '오늘은 낙서를 다 저장했어요');

  var b64 = String(payload.imageBase64 || '').replace(/^data:image\/\w+;base64,/, '');
  if (!b64) throw new AppError_('BAD_REQUEST', '그림이 비어 있어요');
  var bytes = Utilities.base64Decode(b64);
  if (bytes.length > 300 * 1024) throw new AppError_('PAYLOAD_TOO_LARGE', '그림이 너무 커요');

  var doodleId = uuid_();
  var blob = Utilities.newBlob(bytes, 'image/png', doodleId + '.png');
  var fileId = saveDoodleFile_(blob, doodleId + '.png');

  appendObject_(SHEET.DOODLE, {
    '낙서id': doodleId, '일시': isoNow_(), '날짜': today,
    '제목': payload.title || '', '파일id': fileId, '크기': bytes.length
  });

  return { doodleId: doodleId, size: bytes.length, dailyTotal: todayCount + 1, dailyCap: cap };
}

function action_doodleList(payload) {
  var limit = Math.min(payload.limit || 20, 40);
  var rows = readObjects_(SHEET.DOODLE).reverse().slice(0, limit);
  var items = rows.map(function (r) {
    return {
      doodleId: String(r['낙서id']),
      at: String(r['일시']),
      date: asDateStr_(r['날짜']),
      title: String(r['제목'] || ''),
      size: Number(r['크기']) || 0,
      dataUrl: payload.withImages === false ? null : doodleDataUrl_(String(r['파일id']))
    };
  });
  return { items: items };
}

// ── exception ────────────────────────────────────────────────────────────

function action_exceptionRequest(payload) {
  if (!payload.date) throw new AppError_('BAD_REQUEST', '날짜를 골라주세요');
  var requestId = uuid_();
  appendObject_(SHEET.EXCEPTION, {
    '요청id': requestId, '요청일시': isoNow_(), '대상날짜': payload.date,
    '사유': payload.reason || '', '상태': STATUS.EXCEPTION.PENDING, '부모메모': ''
  });
  return { requestId: requestId, status: STATUS.EXCEPTION.PENDING };
}

function action_exceptionList(payload) {
  var limit = payload.limit || 30;
  var items = readObjects_(SHEET.EXCEPTION).map(function (r) {
    return {
      requestId: String(r['요청id']),
      at: String(r['요청일시']),
      date: asDateStr_(r['대상날짜']),
      reason: String(r['사유'] || ''),
      status: String(r['상태'] || STATUS.EXCEPTION.PENDING),
      parentNote: String(r['부모메모'] || '')
    };
  }).reverse().slice(0, limit);
  return { items: items };
}

// ── small utilities ──────────────────────────────────────────────────────

function find_(arr, pred) {
  for (var i = 0; i < arr.length; i++) if (pred(arr[i])) return arr[i];
  return null;
}

/** Shift a yyyy-MM-dd string by n days (KST-safe). */
function shiftDate_(dateStr, n) {
  var d = new Date(dateStr + 'T12:00:00+09:00');
  d = new Date(d.getTime() + n * 24 * 60 * 60 * 1000);
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}
