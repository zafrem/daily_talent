/**
 * Router.gs — HTTP entry point (§7).
 *
 * The whole API is a single POST endpoint. Requests are plain-text JSON to
 * satisfy CORS "simple request" rules (C-01) — never add custom headers on the
 * client and never rely on OPTIONS preflight.
 */

function doPost(e) {
  var body, action, requestId;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (parseErr) {
    return err_('BAD_REQUEST', '요청을 이해하지 못했어요');
  }

  action = body.action;
  requestId = body.requestId;
  var scope = body.scope || 'child';

  // 1) Shared-secret gate (AD-02). Not real auth — blocks bot scans.
  if (body.secret !== requireProp_(PROP.SHARED_SECRET)) {
    logEvent_(action, requestId, STATUS.EVENT.FAIL, { reason: 'secret' });
    return err_('UNAUTHORIZED', '접근할 수 없어요');
  }

  // 2) Scope whitelist (§7.5).
  var allowedScopes = ACTION_SCOPE[action];
  if (!allowedScopes || allowedScopes.indexOf(scope) === -1) {
    logEvent_(action, requestId, STATUS.EVENT.FAIL, { reason: 'scope', scope: scope });
    return err_('FORBIDDEN', '허용되지 않은 요청이에요');
  }
  // admin scope may never invoke a write action (FR-903).
  if (scope === 'admin' && WRITE_ACTIONS[action]) {
    return err_('FORBIDDEN', '통계 페이지에서는 변경할 수 없어요');
  }

  var handler = ROUTES[action];
  if (!handler) return err_('NOT_FOUND', '알 수 없는 요청이에요');

  var isWrite = !!WRITE_ACTIONS[action];
  try {
    // 3) Dedup for writes only (§7.5 중복 방지).
    if (isWrite && isDuplicate_(requestId)) {
      logEvent_(action, requestId, STATUS.EVENT.DUP, null);
      return err_('DUPLICATE_REQUEST', '이미 처리된 요청이에요');
    }

    var payload = body.payload || {};
    var run = function () { return handler(payload, body); };
    var result = isWrite ? withLock_(run) : run();

    logEvent_(action, requestId, STATUS.EVENT.OK, null);
    return ok_(result);
  } catch (ex) {
    if (ex && ex.isAppError) {
      logEvent_(action, requestId, STATUS.EVENT.FAIL, { code: ex.code });
      return err_(ex.code, ex.message);
    }
    logEvent_(action, requestId, STATUS.EVENT.FAIL, { error: String(ex) });
    return err_('INTERNAL', '문제가 생겼어요. 잠깐 뒤 다시 해봐요');
  }
}

/** GET is only a health check — never returns data. */
function doGet() {
  return json_({ ok: true, service: 'daily-talent', serverTime: isoNow_() });
}

/** action → handler map. Handlers are defined in Actions_*.gs. */
var ROUTES = {
  'bootstrap': action_bootstrap,
  'day.load': action_dayLoad,
  'task.complete': action_taskComplete,
  'task.uncomplete': action_taskUncomplete,
  'mood.set': action_moodSet,
  'reading.create': action_readingCreate,
  'reading.list': action_readingList,
  'diary.save': action_diarySave,
  'diary.list': action_diaryList,
  'novel.list': action_novelList,
  'novel.create': action_novelCreate,
  'novel.status': action_novelStatus,
  'novel.episodes': action_novelEpisodes,
  'novel.episode.get': action_novelEpisodeGet,
  'novel.episode.save': action_novelEpisodeSave,
  'shop.list': action_shopList,
  'shop.purchase': action_shopPurchase,
  'doodle.save': action_doodleSave,
  'doodle.list': action_doodleList,
  'exception.request': action_exceptionRequest,
  'exception.list': action_exceptionList,
  'report.weekly': action_reportWeekly,
  'report.monthly': action_reportMonthly,
  'report.summary': action_reportSummary
};
