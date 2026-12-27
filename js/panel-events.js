/* =====================================================================
   panel-events.js — 右パネルのイベント処理（入力・クリック・変更・フォルダ一括読込）
   ===================================================================== */

function currentSongFromEl(el) {
  const songEl = el.closest('[data-song]');
  if (!songEl) return null;
  const pl = currentPlaylist();
  if (!pl) return null;
  return pl.songs.find((s) => s.id === songEl.dataset.song) || null;
}

function onPanelInput(e) {
  const t = e.target;
  // 修正: 初期設定
  if (t.dataset.set) {
    const k = t.dataset.set;
    let v = parseFloat(t.value);
    if (!isFinite(v)) return;
    if (k === 'fadeSec') v = clamp(v, 0, 3);
    if (k === 'hpfFreq') v = clamp(v, 20, 120);
    Settings.set(k, v);
    syncSettingsUi();
    return;
  }

  const pl = currentPlaylist();
  if (!pl) return;

  if (t.id === 'plName') {
    pl.name = t.value;
    syncPadGrid();
    return;
  }

  if (t.id === 'plIsSE') {
    const next = !!t.checked;
    if (next && pl.songs.length > 1) {
      if (!confirm('SEに変更すると曲は1曲のみになります。2曲目以降を削除してよろしいですか？')) {
        t.checked = false;
        return;
      }
      pl.songs = pl.songs.slice(0, 1);
    }
    pl.isSE = next;
    syncPadGrid();
    renderPanel();
    return;
  }

  const song = currentSongFromEl(t);
  if (!song) return;

  const mkEl = t.closest('[data-mk]');
  if (mkEl) {
    const mk = song.markers.find((m) => m.id === mkEl.dataset.mk);
    if (!mk) return;
    if (t.dataset.f === 'mkLabel') mk.label = t.value;
    if (t.dataset.f === 'mkTime') mk.time = Math.max(0, parseFloat(t.value) || 0);
    return;
  }

  const f = t.dataset.f;
  if (!f) return;

  switch (f) {
    case 'title':
      song.title = t.value;
      syncPadGrid();
      break;
    case 'gainDb':
      song.gainDb = clamp(parseFloat(t.value) || 0, -60, 12);
      {
        const rt = rtOf(S.selected);
        if (rt && rt.gain && rt.status === 'playing' && pl.songs[rt.songIndex] === song) {
          rt.gain.gain.setTargetAtTime(dbToGain(song.gainDb), AudioEngine.ctx.currentTime, 0.02);
          S.vu.gainDb = song.gainDb;
        }
      }
      break;
    case 'endAction':
      song.endAction = t.value;
      break;
    case 'intervalSec':
      song.intervalSec = Math.max(0, parseFloat(t.value) || 0);
      break;
    case 'meta.act':
      song.meta.act = t.value;
      break;
    case 'meta.scene':
      song.meta.scene = t.value;
      break;
    case 'meta.script':
      song.meta.script = t.value;
      break;
    default:
      break;
  }
}

function moveItem(arr, idx, dir) {
  const j = idx + dir;
  if (j < 0 || j >= arr.length) return;
  const tmp = arr[idx];
  arr[idx] = arr[j];
  arr[j] = tmp;
}

/* 編集モードの試聴は排他: 指定パッド以外で再生中/待機中のものを止めて初期状態に戻す */
function stopOtherPreviews(exceptIdx) {
  S.rt.forEach((rt, idx) => {
    if (idx === exceptIdx || rt.status === 'idle') return;
    stopSource(idx);
    rt.status = 'idle';
    rt.songIndex = 0;
    rt.offset = 0;
    rt.startAt = 0;
    rt.duration = 0;
  });
}

