// Layers panel: the selected Combination's 8 timbres as lanes over a 61-key piano, read from the Korg, with the
// Original (Korg) | My version switch and Discard my edits. Shape: mountLayerPanel(root, deps) -> { refresh() }.
//
// Korg traffic from this panel is one request at a time: while a read or a switch is in flight, nothing else is sent
// from here, and a read whose Combination is no longer selected is dropped (the newest selection is read next).

import { parseCombiId } from '../korg.js';
import { displayName } from '../nav.js';
import { setLayer, discardLayer } from '../store.js';
import { parseTimbres } from '../korg-sysex.js';
import { readCombi } from '../korg-live.js';
import { KEYS, noteName, applyOverrides, isEditable, programLabel, transposeLabel, zoneColours } from '../layers.js';
import { keyGeometry, spanOf, mountPiano } from './piano.js';

const NO_SYSEX = 'Showing layers needs full MIDI control (SysEx). Click the icon left of the address bar → Site permissions → '
  + 'allow "MIDI devices" (full control), then reload the page.';
const NO_MIDI = 'No MIDI connection: check the port shown at the top.';
const OFF = 1;   // timbre status Off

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

const range = t => `${noteName(t.bottom)}–${noteName(t.top)}`;

export function mountLayerPanel(root, { combis, getData, setData, selection, midi = null, sysex = false, onLayersChanged = () => {} }) {
  const byId = new Map(combis.map(c => [c.id, c]));
  const geometry = keyGeometry(KEYS.low, KEYS.high);
  const state = {
    id: null,          // the Combination shown
    record: null,      // its 352 bytes as read from the Korg (the original)
    reading: false,
    switching: false,
    stale: false,      // the selection changed while busy: read again when free
    error: '',         // read failure (replaces the lanes)
    switchError: '',   // the Korg did not take my version
    selected: null,    // selected lane number (the editor row, Task 8, works on it)
    live: null,        // { id, live } of the latest selection (`live` answers whether my version loaded)
  };

  // ---------------------------------------------------------------- static structure
  const idEl = el('span', { className: 'layers-id' });
  const nameEl = el('span', { className: 'layers-name' });
  const originalBtn = el('button', { type: 'button', className: 'original' }, 'Original (Korg)');
  const mineBtn = el('button', { type: 'button', className: 'mine' }, 'My version');
  const switchEl = el('div', { className: 'switch', role: 'group', 'aria-label': 'Which version plays' }, originalBtn, mineBtn);
  const notSaved = el('span', { className: 'not-saved' }, 'not saved to the Korg');
  const discardBtn = el('button', { type: 'button', className: 'discard link' }, 'Discard my edits');
  const top = el('div', { className: 'layers-top' },
    el('div', { className: 'layers-lcd' }, idEl, nameEl), switchEl, notSaved, el('span', { className: 'spacer' }), discardBtn);

  const status = el('p', { className: 'layers-status', role: 'status' });
  const readAgain = el('button', { type: 'button', className: 'quiet read-again', hidden: true }, 'Read again');
  const switchErrorEl = el('p', { className: 'layers-error error', role: 'alert', hidden: true });
  const lanes = el('div', { className: 'lanes', role: 'list', 'aria-label': 'Timbres' });
  const pianoRow = el('div', { className: 'piano-row', 'aria-hidden': 'true' },
    el('span', { className: 'lane-head' }), el('div', { className: 'lane-track' }), el('span', { className: 'lane-meta' }));
  const piano = mountPiano(pianoRow.children[1], KEYS);
  const editor = el('div', { className: 'layer-editor', hidden: true });   // the selected timbre's editor (Task 8)
  const body = el('div', { className: 'layers-body' }, lanes, pianoRow, editor);

  root.replaceChildren(top, el('div', { className: 'layers-message' }, status, readAgain), switchErrorEl, body);

  // ---------------------------------------------------------------- data
  const entry = () => (state.id ? getData().layers[state.id] : undefined);
  const usingMine = () => entry()?.use === 'mine';
  const hasEdits = () => Object.keys(entry()?.overrides ?? {}).length > 0;
  const globalChannel = () => midi?.channel ?? getData().channel;
  const busy = () => state.reading || state.switching;

  // What the Korg plays for this Combination: my version when chosen, else the original.
  function shownRecord() {
    const e = entry();
    return e?.use === 'mine' ? applyOverrides(state.record, e.overrides) : state.record;
  }

  // ---------------------------------------------------------------- rendering
  function renderTop() {
    const c = state.id && byId.get(state.id);
    idEl.textContent = state.id ?? '';
    nameEl.textContent = c ? displayName(c, getData()) : '';
    const ready = Boolean(state.record);
    switchEl.hidden = !ready && !state.reading;
    const mine = usingMine();
    originalBtn.setAttribute('aria-pressed', String(!mine));
    mineBtn.setAttribute('aria-pressed', String(mine));
    originalBtn.classList.toggle('active', !mine);
    mineBtn.classList.toggle('active', mine);
    originalBtn.disabled = mineBtn.disabled = busy() || !ready;
    notSaved.hidden = !ready || !mine;
    discardBtn.hidden = !ready || !hasEdits();
    discardBtn.disabled = busy();
  }

  function renderBar(t, colour, editable) {
    const label = programLabel(t.bank, t.program, getData().programs);
    const reason = editable.editable ? null : el('span', { className: 'lane-reason' }, editable.reason);
    const span = t.bottom <= t.top ? spanOf(geometry, t.bottom, t.top) : null;
    if (!span) {
      // Plays no key of the 61: a stub at the nearer edge, with its real range.
      const high = t.bottom > KEYS.high && t.bottom <= t.top;
      return el('div', { className: `lane-stub ${high ? 'high' : 'low'}`, title: range(t) },
        el('span', { className: 'lane-label' }, label), ` · ${range(t)}`, reason ?? '');
    }
    const bar = el('div', { className: 'lane-bar', title: range(t) },
      span.clippedLow ? el('span', { className: 'clip-low', title: `continues below ${noteName(KEYS.low)}` }, '◂') : '',
      el('span', { className: 'lane-label' }, label), reason ?? '',
      span.clippedHigh ? el('span', { className: 'clip-high', title: `continues above ${noteName(KEYS.high)}` }, '▸') : '');
    bar.style.left = `${span.left}%`;
    bar.style.width = `${span.right - span.left}%`;
    if (colour) bar.style.setProperty('--zone', colour);
    return bar;
  }

  function renderLanes() {
    if (!state.record) {
      lanes.replaceChildren();
      body.hidden = true;
      return;
    }
    body.hidden = false;
    const ch = globalChannel();
    const timbres = parseTimbres(shownRecord());
    const colours = zoneColours(timbres, ch);
    lanes.replaceChildren(...timbres.map((t, i) => {
      const n = i + 1;
      const editable = isEditable(t, ch);
      const box = el('input', {
        type: 'checkbox', checked: t.status !== OFF, disabled: true,   // switched on/off by the editor (Task 8)
        'aria-label': `T${n} on`,
      });
      return el('div', {
        className: `lane${editable.editable ? '' : ' greyed'}${t.status === OFF ? ' off' : ''}${n === state.selected ? ' sel' : ''}`,
        role: 'listitem', dataset: { t: String(n) },
      },
      el('span', { className: 'lane-head' }, el('span', { className: 'lane-t' }, `T${n}`), box),
      el('div', { className: 'lane-track' }, renderBar(t, colours[i], editable)),
      el('span', { className: 'lane-meta' }, `vol ${t.volume} · ${transposeLabel(t.transpose)}`));
    }));
    const marks = new Map();
    timbres.forEach((t, i) => {
      if (!colours[i]) return;
      for (let note = Math.max(t.bottom, KEYS.low); note <= Math.min(t.top, KEYS.high); note++) {
        const list = marks.get(note) ?? [];
        if (!list.includes(colours[i])) list.push(colours[i]);
        marks.set(note, list);
      }
    });
    piano.setMarks(marks);
  }

  function statusText() {
    if (!selection.current) return 'Pick a combination first';
    if (!sysex) return NO_SYSEX;
    if (!midi) return NO_MIDI;
    if (state.reading) return `Reading ${state.id} from the Korg…`;
    return state.error;
  }

  function render() {
    const text = statusText();
    status.textContent = text;
    status.classList.toggle('error', Boolean(state.error) || (Boolean(selection.current) && (!sysex || !midi)));
    status.hidden = !text;
    readAgain.hidden = !state.error || busy();
    top.hidden = !state.id;
    switchErrorEl.textContent = state.switchError;
    switchErrorEl.hidden = !state.switchError;
    renderTop();
    renderLanes();
  }

  // ---------------------------------------------------------------- reading
  function show(id) {
    if (id !== state.id) { state.switchError = ''; state.record = null; state.error = ''; }
    state.id = id;
  }

  async function load() {
    if (busy()) { state.stale = true; return; }
    for (;;) {
      const id = selection.current;
      show(id);
      state.record = null;
      state.error = '';
      if (!id || !sysex || !midi) { render(); return; }
      state.reading = true;
      render();
      const { bank, number } = parseCombiId(id);
      const { record, error } = await readCombi(midi, midi.channel, bank, number);
      state.reading = false;
      if (selection.current !== id) {
        if (root.hidden) { state.id = null; render(); return; }   // read when shown again
        continue;                                                    // latest wins
      }
      state.stale = false;
      state.record = record;
      state.error = record ? '' : error;
      const e = getData().layers[id];
      if (record && e) setData(setLayer(getData(), id, { ...e, base: record }));
      render();
      return;
    }
  }

  function afterBusy() {
    if (state.stale) { state.stale = false; load(); } else render();
  }

  const needsRead = () => Boolean(selection.current) && (selection.current !== state.id || !state.record);

  // ---------------------------------------------------------------- the switch and discard
  async function playVersion(use) {
    const id = state.id;
    const data = getData();
    const e = data.layers[id];
    if (busy() || !state.record || (e?.use ?? 'original') === use) return;
    state.switching = true;
    state.switchError = '';
    setData(setLayer(data, id, { base: state.record, overrides: {}, ...e, use }));
    onLayersChanged();
    render();
    state.live = null;
    const sent = await selection.select(id);
    const live = state.live?.id === id ? state.live.live : null;
    const result = !sent ? { ok: false, error: 'Could not send to the MIDI port.' }
      : use === 'mine' ? await (live ?? { ok: false, error: 'Could not build my version.' }) : { ok: true };
    state.switching = false;
    if (!result.ok && use === 'mine') {
      const now = getData().layers[id];
      if (now) setData(setLayer(getData(), id, { ...now, use: 'original' }));
      if (state.id === id) state.switchError = `My version was not loaded: ${result.error} Playing the original.`;
      onLayersChanged();
    }
    afterBusy();
  }

  async function discard() {
    const id = state.id;
    if (busy() || !entry()) return;
    if (!window.confirm(`Discard your version of ${id}? The Korg's original stays.`)) return;
    state.switching = true;
    state.switchError = '';
    setData(discardLayer(getData(), id));
    onLayersChanged();
    render();
    await selection.select(id);
    state.switching = false;
    afterBusy();
  }

  // ---------------------------------------------------------------- events
  originalBtn.addEventListener('click', () => playVersion('original'));
  mineBtn.addEventListener('click', () => playVersion('mine'));
  discardBtn.addEventListener('click', discard);
  readAgain.addEventListener('click', () => { state.error = ''; load(); });
  lanes.addEventListener('click', e => {
    const lane = e.target.closest('.lane');
    if (!lane) return;
    state.selected = Number(lane.dataset.t);
    for (const l of lanes.querySelectorAll('.lane')) l.classList.toggle('sel', l === lane);
  });

  selection.subscribe((id, live) => {
    state.live = { id, live };
    if (busy()) { if (id !== state.id) state.stale = true; return; }   // our own select, or one to read afterwards
    if (root.hidden) { if (id !== state.id) state.id = null; return; }  // read when shown
    if (needsRead()) load(); else render();   // the same Combination again: re-read only if it failed
  });

  function refresh() {
    if (root.hidden || busy()) { render(); return; }
    if (needsRead()) load(); else render();
  }

  render();
  return { refresh };
}
