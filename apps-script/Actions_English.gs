/**
 * Actions_English.gs — Weekly reading/essay exam-prep quiz (replaces the
 * earlier long-horizon spaced-repetition design; replaces the Doodle tab).
 *
 * Real-world driver: every week there's a Reading test on Tuesday (that
 * week's "WeekN" vocab set) and an Essay test on Thursday ("EssayN" set).
 * The cycle runs Fri→Thu (7 days) with NO idle days — next week's set gets
 * a "headstart" on the Fri/Sat/Sun before this week's cram days even start:
 *
 *   Fri/Sat/Sun        : 15 reading + 15 essay (headstart on next week's set)
 *   Mon                : 30 reading (cram for Tue's test), 0 essay
 *   Tue (리딩 시험일)  : 30 reading (still full — stays intense through the
 *                        test day itself), 15 essay
 *   Wed                : 0 reading (retired — test already happened),
 *                        30 essay (cram for Thu's test)
 *   Thu (에세이 시험일): 0 reading, 30 essay
 *   → next Fri         : rolls straight into next week's set, no gap
 *
 * 영어기준일/영어기준주차 anchor which week (WeekN/EssayN) is active on any
 * given date — see englishCycle_(). Within a day, words are picked from
 * that subject's active set, weakest (fewest correct-so-far) first. A wrong
 * answer requeues the same word at the end of TODAY's list so it comes back
 * before the session ends, instead of waiting for tomorrow; a correct
 * answer just doesn't repeat today (it still reappears on the next active
 * day for that subject — one correct answer doesn't retire a word early).
 * There's no "mastery" cutoff: the whole set stays in rotation until its
 * test day passes, then that subject goes quiet until the next cycle's
 * headstart. Word content itself lives entirely in the static frontend
 * asset `study/english/word_bank.json` — the server only ever handles
 * opaque word ids (ENGLISH_SETS below is just the id list per set, mirrored
 * from that JSON so the server can build the daily queue without fetching
 * it). The client reports whether the chosen answer was correct; the server
 * is still authoritative for the *reward* (never trusts a client-supplied
 * amount).
 *
 * Reward shape (FR: "연속 정답일수록 올라가고 하루 통합 상한 50, 마지막 문제가
 * 제일 크게"): reward(streak) is a lookup table (ENGLISH_REWARD_BY_STREAK)
 * tuned so a perfect streak across a full 30-problem cram day (Mon/Tue/Wed/
 * Thu) never hits a dead zone AND peaks on the very last problem: 1pt for
 * the 1st-19th correct answer, 2pt for the 20th-25th, 3pt for the 26th-27th,
 * 4pt for the 28th-29th, and 5pt (the biggest single reward) for the 30th —
 * summing to exactly the 50-point daily cap. Reading+essay share one
 * combined daily earn cap (영어일일상한). A wrong answer resets the streak to
 * 0. If the max daily item count or the cap ever change, ENGLISH_REWARD_BY_
 * STREAK should be re-tuned to match (see the reward-formula discussion in
 * chat for how it was picked).
 */

