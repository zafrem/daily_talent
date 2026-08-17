/**
 * config.js — Deployment configuration. EDIT THESE TWO VALUES after deploying
 * the Apps Script Web App (see README).
 *
 * This file is shared by the child app (/) and the admin page (/admin/).
 * The `secret` is NOT real authentication — it only blocks casual bot scans
 * (SRS AD-02). Keep the GitHub repository private (NFR-404).
 */
window.DT_CONFIG = {
  // Apps Script Web App /exec URL:
  apiUrl: 'https://script.google.com/macros/s/AKfycbyvHpwPF4mtYit_Z0mWRuRpBt9y-lSkAN4ED6peHpAFgoELrylDe4k8LGlWwshKb_Kn/exec',
  // Must match the SHARED_SECRET Script Property:
  secret: '/1HDhjqN4EjDUnHTmJMP48TsOaKC4AA-uQXsc6OV7GsZBA5-eqT5E_ywld'
};
