/**
 * Config.gs — Constants, Script Properties access, and sheet schema definitions.
 *
 * Nothing in this file is hard-coded business logic; all tunable values live in
 * the `설정` sheet (NFR-501/502). The only environment secrets live in Script
 * Properties (NFR-503).
 */

/** Script Property keys. Set these once via the Apps Script editor or setup. */
var PROP = {
  SPREADSHEET_ID: 'SPREADSHEET_ID', // required
  SHARED_SECRET: 'SHARED_SECRET',   // required (AD-02)
  DRIVE_ROOT: 'DRIVE_ROOT_ID'       // optional; auto-created if absent
};

/** Canonical sheet names (§4.1). */
var SHEET = {
  SETTINGS: '설정',
  TEMPLATES: '할일템플릿',
  DAILY: '일일할일',
  READING: '독서기록',
  LEDGER: '달란트원장',
  SHOP: '상점',
  PURCHASE: '구매내역',
  MOOD: '기분',
  EXCEPTION: '예외요청',
  DOODLE: '낙서',
  DIARY: '일기',
  NOVEL: '소설',
  NOVEL_EP: '소설회차',
  EVENTLOG: '이벤트로그'
};

/** Column order for each sheet — the single source of truth for setup + I/O. */
var COLUMNS = {
  '설정': ['키', '값', '설명'],
  '할일템플릿': ['템플릿id', '제목', '제목_en', '카테고리', '요일규칙', '달란트', '마감시각', '활성'],
  '일일할일': ['날짜', '인스턴스id', '템플릿id', '제목', '제목_en', '카테고리', '달란트', '마감시각', '상태', '완료시각_서버', '완료시각_기기'],
  '독서기록': ['기록id', '일시', '날짜', '책제목', '저자', '페이지', '피드백', '글자수', '지급달란트'],
  '달란트원장': ['일시', '구분', '사유', '출처', '수량', '참조id'],
  '상점': ['상품id', '상품명', '상품명_en', '가격', '재고', '활성'],
  '구매내역': ['구매id', '일시', '상품id', '상품명', '가격', '상태', '부모메모'],
  '기분': ['날짜', '기분', '메모'],
  '예외요청': ['요청id', '요청일시', '대상날짜', '사유', '상태', '부모메모'],
  '낙서': ['낙서id', '일시', '날짜', '제목', '파일id', '크기'],
  '일기': ['일기id', '일시', '날짜', '날씨', '기분', '제목', '내용', '글자수', '지급달란트', '부모답글'],
  '소설': ['소설id', '생성일시', '수정일시', '제목', '장르', '설명', '표지색상', '상태', '총회차', '총글자수', '부모감상평'],
  '소설회차': ['회차id', '소설id', '회차번호', '일시', '날짜', '소제목', '요약', '파일id', '글자수', '지급달란트', '부모답글'],
  '이벤트로그': ['서버시각', '액션', '요청id', '결과', '페이로드']
};

/** Enumerations. */
var STATUS = {
  DAILY: { PENDING: '대기', DONE: '완료', OVERDUE: '마감초과', EXCEPTION: '예외' },
  LEDGER: { EARN: '획득', SPEND: '사용', CANCEL: '취소' },
  SOURCE: { TASK: '할일', READING: '독서', DIARY: '일기', NOVEL: '소설', BONUS: '보너스', SHOP: '상점' },
  PURCHASE: { PENDING: '수령대기', DONE: '완료', CANCELLED: '취소' },
  EXCEPTION: { PENDING: '대기', APPROVED: '승인', REJECTED: '거절' },
  NOVEL: { ONGOING: '연재중', COMPLETED: '완결' },
  EVENT: { OK: '성공', FAIL: '실패', DUP: '중복무시' }
};

/** Default settings seeded by setupSheets() (§4.1). */
var DEFAULT_SETTINGS = [
  ['아이이름', '', '인사 문구에 사용'],
  ['하루경계시각', '04:00', '이 시각 이전은 전날로 간주'],
  ['독서기본달란트', '1', '독서 기록 시 기본 지급'],
  ['독서100자당달란트', '10', '감상문 100자마다 추가 지급'],
  ['독서일일상한', '30', '하루 독서 획득 상한 (0이면 무제한)'],
  ['일기기본달란트', '2', '일기 작성 시 기본 지급'],
  ['일기100자당달란트', '5', '일기 100자마다 추가 지급'],
  ['일기일일상한', '15', '하루 일기 획득 상한 (0이면 무제한)'],
  ['소설기본달란트', '2', '소설 회차 작성 시 기본 지급'],
  ['소설300자당달란트', '5', '소설 300자마다 추가 지급'],
  ['소설일일상한', '20', '하루 소설 획득 상한 (0이면 무제한)'],
  ['낙서일일상한', '10', '하루 저장 가능한 낙서 수'],
  ['기본언어', 'ko', '최초 접속 시 언어'],
  ['기본테마', 'blue', '최초 접속 시 테마'],
  ['연속달성보너스', '20', '7일 연속 달성 시 보너스 달란트']
];

/** Whitelist: which actions each scope may call (§7.5 "쓰기 차단"). */
var ACTION_SCOPE = {
  'bootstrap': ['child'],
  'day.load': ['child'],
  'task.complete': ['child'],
  'task.uncomplete': ['child'],
  'mood.set': ['child'],
  'reading.create': ['child'],
  'reading.list': ['child'],
  'diary.save': ['child'],
  'diary.list': ['child'],
  'novel.list': ['child'],
  'novel.create': ['child'],
  'novel.status': ['child'],
  'novel.episodes': ['child'],
  'novel.episode.get': ['child'],
  'novel.episode.save': ['child'],
  'shop.list': ['child'],
  'shop.purchase': ['child'],
  'doodle.save': ['child'],
  'doodle.list': ['child'],
  'exception.request': ['child'],
  'exception.list': ['child'],
  'report.weekly': ['child', 'admin'],
  'report.monthly': ['child', 'admin'],
  'report.summary': ['admin']
};

/** Actions that mutate state — forbidden for admin scope (FR-903, §7.4 FORBIDDEN). */
var WRITE_ACTIONS = {
  'task.complete': true, 'task.uncomplete': true, 'mood.set': true,
  'reading.create': true, 'diary.save': true,
  'novel.create': true, 'novel.status': true, 'novel.episode.save': true,
  'shop.purchase': true, 'doodle.save': true,
  'exception.request': true
};

function prop_(key) {
  return PropertiesService.getScriptProperties().getProperty(key);
}

function requireProp_(key) {
  var v = prop_(key);
  if (!v) throw new Error('Missing Script Property: ' + key);
  return v;
}

function ss_() {
  return SpreadsheetApp.openById(requireProp_(PROP.SPREADSHEET_ID));
}

function sheet_(name) {
  var s = ss_().getSheetByName(name);
  if (!s) throw new Error('Sheet not found: ' + name);
  return s;
}

/** Number setting with fallback. */
function settingNum_(settings, key, fallback) {
  var v = settings[key];
  if (v === undefined || v === null || v === '') return fallback;
  var n = Number(v);
  return isNaN(n) ? fallback : n;
}