var ENGLISH_SETS = {
  'Week3': [
    'week3-achieve', 'week3-luxurious', 'week3-informal', 'week3-objective', 'week3-capital', 'week3-undertake',
    'week3-consider', 'week3-journal', 'week3-perceive', 'week3-honor', 'week3-admire', 'week3-permission',
    'week3-observation', 'week3-contribution', 'week3-metabolism', 'week3-voyage', 'week3-various', 'week3-function',
    'week3-compensate', 'week3-pound', 'week3-anorexia', 'week3-guarantee', 'week3-starvation', 'week3-bulimia',
    'week3-cholesterol', 'week3-procedure', 'week3-artificial', 'week3-standard', 'week3-unbearable',
    'week3-formula'
  ],
  'Week4': [
    'week4-intention', 'week4-abandon', 'week4-regard', 'week4-pilgrimage', 'week4-manuscript', 'week4-curiosity',
    'week4-prior', 'week4-preserve', 'week4-finance', 'week4-urge', 'week4-unpredictable', 'week4-ground',
    'week4-scatter', 'week4-belongings', 'week4-professional', 'week4-consent', 'week4-impression', 'week4-role',
    'week4-comedy', 'week4-materialistic', 'week4-frenzy', 'week4-review', 'week4-trend', 'week4-fanatic',
    'week4-perspective', 'week4-stiletto', 'week4-portray', 'week4-flick', 'week4-demonic', 'week4-grateful'
  ],
  'Week5': [
    'week5-dealwith', 'week5-youth', 'week5-conclude', 'week5-adolescent', 'week5-physical',
    'week5-socialconnection', 'week5-clumsily', 'week5-inspire', 'week5-risk', 'week5-confirm', 'week5-chemical',
    'week5-intense', 'week5-realize', 'week5-impulse', 'week5-secretary', 'week5-afraid', 'week5-counselor',
    'week5-category', 'week5-beverage', 'week5-loan', 'week5-exotic', 'week5-temporary', 'week5-ambitious',
    'week5-enthusiastic', 'week5-reference', 'week5-motivation', 'week5-enhance', 'week5-primary',
    'week5-competitive', 'week5-sociability'
  ],
  'Week6': [
    'week6-identical', 'week6-tell', 'week6-adopt', 'week6-genetic', 'week6-boundary', 'week6-raise',
    'week6-psychologist', 'week6-sheriff', 'week6-severe', 'week6-intelligence', 'week6-divorce', 'week6-admit',
    'week6-coincidence', 'week6-vastly', 'week6-superstitious', 'week6-conclusion', 'week6-compliment',
    'week6-ironic', 'week6-slump', 'week6-trivia', 'week6-avoid', 'week6-curse', 'week6-wiz', 'week6-dread',
    'week6-paralyzed', 'week6-jinx', 'week6-hospitality', 'week6-misfortunate', 'week6-pitcher', 'week6-attire'
  ],
  'Week7': [
    'week7-uncover', 'week7-absorb', 'week7-slide', 'week7-host', 'week7-debate', 'week7-exceed',
    'week7-expectation', 'week7-drought', 'week7-consequence', 'week7-crack', 'week7-impact', 'week7-shift',
    'week7-attitude', 'week7-unexpected', 'week7-notable', 'week7-awareness', 'week7-essence', 'week7-mesmerize',
    'week7-replica', 'week7-analyze', 'week7-significantly', 'week7-exhilarating', 'week7-recognition',
    'week7-prominent', 'week7-portrait', 'week7-charm', 'week7-insure', 'week7-clarify', 'week7-extensive',
    'week7-negotiation'
  ],
  'Week8': [
    'week8-subsidy', 'week8-jobopportunity', 'week8-remote', 'week8-encourage', 'week8-giveup', 'week8-particular',
    'week8-fetus', 'week8-suspicious', 'week8-amenity', 'week8-sensitive', 'week8-cynical', 'week8-gathering',
    'week8-lively', 'week8-conservative', 'week8-slim', 'week8-isolation', 'week8-appeal', 'week8-remain',
    'week8-instability', 'week8-drowsy', 'week8-adolescent', 'week8-worsen', 'week8-misconception', 'week8-tense',
    'week8-productive', 'week8-brash', 'week8-consolidate', 'week8-gregarious', 'week8-vivid', 'week8-frequently'
  ],
  'Week9': [
    'week9-toll', 'week9-spiral', 'week9-lava', 'week9-meteorology', 'week9-correspondent', 'week9-casualty',
    'week9-troop', 'week9-ornament', 'week9-crooked', 'week9-evacuate', 'week9-hailstorm', 'week9-individual',
    'week9-encounter', 'week9-norm', 'week9-hazard', 'week9-media', 'week9-oral', 'week9-industrial',
    'week9-avalanche', 'week9-relyon', 'week9-cognitive', 'week9-devastating', 'week9-pop', 'week9-reflect',
    'week9-verify', 'week9-rate', 'week9-increased', 'week9-colleague', 'week9-concept', 'week9-contagion'
  ],
  'Week10': [
    'week10-humannature', 'week10-lifelong', 'week10-shredder', 'week10-presumably', 'week10-sum',
    'week10-accordingly', 'week10-participate', 'week10-alltheway', 'week10-excuse', 'week10-version',
    'week10-honest', 'week10-extent', 'week10-determine', 'week10-cheat', 'week10-ingredient', 'week10-justify',
    'week10-recipient', 'week10-recipe', 'week10-liquefy', 'week10-pestle', 'week10-extract', 'week10-mortar',
    'week10-hassle', 'week10-harvest', 'week10-roast', 'week10-antioxidant', 'week10-caffeine', 'week10-enzyme',
    'week10-molecule', 'week10-restore'
  ],
  'Week11': [
    'week11-legend', 'week11-impossibility', 'week11-tandem', 'week11-cliff', 'week11-thrill', 'week11-courage',
    'week11-headfirst', 'week11-illegally', 'week11-steer', 'week11-mankind', 'week11-parachute', 'week11-motivate',
    'week11-generation', 'week11-thinker', 'week11-hideous', 'week11-fantastic', 'week11-rant', 'week11-medium',
    'week11-arachnophobia', 'week11-petrified', 'week11-vomit', 'week11-sane', 'week11-contagious',
    'week11-irrational', 'week11-phobia', 'week11-desensitize', 'week11-nauseous', 'week11-virtual',
    'week11-patient', 'week11-prescription'
  ],
  'Week12': [
    'week12-depth', 'week12-descend', 'week12-crawl', 'week12-conquer', 'week12-inverted', 'week12-necessity',
    'week12-establish', 'week12-ease', 'week12-sump', 'week12-route', 'week12-ascent', 'week12-cascade',
    'week12-outoftime', 'week12-relatively', 'week12-peep', 'week12-emerge', 'week12-reaction', 'week12-nosy',
    'week12-reflection', 'week12-evolve', 'week12-article', 'week12-enrich', 'week12-motivation', 'week12-genuine',
    'week12-content', 'week12-receptionist', 'week12-sue', 'week12-fire', 'week12-cheapskate', 'week12-dismissal'
  ],
  'Essay3': [
    'essay3-squint', 'essay3-glance', 'essay3-luscious', 'essay3-rockingchair', 'essay3-solemn', 'essay3-course',
    'essay3-wisp', 'essay3-nibble', 'essay3-mutter', 'essay3-chatter', 'essay3-deduction', 'essay3-handkerchief',
    'essay3-rubbish', 'essay3-climax', 'essay3-munch', 'essay3-luminous', 'essay3-insulated', 'essay3-amateur',
    'essay3-groan', 'essay3-ovation', 'essay3-topple', 'essay3-encouragement', 'essay3-oblige', 'essay3-astonish',
    'essay3-wheeze', 'essay3-salvage', 'essay3-court', 'essay3-jinx', 'essay3-glum', 'essay3-strain'
  ],
  'Essay4': [
    'essay4-bundle', 'essay4-midst', 'essay4-boom', 'essay4-thumb', 'essay4-celebrity', 'essay4-collapse',
    'essay4-intermission', 'essay4-reminder', 'essay4-coax', 'essay4-souvenir', 'essay4-recital',
    'essay4-entomologist', 'essay4-amble', 'essay4-flustered', 'essay4-dreadfully', 'essay4-afford',
    'essay4-horizon', 'essay4-splutter', 'essay4-opinion', 'essay4-national', 'essay4-fascinate', 'essay4-meadow',
    'essay4-retirement', 'essay4-encore', 'essay4-commuter', 'essay4-piercing', 'essay4-vanish', 'essay4-grate',
    'essay4-leapfrog', 'essay4-deserted'
  ],
  'Essay5': [
    'essay5-insult', 'essay5-squint', 'essay5-directly', 'essay5-warn', 'essay5-bash', 'essay5-unfortunately',
    'essay5-disappointing', 'essay5-frustration', 'essay5-astonishment', 'essay5-intend', 'essay5-frizzy',
    'essay5-paperback', 'essay5-piccolo', 'essay5-recess', 'essay5-pitiful', 'essay5-frivolous', 'essay5-clutch',
    'essay5-guilty', 'essay5-accomplish', 'essay5-decoration', 'essay5-peek', 'essay5-blender', 'essay5-railing',
    'essay5-slither', 'essay5-massage', 'essay5-barbaric', 'essay5-grind', 'essay5-relief', 'essay5-convince',
    'essay5-hesitate'
  ],
  'Essay6': [
    'essay6-barely', 'essay6-interrupt', 'essay6-evidence', 'essay6-figureout', 'essay6-imagination',
    'essay6-willing', 'essay6-proof', 'essay6-brilliant', 'essay6-rummage', 'essay6-courage', 'essay6-wreck',
    'essay6-terrified', 'essay6-block', 'essay6-indisgust', 'essay6-cellar', 'essay6-indicate', 'essay6-hedge',
    'essay6-padlock', 'essay6-insist', 'essay6-attic', 'essay6-equipment', 'essay6-remotely', 'essay6-intelligent',
    'essay6-telepathy', 'essay6-average', 'essay6-stagger', 'essay6-crucial', 'essay6-caution', 'essay6-awful',
    'essay6-puddle'
  ],
  'Essay7': [
    'essay7-failure', 'essay7-innocence', 'essay7-appropriately', 'essay7-tender', 'essay7-explosion',
    'essay7-expedition', 'essay7-kidnap', 'essay7-faint', 'essay7-pathetic', 'essay7-sleepless', 'essay7-prepare',
    'essay7-outrage', 'essay7-impatient', 'essay7-reputation', 'essay7-rumor', 'essay7-torment', 'essay7-demand',
    'essay7-complicate', 'essay7-social', 'essay7-suspicious', 'essay7-massacre', 'essay7-mention', 'essay7-noble',
    'essay7-prisoner', 'essay7-sprint', 'essay7-grudgingly', 'essay7-temporary', 'essay7-belligerently',
    'essay7-porch', 'essay7-recognize'
  ],
  'Essay8': [
    'essay8-hideous', 'essay8-hostile', 'essay8-creep', 'essay8-blabber', 'essay8-pretend', 'essay8-nonsense',
    'essay8-emotion', 'essay8-prevent', 'essay8-concentrate', 'essay8-glance', 'essay8-disaster', 'essay8-maniac',
    'essay8-alternate', 'essay8-unmask', 'essay8-brink', 'essay8-encyclopedia', 'essay8-stubbornly',
    'essay8-invasion', 'essay8-disappointed', 'essay8-counsel', 'essay8-auditorium', 'essay8-casualty',
    'essay8-chorus', 'essay8-jitters', 'essay8-agony', 'essay8-plead', 'essay8-angelic', 'essay8-stumble',
    'essay8-cruiser', 'essay8-earthling'
  ],
  'Essay9': [
    'essay9-brilliant', 'essay9-gap', 'essay9-devilish', 'essay9-dormitory', 'essay9-pale', 'essay9-enormous',
    'essay9-grasp', 'essay9-crouch', 'essay9-pound', 'essay9-trumpet', 'essay9-impossible', 'essay9-desolate',
    'essay9-craggy', 'essay9-raw', 'essay9-thunder', 'essay9-massive', 'essay9-cloak', 'essay9-tremble',
    'essay9-flavor', 'essay9-freaky', 'essay9-orphanage', 'essay9-labrador', 'essay9-rummage', 'essay9-punish',
    'essay9-suspiciously', 'essay9-absolutely', 'essay9-squiggly', 'essay9-collect', 'essay9-offend',
    'essay9-forlorn'
  ],
  'Essay10': [
    'essay10-tremendous', 'essay10-foul', 'essay10-discover', 'essay10-peer', 'essay10-embed', 'essay10-bellow',
    'essay10-journey', 'essay10-innocently', 'essay10-insult', 'essay10-fragment', 'essay10-fond',
    'essay10-politely', 'essay10-orchestra', 'essay10-lurk', 'essay10-hefty', 'essay10-burst', 'essay10-intercept',
    'essay10-crook', 'essay10-mood', 'essay10-creature', 'essay10-colossal', 'essay10-disappear', 'essay10-blurred',
    'essay10-icicle', 'essay10-wasteland', 'essay10-nightmarish', 'essay10-violent', 'essay10-sage', 'essay10-duck',
    'essay10-rumble'
  ],
  'Essay11': [
    'essay11-gravely', 'essay11-laborious', 'essay11-arithmetic', 'essay11-pardon', 'essay11-drown',
    'essay11-contraption', 'essay11-cozy', 'essay11-incredible', 'essay11-statue', 'essay11-dim', 'essay11-murky',
    'essay11-gigantic', 'essay11-mow', 'essay11-flatten', 'essay11-speechless', 'essay11-lawn', 'essay11-gilded',
    'essay11-precious', 'essay11-cautiously', 'essay11-determined'
  ],
  'Essay12': [
    'essay12-frantic', 'essay12-supreme', 'essay12-decisive', 'essay12-impose', 'essay12-aghast',
    'essay12-accomplish', 'essay12-scowl', 'essay12-permission', 'essay12-apparently', 'essay12-flinch',
    'essay12-apology', 'essay12-pinpoint', 'essay12-roar', 'essay12-quantity', 'essay12-clutch', 'essay12-glimpse',
    'essay12-courageous', 'essay12-curious', 'essay12-hideous', 'essay12-capture', 'essay12-clever', 'essay12-brute',
    'essay12-fury', 'essay12-telegram', 'essay12-compliment', 'essay12-gratitude', 'essay12-splendid',
    'essay12-magnificent', 'essay12-cottage', 'essay12-pupil'
  ]
};

