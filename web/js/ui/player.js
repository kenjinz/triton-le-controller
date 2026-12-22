// The player: a dock at the bottom of the page to play the current Combination or Program from the PC (mouse on the
// on-screen piano, or the PC keyboard) and hear it through the PC. Notes go to the Korg over MIDI; the Korg's sound
// comes back on the QUAD-CAPTURE's inputs and the shared audio input plays it to the PC's speakers (monitor).
// Shape: createPlayer(host, { combis, getData, midi, selection, audioInput }) -> { open(), close(), toggle(), isOpen, root }.

import { mountPiano } from './piano.js';
import { playingLabel } from '../now-playing.js';
import {
  noteForCode, clampOctave, stepVelocity, noteName, keyLabels, OCTAVE_KEYS, VELOCITY_KEYS, VELOCITY_STEPS,
} from '../play.js';

const LOW = 36, HIGH = 96;   // the Korg's 61 keys, C2–C7
const HINT = 'Click or drag on the keys, or use the PC keyboard: A S D F G H J K L ; (black keys W E T Y U O P) · '
  + 'Z / X octave · C / V softer / harder · Esc closes';
const CABLES = 'No sound coming in? Connect the Korg\'s OUTPUT L/MONO and R to the QUAD-CAPTURE inputs 1 and 2.';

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

