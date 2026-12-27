/* =====================================================================
   ui.js — 共通UI（トースト・WakeLock・パッドグリッド・描画ディスパッチ・初期設定ダイアログ）
   ===================================================================== */

/* ------------------------- トースト ------------------------- */
let toastTimer = null;

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2400);
}

/* ------------------------- Wake Lock ------------------------- */
const WL = { sentinel: null, pending: false };

async function syncWakeLock() {
  if (!('wakeLock' in navigator)) return;
  const want = S.mode === 'show' && document.visibilityState === 'visible';
  if (!want) {
    if (WL.sentinel) {
      const old = WL.sentinel;
      WL.sentinel = null;
      try { await old.release(); } catch (e) { /* noop */ }
    }
    return;
  }
  if (WL.sentinel || WL.pending) return;
  WL.pending = true;
  try {
    const sent = await navigator.wakeLock.request('screen');
    if (S.mode !== 'show' || document.visibilityState !== 'visible') {
      try { await sent.release(); } catch (e) { /* noop */ }
    } else {
      WL.sentinel = sent;
      sent.addEventListener('release', () => { if (WL.sentinel === sent) WL.sentinel = null; });
    }
  } catch (e) {
    /* 省電力モード等で拒否 → 次のタップ/表示復帰で再試行 */
  } finally {
    WL.pending = false;
  }
}

/* ------------------------- パッドグリッド ------------------------- */
function buildPadGrid() {
  const g = $('#padgrid');
  g.style.gridTemplateColumns = `repeat(${S.cols}, minmax(0, 1fr))`;
  g.innerHTML = '';
  for (let i = 0; i < S.rows * S.cols; i++) {
    const el = document.createElement('div');
    el.className = 'pad';
    el.dataset.pad = String(i);
    el.innerHTML =
      `<span class="pad-idx">${i + 1}</span>` +
      `<span class="pad-main"></span>` +
      `<span class="pad-sub"></span>`;
    el.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      tapPad(i);
    });
    el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    g.appendChild(el);
  }
}

function padInfo(i) {
  const p = S.pads[i];
  if (!p) return { main: '—', sub: '', cls: 'is-empty' };
  const pl = p.playlist;

  if (S.mode === 'show') {
    const rt = rtOf(i);
    const cls = [];
    if (!pl.songs.length) cls.push('is-empty');
    if (i === S.selected) cls.push('is-selected');
    if (rt.status === 'playing') cls.push('is-playing');
    else if (rt.status === 'waiting') cls.push('is-wait');
    else if (rt.status === 'standby') cls.push('is-standby');
    else if (rt.status === 'ended') cls.push('is-ended');
    if (isLocked(i)) cls.push('is-locked');

    const se = isSEPlaylist(pl);
    let sub = '';
    if (rt.status === 'playing') {
      const s = pl.songs[rt.songIndex];
      sub = rt.src ? `▶ ${s ? s.title : ''}` : `⏳ 曲間 → ${s ? s.title : ''}`;
    } else if (rt.status === 'waiting') {
      const s = pl.songs[rt.songIndex];
      sub = `⏸ ポーズ（タップで再開）${s ? ' ・ ' + s.title : ''}`;
    } else if (rt.status === 'standby') {
      sub = '⏵ スタンバイ（タップで再生）';
    } else if (rt.status === 'ended') {
      sub = '■ 終了';
    } else if (isLocked(i)) {
      sub = '🔒 ロック中';
    } else {
      sub = se ? `SE ・ タップで即再生` : (pl.songs.length ? `${pl.songs.length} 曲` : '空');
    }
    return { main: pl.name || '無題', sub, cls: cls.join(' ') };
  }

  if (S.mode === 'rehearsal') {
    if (R.level === 'playlists') {
      const cls = [];
      if (!pl.songs.length) cls.push('is-empty');
      if (R.playlistPad === i) cls.push('is-selected');
      return { main: pl.name || '無題', sub: `${pl.songs.length} 曲`, cls: cls.join(' ') };
    }
    if (R.level === 'songs') {
      const src = getPlaylist(R.playlistPad);
      const song = src?.songs[i];
      if (!song) return { main: '—', sub: '', cls: 'is-empty' };
      const cls = [];
      if (R.src && R.padIdx === i) cls.push('is-playing');
      return {
        main: song.title,
        sub: `${fmtClock(song.duration)} ・ MK ${song.markers.length}${src.isSE ? ' ・ SE' : ''}`,
        cls: cls.join(' ')
      };
    }
    const src = getPlaylist(R.playlistPad);
    const song = src?.songs[R.songIndex];
    const mk = song?.markers[i];
    if (!mk) return { main: '—', sub: '', cls: 'is-empty' };
    const cls = [];
    if (R.src && R.padIdx === i) cls.push('is-playing');
    return { main: mk.label || `MK ${i + 1}`, sub: fmtClock(mk.time), cls: cls.join(' ') };
  }

  const cls = [];
  if (!pl.songs.length) cls.push('is-empty');
  if (i === S.selected) cls.push('is-selected');
  return { main: pl.name || '無題', sub: `${pl.songs.length} 曲 ・ タップで選択`, cls: cls.join(' ') };
}