async function onPanelClick(e) {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const a = b.dataset.a;
  if (!a) return;

  const pl = currentPlaylist();
  const song = currentSongFromEl(b);

  switch (a) {
    case 'jump': {
      ensureAudio();
      if (isLocked(S.selected)) { toast('ロック中です'); break; }
      playSong(S.selected, Number(b.dataset.idx), 0);
      break;
    }
    case 'playSelected': {
      ensureAudio();
      if (!pl || !pl.songs.length) { toast('曲がありません'); break; }
      if (isLocked(S.selected)) { toast('ロック中です'); break; }
      playSong(S.selected, 0, 0);
      break;
    }

    case 'rback': {
      stopRehearsal();
      R.paused = null;
      if (R.level === 'songs') R.cur = 0;
      if (R.level === 'markers') { R.level = 'songs'; R.songIndex = null; }
      else if (R.level === 'songs') { R.level = 'playlists'; R.playlistPad = null; }
      render();
      break;
    }
    case 'rplay': {
      const idx = Number(b.dataset.idx);
      const s = getPlaylist(R.playlistPad)?.songs[idx];
      if (s) rehearsalPlay(s, 0, idx);
      break;
    }
    case 'rplaymk': {
      const idx = Number(b.dataset.idx);
      const s = getPlaylist(R.playlistPad)?.songs[R.songIndex];
      const mk = s?.markers[idx];
      if (s && mk) rehearsalPlay(s, mk.time, idx);
      break;
    }

    case 'addSong': {
      if (!pl) break;
      if (pl.isSE && pl.songs.length >= 1) {
        toast('SEプレイリストは1曲のみです');
        break;
      }
      pl.songs.push(newSong(`曲 ${pl.songs.length + 1}`));
      render();
      break;
    }
    case 'importFolder': {
      if (pl && pl.isSE) { toast('SEプレイリストはフォルダ一括読込できません'); break; }
      const inp = $('#folderInput');
      if (inp) inp.click();
      break;
    }
    case 'del': {
      if (!pl || !song) break;
      pl.songs = pl.songs.filter((s) => s.id !== song.id);
      IDB.del('audio', `audio:${song.id}`).catch(() => {});
      render();
      break;
    }
    case 'up': {
      if (!pl || !song) break;
      moveItem(pl.songs, pl.songs.indexOf(song), -1);
      render();
      break;
    }
    case 'down': {
      if (!pl || !song) break;
      moveItem(pl.songs, pl.songs.indexOf(song), 1);
      render();
      break;
    }
    case 'addMarker': {
      if (!song) break;
      song.markers.push({ id: uid(), label: '', time: 0 });
      render();
      break;
    }
    case 'delMarker': {
      if (!song) break;
      const mkEl = b.closest('[data-mk]');
      if (!mkEl) break;
      song.markers = song.markers.filter((m) => m.id !== mkEl.dataset.mk);
      render();
      break;
    }
    case 'previewSong': {
      if (!pl || !song) break;
      ensureAudio();
      const idx = pl.songs.indexOf(song);
      const rt = rtOf(S.selected);
      // 同じ曲をこのパッドで再生中なら停止（トグル）
      if (rt.status === 'playing' && rt.src && rt.songIndex === idx) {
        stopSource(S.selected);
        rt.status = 'idle';
        rt.songIndex = 0;
        rt.offset = 0;
        rt.startAt = 0;
        rt.duration = 0;
        renderLive();
        break;
      }
      stopOtherPreviews(S.selected);
      playSong(S.selected, idx, 0);
      break;
    }
    case 'previewPl': {
      ensureAudio();
      if (!pl || !pl.songs.length) { toast('曲がありません'); break; }
      const rt = rtOf(S.selected);
      if (rt.status === 'playing' && rt.src) {
        stopSource(S.selected);
        rt.status = 'idle';
        rt.songIndex = 0;
        rt.offset = 0;
        rt.startAt = 0;
        rt.duration = 0;
        renderLive();
        break;
      }
      stopOtherPreviews(S.selected);
      playSong(S.selected, 0, 0);
      break;
    }
    case 'clearPl': {
      if (!pl) break;
      if (!confirm('このプレイリストの曲をすべて削除しますか？')) break;
      pl.songs.forEach((s) => IDB.del('audio', `audio:${s.id}`).catch(() => {}));
      pl.songs = [];
      render();
      break;
    }
     case 'resetLim': {
      Settings.data.fadeSec     = DEFAULTS.fadeSec;
      Settings.data.hpfFreq     = DEFAULTS.hpfFreq;
      Settings.data.limThreshold = DEFAULTS.limThreshold;
      Settings.data.limKnee      = DEFAULTS.limKnee;
      Settings.data.limRatio     = DEFAULTS.limRatio;
      Settings.data.limAttack    = DEFAULTS.limAttack;
      Settings.data.limRelease   = DEFAULTS.limRelease;
      Settings.save(); Settings.apply();
      syncSettingsUi();
      renderPanel();
      toast('音響処理を初期値に戻しました');
      break;
    }
    case 'editTrim': {
      if (!song) break;
      openTrimDialog(song.id);
      break;
    }
    
    default:
      break;
  }
}

