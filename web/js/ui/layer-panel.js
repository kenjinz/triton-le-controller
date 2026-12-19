// Layers panel: the selected Combination's 8 timbres as lanes over a 61-key piano, read from the Korg, with the
// Original (Korg) | My version switch, Discard my edits, live editing of the selected lane and the sound names read.
// Shape: mountLayerPanel(root, deps) -> { refresh() }.
//
// Korg traffic from this panel is one request at a time: while a read, a switch, an edit send (`49`) or the sound
// names read is in flight, nothing else is sent from here, and a read whose Combination is no longer selected is
// dropped (the newest selection is read next). Edits are sent through a 150 ms throttle into a one-slot queue (latest
// wins); any selection change empties both, and a queued edit is only sent while its Combination is still selected.

import { parseCombiId } from '../korg.js';
import { displayName } from '../nav.js';
import { setLayer, discardLayer, setProgramBank } from '../store.js';
import { parseTimbres } from '../korg-sysex.js';
import { readCombi, sendLive, readProgramBanks } from '../korg-live.js';
import { KEYS, noteName, applyOverrides, setOverride, clampField, throttle, isEditable, programLabel, transposeLabel,
  zoneColours } from '../layers.js';
import { keyGeometry, spanOf, noteAt, mountPiano } from './piano.js';

const NO_SYSEX = 'Showing layers needs full MIDI control (SysEx). Click the icon left of the address bar → Site permissions → '
  + 'allow "MIDI devices" (full control), then reload the page.';
const NO_MIDI = 'No MIDI connection: check the port shown at the top.';
const NO_PORT = 'Could not send to the MIDI port. Check the port shown at the top.';
const OFF = 1;   // timbre status Off
const SEND_MS = 150;
const PROGRAM_BANKS = ['A', 'B', 'C', 'D'];
let uid = 0;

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
const octaveText = st => (st % 12 === 0 ? `${st > 0 ? '+' : ''}${st / 12}` : `${st > 0 ? '+' : ''}${st} st`);