function syncPadGrid() {
  const els = $$('#padgrid .pad');
  els.forEach((el, i) => {
    const info = padInfo(i);
    el.className = 'pad' + (info.cls ? ' ' + info.cls : '');
    el.querySelector('.pad-main').textContent = info.main;
    el.querySelector('.pad-sub').textContent = info.sub;
  });

  const nav = $('#padnav');
  if (S.mode === 'show') {
    nav.textContent = `本番：通常はタップでスタンバイ→もう一度タップで再生（別パッドをタップするとスタンバイが移動）／SEは即再生・再生中タップで停止／再生中は他の通常パッドはロック／スタンバイ解除は「停止」「全停止」`;
  } else if (S.mode === 'rehearsal') {
    nav.textContent =
      R.level === 'playlists' ? 'リハーサル：プレイリストを選ぶ' :
      R.level === 'songs'     ? 'リハーサル：曲を叩いて頭出し（ダブルタップでマーカー展開）' :
                                'リハーサル：マーカーを叩いて途中再生';
  } else if (S.mode === 'settings') {
    nav.textContent = '初期設定：上部ダイアログで調整できます';
  } else {
    nav.textContent = `編集モード：パッド ${S.selected + 1} を編集中`;
  }
}

function updateTransportInfo() {
  const info = $('#tpInfo');
  if (!info) return;
  if (S.mode === 'rehearsal') {
    const rpl = R.playlistPad != null ? getPlaylist(R.playlistPad) : null;
    if (!rpl || R.level === 'playlists') { info.innerHTML = 'リハーサル ・ プレイリスト未選択'; return; }
    const rs = rpl.songs[clamp(rehearsalSongIndex(), 0, Math.max(0, rpl.songs.length - 1))];
    const st = R.src ? '再生中' : R.paused ? '一時停止' : '停止';
    info.innerHTML = `リハーサル ・ <b>${esc(rpl.name || '無題')}</b> ／ ${esc(rs ? rs.title : '—')} ・ ${st}`;
    return;
  }
  if (S.mode !== 'show') { info.textContent = '—'; return; }
  const i = transportPadIdx();
  const pl = getPlaylist(i);
  const rt = rtOf(i);
  if (!pl) { info.textContent = '—'; return; }
  const song = pl.songs[rt.songIndex];
  const st =
    rt.status === 'playing' ? (rt.src ? '再生中' : '曲間') :
    rt.status === 'waiting' ? '一時停止' :
    rt.status === 'standby' ? 'スタンバイ' :
    rt.status === 'ended' ? '終了' : '停止';
  info.innerHTML =
    `Pad ${i + 1} ・ <b>${esc(pl.name || '無題')}</b>` +
    ` ／ ${esc(song ? song.title : '—')} ・ ${st}`;
}

