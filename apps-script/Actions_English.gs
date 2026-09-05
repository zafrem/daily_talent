/**
 * Actions_English.gs — Daily English vocabulary quiz (replaces the Doodle tab).
 *
 * Word content (word/definition/example/icon) lives entirely in the static
 * frontend asset `study/english/word_bank.json` — the server only ever
 * handles opaque word ids, so it never needs re-deploying when words change.
 * The client reports whether the chosen answer was correct; the server is
 * still authoritative for the *reward* (never trusts a client-supplied
 * amount), consistent with every other earn path in this app.
 *
 * Reward shape (FR: "연속 정답일수록 올라가고 하루 총 30까지"):
 *   reward(streak) = ceil(streak / 2)  → 1,1,2,2,3,3,4,4,5,5 for a 10-word day
 *   A perfect 10-in-a-row day sums to exactly 30 (영어일일상한 default).
 *   A wrong answer resets the streak to 0. Every grant is clamped to
 *   whatever remains of today's cap, so the cap holds regardless of settings.
 *
 * ENGLISH_WORD_ORDER is the fixed curriculum sequence (Week3..Week12,
 * Essay3..Essay12, Unit2 — each split into its testGroup A/B/C thirds, see
 * word_bank.json). Each day's ensureDailyEnglish_ builds today's queue from
 * two sources, spaced-repetition style:
 *   1. Due reviews — already-introduced, not-yet-mastered words whose
 *      스케줄된 복습일(다음복습일)이 오늘이거나 지났음. Oldest-due first.
 *   2. New words — enough of the curriculum's next unseen words (walking a
 *      persisted cursor through ENGLISH_WORD_ORDER) to fill out 영어일일문제수.
 * A correct answer schedules the next review after ENGLISH_REVIEW_INTERVALS_DAYS
 * days (1, 3, 7, 14, 30 after the 1st/2nd/3rd/4th/5th correct answer); once a
 * word reaches 영어마스터정답수 total correct answers it's retired for good.
 * A wrong answer doesn't reset the correct count, but resurfaces the word the
 * very next day instead of waiting out its old schedule.
 */

