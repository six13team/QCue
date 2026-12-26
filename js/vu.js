/* =====================================================================
   vu.js — VU メーター（解析・平滑化・canvas 描画）
   ===================================================================== */

/* 修正: VUメーターのサイズ・描画を安定化 */
const VU = {
  canvas: null, ctx: null,
  w: 0, h: 0, dpr: 1,
  smoothDb: -60,       // 表示用に平滑化した dB
  peakHold: -60,
  peakTimer: 0,
  resize() {
    const c = this.canvas;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (this.w === w && this.h === h && this.dpr === dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    this.ctx = c.getContext('2d');
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  },
  update(levelDb) {
    // 上昇は速く、下降はゆっくり（伸び縮みの原因は dB→幅変換の毎フレーム再計算だけではなかったが、
    // 平滑化とスケール固定で見た目の暴れを抑える）
    const lv = clamp(levelDb, -60, 12);
    if (lv > this.smoothDb) this.smoothDb = lv;
    else this.smoothDb = this.smoothDb + (lv - this.smoothDb) * 0.18;
    if (this.smoothDb < -60) this.smoothDb = -60;

    if (lv >= this.peakHold) {
      this.peakHold = lv;
      this.peakTimer = performance.now();
    } else if (performance.now() - this.peakTimer > 1200) {
      this.peakHold = Math.max(lv, this.peakHold - 0.8);
    }
  },
  draw() {
    const g = this.ctx;
    if (!g) return;
    const W = this.w, H = this.h;
    const minDb = -60, maxDb = 12;
    const xOf = (db) => clamp((db - minDb) / (maxDb - minDb), 0, 1) * W;

    g.fillStyle = '#060a0e';
    g.fillRect(0, 0, W, H);

    g.fillStyle = '#16212c';
    for (let db = minDb; db <= maxDb; db += 6) {
      const x = Math.min(Math.round(xOf(db)), W - 1);
      g.fillRect(x, 0, 1, H);
    }

    const lv = clamp(this.smoothDb, minDb, maxDb);
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0.0, '#1fbf6a');
    grad.addColorStop(0.72, '#a8d92b');
    grad.addColorStop(0.83, '#ffb300');
    grad.addColorStop(1.0, '#ff3b30');
    g.fillStyle = grad;
    g.fillRect(0, 3, xOf(lv), H - 6);

    // peak
    const px = xOf(clamp(this.peakHold, minDb, maxDb));
    g.fillStyle = '#ffcc00';
    g.fillRect(clamp(px - 1, 0, W - 2), 0, 2, H);

    // 0dB 基準線
    g.fillStyle = 'rgb(255, 255, 255)';
    g.fillRect(Math.min(Math.round(xOf(0)), W - 1), 0, 1, H);

    // ゲイン目盛り
    const gd = clamp(S.vu.gainDb ?? 0, minDb, maxDb);
    g.fillStyle = '#ff3b30';
    g.fillRect(clamp(xOf(gd) - 1, 0, W - 2), 0, 2, H);

    g.strokeStyle = '#1e2b38';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
  }
};

function syncVuGain() {
  if (S.mode === 'rehearsal' && R.src) { S.vu.gainDb = R.gainDb; return; }
  const i = activePadIdx();
  if (i < 0) return;
  const song = getPlaylist(i)?.songs[S.rt[i].songIndex];
  if (song) S.vu.gainDb = song.gainDb;
}

function updateVU() {
  if (!AudioEngine.analyser || !AudioEngine.buf) return;
  AudioEngine.analyser.getFloatTimeDomainData(AudioEngine.buf);

  let peak = 0;
  for (let i = 0; i < AudioEngine.buf.length; i++) {
    const v = Math.abs(AudioEngine.buf[i]);
    if (v > peak) peak = v;
  }
  let db = peak > 0 ? 20 * Math.log10(peak) : -100;
  if (!isFinite(db)) db = -100;

  S.vu.level = db;
  VU.update(db);
}

function drawVU() {
  VU.resize();
  VU.draw();
}


/* ------------------------- ゲインリダクション表示（VU の下の細いバー） ------------------------- */
const GR = {
  canvas: null, ctx: null,
  w: 0, h: 0, dpr: 1,
  smoothDb: 0,          // 削れた量(dB, 0以上)
  lastDrawn: -1,
  maxDb: 12,            // 表示レンジ 0〜12 dB
  resize() {
    const c = this.canvas;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (this.w === w && this.h === h && this.dpr === dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    this.ctx = c.getContext('2d');
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.lastDrawn = -1;   // 再描画を強制
  },
  update(reductionDb) {
    const gr = clamp(-reductionDb, 0, this.maxDb);
    if (gr > this.smoothDb) this.smoothDb = gr;                  // 増加は即追従
    else this.smoothDb += (gr - this.smoothDb) * 0.12;           // 戻りはゆっくり
    if (this.smoothDb < 0.02) this.smoothDb = 0;
  },
  draw() {
    const g = this.ctx;
    if (!g) return;
    const v = Math.round(this.smoothDb * 20) / 20;   // 0.05dB 単位で変化が無ければ描画しない
    if (v === this.lastDrawn) return;
    this.lastDrawn = v;

    const W = this.w, H = this.h;
    g.fillStyle = '#060a0e';
    g.fillRect(0, 0, W, H);

    const bw = (v / this.maxDb) * W;
    if (bw > 0) {
      g.fillStyle = v > 6 ? '#ff3b30' : '#ffb300';
      g.fillRect(W - bw, 0, bw, H);          // 右端から左へ伸ばす
    }
  }
};

function updateGR() {
  GR.update(AudioEngine.getReduction());
}

function drawGR() {
  GR.resize();
  GR.draw();
}