/* ------------------------- 描画ディスパッチ・パッド数 ------------------------- */
function syncModes() {
  $$('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
  const tp = $('#transport');
  if (tp) tp.classList.toggle('on', S.mode === 'show' || S.mode === 'rehearsal');

  // 本番モード中は構成変更系コントロールをロック
  const locked = S.mode === 'show';
  $$('[data-lock-show]').forEach((el) => {
    el.disabled = locked;
    el.title = locked ? '本番モード中は変更できません（リハーサル/編集モードへ）' : '';
  });

  // プログレスバーは本番/リハ/編集で表示（シーク可能なのはリハのみ）
  const pr = $('#progress');
  if (pr) {
    pr.classList.toggle('on', S.mode === 'show' || S.mode === 'rehearsal' || S.mode === 'edit');
    pr.classList.toggle('seekable', S.mode === 'rehearsal');
  }
}

function render(opts) {
  opts = opts || {};
  syncModes();
  syncLastActive();
  syncPadGrid();
  if (opts.panel !== false) renderPanel();
  syncLeds();
  updateTransportInfo();
}

function renderLive() {
  render({ panel: S.mode !== 'edit' && S.mode !== 'settings' });
}

function applyPadCount() {
  const n = S.rows * S.cols;

  for (let i = n; i < S.pads.length; i++) sendLed(i, 'off');

  while (S.pads.length < n) {
    S.pads.push({ id: uid(), playlist: newPlaylist(`プレイリスト ${S.pads.length + 1}`) });
  }
  while (S.rt.length < n) S.rt.push(newRt());

  for (let i = S.rt.length - 1; i >= n; i--) stopSource(i);

  S.pads.length = n;
  S.rt.length = n;
  S.selected = clamp(S.selected, 0, n - 1);
  if (S.lastActive != null && S.lastActive >= n) S.lastActive = null;

  buildPadGrid();
  render();
}

/* パッドにデータ（曲・SE設定・名称変更）があるか */
function padHasData(idx) {
  const p = S.pads[idx];
  if (!p) return false;
  const pl = p.playlist;
  return pl.songs.length > 0 || !!pl.isSE || pl.name !== `プレイリスト ${idx + 1}`;
}

/* 減らす分にデータがあるパッドが含まれる場合は拒否 */
function trySetGrid(rows, cols, inputEl) {
  const n = rows * cols;
  const blocked = [];
  for (let i = n; i < S.pads.length; i++) if (padHasData(i)) blocked.push(i + 1);
  if (blocked.length) {
    toast(`パッド ${blocked.join(', ')} にデータがあるため減らせません（先に曲を削除し、名称を初期状態に戻してください）`);
    $('#inRows').value = S.rows;
    $('#inCols').value = S.cols;
    return;
  }
  S.rows = rows;
  S.cols = cols;
  $('#inRows').value = S.rows;
  $('#inCols').value = S.cols;
  applyPadCount();
}

/* ------------------------- 開幕タイマー・描画ループ ------------------------- */
function startShow() {
  ensureAudio();
  if (S.show.running) { toast('開幕済みです（リセットで戻せます）'); return; }
  S.show.running = true;
  S.show.startAt = performance.now();
}

/* ------------------------- プログレスバー（リハ/編集） ------------------------- */
const PR = {
  lastTickAt: 0,     // チック再構築の最終時刻（performance.now）
  lastSongKey: '',   // 曲識別キー（曲変更で即再構築するため）
};

function progressTarget() {
  // リハ: R.src があればその曲
  if (S.mode === 'rehearsal') {
    if (!R.src) return null;
    const pl = R.playlistPad != null ? getPlaylist(R.playlistPad) : null;
    const song = pl?.songs[clamp(rehearsalSongIndex(), 0, Math.max(0, pl.songs.length - 1))];
    if (!song || !song.buffer) return null;
    const pos = R.offset + (AudioEngine.ctx ? AudioEngine.ctx.currentTime - R.startAt : 0);
    const tr = trimRangeOf(song);
    // pos の上限と dur に tr.dur を使う
    return { song, pos: clamp(pos, 0, tr.dur), dur: tr.dur, trimStart: tr.start };
 }

  // 本番: アクティブなパッド（通常パッド優先、無ければ SE）
  if (S.mode === 'show') {
    const i = activePadIdx();
    if (i < 0) return null;
    const rt = S.rt[i];
    if (rt.status !== 'playing' || !rt.src) return null;
    const song = getPlaylist(i)?.songs[rt.songIndex];
    if (!song || !song.buffer) return null;
    const pos = rt.offset + (AudioEngine.ctx ? AudioEngine.ctx.currentTime - rt.startAt : 0);
    const tr = trimRangeOf(song);
    // pos の上限と dur に tr.dur を使う
    return { song, pos: clamp(pos, 0, tr.dur), dur: tr.dur, trimStart: tr.start };
  }

  // 編集: 試聴中の通常パッド
  if (S.mode === 'edit') {
    const i = activePadIdx();
    if (i < 0) return null;
    const rt = S.rt[i];
    const song = getPlaylist(i)?.songs[rt.songIndex];
    if (!song || !song.buffer || !rt.src) return null;
    const pos = rt.offset + (AudioEngine.ctx ? AudioEngine.ctx.currentTime - rt.startAt : 0);
    const tr = trimRangeOf(song);
    // pos の上限と dur に tr.dur を使う
    return { song, pos: clamp(pos, 0, tr.dur), dur: tr.dur, trimStart: tr.start };
  }

  return null;
}

function updateProgress() {
  const root = $('#progress');
  if (!root || !root.classList.contains('on')) return;

  const t = progressTarget();
  const fill = $('#prFill');
  const head = $('#prHead');
  const timeEl = $('#prTime');
  const ticks = $('#prTicks');
  if (!fill || !head || !timeEl || !ticks) return;

  if (!t) {
    // 停止中・曲なし: グレーで 0 表示
    root.classList.add('is-idle');
    fill.style.width = '0%';
    head.style.left = '0%';
    timeEl.textContent = '0:00.0 / 0:00.0';
    ticks.innerHTML = '';
    PR.lastSongKey = '';
    return;
  }
  root.classList.remove('is-idle');

  const ratio = t.dur > 0 ? clamp(t.pos / t.dur, 0, 1) : 0;
  fill.style.width = (ratio * 100) + '%';
  head.style.left = (ratio * 100) + '%';
  timeEl.textContent = `${fmtClock(t.pos)} / ${fmtClock(t.dur)}`;

  // チックは1秒間隔＋曲変更時に再構築（あくまで目安）
  // 本番モードではマーカーを表示しない
  const key = t.song.id + ':' + t.song.markers.length + ':' + t.dur.toFixed(2);
  const now = performance.now();
  if (key !== PR.lastSongKey || now - PR.lastTickAt > 1000) {
    PR.lastSongKey = key;
    PR.lastTickAt = now;
    if (S.mode === 'show') {
      ticks.innerHTML = '';
    } else {
      ticks.innerHTML = t.song.markers
     .map((m) => m.time - (t.trimStart || 0))
     .filter((rel) => t.dur > 0 && rel > 0 && rel < t.dur)
     .map((rel) => `<div class="pr-tick" style="left:${(rel / t.dur) * 100}%"></div>`)
     .join('');
    }
  }
}

function tick() {
  const elShow = $('#showTime');
  if (elShow) {
    const elapsed = S.show.running ? (performance.now() - S.show.startAt) / 1000 : 0;
    elShow.textContent = fmtHMS(elapsed);
  }

  const elRem = $('#remainTime');
  if (elRem) elRem.textContent = fmtClock(currentRemaining());

  syncVuGain();
  updateVU();
  drawVU();
  updateGR();
  drawGR();
  updateProgress();
  requestAnimationFrame(tick);
}

/* ------------------------- 初期設定ダイアログ ------------------------- */
function syncSettingsUi() {
  const d = Settings.data;
  const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
  const setOut = (id, v) => { const el = $(id); if (el) el.textContent = v; };

  setVal('#setFade', d.fadeSec);
  setOut('#setFadeOut', d.fadeSec.toFixed(2));

  setVal('#setHpfFreq', d.hpfFreq);
  setOut('#setHpfFreqOut', String(Math.round(d.hpfFreq)));

  setVal('#limThreshold', d.limThreshold);
  setOut('#limThresholdOut', d.limThreshold.toFixed(1));
  setVal('#limKnee', d.limKnee);
  setOut('#limKneeOut', d.limKnee.toFixed(1));
  setVal('#limRatio', d.limRatio);
  setOut('#limRatioOut', d.limRatio.toFixed(1));
  setVal('#limAttack', d.limAttack);
  setOut('#limAttackOut', d.limAttack.toFixed(3));
  setVal('#limRelease', d.limRelease);
  setOut('#limReleaseOut', d.limRelease.toFixed(2));
}

function bindSettingsDialog() {
  const dlg = $('#settingsDlg');
  if (!dlg) return;

  const onInput = (e) => {
    const id = e.target.id;
    const v = parseFloat(e.target.value);
    if (!isFinite(v)) return;
    switch (id) {
      case 'setFade': Settings.set('fadeSec', v); $('#setFadeOut').textContent = v.toFixed(2); break;
      case 'setHpfFreq': Settings.set('hpfFreq', v); $('#setHpfFreqOut').textContent = String(Math.round(v)); break;
      case 'limThreshold': Settings.set('limThreshold', v); $('#limThresholdOut').textContent = v.toFixed(1); break;
      case 'limKnee': Settings.set('limKnee', v); $('#limKneeOut').textContent = v.toFixed(1); break;
      case 'limRatio': Settings.set('limRatio', v); $('#limRatioOut').textContent = v.toFixed(1); break;
      case 'limAttack': Settings.set('limAttack', v); $('#limAttackOut').textContent = v.toFixed(3); break;
      case 'limRelease': Settings.set('limRelease', v); $('#limReleaseOut').textContent = v.toFixed(2); break;
      default: break;
    }
    if (S.mode === 'settings') renderPanel();
  };
  dlg.addEventListener('input', onInput);

  $('#setResetLim').addEventListener('click', () => {
    Settings.data.fadeSec     = DEFAULTS.fadeSec;
    Settings.data.hpfFreq     = DEFAULTS.hpfFreq;
    Settings.data.limThreshold = DEFAULTS.limThreshold;
    Settings.data.limKnee      = DEFAULTS.limKnee;
    Settings.data.limRatio     = DEFAULTS.limRatio;
    Settings.data.limAttack    = DEFAULTS.limAttack;
    Settings.data.limRelease   = DEFAULTS.limRelease;
    Settings.save(); Settings.apply();
    syncSettingsUi();
    if (S.mode === 'settings') renderPanel();
    toast('音響処理を初期値に戻しました');
  });

  $('#setClose').addEventListener('click', () => dlg.close());
  syncSettingsUi();
}