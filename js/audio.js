/* =====================================================================
   audio.js — Web Audio エンジン（AudioContext / HPF / リミッター / デコード）
   UI・アプリ状態（S / R / Settings / IDB / toast）には依存しない。
   外部とのやりとりはコールバックと引数だけで行う:
     AudioEngine.onNotice = (code, detail) => {}   // 利用者に伝えるべき出来事
     AudioEngine.setHpf({frequency, Q})
     AudioEngine.setLimiter({threshold,knee,ratio,attack,release})
   ===================================================================== */

const AudioEngine = {
  ctx: null, master: null, hpf: null, limiter: null, analyser: null, buf: null,

  limiterParams: null,   // setLimiter() の値。ctx 生成前でも保持し、生成時/変更時に反映する
  hpfParams: null,       // setHpf() の値。同上
  onNotice: null,        // code: 'unsupported' | 'samplerate-fallback'

  _notice(code, detail) {
    if (this.onNotice) this.onNotice(code, detail);
  },

  init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { this._notice('unsupported'); return; }

    let ctx;
    try {
      ctx = new Ctx({ sampleRate: 32000 });
    } catch (e) {
      console.warn('32kHz で初期化できませんでした。デフォルトを使用します', e);
      ctx = new Ctx();
      this._notice('samplerate-fallback', e);
    }
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 1;

    // HPF（DC・サブベース除去）: リミッター前段
    this.hpf = ctx.createBiquadFilter();
    this.hpf.type = 'highpass';
    this._applyHpf();

    this.limiter = ctx.createDynamicsCompressor();
    this._applyLimiter();

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.5;
    this.buf = new Float32Array(this.analyser.fftSize);

    this.master.connect(this.hpf);
    this.hpf.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  },

  resume() {
    if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
  },

  /* ハイパスフィルター（最終段 DC/サブベース除去）。ctx 生成前に呼んでもよい */
  setHpf(p) {
    this.hpfParams = { ...p };
    this._applyHpf();
  },

  _applyHpf() {
    const H = this.hpf, p = this.hpfParams;
    if (!H || !p) return;
    if (p.frequency != null) H.frequency.value = p.frequency;
    if (p.Q != null) H.Q.value = p.Q;
  },

  /* リミッター（最終段 DynamicsCompressor）。ctx 生成前に呼んでもよい */
  setLimiter(p) {
    this.limiterParams = { ...p };
    this._applyLimiter();
  },

  _applyLimiter() {
    const L = this.limiter, p = this.limiterParams;
    if (!L || !p) return;
    if (p.threshold != null) L.threshold.value = p.threshold;
    if (p.knee      != null) L.knee.value      = p.knee;
    if (p.ratio     != null) L.ratio.value     = p.ratio;
    if (p.attack    != null) L.attack.value    = p.attack;
    if (p.release   != null) L.release.value   = p.release;
  },

  /* リミッターのゲインリダクション(dB, 0以下)。古い実装では AudioParam の場合があるため両対応 */
  getReduction() {
    const L = this.limiter;
    if (!L) return 0;
    const r = typeof L.reduction === 'number' ? L.reduction : (L.reduction && L.reduction.value);
    return Number.isFinite(r) ? Math.min(0, r) : 0;
  },

  /* ArrayBuffer → AudioBuffer（ArrayBuffer は detach されるので必要なら slice して渡す） */
  decode(arrayBuffer) {
    if (!this.ctx) throw new Error('AudioContext がありません');
    return this.ctx.decodeAudioData(arrayBuffer);
  }
};

function ensureAudio() {
  AudioEngine.init();
  AudioEngine.resume();
}

/* ------------------------- EQ（曲ごとの補正・3バンド） ------------------------- */
/* 仕様: Low-mid（ベル）/ Hi-mid（ベル）/ Hi-shelf。HPF は別途 master 側に既存のため、ここでは扱わない */
const EQ_SPEC = {
  low:  { type: 'peaking',   freq: [121, 3000],    fDef: 300,  q: [0.3, 4], qDef: 1 },
  mid:  { type: 'peaking',   freq: [2500, 8500],  fDef: 3000, q: [0.3, 4], qDef: 1 },
  high: { type: 'highshelf', freq: [8000, 11000], fDef: 9500 }
};
const EQ_GAIN_RANGE = [-12, 12];

const _clampNum = (v, a, b, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, a, b) : d;
};

/* 任意の入力（旧 JSON・欠損・範囲外）を必ず正しい EQ 形状に整える（純粋関数） */
function normalizeEq(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const band = (k) => {
    const src = (r[k] && typeof r[k] === 'object') ? r[k] : {};
    const sp = EQ_SPEC[k];
    const out = {
      freq: _clampNum(src.freq, sp.freq[0], sp.freq[1], sp.fDef),
      gainDb: _clampNum(src.gainDb, EQ_GAIN_RANGE[0], EQ_GAIN_RANGE[1], 0)
    };
    if (sp.q) out.q = _clampNum(src.q, sp.q[0], sp.q[1], sp.qDef);
    return out;
  };
  return { low: band('low'), mid: band('mid'), high: band('high') };
}

/* 全バンド 0 dB なら「未適用」扱い（表示判定に使う） */
function isEqFlat(eq) {
  const e = normalizeEq(eq);
  return ['low', 'mid', 'high'].every((k) => e[k].gainDb === 0);
}

/* 生成直後の EQ（全バンド 0 dB） */
const eqDefault = () => normalizeEq(null);

/* EQ チェーンを作る（low → mid → high）。ノードは再生ごとに作り、停止時に破棄する */
function createEqChain(ctx) {
  const low = ctx.createBiquadFilter();  low.type = EQ_SPEC.low.type;
  const mid = ctx.createBiquadFilter();  mid.type = EQ_SPEC.mid.type;
  const high = ctx.createBiquadFilter(); high.type = EQ_SPEC.high.type;
  low.connect(mid);
  mid.connect(high);
  return { input: low, output: high, nodes: { low, mid, high } };
}

/* パラメータ反映。smooth=true なら再生中でもクリックノイズが出にくいよう徐々に変える */
function setEqChain(chain, eq, { smooth = false } = {}) {
  if (!chain) return;
  const e = normalizeEq(eq);
  const ctx = AudioEngine.ctx;
  const t = ctx ? ctx.currentTime : 0;
  const set = (param, v) => {
    if (smooth && ctx) param.setTargetAtTime(v, t, 0.02);
    else param.value = v;
  };
  for (const k of ['low', 'mid', 'high']) {
    const n = chain.nodes[k];
    const b = e[k];
    set(n.frequency, b.freq);
    set(n.gain, b.gainDb);
    if (b.q != null) set(n.Q, b.q);
  }
}

/* 曲のゲインノード → EQ → master へ接続する。返り値は後で disposeEqChain に渡す */
function routeThroughEq(srcGain, eq) {
  const ctx = AudioEngine.ctx;
  if (!ctx || !AudioEngine.master) return null;
  const chain = createEqChain(ctx);
  setEqChain(chain, eq);
  srcGain.connect(chain.input);
  chain.output.connect(AudioEngine.master);
  return chain;
}

function disposeEqChain(chain) {
  if (!chain) return;
  for (const n of Object.values(chain.nodes)) {
    try { n.disconnect(); } catch (e) { /* noop */ }
  }
}