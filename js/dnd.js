/* =====================================================================
   dnd.js — リハーサルタブでのパッド/曲の並べ替え（HTML5 Drag and Drop）
   ===================================================================== */

const Dnd = { kind: null, from: -1, over: -1, after: false };

function dndReset() {
  Dnd.kind = null; Dnd.from = -1; Dnd.over = -1; Dnd.after = false;
  $$('#panel .dnd-dragging, #panel .dnd-before, #panel .dnd-after').forEach((el) =>
    el.classList.remove('dnd-dragging', 'dnd-before', 'dnd-after'));
}

function dndMove(arr, from, to) {
  const [x] = arr.splice(from, 1);
  arr.splice(to, 0, x);
}

/* 並べ替え後の「旧インデックス → 新インデックス」対応表 */
function dndIndexMap(n, from, to) {
  const order = [...Array(n).keys()];
  dndMove(order, from, to);
  const map = [];
  order.forEach((oldIdx, newIdx) => { map[oldIdx] = newIdx; });
  return map;
}

function reorderPads(from, to) {
  const map = dndIndexMap(S.pads.length, from, to);
  dndMove(S.pads, from, to);
  dndMove(S.rt, from, to);          // S.pads と S.rt は必ず同じ順序で動かす
  S.selected = map[S.selected] ?? 0;
  if (S.lastActive != null) S.lastActive = map[S.lastActive] ?? null;
  syncLeds();
}

function reorderSongs(from, to) {
  const pl = getPlaylist(R.playlistPad);
  if (!pl) return;
  const curSong = pl.songs[R.cur];  // リハ用の「現在曲」を追従させる
  dndMove(pl.songs, from, to);
  const k = pl.songs.indexOf(curSong);
  R.cur = k >= 0 ? k : 0;
}

function dndAllowed(kind) {
  if (S.mode !== 'rehearsal') return false;
  if (R.src) return false;  // 再生中は不可
  return (kind === 'pad' && R.level === 'playlists') ||
         (kind === 'song' && R.level === 'songs');
}

function bindPanelDnd() {
  const panel = $('#panel');

  panel.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('[data-dnd]');
    if (!row) return;
    const kind = row.dataset.dnd;
    if (!dndAllowed(kind)) {
      e.preventDefault();
      if (R.src) notify('再生中は並べ替えできません（停止してから操作してください）');
      return;
    }
    clearPendingTap();
    Dnd.kind = kind;
    Dnd.from = Number(row.dataset.i);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `${kind}:${Dnd.from}`);  // Firefox は setData 必須
    requestAnimationFrame(() => row.classList.add('dnd-dragging'));
  });

  panel.addEventListener('dragover', (e) => {
    if (!Dnd.kind) return;
    const row = e.target.closest?.(`[data-dnd="${Dnd.kind}"]`);
    if (!row) return;
    e.preventDefault();                        // ← これが無いと drop が発火しない
    e.dataTransfer.dropEffect = 'move';

    const rect = row.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    const over = Number(row.dataset.i);
    if (over === Dnd.over && after === Dnd.after) return;   // 無駄な DOM 更新を避ける

    $$('#panel .dnd-before, #panel .dnd-after').forEach((el) =>
      el.classList.remove('dnd-before', 'dnd-after'));
    row.classList.add(after ? 'dnd-after' : 'dnd-before');
    Dnd.over = over;
    Dnd.after = after;
  });

  panel.addEventListener('dragleave', (e) => {
    if (!panel.contains(e.relatedTarget)) {
      $$('#panel .dnd-before, #panel .dnd-after').forEach((el) =>
        el.classList.remove('dnd-before', 'dnd-after'));
      Dnd.over = -1;
    }
  });

  panel.addEventListener('drop', (e) => {
    if (!Dnd.kind || Dnd.over < 0) { dndReset(); return; }
    e.preventDefault();
    const { kind, from } = Dnd;
    let to = Dnd.over + (Dnd.after ? 1 : 0);
    if (from < to) to--;                       // 取り除いた分だけ詰まる
    dndReset();
    if (to === from) return;

    if (kind === 'pad') reorderPads(from, to);
    else reorderSongs(from, to);
    render();                                  // パッドグリッドとパネルを再描画
  });

  // drop で行が作り直されると dragend が届かないことがあるので window でも後始末
  window.addEventListener('dragend', dndReset);
}