async function importFolder(files) {
  const pl = currentPlaylist();
  if (!pl) return;
  if (pl.isSE) { toast('SEプレイリストはフォルダ一括読込できません'); return; }
  const list = [...files].filter((f) => /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i.test(f.name));
  if (!list.length) { toast('音源ファイルが見つかりません'); return; }
  list.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));

  // 追加: フォルダ名を取得してプレイリスト名へ反映
  const folderName = folderNameOf(files);
  if (folderName) {
    const hasCustomName = pl.name && pl.name !== `プレイリスト ${S.selected + 1}` && pl.name !== folderName;
    if (!hasCustomName || confirm(`プレイリスト名を「${folderName}」に変更しますか？`)) {
      pl.name = folderName;
      syncPadGrid();
    }
  }

  toast(`フォルダ読込中… (${list.length} ファイル)`);
  let ok = 0, ng = 0;
  for (const f of list) {
    const title = f.name.replace(/\.[^.]+$/, '');
    const song = newSong(title);
    try {
      await loadAudioFile(song, f);
      pl.songs.push(song);
      ok++;
    } catch (err) {
      ng++;
      console.warn('decode failed:', f.name, err);
    }
  }
  render();
  toast(`一括読込完了：成功 ${ok} / 失敗 ${ng}`);
}

/* 追加: FileList からフォルダ名を取り出す（webkitRelativePath の先頭セグメント） */
function folderNameOf(files) {
  for (const f of files) {
    const rel = f.webkitRelativePath || '';
    const seg = rel.split('/').filter(Boolean)[0];
    if (seg) return seg;
  }
  return '';
}

async function onPanelChange(e) {
  const t = e.target;

  if (t.matches('input[type=file][data-a=file]')) {
    const song = currentSongFromEl(t);
    if (!song || !t.files || !t.files[0]) return;
    try {
      toast('音源を読み込み中…');
      await loadAudioFile(song, t.files[0]);
      toast(`読込完了：${song.fileName}`);
      render();
    } catch (err) {
      toast('デコードに失敗しました：' + (err.message || err));
    }
    return;
  }

  if (t.id === 'folderInput') {
    if (t.files && t.files.length) {
      await importFolder(t.files);
      t.value = '';
    }
    return;
  }

  onPanelInput(e);
}

/* ------------------------- EQ 編集画面のイベント ------------------------- */

/* 再生中のチェーン（show の各パッド・rehearsal）に、この曲の EQ を反映する */
function applyLiveEq(song, eq, smooth) {
  S.rt.forEach((rt, i) => {
    if (!rt.eq || !rt.src) return;
    const pl = getPlaylist(i);
    if (pl && pl.songs[rt.songIndex] === song) setEqChain(rt.eq, eq, { smooth });
  });
  if (R.eq && R.src) {
    const pl = getPlaylist(R.playlistPad);
    if (pl && pl.songs[rehearsalSongIndex()] === song) setEqChain(R.eq, eq, { smooth });
  }
}

/* スライダー操作中: 値を即時反映（保存は change 時）。バイパス中は音に反映しない */
function onEqInput(e) {
  const t = e.target;
  const k = t.dataset.eq, p = t.dataset.p;
  if (!k || !p) return;
  const song = findSongById(EQ_UI.songId);
  if (!song) return;

  const next = normalizeEq(song.eq);
  next[k][p] = Number(t.value);
  song.eq = normalizeEq(next);

  if (t.nextElementSibling) t.nextElementSibling.textContent = eqValueText(p, song.eq[k][p]);
  if (!EQ_UI.bypass) applyLiveEq(song, song.eq, true);
}

/* スライダーを離したとき: 再計測を積む */
function onEqCommitEvent(e) {
  if (!e.target.dataset.eq) return;
  const song = findSongById(EQ_UI.songId);
  if (song) queueEqRemeasure(song);
}

/* EQ 後の Peak / RMS 再計測を直列に実行する。完了後に表示を更新 */
function queueEqRemeasure(song) {
  EQ_UI.pending++;
  setEqStatus('再計測中…');
  EQ_UI.queue = EQ_UI.queue
    .then(() => remeasureSongWithEq(song))
    .catch((err) => console.warn('EQ remeasure failed', err))
    .then(() => {
      EQ_UI.pending--;
      if (EQ_UI.pending === 0) setEqStatus('');
      refreshEqMeter(song);
      if (S.mode === 'edit') renderPanel();
    });
  return EQ_UI.queue;
}

function onEqDialogClick(e) {
  const b = e.target.closest('button[data-eqa]');
  if (!b) return;
  const song = findSongById(EQ_UI.songId);

  switch (b.dataset.eqa) {
    case 'bypass': {
      EQ_UI.bypass = !EQ_UI.bypass;
      b.textContent = EQ_UI.bypass ? 'EQ を有効化' : 'EQ をバイパス';
      if (song) applyLiveEq(song, EQ_UI.bypass ? eqDefault() : song.eq, true);
      break;
    }
    case 'reset': {
      if (!song) break;
      song.eq = eqDefault();
      $('#eqBands').innerHTML = eqBandsHtml(song);
      applyLiveEq(song, song.eq, true);
      queueEqRemeasure(song);
      break;
    }
    case 'close': {
      $('#eqDlg').close();
      break;
    }
    default:
      break;
  }
}