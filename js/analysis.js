/* =====================================================================
   analysis.js — 音源の Peak / RMS 測定（デコード済み AudioBuffer を走査）
   AudioEngine.decode の結果に対して使う。DOM・状態(S/R)には触れない。
   ===================================================================== */

/* AudioBuffer → { peakDb, rmsDb }
   peakDb: 全サンプル中の最大絶対値（0 dBFS 基準）
   rmsDb : 全サンプルの二乗平均平方根（0 dBFS 基準）
   無音時は -Infinity を返さず -120 に丸める（表示・比較用） */
function measurePeakRms(buffer) {
  if (!buffer) return { peakDb: null, rmsDb: null };
  const chs = buffer.numberOfChannels;
  let peak = 0;
  let sumSq = 0;
  let count = 0;

  for (let c = 0; c < chs; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sumSq += v * v;
      count++;
    }
  }

  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -120;
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -120;

  return {
    peakDb: Number.isFinite(peakDb) ? peakDb : -120,
    rmsDb: Number.isFinite(rmsDb) ? rmsDb : -120
  };
}