var ENGLISH_WORD_ORDER = [
  'week3-achieve', 'week3-luxurious', 'week3-informal', 'week3-objective', 'week3-journal', 'week3-honor', 'week3-admire', 'week3-voyage',
  'week3-various', 'week3-standard', 'week3-capital', 'week3-permission', 'week3-observation', 'week3-contribution', 'week3-metabolism', 'week3-pound',
  'week3-anorexia', 'week3-bulimia', 'week3-cholesterol', 'week3-formula', 'week3-undertake', 'week3-consider', 'week3-perceive', 'week3-function',
  'week3-compensate', 'week3-guarantee', 'week3-starvation', 'week3-procedure', 'week3-artificial', 'week3-unbearable', 'week4-intention', 'week4-curiosity',
  'week4-urge', 'week4-professional', 'week4-impression', 'week4-role', 'week4-comedy', 'week4-review', 'week4-trend', 'week4-grateful',
  'week4-pilgrimage', 'week4-manuscript', 'week4-prior', 'week4-belongings', 'week4-materialistic', 'week4-frenzy', 'week4-perspective', 'week4-stiletto',
  'week4-flick', 'week4-demonic', 'week4-abandon', 'week4-regard', 'week4-preserve', 'week4-finance', 'week4-unpredictable', 'week4-ground',
  'week4-scatter', 'week4-consent', 'week4-fanatic', 'week4-portray', 'week5-youth', 'week5-physical', 'week5-risk', 'week5-afraid',
  'week5-counselor', 'week5-category', 'week5-beverage', 'week5-exotic', 'week5-temporary', 'week5-enthusiastic', 'week5-adolescent', 'week5-socialconnection',
  'week5-clumsily', 'week5-chemical', 'week5-impulse', 'week5-secretary', 'week5-loan', 'week5-reference', 'week5-motivation', 'week5-sociability',
  'week5-dealwith', 'week5-conclude', 'week5-inspire', 'week5-confirm', 'week5-intense', 'week5-realize', 'week5-ambitious', 'week5-enhance',
  'week5-primary', 'week5-competitive', 'week6-identical', 'week6-boundary', 'week6-severe', 'week6-intelligence', 'week6-compliment', 'week6-trivia',
  'week6-avoid', 'week6-dread', 'week6-hospitality', 'week6-attire', 'week6-genetic', 'week6-psychologist', 'week6-sheriff', 'week6-coincidence',
  'week6-superstitious', 'week6-conclusion', 'week6-slump', 'week6-curse', 'week6-wiz', 'week6-pitcher', 'week6-tell', 'week6-adopt',
  'week6-raise', 'week6-divorce', 'week6-admit', 'week6-vastly', 'week6-ironic', 'week6-paralyzed', 'week6-jinx', 'week6-misfortunate',
  'week7-slide', 'week7-host', 'week7-debate', 'week7-expectation', 'week7-crack', 'week7-attitude', 'week7-awareness', 'week7-exhilarating',
  'week7-portrait', 'week7-charm', 'week7-drought', 'week7-consequence', 'week7-impact', 'week7-shift', 'week7-notable', 'week7-essence',
  'week7-replica', 'week7-recognition', 'week7-prominent', 'week7-negotiation', 'week7-uncover', 'week7-absorb', 'week7-exceed', 'week7-unexpected',
  'week7-mesmerize', 'week7-analyze', 'week7-significantly', 'week7-insure', 'week7-clarify', 'week7-extensive', 'week8-remote', 'week8-encourage',
  'week8-amenity', 'week8-gathering', 'week8-lively', 'week8-appeal', 'week8-drowsy', 'week8-tense', 'week8-productive', 'week8-vivid',
  'week8-subsidy', 'week8-jobopportunity', 'week8-fetus', 'week8-conservative', 'week8-isolation', 'week8-instability', 'week8-adolescent', 'week8-misconception',
  'week8-brash', 'week8-gregarious', 'week8-giveup', 'week8-particular', 'week8-suspicious', 'week8-sensitive', 'week8-cynical', 'week8-slim',
  'week8-remain', 'week8-worsen', 'week8-consolidate', 'week8-frequently', 'week9-spiral', 'week9-lava', 'week9-troop', 'week9-ornament',
  'week9-hazard', 'week9-media', 'week9-oral', 'week9-avalanche', 'week9-colleague', 'week9-concept', 'week9-toll', 'week9-meteorology',
  'week9-correspondent', 'week9-casualty', 'week9-hailstorm', 'week9-individual', 'week9-norm', 'week9-industrial', 'week9-cognitive', 'week9-contagion',
  'week9-crooked', 'week9-evacuate', 'week9-encounter', 'week9-relyon', 'week9-devastating', 'week9-pop', 'week9-reflect', 'week9-verify',
  'week9-rate', 'week9-increased', 'week10-shredder', 'week10-sum', 'week10-excuse', 'week10-version', 'week10-honest', 'week10-ingredient',
  'week10-recipe', 'week10-hassle', 'week10-harvest', 'week10-caffeine', 'week10-humannature', 'week10-lifelong', 'week10-presumably', 'week10-extent',
  'week10-recipient', 'week10-pestle', 'week10-mortar', 'week10-antioxidant', 'week10-enzyme', 'week10-molecule', 'week10-accordingly', 'week10-participate',
  'week10-alltheway', 'week10-determine', 'week10-cheat', 'week10-justify', 'week10-liquefy', 'week10-extract', 'week10-roast', 'week10-restore',
  'week11-legend', 'week11-cliff', 'week11-thrill', 'week11-courage', 'week11-parachute', 'week11-generation', 'week11-thinker', 'week11-medium',
  'week11-virtual', 'week11-patient', 'week11-impossibility', 'week11-tandem', 'week11-headfirst', 'week11-mankind', 'week11-hideous', 'week11-arachnophobia',
  'week11-vomit', 'week11-contagious', 'week11-phobia', 'week11-prescription', 'week11-illegally', 'week11-steer', 'week11-motivate', 'week11-fantastic',
  'week11-rant', 'week11-petrified', 'week11-sane', 'week11-irrational', 'week11-desensitize', 'week11-nauseous', 'week12-depth', 'week12-necessity',
  'week12-route', 'week12-ascent', 'week12-cascade', 'week12-reaction', 'week12-article', 'week12-motivation', 'week12-content', 'week12-receptionist',
  'week12-crawl', 'week12-inverted', 'week12-sump', 'week12-outoftime', 'week12-relatively', 'week12-nosy', 'week12-reflection', 'week12-genuine',
  'week12-cheapskate', 'week12-dismissal', 'week12-descend', 'week12-conquer', 'week12-establish', 'week12-ease', 'week12-peep', 'week12-emerge',
  'week12-evolve', 'week12-enrich', 'week12-sue', 'week12-fire', 'essay3-glance', 'essay3-luscious', 'essay3-rockingchair', 'essay3-course',
  'essay3-handkerchief', 'essay3-rubbish', 'essay3-climax', 'essay3-luminous', 'essay3-ovation', 'essay3-encouragement', 'essay3-solemn', 'essay3-wisp',
  'essay3-nibble', 'essay3-chatter', 'essay3-deduction', 'essay3-insulated', 'essay3-amateur', 'essay3-wheeze', 'essay3-jinx', 'essay3-glum',
  'essay3-squint', 'essay3-mutter', 'essay3-munch', 'essay3-groan', 'essay3-topple', 'essay3-oblige', 'essay3-astonish', 'essay3-salvage',
  'essay3-court', 'essay3-strain', 'essay4-celebrity', 'essay4-intermission', 'essay4-reminder', 'essay4-souvenir', 'essay4-recital', 'essay4-horizon',
  'essay4-opinion', 'essay4-meadow', 'essay4-encore', 'essay4-commuter', 'essay4-bundle', 'essay4-midst', 'essay4-entomologist', 'essay4-flustered',
  'essay4-national', 'essay4-retirement', 'essay4-piercing', 'essay4-grate', 'essay4-leapfrog', 'essay4-deserted', 'essay4-boom', 'essay4-thumb',
  'essay4-collapse', 'essay4-coax', 'essay4-amble', 'essay4-dreadfully', 'essay4-afford', 'essay4-splutter', 'essay4-fascinate', 'essay4-vanish',
  'essay5-frustration', 'essay5-astonishment', 'essay5-paperback', 'essay5-piccolo', 'essay5-recess', 'essay5-decoration', 'essay5-peek', 'essay5-blender',
  'essay5-railing', 'essay5-relief', 'essay5-insult', 'essay5-directly', 'essay5-unfortunately', 'essay5-disappointing', 'essay5-frizzy', 'essay5-pitiful',
  'essay5-frivolous', 'essay5-guilty', 'essay5-slither', 'essay5-barbaric', 'essay5-squint', 'essay5-warn', 'essay5-bash', 'essay5-intend',
  'essay5-clutch', 'essay5-accomplish', 'essay5-massage', 'essay5-grind', 'essay5-convince', 'essay5-hesitate', 'essay6-imagination', 'essay6-courage',
  'essay6-wreck', 'essay6-block', 'essay6-cellar', 'essay6-hedge', 'essay6-attic', 'essay6-equipment', 'essay6-telepathy', 'essay6-puddle',
  'essay6-evidence', 'essay6-proof', 'essay6-brilliant', 'essay6-terrified', 'essay6-indisgust', 'essay6-padlock', 'essay6-intelligent', 'essay6-average',
  'essay6-crucial', 'essay6-awful', 'essay6-barely', 'essay6-interrupt', 'essay6-figureout', 'essay6-willing', 'essay6-rummage', 'essay6-indicate',
  'essay6-insist', 'essay6-remotely', 'essay6-stagger', 'essay6-caution', 'essay7-failure', 'essay7-innocence', 'essay7-explosion', 'essay7-expedition',
  'essay7-outrage', 'essay7-reputation', 'essay7-rumor', 'essay7-social', 'essay7-prisoner', 'essay7-porch', 'essay7-tender', 'essay7-pathetic',
  'essay7-sleepless', 'essay7-impatient', 'essay7-suspicious', 'essay7-massacre', 'essay7-noble', 'essay7-grudgingly', 'essay7-temporary', 'essay7-belligerently',
  'essay7-appropriately', 'essay7-kidnap', 'essay7-faint', 'essay7-prepare', 'essay7-torment', 'essay7-demand', 'essay7-complicate', 'essay7-mention',
  'essay7-sprint', 'essay7-recognize', 'essay8-emotion', 'essay8-disaster', 'essay8-brink', 'essay8-encyclopedia', 'essay8-invasion', 'essay8-auditorium',
  'essay8-chorus', 'essay8-jitters', 'essay8-agony', 'essay8-cruiser', 'essay8-hideous', 'essay8-hostile', 'essay8-creep', 'essay8-nonsense',
  'essay8-maniac', 'essay8-alternate', 'essay8-disappointed', 'essay8-casualty', 'essay8-angelic', 'essay8-earthling', 'essay8-blabber', 'essay8-pretend',
  'essay8-prevent', 'essay8-concentrate', 'essay8-glance', 'essay8-unmask', 'essay8-stubbornly', 'essay8-counsel', 'essay8-plead', 'essay8-stumble',
  'essay9-brilliant', 'essay9-gap', 'essay9-dormitory', 'essay9-trumpet', 'essay9-craggy', 'essay9-thunder', 'essay9-cloak', 'essay9-flavor',
  'essay9-orphanage', 'essay9-labrador', 'essay9-devilish', 'essay9-pale', 'essay9-enormous', 'essay9-desolate', 'essay9-raw', 'essay9-massive',
  'essay9-freaky', 'essay9-absolutely', 'essay9-squiggly', 'essay9-forlorn', 'essay9-grasp', 'essay9-crouch', 'essay9-pound', 'essay9-impossible',
  'essay9-tremble', 'essay9-rummage', 'essay9-punish', 'essay9-suspiciously', 'essay9-collect', 'essay9-offend', 'essay10-journey', 'essay10-insult',
  'essay10-fragment', 'essay10-orchestra', 'essay10-crook', 'essay10-mood', 'essay10-creature', 'essay10-icicle', 'essay10-wasteland', 'essay10-sage',
  'essay10-tremendous', 'essay10-foul', 'essay10-innocently', 'essay10-fond', 'essay10-hefty', 'essay10-colossal', 'essay10-blurred', 'essay10-nightmarish',
  'essay10-violent', 'essay10-rumble', 'essay10-discover', 'essay10-peer', 'essay10-embed', 'essay10-bellow', 'essay10-politely', 'essay10-lurk',
  'essay10-burst', 'essay10-intercept', 'essay10-disappear', 'essay10-duck', 'essay11-arithmetic', 'essay11-contraption', 'essay11-incredible', 'essay11-statue',
  'essay11-gigantic', 'essay11-lawn', 'essay11-laborious', 'essay11-cozy', 'essay11-dim', 'essay11-murky', 'essay11-gilded', 'essay11-precious',
  'essay11-determined', 'essay11-gravely', 'essay11-pardon', 'essay11-drown', 'essay11-mow', 'essay11-flatten', 'essay11-speechless', 'essay11-cautiously',
  'essay12-permission', 'essay12-apology', 'essay12-quantity', 'essay12-glimpse', 'essay12-brute', 'essay12-fury', 'essay12-telegram', 'essay12-compliment',
  'essay12-cottage', 'essay12-pupil', 'essay12-frantic', 'essay12-supreme', 'essay12-decisive', 'essay12-aghast', 'essay12-courageous', 'essay12-curious',
  'essay12-hideous', 'essay12-clever', 'essay12-splendid', 'essay12-magnificent', 'essay12-impose', 'essay12-accomplish', 'essay12-scowl', 'essay12-apparently',
  'essay12-flinch', 'essay12-pinpoint', 'essay12-roar', 'essay12-clutch', 'essay12-capture', 'essay12-gratitude', 'unit2-dash', 'unit2-delightful',
  'unit2-timid', 'unit2-urge', 'unit2-gaze', 'unit2-advice', 'unit2-remarkable', 'unit2-keen', 'unit2-relief', 'unit2-merrily',
  'unit2-enchanting', 'unit2-novelty', 'unit2-pagoda', 'unit2-evidence', 'unit2-rear', 'unit2-honorable', 'unit2-limp', 'unit2-moan',
  'unit2-economics', 'unit2-noble', 'unit2-awfully', 'unit2-prophesy', 'unit2-lurch', 'unit2-zigzag', 'unit2-abrupt', 'unit2-slyly',
  'unit2-emphasize', 'unit2-interrupt', 'unit2-smuggle', 'unit2-heave'
];

