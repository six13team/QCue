/* =====================================================================
   player.js — 本番モードの再生状態機械（再生・フェード・ロック・スタンバイ・トランスポート）
   画面更新・メッセージは emitChange() / notify()（store.js の Hooks）経由。DOM には触れない。
   ===================================================================== */

/* ------------------------- パッド再生ランタイム ------------------------- */
function stopSource(i) {
  const rt = rtOf(i);
  if (!rt) return;
  if (rt.timer) { clearTimeout(rt.timer); rt.timer = null; }
  if (rt.fadeTimer) { clearTimeout(rt.fadeTimer); rt.fadeTimer = null; }
  if (rt.src) {
    const s = rt.src;
    rt.src = null;
    s.onended = null;
    try { s.stop(); } catch (e) { /* noop */ }
    try { s.disconnect(); } catch (e) { /* noop */ }
  }
  if (rt.gain) {
    try { rt.gain.disconnect(); } catch (e) { /* noop */ }
    rt.gain = null;
  }
   disposeEqChain(rt.eq);   // 追加
  rt.eq = null;
  if (rt.eq) {
    try { rt.eq.disconnect(); } catch (e) { /* noop */ }
    rt.eq = null;
  }
}

function playSong(padIdx, songIndex, offsetSec) {
  const pl = getPlaylist(padIdx);
  if (!pl) return;
  const song = pl.songs[songIndex];
  if (!song) return;
  ensureAudio();
  if (!AudioEngine.ctx) return;

  const rt = rtOf(padIdx);
  if (!song.buffer) {
    notify(`「${song.title}」の音源が未読込です（編集モードでファイルを選択）`);
    if (rt.status === 'playing' && !rt.src) {
      stopSource(padIdx);
      rt.status = 'ended';
      emitChange({ live: true });
    }
    return;
  }
  stopSource(padIdx);

  const ctx = AudioEngine.ctx;
  const src = ctx.createBufferSource();
  src.buffer = song.buffer;
const tr = trimRangeOf(song);
  const relOff = clamp(offsetSec || 0, 0, Math.max(0, tr.dur - 0.02));
  const playDur = Math.max(0.02, tr.dur - relOff);
  const absOff = tr.start + relOff;

  const g = ctx.createGain();
  scheduleTrimFades(g.gain, ctx.currentTime, dbToGain(song.gainDb), playDur, {
    fadeIn: relOff === 0 && tr.hasIn,
    fadeOut: tr.hasOut
  });

  src.connect(g);
  rt.eq = routeThroughEq(g, song.eq);

  src.onended = () => {
    if (rt.src !== src) return;
    onSongEnd(padIdx, songIndex);
  };

  rt.src = src;
  rt.gain = g;
  rt.status = 'playing';
  rt.songIndex = songIndex;
  rt.offset = relOff;
  rt.startAt = ctx.currentTime;
  rt.duration = tr.dur;

  S.vu.gainDb = song.gainDb;
  S.lastActive = padIdx;

  src.start(0, absOff, playDur);
  emitChange({ live: true });
}

function onSongEnd(padIdx, songIndex) {
  const rt = rtOf(padIdx);
  if (!rt) return;
  rt.src = null;
  rt.gain = null;
  disposeEqChain(rt.eq);   // 追加
  rt.eq = null;
  if (rt.fadeTimer) { clearTimeout(rt.fadeTimer); rt.fadeTimer = null; }

  const pl = getPlaylist(padIdx);
  const song = pl?.songs[songIndex];
  if (!song) { rt.status = 'ended'; emitChange({ live: true }); return; }

  const action = song.endAction || 'auto_next';
  const next = songIndex + 1;

  if (action === 'auto_next') {
    if (next >= pl.songs.length) { rt.status = 'ended'; emitChange({ live: true }); return; }
    rt.status = 'playing';
    rt.songIndex = next;
    const wait = Math.max(0, Number(song.intervalSec) || 0) * 1000;
    rt.timer = setTimeout(() => {
      rt.timer = null;
      playSong(padIdx, next, 0);
    }, wait);
    emitChange({ live: true });
    return;
  }

  if (action === 'pause_at_end') {
    if (next >= pl.songs.length) {
      rt.status = 'ended';
      rt.songIndex = songIndex;
    } else {
      rt.status = 'waiting';
      rt.songIndex = next;
      rt.offset = 0;
    }
    emitChange({ live: true });
    return;
  }

  rt.status = 'ended';
  rt.songIndex = songIndex;
  emitChange({ live: true });
}

