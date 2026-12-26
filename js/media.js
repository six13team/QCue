/* =====================================================================
   media.js — 音源ファイルの取り込み（File → デコード → 曲データ、IndexedDB への保存/復元）
   エンジン(audio.js)・曲データ(store.js)・永続化(IDB)をつなぐ層。
   Peak/RMS 測定(analysis.js) もここで行う。
   ===================================================================== */

/* 修正: IndexedDB に Blob を保存してから decode（Peak/RMS も測定） */
async function loadAudioFile(song, file, { persist = true } = {}) {
  ensureAudio();
  if (!AudioEngine.ctx) throw new Error('AudioContext がありません');
  const ab = await file.arrayBuffer();
  const buf = await AudioEngine.decode(ab.slice(0));
  song.buffer = buf;
  song.duration = buf.duration;
  song.fileName = file.name;

  // 追加: Peak / RMS 測定
  const m = measurePeakRms(buf);
  song.peakDb = m.peakDb;
  song.rmsDb = m.rmsDb;

  if (!song.markers.some((m2) => Math.abs(m2.time) < 0.001)) {
    song.markers.unshift({ id: uid(), label: '頭', time: 0 });
  }
  if (persist) {
    try { await IDB.put('audio', `audio:${song.id}`, file); } catch (e) { console.warn('idb put failed', e); }
  }
}

/* 修正: IndexedDB から復元（Peak/RMS も復元/測定） */
async function restoreAudio(song) {
  if (song.buffer) return true;
  try {
    const blob = await IDB.get('audio', `audio:${song.id}`);
    if (!blob) return false;
    ensureAudio();
    const ab = await blob.arrayBuffer();
    song.buffer = await AudioEngine.decode(ab);
    song.duration = song.buffer.duration;
    if (!song.fileName && blob.name) song.fileName = blob.name;

    // 追加: 測定値が無ければ測る
    if (song.peakDb == null || song.rmsDb == null) {
      const m = measurePeakRms(song.buffer);
      song.peakDb = m.peakDb;
      song.rmsDb = m.rmsDb;
    }
    return true;
  } catch (e) {
    console.warn('restore failed', e);
    return false;
  }
}


/* ------------------------- EQ 後の Peak / RMS 再計測 ------------------------- */
/* 曲単体の「gain → EQ」を OfflineAudioContext で通し、出力を測る（master / HPF / リミッターは含まない）。
   元の buffer は変更しない。EQ 変更時のみ呼ぶ想定で、再生中の処理には影響しない。 */
async function remeasureSongWithEq(song) {
  if (!song.buffer) return null;
  const src = song.buffer;
  const off = new OfflineAudioContext(src.numberOfChannels, src.length, src.sampleRate);

  const bufSrc = off.createBufferSource();
  bufSrc.buffer = src;

  const g = off.createGain();
  g.gain.value = dbToGain(song.gainDb);

  bufSrc.connect(g);
  const chain = createEqChainFor(off, song.eq);
  g.connect(chain.input);
  chain.output.connect(off.destination);

  bufSrc.start(0);
  const rendered = await off.startRendering();

  const m = measurePeakRms(rendered);
  song.peakDb = m.peakDb;
  song.rmsDb = m.rmsDb;
  return m;
}

/* EQ チェーンを任意の Context に作る（createEqChain は AudioEngine.ctx 固定のため、ctx を受け取る版を用意） */
function createEqChainFor(ctx, eq) {
  const chain = createEqChain(ctx);
  setEqChain(chain, eq);
  return chain;
}