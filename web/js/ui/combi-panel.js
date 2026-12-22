// Combination browser panel: LCD "now playing" strip, bank buttons, search, favourites, the grid, rename,
// keyboard navigation, syncing names from the Korg, and names export/import.
// Future panels follow the same shape: mountXxxPanel(root, deps) -> { refresh() }.

import { BANKS, parseCombiId } from '../korg.js';
import { stepCombi, displayName, filterCombis, baseName, displayCategory, isSynced, isMine } from '../nav.js';
import { setRename, toggleFavourite, exportData, importData, setKorgCategories, setKorgBank } from '../store.js';
import { syncNames } from '../korg-sync.js';
import { newSong, songId, nextSongName, addToSong } from '../setlist.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = n => String(n).padStart(2, '0');
// "19 Dec 19:10", local time.
function shortTime(iso) {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
const SECONDS_PER_BANK = 20;
const estimate = banks => (banks * SECONDS_PER_BANK >= 60 ? `~${Math.round(banks * SECONDS_PER_BANK / 60)} min`
  : `~${banks * SECONDS_PER_BANK} s`);
const NO_SYSEX = 'Reading names needs full MIDI control (SysEx). Click the icon left of the address bar → Site permissions → '
  + 'allow "MIDI devices" (full control), then reload the page.';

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

export function mountCombiPanel(root, { combis, getData, setData, selection, midi = null, sysex = false,
  openLayers, namesReader, onLayersChanged = () => {}, player = null }) {
  const byId = new Map(combis.map(c => [c.id, c]));
  const state = {
    bank: parseCombiId(getData().lastSelected)?.bank ?? 'A',
    query: '',
    favouritesOnly: false,
    current: null,      // selected in this session (the Korg can't tell us what it is playing)
    focused: getData().lastSelected ?? `${parseCombiId(getData().lastSelected)?.bank ?? 'A'}000`,
    editing: null,
    syncing: false,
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
  const syncOpenBtn = el('button', { type: 'button', className: 'quiet sync-open', title: 'Read the combination names from the Korg into the app. Nothing on the Korg is changed.' }, 'Read names from Korg');
  const exportBtn = el('button', { type: 'button', className: 'quiet' }, 'Export names');
  const importBtn = el('button', { type: 'button', className: 'quiet' }, 'Import names');
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const message = el('p', { className: 'message', role: 'status' });

  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'banks', role: 'group', 'aria-label': 'Combination bank' }, ...bankButtons),
    favButton, search,
    el('div', { className: 'file-actions' }, syncOpenBtn, exportBtn, importBtn, fileInput));

  const bankBoxes = BANKS.map(b => el('input', { type: 'checkbox', className: 'sync-bank', checked: true, dataset: { bank: b } }));
  const syncEstimate = el('span', { className: 'sync-estimate' });
  const syncStart = el('button', { type: 'button', className: 'sync-start' }, 'Start');
  const syncCancel = el('button', { type: 'button', className: 'quiet sync-cancel' }, 'Cancel');
  const syncBanks = el('p', { className: 'sync-banks' });
  const syncProgress = el('p', { className: 'sync-progress', role: 'status' });
  const syncBar = el('section', { className: 'sync-bar', hidden: true, 'aria-label': 'Read names from Korg' },
    el('div', { className: 'sync-row' },
      el('span', { className: 'sync-title' }, 'Read names from Korg → app:'),
      ...bankBoxes.map((box, i) => el('label', { className: 'sync-choice' }, box, ` Bank ${BANKS[i]}`)),
      syncEstimate, syncStart, syncCancel),
    el('p', { className: 'sync-note' }, 'Nothing on the Korg is changed.'), syncBanks, syncProgress);
  const korgStatus = el('p', { className: 'korg-status' });
  const summary = el('p', { className: 'summary' });
  const grid = el('div', { className: 'grid', role: 'list' });

  root.replaceChildren(lcd, toolbar, syncBar, korgStatus, message, summary, grid);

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
    const category = displayCategory(c, data);
    if (!data.renames[c.id]) lcdMeta.textContent = category;
    else lcdMeta.textContent = `${category}  ·  ${isSynced(c.bank, data) ? 'Korg' : 'factory'} name: ${baseName(c, data)}`;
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
      isMine(c.id, data) ? el('span', { className: 'mine-mark', title: 'My version' }, '✎') : '',
      el('span', { className: 'cat' }, displayCategory(c, data)),
      renamed ? el('span', { className: 'factory' }, `(${baseName(c, data)})`) : '',
    ];
    // While renaming, the cell is not a button: clicks in the text box must not change the sound.
    const pick = editing
      ? el('div', { className: 'pick editing', dataset: { id: c.id } }, ...parts)
      : el('button', {
        type: 'button', className: 'pick', title: 'Double-click for layers · Right-click for options', dataset: { id: c.id }, tabIndex: c.id === state.focused ? 0 : -1,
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
    renderKorgStatus();
    const input = grid.querySelector('input.rename');
    if (input) { input.focus(); input.select(); }
  }

  function renderKorgStatus() {
    const banks = getData().korg.banks;
    const synced = BANKS.filter(b => banks[b]);
    if (!synced.length) {
      korgStatus.textContent = 'Showing factory names, not your Korg’s – press Read names from Korg';
    } else {
      const latest = synced.map(b => banks[b].syncedAt).sort().at(-1);
      korgStatus.textContent = `Names from your Korg: ${synced.join(', ')} · read ${shortTime(latest)}`;
    }
    syncBanks.textContent = BANKS.map(b => `${b}: ${banks[b] ? `read ${shortTime(banks[b].syncedAt)}` : 'never'}`).join(' · ');
    renderSyncControls();
  }

  function renderSyncControls() {
    const chosen = bankBoxes.filter(b => b.checked).length;
    syncEstimate.textContent = chosen ? estimate(chosen) : '';
    syncStart.disabled = state.syncing || namesReader?.running || !chosen || !sysex;
    for (const box of bankBoxes) box.disabled = state.syncing;
    syncCancel.disabled = state.syncing;
  }

  function showSyncText(text, isError = false) {
    syncProgress.textContent = text;
    syncProgress.classList.toggle('error', isError);
  }

  function openSync() {
    syncBar.hidden = false;
    syncCancel.textContent = 'Cancel';
    showSyncText(sysex ? '' : NO_SYSEX, !sysex);
    renderKorgStatus();
  }

  async function startSync() {
    const banks = bankBoxes.filter(b => b.checked).map(b => b.dataset.bank);
    if (!banks.length || !sysex || state.syncing || namesReader?.running) return;
    state.syncing = true;
    renderSyncControls();
    let count = 0;
    const result = midi
      ? await syncNames(midi, {
        channel: midi.channel,
        banks,
        timeouts: globalThis.SYNC_TIMEOUTS,     // test hook (ui-selftest); undefined in normal use
        onProgress: text => showSyncText(text),
        onCategories: names => setData(setKorgCategories(getData(), names)),
        onBank: (bank, list, syncedAt) => { count += list.length; setData(setKorgBank(getData(), bank, list, syncedAt)); refreshAfterSync(); },
      })
      : { synced: [], error: 'No MIDI connection: check the port shown at the top.' };
    state.syncing = false;
    if (result.error) {
      const done = result.synced.length ? ` Read before the problem: bank ${result.synced.join(', ')}.` : '';
      showSyncText(`${result.error}${done}`, true);
    } else {
      showSyncText(`Read banks ${result.synced.join(', ')} (${count} names).`);
    }
    syncCancel.textContent = 'Close';
    refreshAfterSync();
  }

  // Rebuilding the grid would throw away a rename being typed; then only the status lines are updated (the grid is
  // rebuilt when the rename ends).
  function refreshAfterSync() {
    if (state.editing) renderKorgStatus();
    else render();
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
  function select(id) {
    return selection.select(id);
  }

  // Also called when another panel (Songs) changes the sound.
  function markCurrent(id) {
    state.current = id;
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
    if (btn.classList.contains('pick')) { state.focused = id; if (e.detail < 2) select(id); }
    else if (btn.classList.contains('star')) { setData(toggleFavourite(getData(), id)); render(); focusCell(id); }
    else if (btn.classList.contains('edit')) startRename(id);
  });
  grid.addEventListener('dblclick', e => {
    const pick = e.target.closest('button.pick');
    if (pick && !state.editing) openLayers(pick.dataset.id);
  });
  const menu = el('div', { className: 'combi-menu', popover: 'auto', role: 'group', 'aria-label': 'Combination actions' });
  root.append(menu);
  grid.addEventListener('contextmenu', e => {
    const pick = e.target.closest('.cell')?.querySelector('button.pick');
    if (!pick || state.editing) return;
    e.preventDefault();
    const id = pick.dataset.id;
    state.focused = id;
    pick.focus({ preventScroll: true });
    openSub = null;
    menu.replaceChildren(
      el('strong', {}, id + ' · ' + displayName(byId.get(id), getData())),
      ...(player ? [menuAction(`▶  Play ${id} – hear it on the PC`, async () => { player.open(); await select(id); })] : []),
      menuAction('View layers', () => openLayers(id)),
      songsItem(id),
      menuAction('Rename', () => startRename(id)));
    menu.showPopover();
    const rect = pick.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(e.clientX || rect.left, innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(e.clientY || rect.bottom, innerHeight - menu.offsetHeight)) + 'px';
    menu.querySelector('button').focus();
  });
  let openSub = null;   // the "Add to song" list of the open menu: closes when focus moves to another item
  menu.addEventListener('focusin', e => { if (openSub && !openSub.wrap.contains(e.target)) openSub.hide(); });
  function menuAction(label, run) {
    const button = el('button', { type: 'button' }, label);
    button.onclick = () => { menu.hidePopover(); run(); };
    return button;
  }
  // "Add to song ▸" opens a list of the songs plus "+ New song". With no songs yet it is a single item that makes
  // one ("Song 1") holding this combination.
  function songsItem(id) {
    const list = getData().songs;
    if (!list.length) return menuAction('Add to a new song', () => addToSongs(id, null));
    const sub = el('div', { className: 'combi-submenu', role: 'group', 'aria-label': 'Add to song', hidden: true },
      ...list.map(song => menuAction(`${song.name}   · ${song.steps.length} step${song.steps.length === 1 ? '' : 's'}`,
        () => addToSongs(id, song.id))),
      menuAction('+ New song', () => addToSongs(id, null)));
    const opener = el('button', { type: 'button', className: 'has-sub', 'aria-haspopup': 'true', 'aria-expanded': 'false' },
      'Add to song');
    const wrap = el('div', { className: 'menu-sub' }, opener, sub);
    let closing = null;   // a short grace period, so the pointer can cross the gap between the menu and the list
    const show = focusFirst => {
      clearTimeout(closing);
      sub.hidden = false;
      opener.setAttribute('aria-expanded', 'true');
      sub.classList.remove('flip');
      sub.style.top = '';
      if (sub.getBoundingClientRect().right > innerWidth) sub.classList.add('flip');
      const below = sub.getBoundingClientRect().bottom - innerHeight;
      if (below > 0) sub.style.top = `${-below - 4}px`;
      if (focusFirst) sub.querySelector('button').focus();
    };
    const hide = () => { clearTimeout(closing); sub.hidden = true; opener.setAttribute('aria-expanded', 'false'); };
    opener.onclick = () => (sub.hidden ? show(true) : hide());
    wrap.addEventListener('pointerenter', () => show(false));
    wrap.addEventListener('pointerleave', () => { closing = setTimeout(hide, 300); });
    openSub = { wrap, hide };
    opener.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); show(true); }
    });
    sub.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); hide(); opener.focus(); return; }
      if (e.key === 'Tab') { menu.hidePopover(); return; }
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const items = [...sub.querySelectorAll('button')];
      items.at((items.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1)) % items.length).focus();
    });
    return wrap;
  }
  function addToSongs(id, target) {
    const data = getData();
    let songs = data.songs;
    let activeSong = data.activeSong;
    if (!target) {
      target = songId();
      songs = [...songs, newSong(target, nextSongName(songs))];
      if (!songs.some(s => s.id === activeSong)) activeSong = target;
    }
    songs = addToSong(songs, target, id);
    setData({ ...data, songs, activeSong });
    const song = songs.find(s => s.id === target);
    showMessage(`Added ${id} to “${song.name}” as step ${song.steps.length}. Play it from the Songs tab.`);
  }
  menu.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Tab') { menu.hidePopover(); return; }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll(':scope > button, :scope > .menu-sub > button')];
    items.at((items.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1)) % items.length).focus();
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
  syncOpenBtn.addEventListener('click', openSync);
  syncStart.addEventListener('click', startSync);
  syncCancel.addEventListener('click', () => { if (!state.syncing) syncBar.hidden = true; });
  for (const box of bankBoxes) box.addEventListener('change', renderSyncControls);
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const imported = importData(await file.text());
      // Keep this PC's MIDI port/channel and what was read from the Korg (names, sound names); take renames,
      // favourites, songs, layers and last selection from the file.
      const current = getData();
      setData({ ...imported, port: current.port, channel: current.channel, korg: current.korg, programs: current.programs });
      showMessage(`Names imported from ${file.name}.`);
      render();
      onLayersChanged();   // the file's layers change the ✎ marks in the other panels
    } catch (err) {
      showMessage(`${err.message} Your current names are unchanged.`, true);
    }
  });

  selection.subscribe(markCurrent);

  document.addEventListener('keydown', e => {
    if (root.hidden) return;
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

  namesReader?.subscribe(refreshAfterSync);
  return { refresh: render, get syncing() { return state.syncing; } };
}
