/* =====================================================================
   midi.js — Web MIDI（入力→パッド操作 / LED 出力）
   ===================================================================== */

function sendLed(idx, state) {
  const out = S.midi.output;
  if (!out) return;
  const note = S.baseNote + idx;
  const ch = (S.channel - 1) & 0x0f;
  let vel = 0;
  if (state === 'play') vel = 127;
  else if (state === 'wait') vel = S.midi.blinkOn ? 96 : 0;
  else if (state === 'ended') vel = 18;
  try { out.send([0x90 | ch, note, vel]); } catch (e) { /* noop */ }
}

function padLedState(i) {
  if (S.mode === 'show') {
    const rt = rtOf(i);
    if (rt.status === 'playing') return 'play';
    if (rt.status === 'waiting') return 'wait';
    if (rt.status === 'standby') return 'wait';
    if (rt.status === 'ended') return 'ended';
  } else if (S.mode === 'rehearsal') {
    if (R.src && R.padIdx === i) return 'play';
  }
  return 'off';
}

function syncLeds() {
  if (!S.midi.output) return;
  for (let i = 0; i < S.pads.length; i++) sendLed(i, padLedState(i));
}

function onMidiMessage(e) {
  const d = e.data;
  if (!d || d.length < 3) return;
  const status = d[0];
  const type = status & 0xf0;
  const ch = (status & 0x0f) + 1;
  if (ch !== S.channel) return;

  if (type === 0x90 && d[2] > 0) {
    const idx = d[1] - S.baseNote;
    if (idx < 0 || idx >= S.pads.length) return;
    if (!AudioEngine.ctx || AudioEngine.ctx.state !== 'running') {
      ensureAudio();
      toast('音声が未有効です：画面を一度クリック/タップしてください（このトリガーは無視）');
      return;
    }
    tapPad(idx);
  }
}

function refreshMidiList() {
  const sel = $('#midiSel');
  if (!S.midi.access) {
    sel.innerHTML = '<option value="">MIDI 未接続</option>';
    return;
  }
  const inputs = [...S.midi.access.inputs.values()];
  if (S.midi.input && !inputs.some((i) => i.id === S.midi.inputId)) {
    S.midi.input = null; S.midi.output = null; S.midi.inputId = '';
  }
  if (!inputs.length) {
    sel.innerHTML = '<option value="">入力デバイスなし</option>';
    return;
  }
  sel.innerHTML = inputs.map((i) =>
    `<option value="${esc(i.id)}" ${i.id === S.midi.inputId ? 'selected' : ''}>${esc(i.name || i.id)}</option>`
  ).join('');
  if (!S.midi.input) selectMidiInput(inputs[0].id);
}

function selectMidiInput(id) {
  const access = S.midi.access;
  if (!access) return;

  const input = id ? access.inputs.get(id) : [...access.inputs.values()][0];
  if (!input) return;
  if (S.midi.input) S.midi.input.onmidimessage = null;

  S.midi.inputId = input.id;
  S.midi.input = input;
  input.onmidimessage = onMidiMessage;

  const outs = [...access.outputs.values()];
  S.midi.output = outs.find((o) => o.name === input.name) || outs[0] || null;

  toast(`MIDI IN: ${input.name || input.id}${S.midi.output ? ' / LED 出力あり' : ''}`);
  syncLeds();
}

async function connectMidi() {
  if (!navigator.requestMIDIAccess) {
    toast('このブラウザは Web MIDI API 非対応です');
    return;
  }
  try {
    const access = await navigator.requestMIDIAccess({ sysex: false });
    S.midi.access = access;
    access.onstatechange = () => refreshMidiList();
    refreshMidiList();
    if (![...access.inputs.values()].length) toast('MIDI 入力デバイスが見つかりません');
  } catch (e) {
    toast('MIDI 接続に失敗：' + (e.message || e));
  }
}
