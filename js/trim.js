/* =====================================================================
   trim.js — 波形編集ウインドウ（非破壊 In / Out トリミング）
   ===================================================================== */

const TRIM_UI = {
  songId: null,
  peaks: null,       // Float32Array: ピクセルごとの [min, max] 交互配列
  drag: null,        // 'in' | 'out' | null
  src: null,
  gain: null,
  eq: null,
  startAt: 0,
  absStart: 0,
  raf: 0
};

function stopTrimPreview() {
  cancelAnimationFrame(TRIM_UI.raf);
  if (TRIM_UI.src) {
    const s = TRIM_UI.src;
    TRIM_UI.src = null;
    s.onended = null;
    try { s.stop(); } catch (e) { /* noop */ }
    try { s.disconnect(); } catch (e) { /* noop */ }
  }
  if (TRIM_UI.gain) {
    try { TRIM_UI.gain.disconnect(); } catch (e) { /* noop */ }
    TRIM_UI.gain = null;
  }
  disposeEqChain(TRIM_UI.eq);
  TRIM_UI.eq = null;
}

function buildWavePeaks(buffer, bins) {
  const out = new Float32Array(bins * 2);
  const chs = buffer.numberOfChannels;
  const len = buffer.length;
  const step = Math.max(1, len / bins);
  const chans = [];
  for (let c = 0; c < chs; c++) chans.push(buffer.getChannelData(c));

  for (let b = 0; b < bins; b++) {
    const i0 = Math.floor(b * step);
    const i1 = Math.min(len, Math.max(i0 + 1, Math.floor((b + 1) * step)));
    let min = 1, max = -1;
    // 長尺音源でも高速に描画するため間引きサンプリング
    const stride = Math.max(1, Math.floor((i1 - i0) / 128));
    for (let i = i0; i < i1; i += stride) {
      let v = 0;
      for (let c = 0; c < chs; c++) v += chans[c][i];
      v /= chs;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min > max) { min = 0; max = 0; }
    out[b * 2] = min;
    out[b * 2 + 1] = max;
  }
  return out;
}

function drawTrimWave() {
  const cv = $('#trimWave');
  const song = findSongById(TRIM_UI.songId);
  if (!cv || !song || !song.buffer) return;

  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const W = cv.clientWidth || 580;
  const H = cv.clientHeight || 150;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    TRIM_UI.peaks = buildWavePeaks(song.buffer, Math.round(W));
  }
  if (!TRIM_UI.peaks) TRIM_UI.peaks = buildWavePeaks(song.buffer, Math.round(W));

  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  g.fillStyle = '#060a0e';
  g.fillRect(0, 0, W, H);

  // 中央線
  g.fillStyle = '#16212c';
  g.fillRect(0, Math.round(H / 2), W, 1);

  // 波形
  const peaks = TRIM_UI.peaks;
  const bins = peaks.length / 2;
  const mid = H / 2;
  g.fillStyle = '#4da3ff';
  for (let x = 0; x < bins; x++) {
    const min = peaks[x * 2];
    const max = peaks[x * 2 + 1];
    const y1 = mid - max * (mid - 6);
    const y2 = mid - min * (mid - 6);
    g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }

  // トリム範囲のマスクとハンドル
  const tr = trimRangeOf(song);
  const xIn = (tr.start / tr.full) * W;
  const xOut = (tr.end / tr.full) * W;

  g.fillStyle = 'rgba(0, 0, 0, 0.58)';
  if (xIn > 0) g.fillRect(0, 0, xIn, H);
  if (xOut < W) g.fillRect(xOut, 0, W - xOut, H);

  // In ライン（緑）
  g.fillStyle = '#20e070';
  g.fillRect(Math.round(xIn), 0, 2, H);
  g.fillRect(Math.round(xIn), 0, 12, 16);
  g.fillStyle = '#04121f';
  g.font = 'bold 10px sans-serif';
  g.fillText('I', Math.round(xIn) + 4, 12);

  // Out ライン（黄）
  g.fillStyle = '#ffb300';
  g.fillRect(Math.round(xOut) - 2, 0, 2, H);
  g.fillRect(Math.round(xOut) - 12, 0, 12, 16);
  g.fillStyle = '#04121f';
  g.fillText('O', Math.round(xOut) - 10, 12);

  // 試聴中の再生ヘッド
  if (TRIM_UI.src && AudioEngine.ctx) {
    const pos = TRIM_UI.absStart + (AudioEngine.ctx.currentTime - TRIM_UI.startAt);
    const xPlay = (clamp(pos, 0, tr.full) / tr.full) * W;
    g.fillStyle = '#ffffff';
    g.fillRect(Math.round(xPlay), 0, 2, H);
  }
}

