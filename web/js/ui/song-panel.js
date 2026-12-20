// Songs panel: build a song as a list of combination steps (A001 B008 C100 A001 ...) and step through it live with
// Next / Previous: on-screen buttons, the PC keyboard, a USB page-turner pedal, or a footswitch (learned over MIDI).
// Only Bank Select + Program Change are sent, exactly like the browser panel: the Korg's memory is never changed.

import { displayName, isMine } from '../nav.js';
import { parseSteps, formatSteps, stepPosition, newSong, updateSong, deleteSong } from '../setlist.js';
import { learnBinding, isPress, describeBinding, bindingNote, describeMessage } from '../footswitch.js';

const LEARN_TIMEOUT_MS = 15_000;
const ECHO_GUARD_MS = 250;      // ignore a Program Change this soon after our own select (in case the Korg echoes it)
const DEBOUNCE_MS = 150;
const NEXT_KEYS = new Set([' ', 'PageDown', 'ArrowRight', 'ArrowDown']);
const PREV_KEYS = new Set(['PageUp', 'ArrowLeft', 'ArrowUp']);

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

export function mountSongPanel(root, { combis, getData, setData, midi, selection }) {
  const byId = new Map(combis.map(c => [c.id, c]));
  const state = {
    position: -1,          // step index last sent from this song; -1 = not started
    learning: null,        // 'next' | 'prev' while waiting for a footswitch press
    learnTimer: null,
    lastPressAt: -Infinity,
    deleteArmed: false,
  };

  const songs = () => getData().songs;
  const active = () => songs().find(s => s.id === getData().activeSong) ?? songs()[0] ?? null;
  const label = id => { const c = byId.get(id); return c ? displayName(c, getData()) : id; };

  // ---------------------------------------------------------------- static structure
  const lcdId = el('span', { className: 'lcd-id' });
  const lcdName = el('span', { className: 'lcd-name' });
  const lcdMeta = el('span', { className: 'lcd-meta' });
  const lcd = el('section', { className: 'lcd', 'aria-live': 'polite', 'aria-label': 'Now playing' }, lcdId, lcdName, lcdMeta);

  const songList = el('div', { className: 'song-list', role: 'list' });
  const newBtn = el('button', { type: 'button', className: 'quiet new-song' }, '+ New song');
  const aside = el('aside', { className: 'songs-aside' }, el('h2', {}, 'Songs'), songList, newBtn);

  const nameInput = el('input', { className: 'song-name', maxLength: 40, 'aria-label': 'Song name' });
  const deleteBtn = el('button', { type: 'button', className: 'quiet delete-song' }, 'Delete song');
  const stepsStrip = el('ol', { className: 'steps', 'aria-label': 'Steps' });
  const prevBtn = el('button', { type: 'button', className: 'transport prev' }, '◀ Previous');
  const nextBtn = el('button', { type: 'button', className: 'transport next' }, 'Next ▶');
  const stepsInput = el('input', {
    className: 'steps-input', spellcheck: false, 'aria-label': 'Steps, in order',
    placeholder: 'e.g. A001 B008 C100 A001 C100 B008',
  });
  const addCurrentBtn = el('button', { type: 'button', className: 'quiet add-current' }, '+ Add current sound');
  const stepsFeedback = el('p', { className: 'steps-feedback' });

  const fsRows = {};
  for (const dir of ['next', 'prev']) {
    fsRows[dir] = {
      value: el('span', { className: 'fs-value' }),
      learn: el('button', { type: 'button', className: 'quiet fs-learn', dataset: { dir } }, 'Learn'),
      clear: el('button', { type: 'button', className: 'quiet fs-clear', dataset: { dir } }, 'Clear'),
      note: el('span', { className: 'fs-note' }),
    };
  }
  const fsRow = (dir, title) => el('div', { className: 'fs-row' },
    el('span', { className: 'fs-label' }, title), fsRows[dir].value, fsRows[dir].learn, fsRows[dir].clear, fsRows[dir].note);
  const fsMessage = el('p', { className: 'message', role: 'status' });
  const midiIn = el('p', { className: 'midi-in' }, 'Last MIDI received: nothing yet');
  const footswitch = el('section', { className: 'footswitch', 'aria-label': 'Footswitch' },
    el('h3', {}, 'Footswitch'),
    el('p', { className: 'hint' },
      'Plug the switch into the Korg’s ASSIGNABLE SWITCH jack (or use a USB MIDI foot controller), click Learn and press it once. ',
      'The song order always wins, whatever the Korg’s switch is set to.'),
    fsRow('next', 'Next'), fsRow('prev', 'Previous'), fsMessage, midiIn);

  const keysHelp = el('p', { className: 'hint' },
    'Keys: Space / Page Down / → next  ·  Page Up / ← previous  ·  1–9 jump to a step. ',
    'USB page-turner pedals that send Page Down / Page Up work too.');

  const editor = el('div', { className: 'song-editor' },
    el('div', { className: 'song-head' }, nameInput, deleteBtn),
    stepsStrip,
    el('div', { className: 'transport-row' }, prevBtn, nextBtn),
    keysHelp,
    el('label', { className: 'steps-label' }, 'Steps, in order (repeats allowed)', stepsInput),
    el('div', { className: 'steps-tools' }, addCurrentBtn, stepsFeedback));
  const empty = el('div', { className: 'song-empty' },
    el('p', {}, 'No songs yet. A song is a list of combinations in the order you need them, for example ',
      el('strong', {}, 'A001 B008 C100 A001 C100 B008'), '.'),
    el('button', { type: 'button', className: 'transport', dataset: { action: 'new' } }, '+ Create a song'));
  const mainCol = el('div', { className: 'song-main' }, editor, empty, footswitch);

  root.replaceChildren(lcd, el('div', { className: 'songs-layout' }, aside, mainCol));

  // ---------------------------------------------------------------- rendering
  function renderLcd() {
    const song = active();
    const current = selection.current;
    const inSong = song && state.position >= 0 && song.steps[state.position] === current;
    lcd.classList.toggle('empty', !current);
    if (!song) {
      lcdId.textContent = current ?? '';
      lcdName.textContent = current ? label(current) : 'Create a song';
      lcdMeta.textContent = 'A song lists combinations in the order you play them';
      return;
    }
    lcdId.textContent = current ?? '';
    lcdName.textContent = current ? label(current) : 'Press Next to start';
    const n = song.steps.length;
    if (!n) lcdMeta.textContent = `${song.name}  ·  no steps yet`;
    else if (inSong) {
      const next = song.steps[state.position + 1];
      lcdMeta.textContent = `${song.name}  ·  step ${state.position + 1} of ${n}  ·  `
        + (next ? `next: ${next} ${label(next)}` : 'last step');
    } else {
      lcdMeta.textContent = `${song.name}  ·  first: ${song.steps[0]} ${label(song.steps[0])}`;
    }
  }

  function renderSteps(song) {
    stepsStrip.replaceChildren(...song.steps.map((id, i) => el('li', {},
      el('button', {
        type: 'button', dataset: { index: String(i) },
        className: `step${i === state.position ? ' current' : ''}${i === state.position + 1 ? ' upcoming' : ''}`,
        title: i < 9 ? `Key ${i + 1}` : '',
      }, el('span', { className: 'step-n' }, String(i + 1)), el('span', { className: 'step-id' }, id),
      el('span', { className: 'step-name' }, label(id)),
      isMine(id, getData()) ? el('span', { className: 'mine-mark', title: 'My version' }, '✎') : ''))));
    if (!song.steps.length) stepsStrip.append(el('li', { className: 'steps-none' }, 'Type the steps below.'));
    const n = song.steps.length;
    prevBtn.disabled = state.position <= 0;
    nextBtn.disabled = !n || state.position >= n - 1;
  }

  function renderFootswitch() {
    const fs = getData().footswitch;
    for (const dir of ['next', 'prev']) {
      const row = fsRows[dir];
      const learning = state.learning === dir;
      row.value.textContent = learning ? 'Press the switch now…  (Esc to cancel)' : describeBinding(fs[dir]);
      row.value.classList.toggle('learning', learning);
      row.learn.textContent = learning ? 'Cancel' : 'Learn';
      row.clear.disabled = !fs[dir];
      row.note.textContent = bindingNote(fs[dir]);
    }
  }

  function render() {
    const song = active();
    editor.hidden = !song;
    empty.hidden = Boolean(song);
    songList.replaceChildren(...songs().map(s => el('button', {
      type: 'button', role: 'listitem', className: `song-item${song && s.id === song.id ? ' active' : ''}`,
      dataset: { id: s.id },
    }, el('span', { className: 'song-item-name' }, s.name), el('span', { className: 'song-item-count' }, `${s.steps.length}`))));
    if (song) {
      if (document.activeElement !== nameInput) nameInput.value = song.name;
      if (document.activeElement !== stepsInput) { stepsInput.value = formatSteps(song.steps); showParseResult([]); }
      renderSteps(song);
      addCurrentBtn.disabled = !selection.current;
      deleteBtn.textContent = state.deleteArmed ? 'Click again to delete' : 'Delete song';
      deleteBtn.classList.toggle('armed', state.deleteArmed);
    }
    renderFootswitch();
    renderLcd();
  }

  function showParseResult(invalid) {
    stepsFeedback.textContent = invalid.length
      ? `Not understood (skipped): ${invalid.join(' ')}. Use A, B or C plus 0–127, e.g. A1 or B008.`
      : '';
    stepsFeedback.classList.toggle('error', invalid.length > 0);
  }

  // ---------------------------------------------------------------- actions
  function saveSong(changes) {
    const song = active();
    if (!song) return;
    setData({ ...getData(), songs: updateSong(songs(), song.id, changes) });
  }

  function openSong(id) {
    if (getData().activeSong === id && active()?.id === id) return;
    state.position = -1;
    state.deleteArmed = false;
    setData({ ...getData(), activeSong: id });
    render();
  }

  function createSong() {
    const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const song = newSong(id, `Song ${songs().length + 1}`);
    setData({ ...getData(), songs: [...songs(), song], activeSong: id });
    state.position = -1;
    render();
    nameInput.focus();
    nameInput.select();
  }

  // Send step `index` of the active song. `force` resends even if it is already the current step (needed when the
  // Korg changed its own sound because its switch is set to Program Up/Down).
  async function jump(index, force = false) {
    const song = active();
    if (!song || index < 0 || index >= song.steps.length) return;
    if (!force && index === state.position && selection.current === song.steps[index]) return;
    if (await selection.select(song.steps[index])) state.position = index;
    render();
  }

  function go(delta, force = false) {
    const song = active();
    if (!song) return;
    const index = stepPosition(state.position, delta, song.steps.length);
    if (index >= 0) jump(index, force);
  }

  function startLearning(dir) {
    stopLearning();
    if (!midi) { fsMessage.textContent = 'MIDI is not available, so a footswitch can’t be learned.'; return; }
    state.learning = dir;
    fsMessage.textContent = '';
    state.learnTimer = setTimeout(() => {
      stopLearning();
      fsMessage.textContent = 'Nothing came in. The Korg’s switch may be set to Off or to a function it does not send '
        + 'over MIDI. Try the DAMPER jack, a USB MIDI foot controller, or a USB page-turner pedal (keys).';
      renderFootswitch();
    }, LEARN_TIMEOUT_MS);
    renderFootswitch();
  }

  function stopLearning() {
    clearTimeout(state.learnTimer);
    state.learning = null;
  }

  function onMidi(bytes) {
    midiIn.textContent = `Last MIDI received: ${describeMessage(bytes)}`;
    if (state.learning) {
      const binding = learnBinding(bytes);
      if (!binding) return;           // notes, Bank Select etc.: keep waiting
      const dir = state.learning;
      stopLearning();
      setData({ ...getData(), footswitch: { ...getData().footswitch, [dir]: binding } });
      fsMessage.textContent = `${dir === 'next' ? 'Next' : 'Previous'} is now ${describeBinding(binding)}.`;
      // A Program Up/Down switch has just moved the Korg to the neighbouring sound: put back what was playing.
      if (binding.kind === 'pc' && selection.current) selection.select(selection.current);
      renderFootswitch();
      return;
    }
    if (root.hidden) return;
    const fs = getData().footswitch;
    for (const [dir, delta] of [['next', 1], ['prev', -1]]) {
      if (!isPress(fs[dir], bytes)) continue;
      const now = performance.now();
      if (fs[dir].kind === 'pc' && now - selection.lastSentAt < ECHO_GUARD_MS) return;
      if (now - state.lastPressAt < DEBOUNCE_MS) return;
      state.lastPressAt = now;
      go(delta, fs[dir].kind === 'pc');
      return;
    }
  }

  // ---------------------------------------------------------------- events
  songList.addEventListener('click', e => {
    const item = e.target.closest('.song-item');
    if (item) openSong(item.dataset.id);
  });
  newBtn.addEventListener('click', createSong);
  empty.addEventListener('click', e => { if (e.target.closest('[data-action="new"]')) createSong(); });

  nameInput.addEventListener('input', () => {
    saveSong({ name: nameInput.value });
    const item = songList.querySelector(`.song-item.active .song-item-name`);
    if (item) item.textContent = nameInput.value;
  });
  nameInput.addEventListener('change', () => { saveSong({ name: nameInput.value.trim() || 'Untitled song' }); render(); });
  nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); stepsInput.focus(); } });

  deleteBtn.addEventListener('click', () => {
    const song = active();
    if (!song) return;
    if (!state.deleteArmed) {
      state.deleteArmed = true;
      render();
      setTimeout(() => { if (state.deleteArmed) { state.deleteArmed = false; render(); } }, 3000);
      return;
    }
    state.deleteArmed = false;
    state.position = -1;
    const rest = deleteSong(songs(), song.id);
    setData({ ...getData(), songs: rest, activeSong: rest[0]?.id ?? null });
    render();
  });

  stepsInput.addEventListener('input', () => {
    const { steps, invalid } = parseSteps(stepsInput.value);
    if (state.position >= steps.length) state.position = steps.length - 1;
    saveSong({ steps });
    showParseResult(invalid);
    renderSteps(active());
    renderLcd();
    songList.querySelector('.song-item.active .song-item-count').textContent = String(steps.length);
  });
  stepsInput.addEventListener('change', () => render());
  stepsInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); stepsInput.blur(); } });

  addCurrentBtn.addEventListener('click', () => {
    const song = active();
    if (!song || !selection.current) return;
    saveSong({ steps: [...song.steps, selection.current] });
    render();
  });

  stepsStrip.addEventListener('click', e => {
    const step = e.target.closest('.step');
    if (step) jump(Number(step.dataset.index), true);
  });
  prevBtn.addEventListener('click', () => go(-1));
  nextBtn.addEventListener('click', () => go(1));

  for (const dir of ['next', 'prev']) {
    fsRows[dir].learn.addEventListener('click', () => {
      if (state.learning === dir) { stopLearning(); fsMessage.textContent = ''; renderFootswitch(); } else startLearning(dir);
    });
    fsRows[dir].clear.addEventListener('click', () => {
      setData({ ...getData(), footswitch: { ...getData().footswitch, [dir]: null } });
      renderFootswitch();
    });
  }

  document.addEventListener('keydown', e => {
    if (root.hidden) return;
    if (e.key === 'Escape' && state.learning) { stopLearning(); fsMessage.textContent = ''; renderFootswitch(); return; }
    if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const next = NEXT_KEYS.has(e.key);
    const prev = PREV_KEYS.has(e.key);
    const digit = /^[1-9]$/.test(e.key);
    if (!next && !prev && !digit) return;
    e.preventDefault();             // also stops Space from "clicking" a focused button a second time
    if (e.repeat) return;           // holding a key (or a pedal that auto-repeats) moves one step only
    if (next) go(1);
    else if (prev) go(-1);
    else jump(Number(e.key) - 1, true);
  });

  selection.subscribe(() => render());
  midi?.listen(onMidi);
  render();

  return { refresh: render };
}
