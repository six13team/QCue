/* =====================================================================
   rehearsal.js — リハーサルモード（頭出し・マーカー再生・リハ用トランスポート）
   画面更新・メッセージは emitChange() / notify()（store.js の Hooks）経由。DOM には触れない。
   ===================================================================== */

function stopRehearsal() {
  if (R.fadeTimer) { clearTimeout(R.fadeTimer); R.fadeTimer = null; }
  if (R.src) {
    const s = R.src;
    R.src = null;
    s.onended = null;
    try { s.stop(); } catch (e) { /* noop */ }
    try { s.disconnect(); } catch (e) { /* noop */ }
  }
  if (R.gain) { try { R.gain.disconnect(); } catch (e) {} R.gain = null; }
  disposeEqChain(R.eq);   // 追加
  R.eq = null;
  R.padIdx = null;
}

function rehearsalPlay(song, offsetSec, padIdx) {
  ensureAudio();
  if (!AudioEngine.ctx) return;
  stopRehearsal();
  R.paused = null;
  const plNow = getPlaylist(R.playlistPad);
  const k = plNow ? plNow.songs.indexOf(song) : -1;
  if (k >= 0) R.cur = k;

  if (!song.buffer) {
    notify(`「${song.title}」の音源が未読込です`);
    return;
  }

  const ctx = AudioEngine.ctx;
  const src = ctx.createBufferSource();
  src.buffer = song.buffer;
// rehearsalPlay() 内の g 生成〜src.start を差し替え
  const tr = trimRangeOf(song);
  const absOff = clamp(offsetSec || 0, tr.start, Math.max(tr.start, tr.end - 0.02));
  const relOff = absOff - tr.start;
  const playDur = Math.max(0.02, tr.end - absOff);

  const g = ctx.createGain();
  scheduleTrimFades(g.gain, ctx.currentTime, dbToGain(song.gainDb), playDur, {
    fadeIn: relOff === 0 && tr.hasIn,
    fadeOut: tr.hasOut
  });

  src.connect(g);
  R.eq = routeThroughEq(g, song.eq);

  src.onended = () => {
    if (R.src !== src) return;
    R.src = null;
    R.gain = null;
    disposeEqChain(R.eq);
    R.eq = null;
    R.padIdx = null;
    emitChange();
  };

  R.src = src;
  R.gain = g;
  R.startAt = ctx.currentTime;
  R.offset = relOff;
  R.duration = tr.dur;
  R.padIdx = padIdx;
  R.gainDb = song.gainDb;
  S.vu.gainDb = song.gainDb;

  src.start(0, absOff, playDur);
  emitChange();

  const off = clamp(offsetSec || 0, 0, Math.max(0, song.buffer.duration - 0.02));
  src.onended = () => {
    if (R.src !== src) return;
    R.src = null;
    R.gain = null;
    disposeEqChain(R.eq);
    R.eq = null;
    R.padIdx = null;
    emitChange();
  };

  R.src = src;
  R.gain = g;
  R.startAt = ctx.currentTime;
  R.offset = off;
  R.duration = song.buffer.duration;
  R.padIdx = padIdx;
  R.gainDb = song.gainDb;
  S.vu.gainDb = song.gainDb;

  src.start(0, off);
  emitChange();
}

let tapTimer = null;
let pendingTapIdx = -1;
const DOUBLE_TAP_MS = 240;

function clearPendingTap() {
  if (tapTimer) {
    clearTimeout(tapTimer);
    tapTimer = null;
  }
  pendingTapIdx = -1;
}

function rehearsalTap(i) {
  const pl = getPlaylist(R.playlistPad);

  // プレイリスト選択階層はダブルタップ不要のため即座に遷移
  if (R.level === 'playlists') {
    clearPendingTap();
    const target = getPlaylist(i);
    if (!target || !target.songs.length) { notify('プレイリストが空です'); return; }
    R.playlistPad = i;
    R.level = 'songs';
    R.songIndex = null;
    emitChange();
    return;
  }

  // 同じパッドへの2回目タップ（ダブルタップ成立）
  if (tapTimer && pendingTapIdx === i) {
    clearPendingTap();
    handleRehearsalDoubleTap(i, pl);
    return;
  }

  // 別パッドをタップした場合は前の待機をキャンセル
  clearPendingTap();
  pendingTapIdx = i;
  tapTimer = setTimeout(() => {
    clearPendingTap();
    handleRehearsalSingleTap(i, pl);
  }, DOUBLE_TAP_MS);
}

function handleRehearsalSingleTap(i, pl) {
  if (R.level === 'songs') {
    const song = pl?.songs[i];
    if (!song) return;
    // すでにこのパッドが再生中なら即停止
    if (R.src && R.padIdx === i) {
      stopRehearsal();
      emitChange();
      return;
    }
    rehearsalPlay(song, 0, i);
    return;
  }

  // R.level === 'markers'
  const song = pl?.songs[R.songIndex];
  if (!song) return;
  const mk = song.markers[i];
  if (!mk) return;

  // すでにこのマーカーパッドが再生中なら即停止
  if (R.src && R.padIdx === i) {
    stopRehearsal();
    emitChange();
    return;
  }
  rehearsalPlay(song, mk.time, i);
}