export function createPlayer(host, { combis, getData, midi = null, selection, audioInput }) {
  const state = { open: false, octave: 0, velocity: 100, sustain: false, turnedMonitorOn: false };
  const held = new Map();       // note -> how many sources (pointer, PC keys) hold it
  const keyNotes = new Map();   // KeyboardEvent.code -> the note it started (octave may change while held)
  let pointerNote = null;

  // ---------------------------------------------------------------- structure
  const title = el('strong', { className: 'player-sound' });
  const sound = el('span', { className: 'player-audio' });
  const hearBtn = el('button', { type: 'button', className: 'quiet player-hear' }, 'Hear it on the PC');
  const meterFill = el('span', { className: 'meter-fill' });
  const meter = el('span', { className: 'meter-bar player-meter', 'aria-hidden': 'true' }, meterFill);
  const octDown = el('button', { type: 'button', className: 'quiet player-oct-down', title: 'Octave down (Z)', 'aria-label': 'Octave down' }, '−');
  const octLabel = el('span', { className: 'player-oct' });
  const octUp = el('button', { type: 'button', className: 'quiet player-oct-up', title: 'Octave up (X)', 'aria-label': 'Octave up' }, '+');
  const velSelect = el('select', { className: 'player-vel', 'aria-label': 'Velocity', title: 'How hard the notes are played (C / V)' },
    ...VELOCITY_STEPS.map(v => new Option(String(v), String(v))));
  const sustainBtn = el('button', { type: 'button', className: 'quiet player-sustain', 'aria-pressed': 'false', title: 'Damper pedal' }, 'Sustain');
  const closeBtn = el('button', { type: 'button', className: 'quiet player-close', 'aria-label': 'Close the player', title: 'Close (Esc)' }, '×');
  const head = el('div', { className: 'player-head' },
    el('span', { className: 'player-title' }, 'Play ', title),
    el('span', { className: 'player-sound-row' }, sound, meter, hearBtn),
    el('span', { className: 'player-controls' },
      el('span', { className: 'player-group' }, 'Octave ', octDown, octLabel, octUp),
      el('label', { className: 'player-group' }, 'Velocity ', velSelect),
      sustainBtn, closeBtn));
  const pianoHost = el('div', { className: 'player-piano' });
  const hint = el('p', { className: 'player-hint' }, HINT);
  const root = el('section', { className: 'player', hidden: true, 'aria-label': 'Play the sound from the PC' }, head, pianoHost, hint);
  host.append(root);
  const piano = mountPiano(pianoHost, { low: LOW, high: HIGH });
  const keysEl = piano.element.querySelector('.piano-keys');
  const keyEl = note => keysEl.querySelector(`.pkey[data-note="${note}"]`);

  // ---------------------------------------------------------------- notes
  function press(note) {
    const n = held.get(note) ?? 0;
    held.set(note, n + 1);
    if (n === 0) {
      midi?.noteOn(note, state.velocity);
      keyEl(note)?.classList.add('down');
    }
  }

  function release(note) {
    const n = held.get(note) ?? 0;
    if (n <= 1) {
      held.delete(note);
      if (n === 1) {
        midi?.noteOff(note);
        keyEl(note)?.classList.remove('down');
      }
    } else held.set(note, n - 1);
  }

  function releaseAll() {
    for (const note of [...held.keys()]) { held.set(note, 1); release(note); }
    keyNotes.clear();
    pointerNote = null;
  }

  // ---------------------------------------------------------------- rendering
  function renderLabels() {
    const labels = keyLabels(state.octave);
    for (const k of keysEl.querySelectorAll('.pkey')) {
      k.querySelector('.key-letter')?.remove();
      const letter = labels.get(Number(k.dataset.note));
      if (letter) k.append(el('span', { className: 'key-letter' }, letter));
    }
  }

  function render() {
    if (!state.open) return;
    const label = playingLabel(selection, getData(), combis);
    title.textContent = label ?? '– pick a Combination or Program (right-click a tile → Play)';
    const on = audioInput.on, monitoring = audioInput.monitoring;
    if (!audioInput.supported) sound.textContent = 'This browser can\'t play the Korg\'s sound here (use Chrome, http://localhost:8765).';
    else if (audioInput.opening) sound.textContent = 'Turning on the sound…';
    else if (audioInput.error) sound.textContent = audioInput.error;
    else if (on && monitoring) sound.textContent = 'Sound: Korg → QUAD-CAPTURE → PC speakers';
    else sound.textContent = 'You hear only the Korg\'s own outputs.';
    sound.classList.toggle('error', Boolean(audioInput.error));
    sound.title = CABLES;
    hearBtn.hidden = !audioInput.supported || (on && monitoring) || audioInput.opening;
    meter.hidden = !(on && monitoring);
    octLabel.textContent = `${noteName(60 + state.octave * 12)}`;
    octDown.disabled = state.octave <= clampOctave(-Infinity);
    octUp.disabled = state.octave >= clampOctave(Infinity);
    velSelect.value = String(state.velocity);
    sustainBtn.setAttribute('aria-pressed', String(state.sustain));
    sustainBtn.classList.toggle('active', state.sustain);
    if (!midi) sound.textContent = 'No MIDI connection: check the port shown at the top.';
  }

  // ---------------------------------------------------------------- open / close
  async function hearOnPc() {
    if (!audioInput.on && !(await audioInput.open())) { render(); return; }
    if (!audioInput.monitoring) { audioInput.setMonitor(true); state.turnedMonitorOn = true; }
    render();
  }

  async function open() {
    if (!state.open) {
      state.open = true;
      root.hidden = false;
      document.body.classList.add('player-open');
      renderLabels();
    }
    render();
    await hearOnPc();
  }

  function close() {
    if (!state.open) return;
    releaseAll();
    if (state.sustain) { state.sustain = false; midi?.sustain(false); }
    if (state.turnedMonitorOn) { audioInput.setMonitor(false); state.turnedMonitorOn = false; }
    state.open = false;
    root.hidden = true;
    document.body.classList.remove('player-open');
  }

  function setOctave(octave) {
    state.octave = clampOctave(octave);
    renderLabels();
    render();
  }

  // ---------------------------------------------------------------- mouse / touch (drag = glissando)
  const noteUnder = e => {
    const k = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.pkey');
    return k && keysEl.contains(k) ? Number(k.dataset.note) : null;
  };
  keysEl.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const note = noteUnder(e);
    if (note === null) return;
    e.preventDefault();
    keysEl.setPointerCapture?.(e.pointerId);
    pointerNote = note;
    press(note);
  });
  keysEl.addEventListener('pointermove', e => {
    if (pointerNote === null) return;
    const note = noteUnder(e);
    if (note === null || note === pointerNote) return;
    release(pointerNote);
    pointerNote = note;
    press(note);
  });
  const pointerEnd = () => { if (pointerNote !== null) { release(pointerNote); pointerNote = null; } };
  keysEl.addEventListener('pointerup', pointerEnd);
  keysEl.addEventListener('pointercancel', pointerEnd);
  keysEl.addEventListener('lostpointercapture', pointerEnd);

  // ---------------------------------------------------------------- PC keyboard (capture phase: the tabs' own
  // shortcuts must not also act on a key that plays a note)
  window.addEventListener('keydown', e => {
    if (!state.open || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches?.('input, textarea, select')) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const note = noteForCode(e.code, state.octave);
    if (note !== null) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat && !keyNotes.has(e.code)) { keyNotes.set(e.code, note); press(note); }
      return;
    }
    if (Object.hasOwn(OCTAVE_KEYS, e.code)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) setOctave(state.octave + OCTAVE_KEYS[e.code]); return; }
    if (Object.hasOwn(VELOCITY_KEYS, e.code)) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) { state.velocity = stepVelocity(state.velocity, VELOCITY_KEYS[e.code]); render(); }
    }
  }, true);
  window.addEventListener('keyup', e => {
    const note = keyNotes.get(e.code);
    if (note === undefined) return;
    keyNotes.delete(e.code);
    release(note);
  }, true);
  window.addEventListener('blur', releaseAll);   // a key released in another window must not hang

  // ---------------------------------------------------------------- controls
  hearBtn.addEventListener('click', () => hearOnPc());
  octDown.addEventListener('click', () => setOctave(state.octave - 1));
  octUp.addEventListener('click', () => setOctave(state.octave + 1));
  velSelect.addEventListener('change', () => { state.velocity = Number(velSelect.value); velSelect.blur(); });
  sustainBtn.addEventListener('click', () => { state.sustain = !state.sustain; midi?.sustain(state.sustain); render(); });
  closeBtn.addEventListener('click', close);
  audioInput.subscribe(render);
  audioInput.onPeaks(([l, r]) => {
    if (!state.open) return;
    const x = Math.max(l, r);
    meterFill.style.width = `${Math.min(100, Math.max(0, (20 * Math.log10(Math.max(x, 1e-5)) + 60) / 60 * 100))}%`;
    meterFill.classList.toggle('hot', x > 0.97);
  });
  selection.subscribe(render);

  return {
    root,
    get isOpen() { return state.open; },
    open,
    close,
    toggle: () => (state.open ? close() : open()),
  };
}