var ENGLISH_CURSOR_KEY = '영어커서';

/** Days until the next review after the Nth (1-indexed) correct answer. */
var ENGLISH_REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30];

/** Reward for the Nth consecutive correct answer: 1,1,2,2,3,3,4,4,5,5,... */
function englishStreakReward_(streak) {
  return Math.ceil(streak / 2);
}

/** Add N days to a 'yyyy-MM-dd' logical date string, returning the same format. */
function addDays_(dateStr, days) {
  var d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}

function englishCursor_(settings) {
  var n = Number(settings[ENGLISH_CURSOR_KEY]);
  return isNaN(n) || n < 0 ? 0 : (n % ENGLISH_WORD_ORDER.length);
}

function setEnglishCursor_(value) {
  var rows = readObjects_(SHEET.SETTINGS);
  var row = find_(rows, function (r) { return String(r['키']) === ENGLISH_CURSOR_KEY; });
  var wrapped = value % ENGLISH_WORD_ORDER.length;
  if (row) {
    row['값'] = wrapped;
    writeObjectRow_(SHEET.SETTINGS, row);
  } else {
    appendObject_(SHEET.SETTINGS, { '키': ENGLISH_CURSOR_KEY, '값': wrapped, '설명': '영어 단어 출제 커서 (내부용)' });
  }
}