function syncTrimInputs(song) {
  const tr = trimRangeOf(song);
  const elIn = $('#trimIn');
  const elOut = $('#trimOut');
  const elInfo = $('#trimInfo');
  if (elIn) elIn.value = tr.start.toFixed(2);
  if (elOut) elOut.value = tr.end.toFixed(2);
  if (elInfo) elInfo.textContent = `再生長 ${fmtClock(tr.dur)} ／ 元音源 ${fmtClock(tr.full)}`;
  drawTrimWave();
}

function setTrimValues(song, nextStart, nextEnd) {
  const full = song.buffer.duration;
  const s = clamp(nextStart, 0, Math.max(0, full - 0.05));
  const e = clamp(nextEnd, s + 0.05, full);
  song.trimStart = s < 0.005 ? 0 : Math.round(s * 1000) / 1000;
  song.trimEnd = e > full - 0.005 ? null : Math.round(e * 1000) / 1000;
  syncTrimInputs(song);
}

function playTrimPreview(mode) {
  const song = findSongById(TRIM_UI.songId);
  if (!song || !song.buffer) return;
  if (TRIM_UI.src) {
    stopTrimPreview();
    drawTrimWave();
    return;
  }
  ensureAudio();
  stopAll();

  const ctx = AudioEngine.ctx;
  const tr = trimRangeOf(song);
  const absStart = mode === 'tail' ? Math.max(tr.start, tr.end - 3) : tr.start;
  const playDur = Math.max(0.02, tr.end - absStart);

  const src = ctx.createBufferSource();
  src.buffer = song.buffer;

  const g = ctx.createGain();
  scheduleTrimFades(g.gain, ctx.currentTime, dbToGain(song.gainDb), playDur, {
    fadeIn: mode !== 'tail' && tr.hasIn,
    fadeOut: tr.hasOut
  });

  src.connect(g);
  TRIM_UI.eq = routeThroughEq(g, song.eq);

  src.onended = () => {
    if (TRIM_UI.src !== src) return;
    stopTrimPreview();
    drawTrimWave();
  };

  TRIM_UI.src = src;
  TRIM_UI.gain = g;
  TRIM_UI.startAt = ctx.currentTime;
  TRIM_UI.absStart = absStart;
  src.start(0, absStart, playDur);

  const loop = () => {
    if (!TRIM_UI.src) return;
    drawTrimWave();
    TRIM_UI.raf = requestAnimationFrame(loop);
  };
  loop();
}

