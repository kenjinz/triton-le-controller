// Listen tab: hear and record the Korg on the PC. The Korg's audio comes in through the QUAD-CAPTURE's inputs (two
// cables from OUTPUT L/MONO and R); the app plays a fixed test phrase over MIDI and records it, or records while the
// owner plays. Recordings show a waveform and levels, play back here, and are saved to recordings/ for analysis.
// Shape: mountListenPanel(root, { combis, getData, setData, midi, selection, audioInput }) -> { refresh() }.

import { playingLabel } from '../now-playing.js';
import {
  PHRASES, PRE_ROLL_MS, phraseEvents, phraseDuration, encodeWav, levels, levelVerdict, recordingFileName,
  waveformColumns,
} from '../audio/sound.js';
import { saveToServer } from '../audio/recorder.js';

const FREE_MS = 10_000;
const WIRING = 'Connect the Korg\'s OUTPUT L/MONO and R to the QUAD-CAPTURE inputs 1 and 2 (line level, gain knobs low). '
  + 'Headphones on the QUAD-CAPTURE hear it directly; "Play through the PC" adds a small delay.';
const NO_AUDIO = 'This browser can\'t record audio here. Use Chrome or Edge and open the app at http://localhost:8765.';
const fmtDb = db => (Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : 'silence');

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

