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
  apiUrl: 'https://script.google.com/macros/s/AKfycbwT6I-f5-15NiPUSJsIUuDbh2l35IKK7HfU6hn7Ei_S7C6dIG1mNzT43m4VU3c3Y7nv/exec',
  // Must match the SHARED_SECRET Script Property:
  secret: '812ea554-86a3-449d-90f0-203fa1ce6e7e'
};
