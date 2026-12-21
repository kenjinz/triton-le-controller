// Programs tab: try single sounds. Clicking a tile switches the Korg to Program mode and plays that program.
// Top line, bank buttons A–D, search, reading the sound names (shared with the Layers tab), and the grid.
// Shape: mountProgramPanel(root, { getData, setData, midi, selection, sysex, namesReader }) -> { refresh() }.

import { PROGRAM_BANKS } from '../korg.js';
import { filterPrograms } from '../programs.js';
import { programLabel } from '../layers.js';
import { hasProgramNames } from '../program-names.js';
import { openContextMenu } from './context-menu.js';

const NO_SYSEX = 'Trying sounds needs full MIDI control (SysEx). Click the icon left of the address bar → Site permissions → '
  + 'allow "MIDI devices" (full control), then reload the page.';
const NO_MIDI = 'No MIDI connection: check the port shown at the top.';
const NAMES_TITLE = 'Read the sound names (banks A–D) from the Korg into the app, about 1.5 min. Nothing on the Korg is changed.';
const IDLE = 'Click a sound to try it (the Korg switches to Program mode)';
const pad3 = n => String(n).padStart(3, '0');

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

export function mountProgramPanel(root, { getData, midi = null, selection, sysex = false, namesReader, player = null }) {
  const state = { bank: selection.currentProgram?.bank ?? 'A', query: '' };

  // ---------------------------------------------------------------- static structure
  const topLine = el('span', { className: 'program-top' });
  const lcd = el('section', { className: 'lcd program-lcd', 'aria-live': 'polite', 'aria-label': 'Now playing' }, topLine);

  const bankButtons = PROGRAM_BANKS.map(b => el('button', {
    type: 'button', className: 'bank', dataset: { bank: b }, title: `Program bank ${b}`,
  }, el('span', { className: 'led', 'aria-hidden': 'true' }), b));
  const search = el('input', { type: 'search', className: 'search', placeholder: 'Search sound name', 'aria-label': 'Search sounds' });
  const readAgain = el('button', { type: 'button', className: 'quiet read-again', title: NAMES_TITLE }, 'Read names again');
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'banks', role: 'group', 'aria-label': 'Program bank' }, ...bankButtons),
    search, el('div', { className: 'file-actions' }, readAgain));

  const readNames = el('button', { type: 'button', className: 'read-names read-names-big', title: NAMES_TITLE },
    'Read sound names from Korg');
  const namesStatus = el('span', { className: 'names-status', role: 'status' });
  const namesRow = el('div', { className: 'program-names' }, readNames, namesStatus);
  const message = el('p', { className: 'message' });
  const summary = el('p', { className: 'summary' });
  const grid = el('div', { className: 'grid', role: 'list' });

  root.replaceChildren(lcd, toolbar, namesRow, message, summary, grid);

  // ---------------------------------------------------------------- rendering
  const filtering = () => state.query.trim() !== '';
  const playing = () => (selection.mode === 'program' ? selection.currentProgram : null);

  function renderTop() {
    const p = playing();
    if (p) topLine.textContent = `Program mode · ${programLabel(PROGRAM_BANKS.indexOf(p.bank), p.number, getData().programs)}`;
    else topLine.textContent = selection.mode === 'program' ? 'Program mode' : IDLE;
    lcd.classList.toggle('empty', !p);
  }

  function render() {
    const data = getData();
    const list = filterPrograms(data.programs, state);
    const p = playing();
    const disabled = !midi || !sysex || namesReader.running;
    grid.replaceChildren(...list.map(({ bank, number, label }) => {
      const id = `${bank}${pad3(number)}`;
      const current = p && p.bank === bank && p.number === number;
      return el('div', { className: `cell${current ? ' current' : ''}`, role: 'listitem' },
        el('button', { type: 'button', className: 'prog', dataset: { id, bank, number: String(number) }, disabled },
          el('span', { className: 'num' }, id), el('span', { className: 'name' }, label.slice(id.length + 1))));
    }));
    for (const b of bankButtons) {
      const active = !filtering() && b.dataset.bank === state.bank;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    }
    summary.textContent = filtering()
      ? (list.length ? `${list.length} match${list.length === 1 ? '' : 'es'} across banks A–D`
        : 'No sounds match. Try another word or clear the search.')
      : `Bank ${state.bank}  ·  128 sounds`;

    const canRead = Boolean(midi && sysex);
    const named = hasProgramNames(data);
    readNames.hidden = !canRead || named;
    readAgain.hidden = !canRead || !named;
    readNames.disabled = readAgain.disabled = namesReader.running;
    namesStatus.textContent = namesReader.text;
    namesStatus.hidden = !namesReader.text;
    namesStatus.classList.toggle('error', namesReader.error);
    namesRow.hidden = readNames.hidden && namesStatus.hidden;

    message.textContent = !sysex ? NO_SYSEX : !midi ? NO_MIDI : '';
    message.classList.toggle('error', !canRead);
    renderTop();
  }

  // ---------------------------------------------------------------- events
  grid.addEventListener('click', async e => {
    const btn = e.target.closest('button.prog');
    if (!btn || btn.disabled) return;
    await selection.selectProgram(btn.dataset.bank, Number(btn.dataset.number));
    render();   // a refused switch changes nothing the subscribers hear about
  });
  grid.addEventListener('contextmenu', e => {
    const btn = e.target.closest('button.prog');
    if (!btn) return;
    const { id, bank } = btn.dataset, number = Number(btn.dataset.number);
    openContextMenu(e, [
      { label: `▶  Play ${id} – hear it on the PC`, className: 'menu-play', disabled: !player || btn.disabled,
        action: async () => { player.open(); await selection.selectProgram(bank, number); render(); } },
      { label: `Select ${id} on the Korg`, disabled: btn.disabled, action: async () => { await selection.selectProgram(bank, number); render(); } },
    ]);
  });
  for (const b of bankButtons) {
    b.addEventListener('click', () => { state.bank = b.dataset.bank; state.query = ''; search.value = ''; render(); });
  }
  search.addEventListener('input', () => { state.query = search.value; render(); });
  search.addEventListener('keydown', e => { if (e.key === 'Escape') { search.value = ''; state.query = ''; render(); } });
  readNames.addEventListener('click', () => namesReader.read());
  readAgain.addEventListener('click', () => namesReader.read());

  selection.subscribe(render);
  namesReader.subscribe(render);

  render();
  return { refresh: render };
}
