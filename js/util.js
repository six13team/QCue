/* =====================================================================
   util.js — 汎用ユーティリティ（純粋関数のみ。他ファイルに依存しない）
   ===================================================================== */


/* ------------------------------- utils ------------------------------- */
const $  = (s, r = document) => r.querySelector(s);

const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const uid      = () => Math.random().toString(36).slice(2, 9);

const clamp    = (v, a, b) => Math.min(b, Math.max(a, v));

const dbToGain = (db) => Math.pow(10, db / 20);

const fmtClock = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const d = Math.floor((s * 10) % 10);
  return `${m}:${String(sec).padStart(2, '0')}.${d}`;
};

const fmtHMS = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
