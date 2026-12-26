/* =====================================================================
   main.js — エントリポイント（イベント結線・初期化）。最後に読み込むこと
   ===================================================================== */

/* AudioEngine.onNotice のコード → 表示文言 */
const AUDIO_NOTICES = {
  'unsupported': 'Web Audio API 未対応のブラウザです',
  'samplerate-fallback': '32kHz 非対応のため既定のサンプルレートで動作します'
};

/* 初期設定 → HPF 用パラメータ（Q はバターワース固定） */
const hpfOf = (d) => ({ frequency: d.hpfFreq, Q: 0.7071 });

/* 初期設定 → リミッター用パラメータ */
const limiterOf = (d) => ({
  threshold: d.limThreshold, knee: d.limKnee, ratio: d.limRatio,
  attack: d.limAttack, release: d.limRelease
});

/* 層間の結線: 下位層(audio / store / player)の通知を UI に接続する */
function wireLayers() {
  AudioEngine.onNotice = (code) => toast(AUDIO_NOTICES[code] || String(code));
  AudioEngine.setHpf(hpfOf(Settings.data));
  AudioEngine.setLimiter(limiterOf(Settings.data));
  Settings.onChange = (d) => {
    AudioEngine.setHpf(hpfOf(d));
    AudioEngine.setLimiter(limiterOf(d));
  };

  Hooks.onChange = (opts) => (opts && opts.live) ? renderLive() : render(opts);
  Hooks.onNotice = toast;
}

async function init() {
  Settings.load();
  wireLayers();

  // IndexedDB を先に開いておく（失敗しても致命的ではない）
  try { await IDB.open(); } catch (e) { console.warn('IDB unavailable', e); }

  S.pads = [];
  S.rt = [];
  applyPadCount();

  $('#modes').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b || (S.mode === b.dataset.mode && b.dataset.mode !== 'settings')) return;

    // 初期設定はモードを変えず、ダイアログを開くだけ（再生は止めない）
    if (b.dataset.mode === 'settings') {
      const dlg = $('#settingsDlg');
      if (dlg && !dlg.open) dlg.showModal();
      return;
    }
    // ダイアログが開いていたら閉じる
    const dlg = $('#settingsDlg');
    if (dlg && dlg.open) dlg.close();

    if (S.mode === 'show' && S.rt.some((r) =>
        r.status === 'playing' || r.status === 'waiting' || r.status === 'standby') &&
        !confirm('再生/スタンバイ中のパッドがあります。モードを切り替えると全停止します。よろしいですか？')) return;
    stopAll();
    S.mode = b.dataset.mode;
    R.level = 'playlists';
    R.playlistPad = null;
    R.songIndex = null;
    lastTap = { idx: -1, t: 0 };
    render();
    syncWakeLock();
  });

  const panel = $('#panel');
  panel.addEventListener('input', onPanelInput);
  panel.addEventListener('change', onPanelChange);
  panel.addEventListener('click', onPanelClick);
  bindPanelDnd();
  
  $('#btnSave').addEventListener('click', saveJson);
  $('#btnLoad').addEventListener('click', loadJson);
  $('#btnStopAll').addEventListener('click', stopAll);

  $('#inRows').addEventListener('change', (e) => {
    trySetGrid(clamp(parseInt(e.target.value, 10) || 1, 1, 8), S.cols, e.target);
  });
  $('#inCols').addEventListener('change', (e) => {
    trySetGrid(S.rows, clamp(parseInt(e.target.value, 10) || 1, 1, 8), e.target);
  });
  $('#inBaseNote').addEventListener('change', (e) => {
    S.baseNote = clamp(parseInt(e.target.value, 10) || 0, 0, 127);
    e.target.value = S.baseNote;
  });
  $('#inChannel').addEventListener('change', (e) => {
    S.channel = clamp(parseInt(e.target.value, 10) || 1, 1, 16);
    e.target.value = S.channel;
  });

  $('#btnShowStart').addEventListener('click', startShow);
  $('#btnShowReset').addEventListener('click', () => {
    S.show.running = false;
    S.show.startAt = 0;
    $('#showTime').textContent = '00:00:00';
  });

  $('#btnMidi').addEventListener('click', connectMidi);
  $('#midiSel').addEventListener('change', (e) => selectMidiInput(e.target.value));

  $('#btnPlay').addEventListener('click', transportPlay);
  $('#btnPause').addEventListener('click', transportPause);
  $('#btnStop').addEventListener('click', transportStop);
  $('#btnNext').addEventListener('click', transportNext);
  $('#btnPrev').addEventListener('click', transportPrev);

  // リハーサル: プログレスバーのクリックでその位置へシーク
  $('#prBar').addEventListener('pointerdown', (e) => {
    if (S.mode !== 'rehearsal' || !R.src || !(R.duration > 0)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    rehearsalSeek(ratio * R.duration);
  });

  bindSettingsDialog();

  setInterval(() => {
    S.midi.blinkOn = !S.midi.blinkOn;
    let anyWait = false;
    for (let i = 0; i < S.pads.length; i++) {
      if (padLedState(i) === 'wait') { anyWait = true; break; }
    }
    if (anyWait) syncLeds();
  }, 380);

  // 修正: Space/Escape のうち開幕は廃止。Escape の全停止のみ残す
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.code === 'Escape') {
      // ダイアログが開いているときは閉じるだけ
      const dlg = $('#settingsDlg');
      if (dlg && dlg.open) { dlg.close(); return; }
      stopAll();
    }
  });

  const onUserGesture = () => { ensureAudio(); syncWakeLock(); };
  ['pointerup', 'touchend', 'click', 'keydown'].forEach((ev) =>
    window.addEventListener(ev, onUserGesture, { passive: true }));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') AudioEngine.resume();
    syncWakeLock();
  });

  // キー操作: Escape の全停止と、隠し EQ 画面のホットキー（編集モード限定）
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;

    // 開いている dialog がある間は Escape を全停止に使わない（dialog の自動クローズに任せる）
    const anyDialogOpen = !!document.querySelector('dialog[open]');

    if (e.code === 'Escape') {
      if (anyDialogOpen) return;
      stopAll();
      return;
    }

    // 隠しホットキー: Ctrl+Shift+E で「再生中の曲」の EQ 画面を開く（編集モードのみ）
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyE') {
      e.preventDefault();
      if (S.mode !== 'edit') return;
      if (anyDialogOpen) return;
      const id = eqTargetSongId();
      if (!id) { notify('再生中の曲がありません（編集モードで試聴してください）'); return; }
      openEqDialog(id);
    }
  });
  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    try { stopAll(); AudioEngine.ctx && AudioEngine.ctx.close(); } catch (err) { /* noop */ }
  });

  // canvas のサイズを正しく初期化
  VU.canvas = $('#vu');
  GR.canvas = $('#gr');

  render();
  syncWakeLock();
  requestAnimationFrame(tick);

  if (navigator.requestMIDIAccess) {
    navigator.requestMIDIAccess({ sysex: false })
      .then((access) => {
        S.midi.access = access;
        access.onstatechange = () => refreshMidiList();
        refreshMidiList();
      })
      .catch(() => { /* 未許可は無視 */ });
  }
}

init();