/** wordId → { row, correct, nextDue } from 영어단어진행. nextDue is '' if unset/mastered. */
function englishProgressMap_() {
  var map = {};
  readObjects_(SHEET.ENGLISH_PROGRESS).forEach(function (r) {
    map[String(r['단어id'])] = {
      row: r,
      correct: Number(r['정답횟수']) || 0,
      nextDue: r['다음복습일'] ? asDateStr_(r['다음복습일']) : ''
    };
  });
  return map;
}

function todaysEnglish_(dateStr) {
  return readObjects_(SHEET.ENGLISH_DAILY)
    .filter(function (r) { return asDateStr_(r['날짜']) === dateStr; })
    .sort(function (a, b) { return Number(a['순서']) - Number(b['순서']); });
}

/** Create today's word queue once per day (idempotent, like ensureDailyTasks_). */
function ensureDailyEnglish_(dateStr, settings) {
  if (todaysEnglish_(dateStr).length > 0) return;

  var count = settingNum_(settings, '영어일일문제수', 15);
  var masteryCount = settingNum_(settings, '영어마스터정답수', 3);
  var progress = englishProgressMap_();
  var cursor = englishCursor_(settings);
  var total = ENGLISH_WORD_ORDER.length;

  // 1) Due reviews first — introduced, not-yet-mastered words whose review
  //    date has arrived (or a legacy row with no date recorded, due now).
  var due = [];
  Object.keys(progress).forEach(function (wordId) {
    var p = progress[wordId];
    if (p.correct >= masteryCount) return;
    var dueDate = p.nextDue || dateStr;
    if (dueDate <= dateStr) due.push({ wordId: wordId, dueDate: dueDate });
  });
  due.sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : (a.dueDate > b.dueDate ? 1 : 0); });
  var picked = due.slice(0, count).map(function (d) { return d.wordId; });

  // 2) Fill remaining slots with brand-new words, walking the curriculum
  //    cursor forward. Already-introduced words are handled by the review
  //    pass above, so skip anything with an existing progress row.
  var lastNewIndex = -1;
  for (var step = 0; step < total && picked.length < count; step++) {
    var idx = (cursor + step) % total;
    var wordId = ENGLISH_WORD_ORDER[idx];
    if (progress[wordId]) continue;
    picked.push(wordId);
    lastNewIndex = idx;
  }
  if (!picked.length) return; // nothing due and nothing new — fully caught up

  var rows = picked.map(function (wordId, i) {
    return [dateStr, wordId, i + 1, STATUS.DAILY.PENDING, '', ''];
  });
  appendRows_(SHEET.ENGLISH_DAILY, rows);
  if (lastNewIndex !== -1) setEnglishCursor_((lastNewIndex + 1) % total);
}

