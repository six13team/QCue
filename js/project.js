/* =====================================================================
   project.js — プロジェクトの保存/読込（ファイル入出力・フォルダ書き出し・復元）
   ===================================================================== */

/* 修正: showDirectoryPicker で JSON＋音源 Blob を書き出す */
async function saveJson() {
  const data = JSON.stringify(serialize(), null, 2);

  // フォルダ書き出しが使えるブラウザなら音源も一緒に書き出す
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({ mode: 'readwrite' });

      // show.json
      const jh = await dir.getFileHandle('show.json', { create: true });
      const jw = await jh.createWritable();
      await jw.write(data);
      await jw.close();

      // audio/<songId>_<fileName>（loadJson の読み込み規則と一致させる）
      const audioDir = await dir.getDirectoryHandle('audio', { create: true });
      let wrote = 0, skipped = 0;
      for (const p of S.pads) {
        for (const s of p.playlist.songs) {
          const blob = await IDB.get('audio', `audio:${s.id}`);
          if (!blob) { skipped++; continue; }
          const name = `${s.id}_${s.fileName || 'audio.bin'}`;
          const fh = await audioDir.getFileHandle(name, { create: true });
          const w = await fh.createWritable();
          await w.write(blob);
          await w.close();
          wrote++;
        }
      }
      toast(`書き出し完了：show.json＋音源 ${wrote} 件（未保存 ${skipped} 件）`);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('directory export failed, fallback', e);
      toast('フォルダ書き出しに失敗したため JSON のみ保存します');
    }
  }

  // フォールバック: JSON のみダウンロード
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'show.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function pickJsonText() {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
      });
      const file = await handle.getFile();
      return await file.text();
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
    }
  }
  return await new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      resolve(f ? await f.text() : null);
    };
    inp.oncancel = () => resolve(null);
    inp.click();
  });
}

async function applyProject(data) {
  if (!data || typeof data !== 'object') throw new Error('不正な JSON です');

  stopAll();

  S.rows = clamp(parseInt(data.rows, 10) || 2, 1, 8);
  S.cols = clamp(parseInt(data.cols, 10) || 4, 1, 8);
  const bn = parseInt(data.baseNote, 10);
  S.baseNote = clamp(Number.isNaN(bn) ? 36 : bn, 0, 127);
  S.channel = clamp(parseInt(data.channel, 10) || 1, 1, 16);

  $('#inRows').value = S.rows;
  $('#inCols').value = S.cols;
  $('#inBaseNote').value = S.baseNote;
  $('#inChannel').value = S.channel;

  const pads = (data.pads || []).map((pd) => {
    const pl = pd.playlist || {};
    return {
      id: pd.id || uid(),
      playlist: {
        id: pl.id || uid(),
        name: pl.name || '無題',
        isSE: !!pl.isSE,
        songs: (pl.songs || []).slice(0, pl.isSE ? 1 : undefined).map((s) => ({
          id: s.id || uid(),
          title: s.title || '無題',
          fileName: s.fileName || '',
          buffer: null,
          duration: Number(s.duration) || 0,
          gainDb: Number(s.gainDb) || 0,
          peakDb: (s.peakDb == null) ? null : Number(s.peakDb),
          rmsDb:  (s.rmsDb  == null) ? null : Number(s.rmsDb), 
          duration: Number(s.duration) || 0,
          trimStart: Math.max(0, Number(s.trimStart) || 0),
          trimEnd: (s.trimEnd == null || s.trimEnd === '') ? null : Number(s.trimEnd),
          eq: normalizeEq(s.eq),    
          endAction: s.endAction || 'auto_next',
          intervalSec: Number(s.intervalSec) || 0,
          markers: (s.markers || []).map((m) => ({
            id: m.id || uid(),
            label: m.label || '',
            time: Number(m.time) || 0
          })),
          meta: {
            act: s.meta?.act || '',
            scene: s.meta?.scene || '',
            script: s.meta?.script || ''
          }
        }))
      }
    };
  });

  S.pads = pads;
  S.rt = pads.map(() => newRt());
  S.selected = 0;
  S.lastActive = null;
  R.level = 'playlists';
  R.playlistPad = null;
  R.songIndex = null;

  applyPadCount();
  render();
  toast('読込しました');
  // IndexedDB に保存済みの音源を自動復元（完了を待つ）
  await restoreAllAudio();
}

async function restoreAllAudio() {
  let restored = 0, missing = 0;
  for (const p of S.pads) {
    for (const s of p.playlist.songs) {
      if (await restoreAudio(s)) restored++;
      else missing++;
    }
  }
  if (restored) toast(`音源を復元：${restored} 件${missing ? `（未保存 ${missing} 件）` : ''}`);
  render();
}

async function loadJson() {
  if (S.rt.some((r) => r.status === 'playing' || r.status === 'waiting' || r.status === 'standby') &&
      !confirm('再生/スタンバイ中のパッドがあります。読み込むと全停止します。よろしいですか？')) return;

  // showDirectoryPicker 非対応ブラウザ: JSON のみ読み込み、音源は IndexedDB から復元
  if (!window.showDirectoryPicker) {
    const text = await pickJsonText();
    if (text == null) return;
    try {
      await applyProject(JSON.parse(text));
    } catch (e) {
      toast('読込に失敗：' + (e.message || e));
    }
    return;
  }

  // PC Chrome 限定なら showDirectoryPicker でフォルダごと一括読込できる
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({ mode: 'read' });
      const jsonHandle = await dir.getFileHandle('show.json');
      const jsonFile = await jsonHandle.getFile();
      const data = JSON.parse(await jsonFile.text());

      await applyProject(data); // ここでプロジェクト構造と IndexedDB 復元が走る

      // フォルダ内に audio/ サブディレクトリがあれば、未読込の音源を自動リンク
      let audioDir = null;
      try {
        audioDir = await dir.getDirectoryHandle('audio');
      } catch (e) { /* audio フォルダが無い場合は無視 */ }

      if (audioDir) {
        toast('音源ファイルを一括リンク中…');
        let linked = 0, missing = 0;
        for (const p of S.pads) {
          for (const s of p.playlist.songs) {
            if (s.buffer) continue; // IndexedDB から既に復元済みならスキップ
            if (!s.fileName) continue;
            try {
              let fh = null;
                try {
                  fh = await audioDir.getFileHandle(`${s.id}_${s.fileName}`);
                } catch (_) {
                // 旧形式（プレフィックスなし）のフォールバック
                fh = await audioDir.getFileHandle(s.fileName);
              }
              const file = await fh.getFile();
              await loadAudioFile(s, file, { persist: true }); // デコード＋IDB保存
              linked++;
            } catch (err) {
              missing++;
              console.warn('audio file not found in folder:', s.fileName);
            }
          }
        }
        render();
        toast(`読込完了：音源リンク ${linked} 件${missing ? `（見つからないファイル ${missing} 件）` : ''}`);
      }
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      // フォルダ内に show.json が無い場合などのフォールバック
      toast('フォルダ読込に失敗：' + (e.message || e));
      return;
    }
  }
}