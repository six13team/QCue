/* =====================================================================
   store.js — データモデル・状態(S/R)・初期設定・IndexedDB・保存用シリアライズ
   ===================================================================== */

/* ------------------------- データモデル ------------------------- */
function newSong(title = '新しい曲') {
  return {
    id: uid(), title, fileName: '', buffer: null, duration: 0,
    gainDb: 0,
    peakDb: null,
    rmsDb: null,
    eq: eqDefault(),              // 追加
    endAction: 'auto_next',
    intervalSec: 0,
    markers: [{ id: uid(), label: '頭', time: 0 }],
    meta: { act: '', scene: '', script: '' },
    trimStart: 0,
    trimEnd: null
  };
}

function newPlaylist(name) {
  return { id: uid(), name, isSE: false, songs: [] };
}

function newRt() {
  return {
    status: 'idle',
    songIndex: 0, src: null, gain: null, eq: null, timer: null,   // eq 追加
    fadeTimer: null,
    startAt: 0, offset: 0, duration: 0
  };
}


/* ------------------------- 初期設定（localStorage） ------------------------- */
/* localStorage に保存。フェード時間などが参照する。変更は onChange で外部へ通知（AudioEngine への反映は main.js が結線） */
const DEFAULTS = {
  fadeSec: 0.5,
  hpfFreq: 50,          // 追加: ハイパスフィルターのカットオフ（Hz）
  limThreshold: -1.5,
  limKnee: 0,
  limRatio: 20,
  limAttack: 0.003,
  limRelease: 0.25
};

const Settings = {
  data: { ...DEFAULTS },
  onChange: null,   // (data) => void  設定が変わった/適用されたとき
  load() {
    try {
      const raw = localStorage.getItem('cueq.settings');
      if (raw) this.data = { ...DEFAULTS, ...JSON.parse(raw) };
    } catch (e) { /* noop */ }
  },
  save() {
    try { localStorage.setItem('cueq.settings', JSON.stringify(this.data)); } catch (e) { /* noop */ }
  },
  set(k, v) {
    this.data[k] = v;
    this.save();
    this.apply();
  },
  apply() {
    if (this.onChange) this.onChange(this.data);
  }
};

/* ------------------------- アプリ状態 ------------------------- */
const S = {
  mode: 'edit',
  rows: 4, cols: 4,
  baseNote: 36, channel: 1,
  pads: [],
  rt: [],
  selected: 0,
  lastActive: null,
  show: { running: false, startAt: 0 },
  vu: { level: -60, gainDb: 0 },
  midi: { access: null, inputId: '', input: null, output: null, blinkOn: false },
  panelDirty: true
};

const R = {
  level: 'playlists',
  playlistPad: null,
  songIndex: null,
  src: null, gain: null, eq: null,   // eq 追加
  startAt: 0, offset: 0, duration: 0,
  padIdx: null, gainDb: 0,
  cur: 0,
  paused: null,
  fadeTimer: null
};

const getPlaylist = (i) => S.pads[i]?.playlist || null;

const rtOf        = (i) => S.rt[i];

const currentPlaylist = () => S.pads[S.selected]?.playlist || null;

/* 下位層（player / rehearsal）→ UI への通知口。UI 側（main.js）が差し込む。
   player 系は DOM・描画関数・toast を直接呼ばず、必ずここを経由する。
     emitChange(opts) : 状態が変わった。opts.live=true は再生中の軽量更新、opts.panel は render() にそのまま渡す
     notify(msg)      : 利用者に伝える短いメッセージ */
const Hooks = { onChange: null, onNotice: null };
const emitChange = (opts) => { if (Hooks.onChange) Hooks.onChange(opts); };
const notify = (msg) => { if (Hooks.onNotice) Hooks.onNotice(msg); };

/* ------------------------- IndexedDB 音源ストア ------------------------- */
/* キー: `audio:${song.id}` 値: Blob (元ファイル) */
const IDB = {
  db: null, ready: false,
  async open() {
    if (this.ready) return this.db;
    this.db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('cueq', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    this.ready = true;
    return this.db;
  },
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const st = tx.objectStore(store);
      const out = fn(st);
      tx.oncomplete = () => resolve(out?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
  async put(store, key, val) {
    await this.tx(store, 'readwrite', (st) => st.put(val, key));
  },
  async get(store, key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store, 'readonly').objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async del(store, key) {
    await this.tx(store, 'readwrite', (st) => st.delete(key));
  }
};

/* ------------------------- プロジェクトのシリアライズ ------------------------- */
function serialize() {
  return {
    version: 1,
    rows: S.rows, cols: S.cols,
    baseNote: S.baseNote, channel: S.channel,
    pads: S.pads.map((p) => ({
      id: p.id,
      playlist: {
        id: p.playlist.id,
        name: p.playlist.name,
        isSE: !!p.playlist.isSE,
        songs: p.playlist.songs.map((s) => ({
          id: s.id,
          title: s.title,
          fileName: s.fileName,
          duration: s.duration,
          gainDb: s.gainDb,
          peakDb: s.peakDb ?? null,   // 追加
          rmsDb: s.rmsDb ?? null,     // 追加
          eq: normalizeEq(s.eq),      // 追加
          endAction: s.endAction,
          intervalSec: s.intervalSec,
          trimStart: Number(s.trimStart) || 0,
          trimEnd: s.trimEnd == null ? null : Number(s.trimEnd),
          markers: s.markers.map((m) => ({ id: m.id, label: m.label, time: m.time })),
          meta: { act: s.meta.act, scene: s.meta.scene, script: s.meta.script }
        }))
      }
    }))
  };
}

// 曲の有効な再生範囲を返す共通ヘルパー
function trimRangeOf(song) {
  const full = song?.buffer ? song.buffer.duration : (Number(song?.duration) || 0);
  if (!(full > 0)) return { start: 0, end: 0, dur: 0, full: 0, hasIn: false, hasOut: false, trimmed: false };
  const start = clamp(Number(song.trimStart) || 0, 0, Math.max(0, full - 0.05));
  const rawEnd = song.trimEnd == null ? full : Number(song.trimEnd);
  const end = clamp(Number.isFinite(rawEnd) ? rawEnd : full, start + 0.05, full);
  const hasIn = start > 0.001;
  const hasOut = song.trimEnd != null && end < full - 0.001;
  return { start, end, dur: end - start, full, hasIn, hasOut, trimmed: hasIn || hasOut };
}