var ENGLISH_SUBJECT = { READING: '리딩', ESSAY: '에세이' };

/** offset 0=Fri, 1=Sat, 2=Sun, 3=Mon, 4=Tue(리딩시험), 5=Wed, 6=Thu(에세이시험) */
var ENGLISH_SCHEDULE = [
  { reading: 15, essay: 15 }, // Fri — 다음주 세트 헤드스타트
  { reading: 15, essay: 15 }, // Sat
  { reading: 15, essay: 15 }, // Sun
  { reading: 30, essay: 0 },  // Mon — 화요일 시험 집중
  { reading: 30, essay: 15 }, // Tue — 리딩 시험일
  { reading: 0, essay: 30 },  // Wed — 목요일 시험 집중
  { reading: 0, essay: 30 }   // Thu — 에세이 시험일
];

/**
 * Reward for the Nth consecutive correct answer today. Ramps up slowly and
 * peaks on the very last problem of a full 30-item day, summing to exactly
 * 50 across a perfect streak (see the file header for the reasoning).
 */
var ENGLISH_REWARD_BY_STREAK = [
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 1st-19th
  2, 2, 2, 2, 2, 2,                                        // 20th-25th
  3, 3,                                                     // 26th-27th
  4, 4,                                                     // 28th-29th
  5                                                          // 30th
];

