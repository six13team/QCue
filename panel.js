/* =====================================================================
   panel.js — 右パネルの描画（本番/リハ/編集/初期設定の HTML 生成）
   ===================================================================== */

let lastScriptKey = null;

let lastScriptMode = null;

function fmtDb(v) {
  if (v == null || !isFinite(v)) return '—';
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

function renderPanel() {
  const panel = $('#panel');
  if (S.mode === 'edit') {
    lastScriptKey = null; lastScriptMode = null;
    const keep = panel.scrollTop;
    panel.innerHTML = editPanelHtml();
    panel.scrollTop = keep;
    bindEqEntries();
    return;
  }
  if (S.mode === 'settings') {
    panel.innerHTML = settingsPanelHtml();
    return;
  }
  if (lastScriptMode !== S.mode) { lastScriptKey = null; lastScriptMode = S.mode; }
  const box0 = $('#scriptBox');
  const keepBox = box0 ? box0.scrollTop : 0;
  const keepPanel = panel.scrollTop;
  panel.innerHTML = S.mode === 'show' ? showPanelHtml() : rehearsalPanelHtml();
  panel.scrollTop = keepPanel;
  const box = $('#scriptBox');
  if (box) box.scrollTop = keepBox;
  autoScrollScript();
}

function autoScrollScript() {
  const panel = $('#panel');
  const box = $('#scriptBox');
  if (!box) return;
  const ons = box.querySelectorAll('.script-row.on');
  if (!ons.length) { lastScriptKey = null; return; }
  let row = null;
  if (S.mode === 'show') {
    const pi = activePadIdx();
    if (pi >= 0) row = box.querySelector(`.script-row.on[data-pad="${pi}"]`);
  }
  if (!row) row = ons[0];
  const key = row.dataset.pad + ':' + row.dataset.idx;
  if (key === lastScriptKey) return;
  lastScriptKey = key;

  const rr = row.getBoundingClientRect();
  const br = box.getBoundingClientRect();
  box.scrollTop += (rr.top - br.top) - box.clientHeight / 3;

  const pr = panel.getBoundingClientRect();
  const b2 = box.getBoundingClientRect();
  if (b2.top < pr.top || b2.bottom > pr.bottom) {
    panel.scrollTop += b2.top - pr.top - 8;
  }
}

function scriptSectionHtml(isOn) {
  const EMPTY = '<span class="empty-text">未記入です</span>';
  const rows = [];
  S.pads.forEach((p, i) => {
    p.playlist.songs.forEach((s, idx) => {
      const on = !!isOn(i, idx);
      const act = (s.meta.act || '').trim();
      const scene = (s.meta.scene || '').trim();
      const script = (s.meta.script || '').trim();
      const blank = !act || !scene || !script;
      rows.push(`<div class="script-row ${on ? 'on' : ''} ${blank ? 'has-empty' : ''}" data-pad="${i}" data-idx="${idx}">
        <div class="act">Pad ${i + 1} ・ ${act ? esc(act) : EMPTY} ／ ${scene ? esc(scene) : EMPTY}　♪ ${esc(s.title)}</div>
        <div class="txt">${script ? esc(script) : EMPTY}</div>
      </div>`);
    });
  });
  return `<div class="panel-head"><h2>進行台本</h2></div>
    <div id="scriptBox">${rows.length ? rows.join('') : '<div class="hint">曲がありません</div>'}</div>`;
}

function rehearsalLocator() {
  if (R.playlistPad == null) return null;
  if (R.level === 'songs') return R.src && R.padIdx != null ? { pad: R.playlistPad, idx: R.padIdx } : null;
  if (R.level === 'markers' && R.songIndex != null) return { pad: R.playlistPad, idx: R.songIndex };
  return null;
}

function showPanelHtml() {
  const rows = S.pads.map((p, i) => {
    const rt = rtOf(i);
    const pl = p.playlist;
    const cur = pl.songs[rt.songIndex];
    let st = '—';
    if (rt.status === 'playing') st = rt.src ? '再生中' : '曲間';
    else if (rt.status === 'waiting') st = 'ポーズ';
    else if (rt.status === 'standby') st = 'スタンバイ';
    else if (rt.status === 'ended') st = '終了';
    if (isLocked(i)) st = '🔒';
    return `<div class="pad-row">
      <span class="pno">${i + 1}</span>
      <span class="pl-name">${esc(pl.name)}</span>
      <span class="pl-now">${rt.status === 'idle' ? '' : esc(cur ? cur.title : '')}</span>
      <span class="pl-state">${st}</span>
    </div>`;
  }).join('');

  const pl = currentPlaylist();
  const rt = S.rt[S.selected];

  const songs = pl && pl.songs.length ? pl.songs.map((s, idx) => {
    const isPlaying = rt.status === 'playing' && rt.songIndex === idx && !!rt.src;
    const isWait = rt.status === 'waiting' && rt.songIndex === idx;
    const cls = isPlaying ? 'playing' : isWait ? 'waiting' : '';
    const meta = [
      `${s.gainDb > 0 ? '+' : ''}${s.gainDb.toFixed(1)} dB`,
      s.endAction === 'auto_next' ? `次へ ${s.intervalSec}s`
        : s.endAction === 'pause_at_end' ? 'ポーズ' : '終了',
      `MK ${s.markers.length}`,
      pl.isSE ? 'SE' : ''
    ].filter(Boolean).join(' ・ ');
    return `<div class="song-row ${cls}">
      <span class="st">${isPlaying ? '▶' : isWait ? '⏸' : '·'}</span>
      <div>
        <div class="title">${esc(s.title)}</div>
        <div class="meta">${esc(meta)}</div>
      </div>
      <button class="btn tiny" data-a="jump" data-idx="${idx}">頭出し</button>
    </div>`;
  }).join('') : '<div class="hint">曲がありません（編集モードで追加）</div>';

  return `
    <div class="panel-head"><h2>パッド状況</h2></div>
    ${rows}
    <div class="panel-head"><h2>選択中プレイリスト</h2></div>
    <div class="crumb">Pad ${S.selected + 1}${pl ? ' ・ ' + esc(pl.name) : ''}</div>
    <button class="btn wide" data-a="playSelected">▶ このプレイリストを頭から再生</button>
    <div style="height:6px"></div>
    ${songs}
    ${scriptSectionHtml((i, idx) => {
      const r = S.rt[i];
      return r.status !== 'idle' && r.status !== 'ended' && r.songIndex === idx;
    })}
  `;
}

function rehearsalPanelHtml() {
  const loc = rehearsalLocator();
  const script = scriptSectionHtml((i, idx) => !!loc && loc.pad === i && loc.idx === idx);
  return rehearsalListHtml() + script;
}

function rehearsalListHtml() {
  const pl = R.playlistPad != null ? getPlaylist(R.playlistPad) : null;

  if (R.level === 'playlists' || !pl) {
    return `<div class="crumb">リハーサル ／ プレイリスト選択</div>
      <div class="hint">パッドを叩くと、そのプレイリストを全パッドへ展開します。</div>
      ${S.pads.map((p, i) => `<div class="pad-row"  draggable="true" data-dnd="pad" data-i="${i}">
        <span class="pno">${i + 1}</span>
        <span class="pl-name">${esc(p.playlist.name)}</span>
        <span class="pl-now"></span>
        <span class="pl-state">${p.playlist.songs.length}曲</span>
      </div>`).join('')}`;
  }

  if (R.level === 'songs') {
    const canDrag = !pl.isSE && pl.songs.length > 1;
    const songs = pl.songs.map((s, i) => {
      const on = R.src && R.padIdx === i;
      return `<div class="song-row ${on ? 'playing' : ''}"  ${canDrag ? `draggable="true" data-dnd="song" data-i="${i}"` : ''}>
        <span class="st">${i + 1}</span>
        <div>
          <div class="title">${esc(s.title)}</div>
          <div class="meta">${fmtClock(s.duration)} ・ マーカー ${s.markers.length}${pl.isSE ? ' ・ SE' : ''}</div>
        </div>
        <button class="btn tiny" data-a="rplay" data-idx="${i}">再生</button>
      </div>`;
    }).join('');
    return `<div class="crumb">リハーサル ／ ${esc(pl.name)} ／ 曲選択</div>
      <button class="btn wide" data-a="rback">← プレイリスト一覧へ</button>
      <div class="hint">パッドを叩くと曲頭から再生。ダブルタップでマーカー展開。</div>
      ${songs || '<div class="hint">曲がありません</div>'}`;
  }

  const song = pl.songs[R.songIndex];
  if (!song) return `<div class="crumb">リハーサル</div><div class="hint">曲が選択されていません</div>`;
  const mks = song.markers.map((m, i) => {
    const on = R.src && R.padIdx === i;
    return `<div class="song-row ${on ? 'playing' : ''}">
      <span class="st">${i + 1}</span>
      <div>
        <div class="title">${esc(m.label || 'マーカー ' + (i + 1))}</div>
        <div class="meta">${fmtClock(m.time)}</div>
      </div>
      <button class="btn tiny" data-a="rplaymk" data-idx="${i}">再生</button>
    </div>`;
  }).join('');

  return `<div class="crumb">リハーサル ／ ${esc(pl.name)} ／ ${esc(song.title)} ／ マーカー</div>
    <button class="btn wide" data-a="rback">← 曲選択へ</button>
    <div class="hint">パッドを叩くとマーカー位置から再生します。</div>
    ${mks || '<div class="hint">マーカーがありません</div>'}`;
}

/* 修正: 初期設定パネル */
function settingsPanelHtml() {
  const d = Settings.data;
  return `<div class="panel-head"><h2>初期設定</h2></div>
    <div class="hint">上部のダイアログ、またはここで変更できます。変更は即時保存されます。</div>
    <div class="field"><label>フェード</label>
      <input type="number" step="0.05" min="0" max="3" data-set="fadeSec" value="${d.fadeSec}"> 秒
    </div>
    <div class="panel-head"><h2>ハイパスフィルター</h2></div>
    <div class="field"><label>カットオフ</label>
      <input type="number" step="1" min="20" max="120" data-set="hpfFreq" value="${d.hpfFreq}"> Hz
    </div>
    <div class="hint" style="font-size:11px">12dB/oct バターワース（Q = 0.7071 固定）</div>
    <div class="panel-head"><h2>リミッター</h2></div>
    <div class="field"><label>threshold</label><input type="number" step="0.1" data-set="limThreshold" value="${d.limThreshold}"> dB</div>
    <div class="field"><label>knee</label><input type="number" step="0.1" data-set="limKnee" value="${d.limKnee}"> dB</div>
    <div class="field"><label>ratio</label><input type="number" step="0.5" data-set="limRatio" value="${d.limRatio}"></div>
    <div class="field"><label>attack</label><input type="number" step="0.001" data-set="limAttack" value="${d.limAttack}"> s</div>
    <div class="field"><label>release</label><input type="number" step="0.01" data-set="limRelease" value="${d.limRelease}"> s</div>
    <button class="btn wide" data-a="resetLim">音響処理を初期値に戻す</button>`;
}

function editPanelHtml() {
  const p = S.pads[S.selected];
  if (!p) return '<div class="hint">パッドがありません</div>';
  const pl = p.playlist;
  const songs = pl.songs.map((s, idx) => songEditHtml(s, idx)).join('');
  const isSE = !!pl.isSE;

  return `<div class="panel-head"><h2>プレイリスト編集</h2></div>
    <div class="crumb">Pad ${S.selected + 1}</div>
    <div class="field"><label>名称</label><input id="plName" value="${esc(pl.name)}"></div>
    <div class="se-grid" style="margin-bottom:8px">
      <label><input type="checkbox" id="plIsSE" ${isSE ? 'checked' : ''}> SE 扱い（即再生・他パッドと同時再生可／曲は1曲のみ）</label>
    </div>
    <div class="panel-head">
      <h2>曲 (${pl.songs.length}${isSE ? ' / 1' : ''})</h2>
      <div style="display:flex;gap:6px">
        <button class="btn tiny" data-a="addSong" ${isSE && pl.songs.length >= 1 ? 'disabled' : ''}>+ 曲追加</button>
        <button class="btn tiny" data-a="importFolder" ${isSE ? 'disabled' : ''} title="フォルダ内の音源を一括で曲として追加">📁 フォルダ一括読込</button>
      </div>
    </div>
   <input type="file" id="folderInput" webkitdirectory directory multiple accept="audio/*" style="display:none">
    ${songs || '<div class="hint">曲がありません。「+ 曲追加」から追加してください。</div>'}
    <div class="edit-foot">
      <button class="btn wide" data-a="previewPl">▶ このプレイリストを試聴</button>
      <button class="btn wide" data-a="clearPl">このプレイリストを空にする</button>
    </div>`;
}

function songEditHtml(s, idx) {
  const markers = s.markers.map((m) => `
    <div class="marker-row" data-mk="${m.id}">
      <input class="mk-label" data-f="mkLabel" value="${esc(m.label)}" placeholder="ラベル">
      <input class="mk-time" type="number" step="0.1" min="0" data-f="mkTime" value="${m.time.toFixed(1)}">
      <button class="btn tiny" data-a="delMarker" title="削除">✕</button>
    </div>`).join('');

  return `<div class="song-edit" data-song="${s.id}">
    <div class="se-head">
      <span class="idx">${idx + 1}</span>
      <input class="title" data-f="title" value="${esc(s.title)}">
      <button class="btn tiny" data-a="up" title="上へ">↑</button>
      <button class="btn tiny" data-a="down" title="下へ">↓</button>
      <button class="btn tiny" data-a="del" title="削除">✕</button>
    </div>

    <div class="se-grid">
      <label>音源 <input type="file" accept="audio/*" data-a="file" style="width:150px"></label>
      <label>ゲイン <input type="number" step="0.5" data-f="gainDb" value="${s.gainDb}">dB</label>
       <span class="meter ${isEqFlat(s.eq) ? '' : 'eq-on'}" data-eq-entry data-song-id="${s.id}" title="Peak / RMS（0 dBFS 基準）">
        Peak ${fmtDb(s.peakDb)} / RMS ${fmtDb(s.rmsDb)} dB
      </span>
    </div>

    <div class="se-grid">
      <label>完了後
        <select data-f="endAction">
          <option value="auto_next"     ${s.endAction === 'auto_next' ? 'selected' : ''}>次の曲へ</option>
          <option value="pause_at_end"  ${s.endAction === 'pause_at_end' ? 'selected' : ''}>ポーズ待機</option>
          <option value="stop_playlist" ${s.endAction === 'stop_playlist' ? 'selected' : ''}>プレイリスト終了</option>
        </select>
      </label>
      <label>間隔 <input type="number" step="0.1" min="0" data-f="intervalSec" value="${s.intervalSec}">秒</label>
    </div>

   <div class="se-foot">
      <span>${s.buffer ? '✅ ' + esc(s.fileName) : '⚠ 音源未読込'}${s.duration ? ' ・ ' + fmtClock(trimRangeOf(s).dur) : ''}</span>
      <span style="display:flex;gap:4px">
        <button class="btn tiny ${trimRangeOf(s).trimmed ? 'on' : ''}" data-a="editTrim">編集</button>
        <button class="btn tiny" data-a="previewSong">試聴</button>
      </span>
    </div>

    <div class="field" style="margin-top:8px">
      <label>幕/場所</label>
      <input data-f="meta.act" value="${esc(s.meta.act)}" placeholder="第2幕 / 上手袖">
    </div>
    <div class="field">
      <label>場</label>
      <input data-f="meta.scene" value="${esc(s.meta.scene)}" placeholder="第3場">
    </div>
    <textarea data-f="meta.script" placeholder="ト書き・きっかけ">${esc(s.meta.script)}</textarea>

    <div class="markers">
      <div class="mk-head">
        頭出しマーカー
        <button class="btn tiny" data-a="addMarker">+ 追加</button>
      </div>
      ${markers || '<div class="hint" style="font-size:11px">マーカーなし</div>'}
    </div>
  </div>`;
}

/* ------------------------- 隠し機能: EQ 編集画面（編集モード限定） ------------------------- */
const EQ_UI = {
  songId: null,
  bypass: false,
  raf: 0,
  fbuf: null,
  queue: Promise.resolve(),   // 再計測を直列化して、結果の上書き順を保つ
  pending: 0,
  drag: null,      // 追加: ドラッグ中のバンド
  handles: []      // 追加: 描画されたハンドルの画面座標
};

const EQ_LABEL = { low: 'Low-mid', mid: 'Hi-mid', high: 'Hi-shelf' };

function findSongById(id) {
  for (const p of S.pads) {
    const s = p.playlist.songs.find((x) => x.id === id);
    if (s) return s;
  }
  return null;
}

function eqValueText(p, v) {
  if (p === 'freq') return `${Math.round(v)} Hz`;
  if (p === 'gainDb') return `${fmtDb(v)} dB`;
  return v.toFixed(2);
}

/* 長押しで EQ 画面を開く入口（編集パネルの Peak / RMS 表示） */
function bindEqEntries() {
  $$('#panel [data-eq-entry]').forEach((el) => {
    let timer = 0;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    el.addEventListener('pointerdown', () => {
      cancel();
      timer = setTimeout(() => { timer = 0; openEqDialog(el.dataset.songId); }, 800);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, cancel));
  });
}

function eqBandsHtml(song) {
  const e = normalizeEq(song.eq);
  return ['low', 'mid', 'high'].map((k) => {
    const b = e[k], sp = EQ_SPEC[k];
    const q = sp.q
      ? `<label>Q <input type="range" min="${sp.q[0]}" max="${sp.q[1]}" step="0.05" value="${b.q}" data-eq="${k}" data-p="q"> <span>${b.q.toFixed(2)}</span></label>`
      : '';
    return `<div class="eq-band">
      <div class="eq-band-title">${EQ_LABEL[k]}</div>
      <label>周波数 <input type="range" min="${sp.freq[0]}" max="${sp.freq[1]}" step="1" value="${b.freq}" data-eq="${k}" data-p="freq"> <span>${Math.round(b.freq)} Hz</span></label>
      <label>ゲイン <input type="range" min="${EQ_GAIN_RANGE[0]}" max="${EQ_GAIN_RANGE[1]}" step="0.5" value="${b.gainDb}" data-eq="${k}" data-p="gainDb"> <span>${fmtDb(b.gainDb)} dB</span></label>
      ${q}
    </div>`;
  }).join('');
}

function eqDialogHtml(song) {
  return `<div class="eq-head">
      <strong>EQ：${esc(song.title)}</strong>
      <span id="eqMeter" class="meter">Peak ${fmtDb(song.peakDb)} / RMS ${fmtDb(song.rmsDb)} dB</span>
      <span id="eqStatus" class="eq-status"></span>
    </div>
    <canvas id="eqFft" class="eq-fft"></canvas>
    <div class="hint" style="font-size:11px">FFT は master 出力（全パッドの合成・HPF/リミッター後）です。曲を再生しながら調整してください。</div>
    <div id="eqBands">${eqBandsHtml(song)}</div>
    <div class="eq-foot">
      <button class="btn tiny" data-eqa="bypass">EQ をバイパス</button>
      <button class="btn tiny" data-eqa="reset">0 dB に戻す</button>
      <button class="btn tiny" data-eqa="close">閉じる</button>
    </div>`;
}

/* 初回だけ dialog を作り、イベントを結線する */
function ensureEqDialog() {
  let dlg = $('#eqDlg');
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.id = 'eqDlg';
  dlg.className = 'eq-dlg';
  document.body.appendChild(dlg);
  dlg.addEventListener('input', onEqInput);
  dlg.addEventListener('change', onEqCommitEvent);
  dlg.addEventListener('click', onEqDialogClick);
  dlg.addEventListener('close', onEqDialogClose);
    const canvasOf = () => $('#eqFft');
  dlg.addEventListener('pointerdown', (e) => {
    const cv = canvasOf();
    if (!cv || e.target !== cv || !EQ_UI.handles || !EQ_UI.handles.length) return;
    const r = cv.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best = null, bd = 14;   // 14px 以内のハンドルをつかむ
    for (const h of EQ_UI.handles) {
      const d = Math.hypot(h.x - px, h.y - py);
      if (d < bd) { bd = d; best = h; }
    }
    if (!best) return;
    EQ_UI.drag = { band: best.band, canvas: cv };
    cv.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  dlg.addEventListener('pointermove', (e) => {
    if (!EQ_UI.drag) return;
    const cv = EQ_UI.drag.canvas;
    const r = cv.getBoundingClientRect();
    const W = r.width, H = r.height;
    const px = clamp(e.clientX - r.left, 0, W);
    const py = clamp(e.clientY - r.top, 0, H);

    // x → 対数周波数（20Hz〜20kHz を一旦求め、そのバンドの許容範囲にクランプ）
    const fMin = 20, fMax = 20000;
    const freq = fMin * Math.pow(fMax / fMin, px / W);
    // y → ゲイン（中央が 0 dB、±14 dB 相当）
    const gain = (H / 2 - py) / (H / 2 / 14);

    const k = EQ_UI.drag.band;
    const sp = EQ_SPEC[k];
    const song = findSongById(EQ_UI.songId);
    if (!song) return;

    const next = normalizeEq(song.eq);
    next[k].freq = clamp(freq, sp.freq[0], sp.freq[1]);
    next[k].gainDb = clamp(gain, EQ_GAIN_RANGE[0], EQ_GAIN_RANGE[1]);
    song.eq = normalizeEq(next);

    // 既存のスライダー表示を同期
    const dlgEl = $('#eqBands');
    if (dlgEl) dlgEl.innerHTML = eqBandsHtml(song);
    if (!EQ_UI.bypass) applyLiveEq(song, song.eq, true);
  });

  const endDrag = () => {
    if (!EQ_UI.drag) return;
    const band = EQ_UI.drag.band;
    EQ_UI.drag = null;
    const song = findSongById(EQ_UI.songId);
    if (song) queueEqRemeasure(song);
    void band;
  };
  dlg.addEventListener('pointerup', endDrag);
  dlg.addEventListener('pointercancel', endDrag);
  return dlg;
}

/* 隠し機能の入口。編集モード以外では何もしない（手順 5 のホットキーからも呼ぶ） */
function openEqDialog(songId) {
  if (S.mode !== 'edit') return;
  const dlg0 = $('#eqDlg');
  if (dlg0 && dlg0.open) return;   // 既に開いている間は何もしない
  const song = findSongById(songId);
  if (!song) return;
  if (!song.buffer) { notify(`「${song.title}」の音源が未読込です`); return; }
  ensureAudio();
  const dlg = ensureEqDialog();
  EQ_UI.songId = songId;
  EQ_UI.bypass = false;
  dlg.innerHTML = eqDialogHtml(song);
  if (!dlg.open) dlg.showModal();
  startEqFft();
}
function startEqFft() {
 cancelAnimationFrame(EQ_UI.raf);   // 既存ループを止めて二重起動を防ぐ
 const an = AudioEngine.analyser, ctx = AudioEngine.ctx;
  const canvas = $('#eqFft');
  if (!an || !ctx || !canvas) return;

  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (!EQ_UI.fbuf || EQ_UI.fbuf.length !== an.frequencyBinCount) {
    EQ_UI.fbuf = new Float32Array(an.frequencyBinCount);
  }

  const fMin = 20, fMax = 20000;
  const xOf = (f) => (Math.log10(f / fMin) / Math.log10(fMax / fMin)) * W;
  const yOf = (db) => H - clamp((db + 100) / 100, 0, 1) * H;   // -100〜0 dB
  const binHz = ctx.sampleRate / an.fftSize;

  const frame = () => {
    const dlg = $('#eqDlg');
    if (!dlg || !dlg.open) return;
    EQ_UI.raf = requestAnimationFrame(frame);   // 先に予約する（描画で例外が出てもループを維持）
    try {
      an.getFloatFrequencyData(EQ_UI.fbuf);
      g.fillStyle = '#060a0e';
      g.fillRect(0, 0, W, H);
      // 例: 主線（100, 1k, 10k）と副線（200, 500, 2k, 5k）
      const major = [100, 1000, 10000];
      const minor = [200, 500, 2000, 5000];

      g.fillStyle = '#121b24';
      for (const f of minor) g.fillRect(Math.round(xOf(f)), 0, 1, H);

      g.fillStyle = '#1e2c3a';
      for (const f of major) g.fillRect(Math.round(xOf(f)), 0, 1, H);

      // ラベル（下端）
      g.fillStyle = '#6f8598';
      g.font = '10px sans-serif';
      g.textAlign = 'center';
      const labels = [[100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']];
      for (const [f, txt] of labels) g.fillText(txt, Math.round(xOf(f)), H - 4);
      g.textAlign = 'left'; // 後続のハンドル文字描画に影響しないよう戻す

      // 編集中の各バンド位置
      const song = findSongById(EQ_UI.songId);
      if (song) {
        const e = normalizeEq(song.eq);
        g.fillStyle = 'rgba(63, 214, 208, 0.7)';
        for (const k of ['low', 'mid', 'high']) {
          g.fillRect(Math.round(xOf(e[k].freq)), 0, 1, H);
        }
      }

      g.strokeStyle = '#a8d92b';
      g.lineWidth = 1.5;
      g.beginPath();
      let started = false;
      for (let i = 1; i < EQ_UI.fbuf.length; i++) {
        const f = i * binHz;
        if (f < fMin || f > fMax) continue;
        const x = xOf(f), y = yOf(EQ_UI.fbuf[i]);
        if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
      }
      g.stroke();
      // EQ 特性カーブ（FFT と同じ x 軸。y は -100〜0 dB の表示範囲に重ねる）
      const song2 = findSongById(EQ_UI.songId);
      if (song2 && !EQ_UI.bypass) {
        const N = 256;
        const freqs = new Float32Array(N);
        for (let i = 0; i < N; i++) freqs[i] = fMin * Math.pow(fMax / fMin, i / (N - 1));
        const resp = eqTotalResponseDb(song2.eq, freqs, ctx.sampleRate);

        g.strokeStyle = '#3fd6d0';
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i < N; i++) {
          // 特性は ±12 dB 程度なので、表示は中央（-50 dB）基準に拡大して見やすくする
          const y = H / 2 - resp[i] * (H / 2 / 14);
          const x = xOf(freqs[i]);
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
        EQ_UI.handles = drawEqHandles(g, song2.eq, xOf, H);
        // ドラッグ中のポインタ上に周波数・ゲインを表示
        if (EQ_UI.drag && song2) {
          const k = EQ_UI.drag.band;
          const h = EQ_UI.handles.find((x) => x.band === k);
          const b = normalizeEq(song2.eq)[k];
          if (h) {
            const label = `${Math.round(b.freq)} Hz / ${fmtDb(b.gainDb)} dB`;
            g.font = '11px sans-serif';
            const tw = g.measureText(label).width;
            const padX = 6, boxH = 18;
            // 画面端からはみ出さないようにクランプ
            const bx = clamp(h.x - (tw / 2 + padX), 2, W - (tw + padX * 2) - 2);
            const by = h.y - 28 < 2 ? h.y + 12 : h.y - 28;

            g.fillStyle = 'rgba(13, 20, 27, 0.9)';
            g.fillRect(bx, by, tw + padX * 2, boxH);
            g.strokeStyle = '#3fd6d0';
            g.lineWidth = 1;
            g.strokeRect(bx + 0.5, by + 0.5, tw + padX * 2 - 1, boxH - 1);

            g.fillStyle = '#e9f0f7';
            g.fillText(label, bx + padX, by + 13);
          }
        }
      } else {
        EQ_UI.handles = [];
    }
      } catch (err) {
      console.error('EQ描画エラー:', err);
    }  
  };
  frame();
}

function setEqStatus(text) {
  const el = $('#eqStatus');
  if (el) el.textContent = text;
}

function refreshEqMeter(song) {
  if (EQ_UI.songId !== song.id) return;
  const el = $('#eqMeter');
  if (el) el.textContent = `Peak ${fmtDb(song.peakDb)} / RMS ${fmtDb(song.rmsDb)} dB`;
}

function onEqDialogClose() {
  cancelAnimationFrame(EQ_UI.raf);
  const song = findSongById(EQ_UI.songId);
  if (song && EQ_UI.bypass) {
    EQ_UI.bypass = false;
    applyLiveEq(song, song.eq, true);
  }
  EQ_UI.songId = null;
}

/* 隠しホットキー用: 再生中（試聴中を含む）の曲の id。複数パッドが鳴っている場合は activePadIdx の優先順 */
function eqTargetSongId() {
  const i = activePadIdx();
  if (i < 0) return null;
  const song = getPlaylist(i)?.songs[S.rt[i].songIndex];
  return song ? song.id : null;
}
/* ------------------------- EQ 周波数特性（FFT 上のカーブ・ドラッグ用） ------------------------- */
/* 1 バンドの振幅特性（dB）を、与えた周波数配列について返す。表示専用の一時フィルタを使う */
function eqBandResponseDb(band, type, freqs, sampleRate) {
  const ctx = AudioEngine.ctx;
  const f = ctx ? ctx.createBiquadFilter() : new OfflineAudioContext(1, 1, 44100).createBiquadFilter();
  f.type = type;
  f.frequency.value = band.freq;
  f.gain.value = band.gainDb;
  if (band.q != null) f.Q.value = band.q;

  const arr = new Float32Array(freqs.length);
  const mag = new Float32Array(freqs.length);
  const phase = new Float32Array(freqs.length);
  f.getFrequencyResponse(freqs, mag, phase);
  for (let i = 0; i < mag.length; i++) arr[i] = 20 * Math.log10(Math.max(mag[i], 1e-6));
  return arr;
}

/* 3 バンド合計の特性（dB）。dB の足し算で合成する */
function eqTotalResponseDb(eq, freqs, sampleRate) {
  const e = normalizeEq(eq);
  const total = new Float32Array(freqs.length);
  const parts = [
    eqBandResponseDb(e.low, EQ_SPEC.low.type, freqs, sampleRate),
    eqBandResponseDb(e.mid, EQ_SPEC.mid.type, freqs, sampleRate),
    eqBandResponseDb(e.high, EQ_SPEC.high.type, freqs, sampleRate)
  ];
  for (const p of parts) for (let i = 0; i < total.length; i++) total[i] += p[i];
  return total;
}
/* 各バンドの中心点を描く。ゲインは 0 dB 線からの縦位置 */
function drawEqHandles(g, eq, xOf, H) {
  const e = normalizeEq(eq);
  const out = [];
  for (const k of ['low', 'mid', 'high']) {
    const b = e[k];
    const x = xOf(b.freq);
    const y = H / 2 - b.gainDb * (H / 2 / 14);
    g.beginPath();
    g.fillStyle = k === EQ_UI.drag?.band ? '#ffffff' : '#3fd6d0';
    g.arc(x, y, 6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d8e2ea';
    g.font = '11px sans-serif';
    g.fillText(EQ_LABEL[k], x + 8, y - 8);
    out.push({ band: k, x, y });
  }
  return out;
}