function serializeEnglish_(row) {
  return {
    wordId: String(row['단어id']),
    order: Number(row['순서']) || 0,
    status: String(row['상태'] || STATUS.DAILY.PENDING),
    correct: row['정답여부'] === '' ? null : (row['정답여부'] === true || String(row['정답여부']).toUpperCase() === 'TRUE'),
    granted: row['지급달란트'] === '' ? 0 : (Number(row['지급달란트']) || 0)
  };
}

/** Trailing correct streak among today's already-answered rows, in order. */
function englishStreakSoFar_(rows) {
  var streak = 0;
  for (var i = 0; i < rows.length; i++) {
    var st = String(rows[i]['상태']);
    if (st !== STATUS.DAILY.DONE) break;
    var ok = rows[i]['정답여부'] === true || String(rows[i]['정답여부']).toUpperCase() === 'TRUE';
    if (ok) streak++; else streak = 0;
  }
  return streak;
}

function englishEarnedToday_(rows) {
  var sum = 0;
  rows.forEach(function (r) { sum += Number(r['지급달란트']) || 0; });
  return sum;
}

// ── actions ────────────────────────────────────────────────────────────

function action_englishDayLoad(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var cap = settingNum_(settings, '영어일일상한', 30);

  withLock_(function () { ensureDailyEnglish_(today, settings); });

  var rows = todaysEnglish_(today);
  var earnedToday = englishEarnedToday_(rows);
  var allDone = rows.length > 0 && rows.every(function (r) { return String(r['상태']) === STATUS.DAILY.DONE; });

  return {
    date: today,
    items: rows.map(serializeEnglish_),
    streak: englishStreakSoFar_(rows),
    earnedToday: earnedToday,
    dailyCap: cap,
    remainingToday: Math.max(0, cap - earnedToday),
    allDone: allDone
  };
}