function handleRehearsalDoubleTap(i, pl) {
  if (R.level === 'songs') {
    const song = pl?.songs[i];
    if (!song) return;
    stopRehearsal();
    R.paused = null;
    R.songIndex = i;
    R.level = 'markers';
    emitChange();
    return;
  }

  // R.level === 'markers'
  const song = pl?.songs[R.songIndex];
  if (!song || !R.src) return;

  const pos = trimRangeOf(song).start + rehearsalPos();
  const existing = song.markers[i];

  if (existing) {
    // 既存マーカーの上書き登録（ラベルやIDは保持）
    existing.time = pos;
    R.padIdx = i; // 上書きしたパッドへハイライトを移動
    const name = existing.label || `MK ${i + 1}`;
    notify(`マーカー上書き (${name}): ${fmtClock(pos)}`);
    emitChange();
    return;
  }

  // 新規登録：使用中の画面パッド数を超えないかチェック
  const maxPads = S.rows * S.cols;
  if (song.markers.length >= maxPads) {
    notify(`マーカー上限（${maxPads}個）に達しています`);
    return;
  }

  song.markers.push({ id: uid(), label: '', time: pos });
  R.padIdx = song.markers.length - 1; // 新規登録されたマーカーのパッドへハイライトを移動
  notify(`マーカー登録: ${fmtClock(pos)}`);
  emitChange();
}

function rehearsalSongIndex() {
  if (R.level === 'markers' && R.songIndex != null) return R.songIndex;
  if (R.level === 'songs' && R.src && R.padIdx != null) return R.padIdx;
  return R.cur || 0;
}

function rehearsalPos() {
  return AudioEngine.ctx && R.src ? R.offset + (AudioEngine.ctx.currentTime - R.startAt) : 0;
}

function rehearsalPlayAt(pl, idx, from) {
  const song = pl.songs[idx];
  if (!song) return;
  if (R.level === 'markers') R.songIndex = idx;
  rehearsalPlay(song, from || 0, R.level === 'songs' ? idx : null);
}

/* プログレスバーからのシーク（再生中のみ）。同じ曲・同じハイライト(padIdx)のまま sec へ飛ぶ */
function rehearsalSeek(sec) {
  if (!R.src || R.playlistPad == null) return;
  const pl = getPlaylist(R.playlistPad);
  if (!pl || !pl.songs.length) return;
  const song = pl.songs[clamp(rehearsalSongIndex(), 0, pl.songs.length - 1)];
  if (!song || !song.buffer) return;
  const padIdx = R.padIdx;   // rehearsalPlay → stopRehearsal() が null にするため先に退避
  clearPendingTap();
  const tr = trimRangeOf(song);
  rehearsalPlay(song, tr.start + sec, padIdx);
}

function rehearsalTransport(cmd) {
  clearPendingTap();
  const pl = R.playlistPad != null ? getPlaylist(R.playlistPad) : null;
  if (!pl || !pl.songs.length || R.level === 'playlists') {
    notify('プレイリストを選んでください'); return;
  }
  ensureAudio();
  const cur = clamp(rehearsalSongIndex(), 0, pl.songs.length - 1);

  if (cmd === 'play') {
    if (R.src) return;
    if (R.paused) { rehearsalPlayAt(pl, cur, R.paused.pos); return; }
    rehearsalPlayAt(pl, cur, 0);
    return;
  }
  if (cmd === 'pause') {
    if (!R.src || !R.gain || !AudioEngine.ctx) return;
    const ctx = AudioEngine.ctx, g = R.gain, now = ctx.currentTime, src = R.src;
    const dur = Math.max(0.01, Settings.data.fadeSec);
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.linearRampToValueAtTime(0.0001, now + dur);
    if (R.fadeTimer) clearTimeout(R.fadeTimer);
    R.fadeTimer = setTimeout(() => {
      R.fadeTimer = null;
      if (R.src !== src) return;
      const song = pl.songs[cur];
      const pos = clamp(rehearsalPos(), 0, song?.buffer ? song.buffer.duration : rehearsalPos());
      stopRehearsal();
      R.paused = { pos };
      emitChange();
    }, dur * 1000 + 10);
    return;
  }
  if (cmd === 'stop') {
    stopRehearsal();
    R.paused = null;
    R.cur = 0;
    emitChange();
    return;
  }
  if (cmd === 'next') {
    if (cur + 1 >= pl.songs.length) { notify('最後の曲です'); return; }
    rehearsalPlayAt(pl, cur + 1, 0);
    return;
  }
  if (cmd === 'prev') {
    const target = (R.src && rehearsalPos() > 3) ? cur : Math.max(0, cur - 1);
    rehearsalPlayAt(pl, target, 0);
  }
}