function englishStreakReward_(streak) {
  var idx = Math.min(Math.max(streak, 1), ENGLISH_REWARD_BY_STREAK.length) - 1;
  return ENGLISH_REWARD_BY_STREAK[idx];
}

/** Which week (WeekN/EssayN) and schedule phase apply to a given logical date. */
function englishCycle_(dateStr, settings) {
  // Sheets often auto-converts a typed "2026-09-04" into a real Date cell,
  // so accept either a Date object or a plain string here (asDateStr_ handles both).
  var anchorDate = settings['영어기준일'] ? asDateStr_(settings['영어기준일']) : '2026-09-04';
  var anchorWeek = settingNum_(settings, '영어기준주차', 4);
  var diffDays = Math.round((new Date(dateStr + 'T12:00:00') - new Date(anchorDate + 'T12:00:00')) / 86400000);
  var offset = ((diffDays % 7) + 7) % 7;
  var weekNumber = anchorWeek + Math.floor(diffDays / 7);
  return { weekNumber: weekNumber, offset: offset, counts: ENGLISH_SCHEDULE[offset] };
}

/** wordId → { correct } lifetime correct count, from 영어단어진행 (used to prioritize weak words). */
function englishProgressMap_() {
  var map = {};
  readObjects_(SHEET.ENGLISH_PROGRESS).forEach(function (r) {
    map[String(r['단어id'])] = { correct: Number(r['정답횟수']) || 0 };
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

  var cycle = englishCycle_(dateStr, settings);
  var progress = englishProgressMap_();
  var order = 0;
  var rows = [];

  [
    { subject: ENGLISH_SUBJECT.READING, setKey: 'Week' + cycle.weekNumber, count: cycle.counts.reading },
    { subject: ENGLISH_SUBJECT.ESSAY, setKey: 'Essay' + cycle.weekNumber, count: cycle.counts.essay }
  ].forEach(function (spec) {
    if (spec.count <= 0) return;
    var ids = (ENGLISH_SETS[spec.setKey] || []).slice();
    // Weakest-first: fewer correct-so-far answers come first; shuffle ties
    // so the same word doesn't always land in the same slot.
    ids.sort(function (a, b) {
      var ca = progress[a] ? progress[a].correct : 0;
      var cb = progress[b] ? progress[b].correct : 0;
      return ca !== cb ? ca - cb : Math.random() - 0.5;
    });
    ids.slice(0, spec.count).forEach(function (wordId) {
      order++;
      rows.push([dateStr, spec.subject, wordId, order, STATUS.DAILY.PENDING, '', '']);
    });
  });

  if (!rows.length) return; // nothing scheduled today (both subjects at 0, or curriculum data missing)
  appendRows_(SHEET.ENGLISH_DAILY, rows);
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

/** Trailing correct streak among today's already-answered rows (both subjects combined, in order). */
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

function englishSubjectView_(rows, subject) {
  var subjRows = rows.filter(function (r) { return String(r['과목']) === subject; });
  return {
    items: subjRows.map(serializeEnglish_),
    allDone: subjRows.length > 0 && subjRows.every(function (r) { return String(r['상태']) === STATUS.DAILY.DONE; })
  };
}

// ── actions ────────────────────────────────────────────────────────────

function action_englishDayLoad(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var cap = settingNum_(settings, '영어일일상한', 50);

  withLock_(function () { ensureDailyEnglish_(today, settings); });

  var rows = todaysEnglish_(today);
  var earnedToday = englishEarnedToday_(rows);
  var cycle = englishCycle_(today, settings);

  return {
    date: today,
    weekNumber: cycle.weekNumber,
    streak: englishStreakSoFar_(rows),
    earnedToday: earnedToday,
    dailyCap: cap,
    remainingToday: Math.max(0, cap - earnedToday),
    reading: englishSubjectView_(rows, ENGLISH_SUBJECT.READING),
    essay: englishSubjectView_(rows, ENGLISH_SUBJECT.ESSAY)
  };
}

function action_englishAnswer(payload) {
  var settings = readSettings_();
  var today = today_(settings);
  var cap = settingNum_(settings, '영어일일상한', 50);

  var rows = todaysEnglish_(today);
  var row = find_(rows, function (r) {
    return String(r['단어id']) === String(payload.wordId) && String(r['상태']) !== STATUS.DAILY.DONE;
  });

  if (!row) {
    // No pending attempt for this word — most likely a duplicate submission
    // (double-tap / network retry). Replay the most recent recorded answer.
    var done = rows.filter(function (r) { return String(r['단어id']) === String(payload.wordId) && String(r['상태']) === STATUS.DAILY.DONE; })
      .sort(function (a, b) { return Number(b['순서']) - Number(a['순서']); });
    if (!done.length) throw new AppError_('NOT_FOUND', '오늘의 문제가 아니에요');
    var last = done[0];
    var earnedNow = englishEarnedToday_(rows);
    return {
      wordId: String(last['단어id']), subject: String(last['과목']),
      correct: last['정답여부'] === true, granted: Number(last['지급달란트']) || 0,
      streak: englishStreakSoFar_(rows), earnedToday: earnedNow, dailyCap: cap,
      remainingToday: Math.max(0, cap - earnedNow), requeued: false, balance: balance_()
    };
  }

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
      reason: '영어(' + String(row['과목']) + ') 단어: ' + String(payload.word || row['단어id']), amount: granted,
      ref: String(row['단어id']) + '@' + String(row['순서'])
    });
  }

  // Lifetime progress (used only to prioritize weak words on future active days).
  var progRows = readObjects_(SHEET.ENGLISH_PROGRESS);
  var prog = find_(progRows, function (r) { return String(r['단어id']) === String(row['단어id']); });
  var newCorrectCount = (prog ? Number(prog['정답횟수']) || 0 : 0) + (correct ? 1 : 0);
  if (prog) {
    prog['정답횟수'] = newCorrectCount;
    prog['마지막시도일'] = today;
    writeObjectRow_(SHEET.ENGLISH_PROGRESS, prog);
  } else {
    appendObject_(SHEET.ENGLISH_PROGRESS, { '단어id': row['단어id'], '정답횟수': newCorrectCount, '마지막시도일': today });
  }

  // Wrong answer: requeue the same word at the end of today's list so it
  // comes back before the session ends, instead of waiting for tomorrow.
  var requeued = false;
  if (!correct) {
    var nextOrder = rows.reduce(function (max, r) { return Math.max(max, Number(r['순서']) || 0); }, 0) + 1;
    appendObject_(SHEET.ENGLISH_DAILY, {
      '날짜': today, '과목': row['과목'], '단어id': row['단어id'], '순서': nextOrder,
      '상태': STATUS.DAILY.PENDING, '정답여부': '', '지급달란트': ''
    });
    requeued = true;
  }

  var earnedAfter = earnedBefore + granted;
  return {
    wordId: String(row['단어id']),
    subject: String(row['과목']),
    correct: correct,
    granted: granted,
    streak: newStreak,
    earnedToday: earnedAfter,
    dailyCap: cap,
    remainingToday: Math.max(0, cap - earnedAfter),
    requeued: requeued,
    balance: balance_()
  };
}