function action_englishAnswer(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var cap = settingNum_(settings, '영어일일상한', 30);
  var masteryCount = settingNum_(settings, '영어마스터정답수', 3);

  var rows = todaysEnglish_(today);
  var row = find_(rows, function (r) { return String(r['단어id']) === String(payload.wordId); });
  if (!row) throw new AppError_('NOT_FOUND', '오늘의 문제가 아니에요');

  if (String(row['상태']) === STATUS.DAILY.DONE) {
    return {
      wordId: String(row['단어id']), correct: row['정답여부'] === true, granted: Number(row['지급달란트']) || 0,
      streak: englishStreakSoFar_(rows), earnedToday: englishEarnedToday_(rows), dailyCap: cap,
      remainingToday: Math.max(0, cap - englishEarnedToday_(rows))
    };
  }

  // Streak counted from rows strictly before this one (already-answered, in order).
  var streakBefore = englishStreakSoFar_(rows.filter(function (r) { return Number(r['순서']) < Number(row['순서']); }));
  var correct = !!payload.correct;
  var earnedBefore = englishEarnedToday_(rows);
  var granted = 0;
  var newStreak = 0;

  if (correct) {
    newStreak = streakBefore + 1;
    var reward = englishStreakReward_(newStreak);
    granted = Math.max(0, Math.min(reward, cap - earnedBefore));
  }

  row['상태'] = STATUS.DAILY.DONE;
  row['정답여부'] = correct;
  row['지급달란트'] = granted;
  writeObjectRow_(SHEET.ENGLISH_DAILY, row);

  if (granted > 0) {
    ledgerAppend_({
      kind: STATUS.LEDGER.EARN, source: STATUS.SOURCE.ENGLISH,
      reason: '영어 단어: ' + String(payload.word || row['단어id']), amount: granted, ref: String(row['단어id'])
    });
  }

  // Update lifetime progress + next-review schedule for this word (spaced repetition).
  var progRows = readObjects_(SHEET.ENGLISH_PROGRESS);
  var prog = find_(progRows, function (r) { return String(r['단어id']) === String(row['단어id']); });
  var newCorrectCount = (prog ? Number(prog['정답횟수']) || 0 : 0) + (correct ? 1 : 0);
  var mastered = newCorrectCount >= masteryCount;
  var nextDue;
  if (mastered) {
    nextDue = '';
  } else if (correct) {
    var gap = ENGLISH_REVIEW_INTERVALS_DAYS[Math.min(newCorrectCount - 1, ENGLISH_REVIEW_INTERVALS_DAYS.length - 1)];
    nextDue = addDays_(today, gap);
  } else {
    nextDue = today; // wrong answer — resurface tomorrow rather than waiting out the old schedule
  }
  if (prog) {
    prog['정답횟수'] = newCorrectCount;
    prog['마지막시도일'] = today;
    prog['다음복습일'] = nextDue;
    writeObjectRow_(SHEET.ENGLISH_PROGRESS, prog);
  } else {
    appendObject_(SHEET.ENGLISH_PROGRESS, { '단어id': row['단어id'], '정답횟수': newCorrectCount, '마지막시도일': today, '다음복습일': nextDue });
  }

  var earnedAfter = earnedBefore + granted;
  return {
    wordId: String(row['단어id']),
    correct: correct,
    granted: granted,
    streak: newStreak,
    earnedToday: earnedAfter,
    dailyCap: cap,
    remainingToday: Math.max(0, cap - earnedAfter),
    mastered: mastered,
    balance: balance_()
  };
}
