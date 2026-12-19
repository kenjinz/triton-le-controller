// Combination browser panel: LCD "now playing" strip, bank buttons, search, favourites, the grid, rename,
// keyboard navigation, and names export/import.
// Future panels follow the same shape: mountXxxPanel(root, deps) -> { refresh() }.

import { BANKS, parseCombiId } from '../korg.js';
import { stepCombi, displayName, filterCombis } from '../nav.js';
import { setRename, toggleFavourite, exportData, importData } from '../store.js';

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

export function mountCombiPanel(root, { combis, getData, setData, midi }) {
  const byId = new Map(combis.map(c => [c.id, c]));
  const state = {
    bank: parseCombiId(getData().lastSelected)?.bank ?? 'A',
    query: '',
    favouritesOnly: false,
    current: null,      // selected in this session (the Korg can't tell us what it is playing)
    focused: getData().lastSelected ?? `${parseCombiId(getData().lastSelected)?.bank ?? 'A'}000`,
    editing: null,
  };

  // ---------------------------------------------------------------- static structure
  const lcdId = el('span', { className: 'lcd-id' });
  const lcdName = el('span', { className: 'lcd-name' });
  const lcdMeta = el('span', { className: 'lcd-meta' });
  const lcd = el('section', { className: 'lcd', 'aria-live': 'polite', 'aria-label': 'Now playing' },
    lcdId, lcdName, lcdMeta);

  const bankButtons = BANKS.map(b => el('button', {
    type: 'button', className: 'bank', dataset: { bank: b }, title: `Bank ${b} (key ${BANKS.indexOf(b) + 1})`,
  }, el('span', { className: 'led', 'aria-hidden': 'true' }), b));
  const favButton = el('button', { type: 'button', className: 'fav-toggle', title: 'Show only favourites' }, '★ Favourites');
  const search = el('input', {
    type: 'search', className: 'search', placeholder: 'Search name or category  ( / )', 'aria-label': 'Search combinations',
  });
  const exportBtn = el('button', { type: 'button', className: 'quiet' }, 'Export names');
  const importBtn = el('button', { type: 'button', className: 'quiet' }, 'Import names');
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const message = el('p', { className: 'message', role: 'status' });

  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'banks', role: 'group', 'aria-label': 'Combination bank' }, ...bankButtons),
    favButton, search,
    el('div', { className: 'file-actions' }, exportBtn, importBtn, fileInput));
  const summary = el('p', { className: 'summary' });
  const grid = el('div', { className: 'grid', role: 'list' });

  root.replaceChildren(lcd, toolbar, message, summary, grid);

  // ---------------------------------------------------------------- rendering
  const visible = () => filterCombis(combis, state, getData());
  const filtering = () => state.query.trim() !== '' || state.favouritesOnly;

  function renderLcd() {
    const c = state.current && byId.get(state.current);
    lcd.classList.toggle('empty', !c);
    if (!c) {
      lcdId.textContent = '';
      lcdName.textContent = 'Pick a combination';
      lcdMeta.textContent = 'Click a name below, or use the arrow keys and Enter';
      return;
    }
    const data = getData();
    lcdId.textContent = c.id;
    lcdName.textContent = displayName(c, data);
    lcdMeta.textContent = data.renames[c.id] ? `${c.category}  ·  factory name: ${c.name}` : c.category;
  }

  function renderCell(c, data) {
    const renamed = Boolean(data.renames[c.id]);
    const fav = data.favourites.includes(c.id);
    const editing = state.editing === c.id;
    const parts = [
      el('span', { className: 'num' }, c.id),
      editing
        ? el('input', { className: 'rename', value: displayName(c, data), maxLength: 24, 'aria-label': `New name for ${c.id}` })
        : el('span', { className: 'name' }, displayName(c, data)),
      el('span', { className: 'cat' }, c.category),
      renamed ? el('span', { className: 'factory' }, `(${c.name})`) : '',
    ];
    // While renaming, the cell is not a button: clicks in the text box must not change the sound.
    const pick = editing
      ? el('div', { className: 'pick editing', dataset: { id: c.id } }, ...parts)
      : el('button', {
        type: 'button', className: 'pick', dataset: { id: c.id }, tabIndex: c.id === state.focused ? 0 : -1,
      }, ...parts);
    const star = el('button', {
      type: 'button', className: `star${fav ? ' on' : ''}`, dataset: { id: c.id },
      'aria-pressed': String(fav), 'aria-label': `${fav ? 'Remove' : 'Add'} ${c.id} ${fav ? 'from' : 'to'} favourites`,
    }, fav ? '★' : '☆');
    const edit = el('button', {
      type: 'button', className: 'edit', dataset: { id: c.id }, 'aria-label': `Rename ${c.id}`, title: 'Rename (F2)',
    }, '✎');
    return el('div', {
      className: `cell${c.id === state.current ? ' current' : ''}${renamed ? ' renamed' : ''}`, role: 'listitem',
    }, pick, star, edit);
  }

  function render() {
    const data = getData();
    const list = visible();
    if (list.length && !list.some(c => c.id === state.focused)) state.focused = list[0].id;
    grid.replaceChildren(...list.map(c => renderCell(c, data)));
    for (const b of bankButtons) {
      const active = !filtering() && b.dataset.bank === state.bank;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    }
    favButton.classList.toggle('active', state.favouritesOnly);
    favButton.setAttribute('aria-pressed', String(state.favouritesOnly));
    summary.textContent = filtering()
      ? (list.length ? `${list.length} match${list.length === 1 ? '' : 'es'} across banks A–C` : emptyText())
      : `Bank ${state.bank}  ·  ${list.length} combinations`;
    renderLcd();
    const input = grid.querySelector('input.rename');
    if (input) { input.focus(); input.select(); }
  }

  function emptyText() {
    if (state.favouritesOnly && !getData().favourites.length) return 'No favourites yet. Click ☆ on a combination to add it.';
    return 'No combinations match. Try another word or clear the search.';
  }

  function focusCell(id) {
    state.focused = id;
    const target = grid.querySelector(`.pick[data-id="${id}"]`);
    if (!target) return;
    for (const p of grid.querySelectorAll('.pick[tabindex="0"]')) p.tabIndex = -1;
    target.tabIndex = 0;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle('error', isError);
  }

  // ---------------------------------------------------------------- actions
  async function select(id) {
    const { bank, number } = parseCombiId(id);
    if (!midi || !(await midi.selectCombi(bank, number))) return;   // the header status explains why
    state.current = id;
    setData({ ...getData(), lastSelected: id });
    for (const cell of grid.querySelectorAll('.cell.current')) cell.classList.remove('current');
    grid.querySelector(`.pick[data-id="${id}"]`)?.parentElement.classList.add('current');
    renderLcd();
  }

  function setBank(bank) {
    state.bank = bank;
    state.query = '';
    search.value = '';
    state.favouritesOnly = false;
    render();
  }

  function startRename(id) {
    state.editing = id;
    state.focused = id;
    render();
  }

  function finishRename(commit) {
    const input = grid.querySelector('input.rename');
    const id = state.editing;
    if (!id) return;
    state.editing = null;
    if (commit && input) setData(setRename(getData(), id, input.value));
    render();
    focusCell(id);
  }

  function move(delta) {
    const list = visible();
    if (!list.length) return;
    if (!filtering() && Math.abs(delta) === 1) {
      const next = stepCombi(state.focused, delta);
      const nextBank = parseCombiId(next).bank;
      if (nextBank !== state.bank) { state.bank = nextBank; state.focused = next; render(); }
      focusCell(next);
      return;
    }
    const i = Math.max(0, list.findIndex(c => c.id === state.focused));
    const j = Math.min(list.length - 1, Math.max(0, i + delta));
    focusCell(list[j].id);
  }

  const columns = () => getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;

  // ---------------------------------------------------------------- events
  grid.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.classList.contains('pick')) { state.focused = id; select(id); }
    else if (btn.classList.contains('star')) { setData(toggleFavourite(getData(), id)); render(); focusCell(id); }
    else if (btn.classList.contains('edit')) startRename(id);
  });
  grid.addEventListener('dblclick', e => {
    const pick = e.target.closest('button.pick');
    if (pick && !state.editing) startRename(pick.dataset.id);
  });
  grid.addEventListener('focusin', e => {
    const pick = e.target.closest('.pick');
    if (pick) state.focused = pick.dataset.id;
  });
  grid.addEventListener('keydown', e => {
    if (!e.target.classList.contains('rename')) return;
    if (e.key === 'Enter') { e.preventDefault(); finishRename(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishRename(false); }
    e.stopPropagation();
  });
  grid.addEventListener('focusout', e => {
    if (e.target.classList.contains('rename') && state.editing) finishRename(true);
  });

  for (const b of bankButtons) b.addEventListener('click', () => setBank(b.dataset.bank));
  favButton.addEventListener('click', () => { state.favouritesOnly = !state.favouritesOnly; render(); });
  search.addEventListener('input', () => { state.query = search.value; render(); });
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape') { search.value = ''; state.query = ''; render(); }
    if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); focusCell(state.focused); }
  });

  exportBtn.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([exportData(getData())], { type: 'application/json' }));
    el('a', { href: url, download: 'triton-le-names.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage('Names exported to triton-le-names.json.');
  });
  importBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const imported = importData(await file.text());
      // Keep this PC's MIDI port/channel; take names, favourites and last selection from the file.
      const current = getData();
      setData({ ...imported, port: current.port, channel: current.channel });
      showMessage(`Names imported from ${file.name}.`);
      render();
    } catch (err) {
      showMessage(`${err.message} Your current names are unchanged.`, true);
    }
  });

  document.addEventListener('keydown', e => {
    const typing = e.target.matches('input, select, textarea');
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; }   // holding Enter selects once
    if ((e.key === '/' && !typing) || (e.key === 'f' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault(); search.focus(); search.select(); return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case 'ArrowRight': e.preventDefault(); move(1); break;
      case 'ArrowLeft': e.preventDefault(); move(-1); break;
      case 'ArrowDown': e.preventDefault(); move(columns()); break;
      case 'ArrowUp': e.preventDefault(); move(-columns()); break;
      case '1': case '2': case '3': setBank(BANKS[Number(e.key) - 1]); focusCell(`${state.bank}000`); break;
      case 'F2': e.preventDefault(); startRename(state.focused); break;
      case 'Enter':
        // Only when nothing is focused; a focused button (cell, Stop all notes, Export...) handles its own Enter.
        if (e.target === document.body || e.target === document.documentElement) { e.preventDefault(); select(state.focused); }
        break;
    }
  });

  render();
  // Scroll to where the user left off, without claiming that is what the Korg is playing.
  grid.querySelector(`.pick[data-id="${state.focused}"]`)?.scrollIntoView({ block: 'center' });

  return { refresh: render };
}
