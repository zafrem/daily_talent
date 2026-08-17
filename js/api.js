/**
 * api.js — Single-endpoint client (§7.1). Uses a CORS "simple request":
 * text/plain body, no custom headers, follow redirects (C-01).
 */
window.DT = window.DT || {};

DT.api = (function () {
  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  /** Typed error thrown for callers to localize via error.<code>. */
  function ApiError(code, message) { this.code = code; this.message = message; }

  function call(action, payload, scope) {
    var cfg = window.DT_CONFIG || {};
    if (!cfg.apiUrl || cfg.apiUrl.indexOf('PASTE_') === 0) {
      return Promise.reject(new ApiError('CONFIG', 'config.js not set'));
    }
    var body = {
      secret: cfg.secret,
      scope: scope || 'child',
      action: action,
      requestId: uuid(),
      payload: payload || {}
    };
    return fetch(cfg.apiUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (res && res.ok) return res.data;
        throw new ApiError((res && res.error) || 'INTERNAL', res && res.message);
      })
      .catch(function (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError('NETWORK', String(e && e.message || e));
      });
  }

  return { call: call, uuid: uuid, ApiError: ApiError };
})();