/* ------------------------- フェード制御 ------------------------- */
/* 修正: Settings.data.fadeSec を参照 */
function fadeOutAndPause(padIdx) {
  const rt = rtOf(padIdx);
  if (!rt || rt.status !== 'playing' || !rt.gain || !AudioEngine.ctx) return;
  const ctx = AudioEngine.ctx;
  const g = rt.gain;
  const now = ctx.currentTime;
  const cur = g.gain.value;
  const dur = Math.max(0, Settings.data.fadeSec);
  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(cur, now);
  g.gain.linearRampToValueAtTime(0.0001, now + dur);

  if (rt.fadeTimer) clearTimeout(rt.fadeTimer);
  rt.fadeTimer = setTimeout(() => {
    rt.fadeTimer = null;
    if (rt.status !== 'playing' || !rt.src) return;
    const song = getPlaylist(padIdx)?.songs[rt.songIndex];
    const elapsed = ctx.currentTime - rt.startAt + rt.offset;
    stopSource(padIdx);
    rt.status = 'waiting';
    rt.offset = clamp(elapsed, 0, song?.buffer ? song.buffer.duration : elapsed);
    rt.startAt = 0;
    emitChange({ live: true });
  }, dur * 1000 + 10);
}

function fadeOutAndStop(padIdx) {
  const rt = rtOf(padIdx);
  if (!rt || rt.status !== 'playing' || !rt.gain || !AudioEngine.ctx) return;
  const ctx = AudioEngine.ctx;
  const g = rt.gain;
  const now = ctx.currentTime;
  const cur = g.gain.value;
  const dur = Math.min(0.35, Math.max(0.05, Settings.data.fadeSec));
  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(cur, now);
  g.gain.linearRampToValueAtTime(0.0001, now + dur);

  if (rt.fadeTimer) clearTimeout(rt.fadeTimer);
  rt.fadeTimer = setTimeout(() => {
    rt.fadeTimer = null;
    stopSource(padIdx);
    rt.status = 'idle';
    rt.songIndex = 0;
    rt.offset = 0;
    rt.startAt = 0;
    rt.duration = 0;
    emitChange({ live: true });
  }, dur * 1000 + 20);
}

function resumeWithFadeIn(padIdx) {
  const rt = rtOf(padIdx);
  if (!rt || rt.status !== 'waiting') return;
  const pl = getPlaylist(padIdx);
  const song = pl?.songs[rt.songIndex];
  if (!song) return;
  if (!song.buffer) { notify(`「${song.title}」の音源が未読込です（編集モードでファイルを選択）`); return; }
  ensureAudio();
  if (!AudioEngine.ctx) return;

  stopSource(padIdx);

  const ctx = AudioEngine.ctx;
  const src = ctx.createBufferSource();
  src.buffer = song.buffer;
  const g = ctx.createGain();
  g.gain.value = 0.0001;
// resumeWithFadeIn() 内の src.connect(g) 以降を差し替え
  const tr = trimRangeOf(song);
  const relOff = clamp(rt.offset || 0, 0, Math.max(0, tr.dur - 0.02));
  const playDur = Math.max(0.02, tr.dur - relOff);
  const absOff = tr.start + relOff;

  src.connect(g);
  rt.eq = routeThroughEq(g, song.eq);

  src.onended = () => {
    if (rt.src !== src) return;
    onSongEnd(padIdx, rt.songIndex);
  };

  rt.src = src;
  rt.gain = g;
  rt.status = 'playing';
  rt.startAt = ctx.currentTime;
  rt.duration = tr.dur;
  rt.offset = relOff;

  const now = ctx.currentTime;
  const target = dbToGain(song.gainDb);
  const dur = Math.min(Math.max(0.01, Settings.data.fadeSec), playDur * 0.5);
  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(target, now + dur);

  if (tr.hasOut) {
    const fo = Math.min(0.015, playDur / 3);
    if (playDur > dur + fo) {
      g.gain.setValueAtTime(target, now + playDur - fo);
      g.gain.linearRampToValueAtTime(0.0001, now + playDur);
    }
  }

  S.vu.gainDb = song.gainDb;
  S.lastActive = padIdx;

  src.start(0, absOff, playDur);
  emitChange({ live: true });
}

