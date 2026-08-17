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
  apiUrl: 'PASTE_YOUR_WEB_APP_EXEC_URL_HERE',
  // Must match the SHARED_SECRET Script Property:
  secret: 'PASTE_YOUR_SHARED_SECRET_HERE'
};