function ensureTrimDialog() {
  let dlg = $('#trimDlg');
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.id = 'trimDlg';
  dlg.className = 'trim-dlg';
  document.body.appendChild(dlg);

  const timeAt = (cv, clientX, full) => {
    const r = cv.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1) * full;
  };

  dlg.addEventListener('pointerdown', (e) => {
    const cv = $('#trimWave');
    if (!cv || e.target !== cv) return;
    const song = findSongById(TRIM_UI.songId);
    if (!song || !song.buffer) return;
    const tr = trimRangeOf(song);
    const t = timeAt(cv, e.clientX, tr.full);
    TRIM_UI.drag = Math.abs(t - tr.start) <= Math.abs(t - tr.end) ? 'in' : 'out';
    cv.setPointerCapture(e.pointerId);
    if (TRIM_UI.drag === 'in') setTrimValues(song, t, tr.end);
    else setTrimValues(song, tr.start, t);
    e.preventDefault();
  });

  dlg.addEventListener('pointermove', (e) => {
    if (!TRIM_UI.drag) return;
    const cv = $('#trimWave');
    const song = findSongById(TRIM_UI.songId);
    if (!cv || !song || !song.buffer) return;
    const tr = trimRangeOf(song);
    const t = timeAt(cv, e.clientX, tr.full);
    if (TRIM_UI.drag === 'in') setTrimValues(song, Math.min(t, tr.end - 0.05), tr.end);
    else setTrimValues(song, tr.start, Math.max(t, tr.start + 0.05));
  });

  const endDrag = () => { TRIM_UI.drag = null; };
  dlg.addEventListener('pointerup', endDrag);
  dlg.addEventListener('pointercancel', endDrag);

  dlg.addEventListener('change', (e) => {
    const song = findSongById(TRIM_UI.songId);
    if (!song || !song.buffer) return;
    const tr = trimRangeOf(song);
    if (e.target.id === 'trimIn') setTrimValues(song, parseFloat(e.target.value) || 0, tr.end);
    if (e.target.id === 'trimOut') setTrimValues(song, tr.start, parseFloat(e.target.value) || tr.full);
  });

  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ta]');
    if (!b) return;
    const song = findSongById(TRIM_UI.songId);
    if (!song || !song.buffer) return;
    const tr = trimRangeOf(song);
    const step = Number(b.dataset.step) || 0;

    switch (b.dataset.ta) {
      case 'nudgeIn':  setTrimValues(song, tr.start + step, tr.end); break;
      case 'nudgeOut': setTrimValues(song, tr.start, tr.end + step); break;
      case 'playAll':  playTrimPreview('all'); break;
      case 'playTail': playTrimPreview('tail'); break;
      case 'reset':    setTrimValues(song, 0, tr.full); break;
      case 'close':    dlg.close(); break;
      default: break;
    }
  });

  dlg.addEventListener('close', () => {
    stopTrimPreview();
    TRIM_UI.songId = null;
    TRIM_UI.peaks = null;
    if (S.mode === 'edit') renderPanel();
  });

  return dlg;
}

function openTrimDialog(songId) {
  const song = findSongById(songId);
  if (!song) return;
  if (!song.buffer) { notify(`「${song.title}」の音源が未読込です`); return; }
  ensureAudio();
  const dlg = ensureTrimDialog();
  TRIM_UI.songId = songId;
  TRIM_UI.peaks = null;

  dlg.innerHTML = `
    <div class="trim-head">
      <strong>波形編集：${esc(song.title)}</strong>
      <span id="trimInfo" class="eq-status"></span>
    </div>
    <canvas id="trimWave" class="trim-wave"></canvas>
    <div class="hint" style="font-size:11px">波形上の緑(In)・黄(Out)付近をドラッグして範囲指定できます。トリム時は自動で微小フェード(10〜15ms)がかかります。</div>
    <div class="trim-controls">
      <div class="trim-grp">
        <label>In (秒) <input id="trimIn" type="number" step="0.01" min="0"></label>
        <button class="btn tiny" data-ta="nudgeIn" data-step="-0.05">-0.05</button>
        <button class="btn tiny" data-ta="nudgeIn" data-step="0.05">+0.05</button>
      </div>
      <div class="trim-grp">
        <label>Out (秒) <input id="trimOut" type="number" step="0.01" min="0"></label>
        <button class="btn tiny" data-ta="nudgeOut" data-step="-0.05">-0.05</button>
        <button class="btn tiny" data-ta="nudgeOut" data-step="0.05">+0.05</button>
      </div>
    </div>
    <div class="eq-foot">
      <button class="btn tiny" data-ta="playAll">▶ 頭から試聴 / 停止</button>
      <button class="btn tiny" data-ta="playTail">▶ お尻3秒前から試聴</button>
      <button class="btn tiny" data-ta="reset">リセット</button>
      <button class="btn tiny" data-ta="close">閉じる</button>
    </div>`;

  if (!dlg.open) dlg.showModal();
  syncTrimInputs(song);
}