/* ------------------------- 本番ロック判定・スタンバイ ------------------------- */
function isSEPlaylist(pl) {
  return !!pl && !!pl.isSE;
}

function isLocked(padIdx) {
  if (S.mode !== 'show') return false;
  const self = rtOf(padIdx);
  if (self.status === 'playing' || self.status === 'waiting' || self.status === 'standby') {
    return false;
  }
  if (isSEPlaylist(getPlaylist(padIdx))) return false;

  // 他の通常パッドが再生中/ポーズ中ならロック（スタンバイはロック対象外：移動可能）
  return S.rt.some((rt, idx) =>
    idx !== padIdx &&
    !isSEPlaylist(getPlaylist(idx)) &&
    (rt.status === 'playing' || rt.status === 'waiting'));
}

function startFromStandby(i) {
  const song = getPlaylist(i)?.songs[0];
  if (song && !song.buffer) {
    notify(`「${song.title}」の音源が未読込です（編集モードでファイルを選択）`);
    return;
  }
  S.rt.forEach((r, idx) => {
    if (idx === i || isSEPlaylist(getPlaylist(idx))) return;
    if (r.status === 'playing' || r.status === 'waiting' || r.status === 'standby') {
      stopSource(idx);
      r.status = 'idle';
      r.songIndex = 0;
      r.offset = 0;
      r.startAt = 0;
      r.duration = 0;
    }
  });
  playSong(i, 0, 0);
}

function showTrigger(i) {
  const pl = getPlaylist(i);
  if (!pl || !pl.songs.length) { notify('このパッドにプレイリストがありません'); return; }

  if (isLocked(i)) {
    notify('他のパッドが再生中のため、このパッドはロックされています');
    return;
  }

  const rt = rtOf(i);
  ensureAudio();

  if (rt.status === 'playing' && rt.src) {
    if (isSEPlaylist(pl)) {
      fadeOutAndStop(i);
    } else {
      fadeOutAndPause(i);
    }
    return;
  }
  if (rt.status === 'waiting') {
    resumeWithFadeIn(i);
    return;
  }
  if (rt.status === 'standby') {
    startFromStandby(i);
    return;
  }
  if (rt.status === 'playing' && !rt.src) {
    playSong(i, rt.songIndex, 0);
    return;
  }

  if (isSEPlaylist(pl)) {
    playSong(i, 0, 0);
    return;
  }

  // 通常パッド: 他のスタンバイを解除してこのパッドへスタンバイを移動
  S.rt.forEach((r, idx) => {
    if (idx !== i && r.status === 'standby' && !isSEPlaylist(getPlaylist(idx))) {
      r.status = 'idle';
      r.songIndex = 0;
      r.offset = 0;
    }
  });
  S.lastActive = i;
  rt.status = 'standby';
  rt.songIndex = 0;
  rt.offset = 0;
  emitChange({ live: true });
}

function stopAll() {
  S.pads.forEach((_, i) => {
    stopSource(i);
    const rt = rtOf(i);
    rt.status = 'idle';
    rt.songIndex = 0;
    rt.startAt = 0;
    rt.offset = 0;
    rt.duration = 0;
  });
  S.lastActive = null;
  stopRehearsal();
  R.paused = null;
  S.vu.level = -60;
  emitChange();
}

/* ------------------------- パッド入力の入口 ------------------------- */
function tapPad(i) {
  ensureAudio();

  if (S.mode === 'show') {
    S.selected = i;
    showTrigger(i);
    emitChange({ panel: true });
    return;
  }
  if (S.mode === 'rehearsal') {
    rehearsalTap(i);
    return;
  }
  S.selected = i;
  emitChange();
}

/* ------------------------- 再生状態の参照 ------------------------- */
function activePadIdx() {
  const ok = (rt) => !!rt && rt.status === 'playing' && !!rt.src;
  const i = S.lastActive;
  if (i != null && ok(S.rt[i])) return i;
  const normal = S.rt.findIndex((rt, k) => ok(rt) && !isSEPlaylist(getPlaylist(k)));
  if (normal >= 0) return normal;
  return S.rt.findIndex(ok);
}