export function mountLayerPanel(root, { combis, getData, setData, selection, midi = null, sysex = false, onLayersChanged = () => {} }) {
  const byId = new Map(combis.map(c => [c.id, c]));
  const geometry = keyGeometry(KEYS.low, KEYS.high);
  const state = {
    id: null,          // the Combination shown
    record: null,      // its 352 bytes as read from the Korg (the original)
    reading: false,
    switching: false,
    sending: false,    // an edit (`49`) is in flight
    names: false,      // the sound names read is running (~85 s): no edits meanwhile
    namesText: '',     // its progress, or its error
    namesError: false,
    stale: false,      // the selection changed while busy: read again when free
    error: '',         // read failure (replaces the lanes)
    lineError: '',     // the Korg did not take my version or an edit
    selected: null,    // selected lane number: the editor row works on it
    live: null,        // { id, live } of the latest selection (`live` answers whether my version loaded)
    pending: null,     // { id, overrides } waiting to be sent (latest wins)
    confirmed: null,   // { id, entry } what the Korg is known to play for `id` (entry undefined = no entry)
    drag: null,        // { t, field } while a bar handle is dragged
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
  const NAMES_TITLE = 'Read the sound (Program) names of banks A–D from the Korg into the app. Takes about 1½ minutes. '
    + 'Nothing on the Korg is changed.';
  const readNamesBtn = el('button', { type: 'button', className: 'quiet read-names', title: NAMES_TITLE }, 'Read sound names from Korg');
  const namesStatus = el('span', { className: 'names-status', role: 'status' });
  const switchErrorEl = el('p', { className: 'layers-error error', role: 'alert', hidden: true });
  const lanes = el('div', { className: 'lanes', role: 'list', 'aria-label': 'Timbres' });
  const pianoRow = el('div', { className: 'piano-row', 'aria-hidden': 'true' },
    el('span', { className: 'lane-head' }), el('div', { className: 'lane-track' }), el('span', { className: 'lane-meta' }));
  const piano = mountPiano(pianoRow.children[1], KEYS);
  const track = pianoRow.children[1];   // lined up with every lane's track: pointer x -> note

  // The selected timbre's editor: Sound, Keys, Volume, Octave.
  const edT = el('span', { className: 'lane-t' });
  const soundList = el('datalist', { id: `layer-sounds-${++uid}` });
  const soundInput = el('input', { type: 'text', className: 'sound', spellcheck: false, autocomplete: 'off',
    'aria-label': 'Sound', placeholder: 'A000' });
  soundInput.setAttribute('list', soundList.id);
  const readNamesInline = el('button', { type: 'button', className: 'quiet read-names-inline', title: NAMES_TITLE }, 'Read sound names from Korg');
  const keysEl = el('span', { className: 'keys' });
  const volume = el('input', { type: 'range', className: 'volume', min: 0, max: 127, step: 1, 'aria-label': 'Volume' });
  const volumeValue = el('span', { className: 'volume-value' });
  const octDown = el('button', { type: 'button', className: 'oct-down', 'aria-label': 'Octave down' }, '–');
  const octaveEl = el('span', { className: 'octave' });
  const octUp = el('button', { type: 'button', className: 'oct-up', 'aria-label': 'Octave up' }, '+');
  const editor = el('div', { className: 'layer-editor', hidden: true },
    edT,
    el('span', { className: 'ed-group' }, el('b', {}, 'Sound'), soundInput, soundList, readNamesInline),
    el('span', { className: 'ed-group' }, el('b', {}, 'Keys'), keysEl),
    el('span', { className: 'ed-group' }, el('b', {}, 'Volume'), volume, volumeValue),
    el('span', { className: 'ed-group' }, el('b', {}, 'Octave'), octDown, octaveEl, octUp));
  const body = el('div', { className: 'layers-body' }, lanes, pianoRow, editor);

  root.replaceChildren(top, el('div', { className: 'layers-message' }, status, readAgain, el('span', { className: 'spacer' }),
    namesStatus, readNamesBtn), switchErrorEl, body);

  // ---------------------------------------------------------------- data
  const entry = () => (state.id ? getData().layers[state.id] : undefined);
  const usingMine = () => entry()?.use === 'mine';
  const hasEdits = () => Object.keys(entry()?.overrides ?? {}).length > 0;
  const globalChannel = () => midi?.channel ?? getData().channel;
  // Something from this panel is talking to the Korg: nothing else is started.
  const busy = () => state.reading || state.switching || state.sending || state.names;
  // The controls wait (look disabled) for these; an edit send is short and edits queue behind it.
  const locked = () => state.reading || state.switching || state.names;
  const canEdit = () => Boolean(midi && state.record) && state.id === selection.current && !locked();
  const hasNames = () => PROGRAM_BANKS.some(b => getData().programs?.[b]);

  // What the Korg plays for this Combination: my version when chosen, else the original.
  function shownRecord() {
    const e = entry();
    return e?.use === 'mine' ? applyOverrides(state.record, e.overrides) : state.record;
  }
  // My version (the stored edits over the original), also while Original shows: what edits change.
  const myRecord = () => applyOverrides(state.record, entry()?.overrides ?? {});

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
    originalBtn.disabled = mineBtn.disabled = locked() || !ready;
    notSaved.hidden = !ready || !mine;
    discardBtn.hidden = !ready || !hasEdits();
    discardBtn.disabled = locked();
  }

  // A lane the editor can work on: plays from the keys (or is Off) and has a bar on the 61 keys.
  const selectable = (t, ch) => isEditable(t, ch).editable && t.bottom <= t.top && Boolean(spanOf(geometry, t.bottom, t.top));

  function renderBar(t, colour, editable, n, grips) {
    const label = programLabel(t.bank, t.program, getData().programs);
    const reason = editable.editable ? null : el('span', { className: 'lane-reason' }, editable.reason);
    const span = t.bottom <= t.top ? spanOf(geometry, t.bottom, t.top) : null;
    if (!span) {
      // Plays no key of the 61: a stub at the nearer edge, with its real range.
      const high = t.bottom > KEYS.high && t.bottom <= t.top;
      return el('div', { className: `lane-stub ${high ? 'high' : 'low'}`, title: range(t) },
        el('span', { className: 'lane-label' }, label), ` · ${range(t)}`, reason ?? '');
    }
    const grip = (end, field) => (grips
      ? el('span', { className: `grip ${end}`, title: `Drag: ${field === 'bottom' ? 'lowest' : 'highest'} key`, dataset: { t: String(n), field } })
      : '');
    const bar = el('div', { className: 'lane-bar', title: range(t) },
      grip('low', 'bottom'),
      span.clippedLow ? el('span', { className: 'clip-low', title: `continues below ${noteName(KEYS.low)}` }, '◂') : '',
      el('span', { className: 'lane-label' }, label), reason ?? '',
      span.clippedHigh ? el('span', { className: 'clip-high', title: `continues above ${noteName(KEYS.high)}` }, '▸') : '',
      grip('high', 'top'));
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
    if (state.selected && !selectable(timbres[state.selected - 1], ch)) state.selected = null;
    const editing = canEdit();
    lanes.replaceChildren(...timbres.map((t, i) => {
      const n = i + 1;
      const editable = isEditable(t, ch);
      // INT <-> Off. EXT/EX2 keep their status; an INT timbre on another channel can still be switched Off (and on).
      const box = el('input', {
        type: 'checkbox', checked: t.status !== OFF, disabled: !editing || (t.status !== 0 && t.status !== OFF),
        'aria-label': `T${n} on`,
      });
      return el('div', {
        className: `lane${editable.editable ? '' : ' greyed'}${t.status === OFF ? ' off' : ''}${n === state.selected ? ' sel' : ''}`,
        role: 'listitem', dataset: { t: String(n) },
      },
      el('span', { className: 'lane-head' }, el('span', { className: 'lane-t' }, `T${n}`), box),
      el('div', { className: 'lane-track' }, renderBar(t, colours[i], editable, n, editing && selectable(t, ch))),
      el('span', { className: 'lane-meta' }, `vol ${t.volume} · ${transposeLabel(t.transpose)}`));
    }));
    renderEditor(timbres);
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

  let listedPrograms;   // the programs object the datalist was built from
  const labelIndex = new Map();   // picker label -> { bank, program }
  function renderSoundList() {
    const programs = getData().programs;
    if (programs === listedPrograms) return;
    listedPrograms = programs;
    labelIndex.clear();
    const options = [];
    PROGRAM_BANKS.forEach((_, bank) => {
      for (let program = 0; program < 128; program++) {
        const label = programLabel(bank, program, programs);
        labelIndex.set(label, { bank, program });
        options.push(el('option', { value: label }));
      }
    });
    soundList.replaceChildren(...options);
  }

  function renderEditor(timbres) {
    const t = state.selected && timbres?.[state.selected - 1];
    editor.hidden = !t;
    if (!t) return;
    renderSoundList();
    const off = !canEdit();
    edT.textContent = `T${state.selected}`;
    if (document.activeElement !== soundInput) soundInput.value = programLabel(t.bank, t.program, getData().programs);
    keysEl.textContent = range(t);
    volume.value = String(t.volume);
    volumeValue.textContent = String(t.volume);
    octaveEl.textContent = octaveText(t.transpose);
    soundInput.disabled = volume.disabled = off;
    octDown.disabled = off || t.transpose <= -24;
    octUp.disabled = off || t.transpose >= 24;
    readNamesInline.hidden = hasNames();
    readNamesInline.disabled = busy() || !midi || !sysex;
  }

  function renderNames() {
    namesStatus.textContent = state.namesText;
    namesStatus.classList.toggle('error', state.namesError);
    namesStatus.hidden = !state.namesText;
    readNamesBtn.hidden = !sysex || !midi || !(state.record || state.names);
    readNamesBtn.disabled = busy();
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
    switchErrorEl.textContent = state.lineError;
    switchErrorEl.hidden = !state.lineError;
    renderTop();
    renderLanes();
    renderNames();
  }

  // ---------------------------------------------------------------- reading
  function show(id) {
    if (id !== state.id) { state.lineError = ''; state.record = null; state.error = ''; state.selected = null; endDrag(); }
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
      remember(id);
      render();
      return;
    }
  }

  // What the Korg is known to play for `id` now: an edit the Korg refuses goes back to this.
  function remember(id) { state.confirmed = { id, entry: getData().layers[id] }; }

  function afterBusy() {
    if (!state.stale) { render(); return; }
    state.stale = false;
    if (root.hidden) { state.id = null; state.record = null; render(); return; }   // read when shown again
    load();
  }

  // Forget edits not sent yet (a selection change, a switch, the names read).
  function dropUnsent() { sender.cancel(); state.pending = null; }

  const needsRead = () => Boolean(selection.current) && (selection.current !== state.id || !state.record);

  // ---------------------------------------------------------------- the switch and discard
  async function playVersion(use) {
    const id = state.id;
    const before = getData().layers[id];
    if (busy() || !state.record || (before?.use ?? 'original') === use) return;
    dropUnsent();
    state.switching = true;
    state.lineError = '';
    const noEdits = Object.keys(before?.overrides ?? {}).length === 0;
    if (use === 'original' && noEdits) setData(discardLayer(getData(), id));   // nothing of mine left to keep
    else setData(setLayer(getData(), id, { base: state.record, overrides: {}, ...before, use }));
    onLayersChanged();
    render();
    state.live = null;
    const sent = await selection.select(id);
    const live = state.live?.id === id ? state.live.live : null;
    const result = !sent ? { ok: false, error: NO_PORT }
      : use === 'mine' ? await (live ?? { ok: false, error: 'Could not build my version.' }) : { ok: true };
    state.switching = false;
    if (!result.ok) {
      // The Korg still plays what it played before: so does the switch.
      setData(before ? setLayer(getData(), id, before) : discardLayer(getData(), id));
      if (state.id === id) {
        state.lineError = use === 'mine' && sent ? `My version was not loaded: ${result.error} Playing the original.` : result.error;
      }
      onLayersChanged();
    }
    remember(id);
    afterBusy();
  }

  async function discard() {
    const id = state.id;
    const before = entry();
    if (busy() || !before) return;
    if (!window.confirm(`Discard your version of ${id}? The Korg's original stays.`)) return;
    dropUnsent();
    state.switching = true;
    state.lineError = '';
    setData(setLayer(getData(), id, { ...before, use: 'original' }));   // the select below plays the original
    render();
    const sent = await selection.select(id);
    state.switching = false;
    if (sent) setData(discardLayer(getData(), id));
    else {
      setData(setLayer(getData(), id, before));
      if (state.id === id) state.lineError = `${NO_PORT} Nothing was discarded.`;
    }
    onLayersChanged();
    remember(id);
    afterBusy();
  }

  // ---------------------------------------------------------------- editing
  // Every edit: clamp, store as an override (this also switches to My version), then send through the throttle.
  // It works on My version even while Original is showing, so clamps and "unchanged" compare with what is stored.
  function edit(n, changes, { final = false } = {}) {
    if (!canEdit() || !Number.isInteger(n) || n < 1 || n > 8) { render(); return; }
    const id = state.id;
    const was = parseTimbres(myRecord())[n - 1];
    const usable = 'status' in changes ? was.status === 0 || was.status === OFF : selectable(was, globalChannel());
    if (!usable) { render(); return; }
    const next = { ...was };
    const changed = {};
    for (const [field, raw] of Object.entries(changes)) {
      const value = typeof raw === 'string' ? (raw.trim() === '' ? NaN : Number(raw)) : raw;
      if (!Number.isFinite(value)) { render(); return; }   // empty or not a number: never stored or sent
      next[field] = clampField(next, field, Math.round(value));
      if (next[field] !== was[field]) changed[field] = next[field];
    }
    const e = entry();
    // While Original shows, any edit switches to My version and sends it, even one equal to what My version has.
    if (Object.keys(changed).length || e?.use !== 'mine') {
      let overrides = e?.overrides ?? {};
      for (const [field, value] of Object.entries(changed)) overrides = setOverride(overrides, n, field, value);
      setData(setLayer(getData(), id, { ...e, base: state.record, overrides, use: 'mine' }));
      if (e?.use !== 'mine') onLayersChanged();   // the first edit switches to My version: ✎ appears
      render();
      sender.push({ id, overrides });
    } else render();
    if (final) sender.flush();
  }

  const sender = throttle(job => { state.pending = job; pump(); }, SEND_MS);

  // Sends queued edits one at a time; the newest waits in `pending` while one is in flight.
  async function pump() {
    if (state.sending) return;
    while (state.pending) {
      const job = state.pending;
      state.pending = null;
      // Ordering guard: only while its Combination is still the one selected (or being selected) and shown, and
      // nothing else is talking. `pending` is set before a select awaits the port, so no 49 lands after its PC.
      if ((selection.pending ?? selection.current) !== job.id || state.id !== job.id || !state.record || locked() || !midi) continue;
      state.sending = true;
      const result = await sendLive(midi, midi.channel, applyOverrides(state.record, job.overrides));
      state.sending = false;
      settle(job, result);
    }
    afterBusy();
  }

  function settle(job, result) {
    if (state.confirmed?.id !== job.id) return;
    if (result.ok) {
      state.confirmed = { id: job.id, entry: { ...getData().layers[job.id], overrides: job.overrides, use: 'mine' } };
      if (state.id === job.id) state.lineError = '';
      return;
    }
    // Refused or no answer: back to what the Korg plays, in the view and in the store.
    dropUnsent();
    const back = state.confirmed.entry;
    const wasMine = getData().layers[job.id]?.use === 'mine';
    setData(back ? setLayer(getData(), job.id, back) : discardLayer(getData(), job.id));
    if (wasMine !== (back?.use === 'mine')) onLayersChanged();
    if (state.id === job.id) state.lineError = `The Korg did not take the change: ${result.error} It was undone.`;
  }

  // Bar handles: the pointer's x over the track picks the key (semitone snap); bottom never passes top (clampField).
  // A drag belongs to the Combination it started on, and only real movement (3 px or another key) edits:
  // a click on a grip changes nothing (a clipped range keeps its real end).
  const noteUnder = clientX => {
    const rect = track.getBoundingClientRect();
    return rect.width ? noteAt(geometry, (clientX - rect.left) / rect.width) : null;
  };
  function dragTo(clientX, final) {
    const d = state.drag;
    if (!d || d.id !== state.id) return;
    const note = noteUnder(clientX);
    if (note === null) return;
    if (!d.moved && Math.abs(clientX - d.x) < 3 && note === d.note) return;
    d.moved = true;
    edit(d.t, { [d.field]: note }, { final });
  }
  const onDragMove = e => dragTo(e.clientX, false);
  function endDrag() {
    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragEnd);
    document.removeEventListener('pointercancel', onDragEnd);
    state.drag = null;
  }
  function onDragEnd(e) {
    const moved = state.drag?.moved;
    if (e.type === 'pointerup' && moved) dragTo(e.clientX, true); else sender.flush();
    endDrag();
  }

  // ---------------------------------------------------------------- sound names
  async function readNames() {
    if (busy() || !midi || !sysex) return;
    dropUnsent();
    state.names = true;
    state.namesError = false;
    state.namesText = 'Checking the Korg…';
    render();
    const { error } = await readProgramBanks(midi, {
      channel: midi.channel, banks: PROGRAM_BANKS,
      onProgress: text => { state.namesText = text; renderNames(); },
      onBank: (bank, names) => { setData(setProgramBank(getData(), bank, names, new Date().toISOString())); render(); },
    });
    state.names = false;
    state.namesText = error ? `Sound names not read: ${error}` : '';
    state.namesError = Boolean(error);
    afterBusy();
  }

  // ---------------------------------------------------------------- events
  originalBtn.addEventListener('click', () => playVersion('original'));
  mineBtn.addEventListener('click', () => playVersion('mine'));
  discardBtn.addEventListener('click', discard);
  readAgain.addEventListener('click', () => { state.error = ''; load(); });
  readNamesBtn.addEventListener('click', readNames);
  readNamesInline.addEventListener('click', readNames);

  // Only lanes the editor can work on are selected; greyed lanes and stubs are not.
  function selectLane(n) {
    if (!state.record || state.selected === n) return;
    const t = parseTimbres(shownRecord())[n - 1];
    if (!t || !selectable(t, globalChannel())) return;
    state.selected = n;
    render();
  }
  lanes.addEventListener('click', e => {
    const lane = e.target.closest('.lane');
    if (lane && e.target.type !== 'checkbox') selectLane(Number(lane.dataset.t));
  });
  lanes.addEventListener('change', e => {
    const lane = e.target.closest('.lane');
    if (lane && e.target.type === 'checkbox') edit(Number(lane.dataset.t), { status: e.target.checked ? 0 : OFF }, { final: true });
  });
  lanes.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.grip');
    if (!grip || e.button !== 0 || !canEdit()) return;
    e.preventDefault();
    selectLane(Number(grip.dataset.t));
    state.drag = { id: state.id, t: Number(grip.dataset.t), field: grip.dataset.field, x: e.clientX, note: noteUnder(e.clientX), moved: false };
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', onDragEnd);
  });
  volume.addEventListener('input', () => edit(state.selected, { volume: volume.value }));
  volume.addEventListener('change', () => edit(state.selected, { volume: volume.value }, { final: true }));
  const octave = step => {
    const t = state.record && parseTimbres(myRecord())[state.selected - 1];   // steps from My version, as edit() does
    if (t) edit(state.selected, { transpose: t.transpose + step }, { final: true });
  };
  octDown.addEventListener('click', () => octave(-12));
  octUp.addEventListener('click', () => octave(12));
  soundInput.addEventListener('change', () => {
    const n = state.selected;
    const hit = labelIndex.get(soundInput.value.trim());   // only an exact label from the list
    if (hit && n) edit(n, hit, { final: true });
    const t = state.record && n && parseTimbres(shownRecord())[n - 1];
    soundInput.value = t ? programLabel(t.bank, t.program, getData().programs) : '';
  });

  selection.subscribe((id, live) => {
    state.live = { id, live };
    dropUnsent();   // ordering guard: no edit of the previous selection goes out after this one
    endDrag();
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