export function mountListenPanel(root, { combis, getData, setData, midi = null, selection, audioInput, fetchFn }) {
  const supported = audioInput.supported;
  const state = { busy: null, recordings: [], status: '', error: false };

  // ---------------------------------------------------------------- static structure
  const lcdName = el('span', { className: 'listen-now' });
  const lcd = el('section', { className: 'lcd program-lcd', 'aria-live': 'polite', 'aria-label': 'Recording from' }, lcdName);

  const inputSelect = el('select', { className: 'listen-input', 'aria-label': 'Audio input' });
  const connectBtn = el('button', { type: 'button', className: 'quiet listen-connect' }, 'Turn on audio input');
  const meterL = el('span', { className: 'meter-fill' });
  const meterR = el('span', { className: 'meter-fill' });
  const meters = el('div', { className: 'meters', 'aria-hidden': 'true' },
    el('span', { className: 'meter' }, el('span', { className: 'meter-label' }, 'L'), el('span', { className: 'meter-bar' }, meterL)),
    el('span', { className: 'meter' }, el('span', { className: 'meter-label' }, 'R'), el('span', { className: 'meter-bar' }, meterR)));
  const monitorBox = el('input', { type: 'checkbox', className: 'listen-monitor' });
  const monitor = el('label', { className: 'listen-check' }, monitorBox, 'Play through the PC');
  const setup = el('div', { className: 'toolbar listen-setup' },
    el('label', { className: 'listen-field' }, 'Audio input', inputSelect), connectBtn, meters, monitor);
  const wiring = el('p', { className: 'message' }, WIRING);

  const phraseSelect = el('select', { className: 'listen-phrase', 'aria-label': 'Test phrase' },
    ...Object.entries(PHRASES).map(([key, p]) => new Option(p.label, key)));
  const playRecord = el('button', { type: 'button', className: 'listen-play', title: 'The app plays the phrase on the Korg and records it' }, 'Play & record');
  const freeRecord = el('button', { type: 'button', className: 'quiet listen-free', title: 'Record 10 seconds while you play the keys' }, 'Record 10 s (I play)');
  const stopBtn = el('button', { type: 'button', className: 'quiet listen-stop' }, 'Stop');
  const actions = el('div', { className: 'toolbar listen-actions' },
    el('label', { className: 'listen-field' }, 'Test phrase', phraseSelect), playRecord, freeRecord, stopBtn);
  const status = el('p', { className: 'message listen-status', role: 'status' });
  const listEl = el('div', { className: 'recordings', role: 'list' });

  root.replaceChildren(lcd, setup, wiring, actions, status, listEl);

  // ---------------------------------------------------------------- rendering
  const label = () => playingLabel(selection, getData(), combis);

  function setStatus(text, error = false) {
    state.status = text;
    state.error = error;
    render();
  }

  function render() {
    const now = label();
    lcdName.textContent = now ? `Recording from ${now}` : 'Pick a Combination or Program, then record it here';
    lcd.classList.toggle('empty', !now);
    const on = audioInput.on;
    connectBtn.hidden = on || !supported;
    connectBtn.disabled = audioInput.opening;
    meters.hidden = !on;
    monitor.hidden = !on;
    monitorBox.checked = audioInput.monitoring;
    renderInputs();
    inputSelect.disabled = !supported || audioInput.opening || Boolean(state.busy);
    phraseSelect.value = getData().listen.phrase;
    playRecord.disabled = !on || Boolean(state.busy) || !midi;
    freeRecord.disabled = !on || Boolean(state.busy);
    stopBtn.hidden = !state.busy;
    const text = !supported ? NO_AUDIO : audioInput.error || state.status;
    status.textContent = text;
    status.classList.toggle('error', !supported || Boolean(audioInput.error) || state.error);
  }

  function renderInputs() {
    const { inputs } = audioInput;
    const key = inputs.map(d => d.deviceId + d.label).join('|');
    if (inputSelect.dataset.key !== key) {
      inputSelect.replaceChildren(...inputs.map((d, i) => new Option(d.label || `Audio input ${i + 1}`, d.deviceId)));
      if (!inputs.length) inputSelect.add(new Option('No audio inputs', ''));
      inputSelect.dataset.key = key;
    }
    inputSelect.value = audioInput.selectedId ?? '';
  }

  function showPeaks([l, r]) {
    const pct = x => `${Math.min(100, Math.max(0, (20 * Math.log10(Math.max(x, 1e-5)) + 60) / 60 * 100))}%`;
    meterL.style.width = pct(l);
    meterR.style.width = pct(r);
    meterL.classList.toggle('hot', l > 0.97);
    meterR.classList.toggle('hot', r > 0.97);
  }

  // ---------------------------------------------------------------- audio input
  async function connect() {
    if (!supported) return;
    setStatus('Turning on the audio input…');
    if (await audioInput.open()) {
      const c = audioInput.capture;
      setStatus(`Listening on ${c.label || 'the audio input'} (${c.sampleRate} Hz).`);
    } else setStatus('');
  }

  // ---------------------------------------------------------------- recording
  async function record(kind) {
    const capture = audioInput.capture;
    if (!capture || state.busy) return;
    const phraseKey = kind === 'phrase' ? getData().listen.phrase : 'free';
    const ms = kind === 'phrase' ? phraseDuration(phraseKey) : FREE_MS;
    const now = label();
    state.busy = kind;
    setStatus(kind === 'phrase' ? `Playing "${PHRASES[phraseKey].label}" and recording…` : 'Recording 10 s – play now…');
    const recording = capture.record(ms);
    if (kind === 'phrase') {
      const sent = await midi.sendTimed(phraseEvents(midi.channel, phraseKey), PRE_ROLL_MS);
      if (!sent) {
        capture.cancel();
        state.busy = null;
        setStatus('The test phrase could not be sent: check the MIDI port at the top.', true);
        return;
      }
    }
    const result = await recording;
    state.busy = null;
    if (!result) { setStatus('Stopped.'); return; }
    await addRecording(result, { label: now, phraseKey, kind });
  }

  async function addRecording({ channels, sampleRate }, { label: soundLabel, phraseKey, kind }) {
    const when = new Date();
    const lv = levels(channels);
    const verdict = levelVerdict(lv);
    const bytes = encodeWav(channels, sampleRate);
    const fileName = recordingFileName(soundLabel ?? 'unknown', phraseKey, when);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    const meta = {
      sound: soundLabel, phrase: phraseKey, phraseLabel: PHRASES[phraseKey]?.label ?? 'Owner played (10 s)',
      kind, recordedAt: when.toISOString(), sampleRate, seconds: channels[0].length / sampleRate,
      preRollMs: kind === 'phrase' ? PRE_ROLL_MS : 0, midiChannel: midi?.channel ?? null,
      peakDb: lv.peakDb, rmsDb: lv.rmsDb, level: verdict.kind, input: audioInput.capture?.label ?? '',
    };
    const entry = { fileName, url, channels, meta, verdict, saved: null };
    state.recordings.unshift(entry);
    setStatus(verdict.text, verdict.kind !== 'ok');
    renderList();
    entry.saved = await saveToServer(fileName, bytes, meta, fetchFn);
    renderList();
  }

  function drawWave(canvas, channels) {
    const g = canvas.getContext?.('2d');
    if (!g) return;
    const { width, height } = canvas;
    g.clearRect(0, 0, width, height);
    const mid = height / 2;
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--wave-ink').trim() || '#12302c';
    const mono = channels[0].map((s, i) => (s + channels[1][i]) / 2);
    waveformColumns(mono, width).forEach(([lo, hi], x) => {
      g.fillRect(x, mid - hi * mid, 1, Math.max(1, (hi - lo) * mid));
    });
  }

  function renderList() {
    listEl.replaceChildren(...state.recordings.map(r => {
      const canvas = el('canvas', { className: 'wave', width: 600, height: 80 });
      canvas.channels = r.channels;   // kept for a redraw when the theme changes
      drawWave(canvas, r.channels);
      const where = r.saved
        ? el('span', { className: 'saved', title: 'Saved in the project folder' }, `Saved: ${r.saved}`)
        : el('a', { href: r.url, download: r.fileName, className: 'quiet download' }, 'Download WAV');
      return el('article', { className: `recording level-${r.verdict.kind}`, role: 'listitem' },
        el('header', {}, el('strong', {}, r.meta.sound ?? 'Unknown sound'), ` · ${r.meta.phraseLabel} · `,
          new Date(r.meta.recordedAt).toLocaleTimeString()),
        canvas,
        el('p', { className: 'rec-levels' }, `Peak ${fmtDb(r.meta.peakDb)} · RMS ${fmtDb(r.meta.rmsDb)} · ${r.meta.seconds.toFixed(1)} s · ${r.verdict.text}`),
        el('div', { className: 'rec-actions' }, el('audio', { controls: true, src: r.url, preload: 'metadata' }), where));
    }));
  }

  // ---------------------------------------------------------------- events
  connectBtn.addEventListener('click', () => connect());
  inputSelect.addEventListener('change', () => audioInput.choose(inputSelect.value));
  monitorBox.addEventListener('change', () => audioInput.setMonitor(monitorBox.checked));
  phraseSelect.addEventListener('change', () => {
    setData({ ...getData(), listen: { ...getData().listen, phrase: phraseSelect.value } });
  });
  playRecord.addEventListener('click', () => record('phrase'));
  freeRecord.addEventListener('click', () => record('free'));
  stopBtn.addEventListener('click', async () => {
    audioInput.capture?.cancel();
    if (state.busy === 'phrase' && midi) {
      // Notes already handed to the browser with a time stamp would still play: drop them, end what sounds, and
      // once more after the phrase's length in case this browser can't drop them.
      midi.cancelTimed();
      midi.panic();
      setTimeout(() => midi.panic(), phraseDuration(getData().listen.phrase));
    }
  });
  audioInput.onPeaks(showPeaks);
  audioInput.subscribe(render);
  selection.subscribe(render);
  audioInput.refreshInputs();
  render();
  // The waveform colour comes from the theme: redraw the canvases (not the cards, so playback is not interrupted).
  new MutationObserver(() => { for (const c of listEl.querySelectorAll('canvas.wave')) drawWave(c, c.channels); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return { refresh: () => { render(); if (!audioInput.on) audioInput.refreshInputs(); } };
}