function activePlayback() {
  if (S.mode === 'rehearsal' && R.src) {
    return { startAt: R.startAt, offset: R.offset, duration: R.duration };
  }
  const i = activePadIdx();
  return i >= 0 ? S.rt[i] : null;
}

function syncLastActive() {
  const i = S.lastActive;
  if (i == null) return;
  if (!S.rt[i]) { S.lastActive = null; return; }
  const live = (rt) => rt.status === 'playing' || rt.status === 'waiting' || rt.status === 'standby';
  if (live(S.rt[i])) return;
  if (!isSEPlaylist(getPlaylist(i))) return;
  const cands = S.rt.map((_, k) => k).filter((k) => k !== i && live(S.rt[k]));
  const pick = cands.find((k) => !isSEPlaylist(getPlaylist(k)));
  S.lastActive = pick ?? cands[0] ?? null;
}

function currentRemaining() {
  const p = activePlayback();
  if (!p || !AudioEngine.ctx) return 0;
  const pos = p.offset + (AudioEngine.ctx.currentTime - p.startAt);
  return Math.max(0, p.duration - pos);
}

/* ------------------------- トランスポート制御（本番） ------------------------- */
function transportPadIdx() {
  if (S.lastActive != null && S.rt[S.lastActive]) return S.lastActive;
  return S.selected;
}

function transportSongIndex() {
  const i = transportPadIdx();
  const rt = rtOf(i);
  if (!rt) return 0;
  return clamp(rt.songIndex, 0, (getPlaylist(i)?.songs.length || 1) - 1);
}

function transportPlay() {
  if (S.mode === 'rehearsal') return rehearsalTransport('play');
  ensureAudio();
  const i = transportPadIdx();
  const pl = getPlaylist(i);
  if (!pl || !pl.songs.length) { notify('対象プレイリストに曲がありません'); return; }
  const rt = rtOf(i);
  if (isLocked(i)) { notify('他のパッドが再生中のため、このパッドはロックされています'); return; }

  if (rt.status === 'playing' && rt.src) return;
  if (rt.status === 'waiting') { resumeWithFadeIn(i); return; }
  if (rt.status === 'playing' && !rt.src) { playSong(i, rt.songIndex, 0); return; }
  if (rt.status === 'standby') { startFromStandby(i); return; }
  playSong(i, 0, 0);
}

function transportPause() {
  if (S.mode === 'rehearsal') return rehearsalTransport('pause');
  const i = transportPadIdx();
  const rt = rtOf(i);
  if (rt && rt.status === 'playing' && rt.src) {
    const pl = getPlaylist(i);
    if (isSEPlaylist(pl)) fadeOutAndStop(i);
    else fadeOutAndPause(i);
  }
}

function transportStop() {
  if (S.mode === 'rehearsal') return rehearsalTransport('stop');
  const i = transportPadIdx();
  const rt = rtOf(i);
  if (!rt) return;
  stopSource(i);
  rt.status = 'idle';
  rt.songIndex = 0;
  rt.offset = 0;
  rt.startAt = 0;
  rt.duration = 0;
  emitChange({ live: true });
}

function transportNext() {
  if (S.mode === 'rehearsal') return rehearsalTransport('next');
  ensureAudio();
  const i = transportPadIdx();
  const pl = getPlaylist(i);
  if (!pl || !pl.songs.length) return;
  const rt = rtOf(i);
  const cur = clamp(rt.songIndex, 0, pl.songs.length - 1);
  const nxt = cur + 1;
  if (nxt >= pl.songs.length) { notify('最後の曲です'); return; }
  playSong(i, nxt, 0);
}

function transportPrev() {
  if (S.mode === 'rehearsal') return rehearsalTransport('prev');
  ensureAudio();
  const i = transportPadIdx();
  const pl = getPlaylist(i);
  if (!pl || !pl.songs.length) return;
  const rt = rtOf(i);

  let target;
  if (rt.status === 'playing' && rt.src && AudioEngine.ctx) {
    const pos = rt.offset + (AudioEngine.ctx.currentTime - rt.startAt);
    if (pos > 3) target = clamp(rt.songIndex, 0, pl.songs.length - 1);
    else target = Math.max(0, rt.songIndex - 1);
  } else {
    target = Math.max(0, rt.songIndex - 1);
  }
  playSong(i, target, 0);
}
