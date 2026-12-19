// Bootstraps the page: MIDI access, saved data, header controls, the view tabs, and the panels.

import { COMBIS } from '../data/combis.js';
import { requestAccess, MidiController } from './midi.js';
import { loadData, saveData } from './store.js';
import { parseCombiId } from './korg.js';
import { isMine } from './nav.js';
import { applyOverrides } from './layers.js';
import { currentCombiDump } from './korg-sysex.js';
import { liveReply } from './korg-live.js';
import { mountCombiPanel } from './ui/combi-panel.js';
import { mountSongPanel } from './ui/song-panel.js';
import { mountLayerPanel } from './ui/layer-panel.js';

const STATUS_TEXT = {
  starting: 'Starting…',
  unsupported: 'Use Edge or Chrome',
  denied: 'MIDI permission denied',
  'no-port': 'QUAD-CAPTURE not found',
  busy: 'Port busy – close other MIDI programs',
  ready: 'Ready',
};

const storage = window.localStorage;
let data = loadData(storage);
const getData = () => data;
const setData = next => { data = next; saveData(storage, data); };

const portSelect = document.getElementById('port-select');
const channelSelect = document.getElementById('channel-select');
const statusEl = document.getElementById('status');
const panicBtn = document.getElementById('panic');
const noticeEl = document.getElementById('notice');

function showStatus(status) {
  statusEl.dataset.status = status;
  statusEl.textContent = STATUS_TEXT[status] ?? status;
}

for (let ch = 1; ch <= 16; ch++) channelSelect.add(new Option(String(ch), String(ch)));
channelSelect.value = String(data.channel);

let midi = null;

// The one place that changes the Korg's sound, shared by all panels so they agree on what is playing.
// `current` is only what this session selected: the Korg can't report what it is playing.
const selection = {
  current: null,
  pending: null,     // the newest selection still waiting for the port: queued edits of `current` must not go out
  lastSentAt: -Infinity,
  listeners: new Set(),
  seq: 0,
  async select(id) {
    const { bank, number } = parseCombiId(id);
    const seq = ++this.seq;
    if (noticeEl) noticeEl.textContent = '';
    if (!midi) return false;
    // "My version" goes out in the same burst as the Program Change; the wait for the Korg's answer is registered first.
    let dump = null;
    if (isMine(id, data)) {
      try {
        const { base, overrides } = data.layers[id];
        dump = currentCombiDump(midi.channel, applyOverrides(base, overrides));
      } catch { dump = null; }   // can't be built: play the original
    }
    const live = dump ? liveReply(midi, midi.channel) : null;
    this.pending = id;   // set before awaiting: from here on no edit of another Combination is sent
    const sent = await midi.selectCombi(bank, number, dump ? [dump] : []);
    if (seq === this.seq) this.pending = null;
    if (!sent) return false;   // the header status explains why
    this.current = id;
    this.lastSentAt = performance.now();
    setData({ ...data, lastSelected: id });
    live?.then(r => {
      if (!r.ok && seq === this.seq && noticeEl) noticeEl.textContent = `${id}: my version not loaded – playing the original`;
    });
    for (const fn of this.listeners) fn(id, live);
    return true;
  },
  subscribe(fn) { this.listeners.add(fn); },
};

const tabs = [...document.querySelectorAll('.tab')];
const views = {
  combis: document.getElementById('panel-root'),
  songs: document.getElementById('songs-root'),
  layers: document.getElementById('layers-root'),
};
const panels = {};

function showView(view) {
  for (const [name, root] of Object.entries(views)) root.hidden = name !== view;
  for (const t of tabs) {
    const on = t.dataset.view === view;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  }
  if (data.view !== view) setData({ ...data, view });
  panels[view]?.refresh();
}
for (const t of tabs) t.addEventListener('click', () => showView(t.dataset.view));

function renderPorts() {
  const outputs = midi ? midi.outputs() : [];
  portSelect.replaceChildren(...outputs.map(o => new Option(o.name, o.id)));
  if (!outputs.length) portSelect.add(new Option('No MIDI outputs', ''));
  portSelect.value = midi?.portId ?? '';
  portSelect.disabled = !outputs.length;
}

async function start() {
  const { access, status, sysex } = await requestAccess();
  if (status !== 'ok') {
    showStatus(status);
    renderPorts();
  } else {
    midi = new MidiController(access, {
      savedPortId: data.port,
      channel: data.channel,
      onChange: () => { if (midi) { showStatus(midi.status); renderPorts(); } },
    });
    showStatus(midi.status);
    renderPorts();
  }
  // The Layers switch and Discard change which Combinations play my version: the ✎ marks elsewhere follow.
  const onLayersChanged = () => { panels.combis?.refresh(); panels.songs?.refresh(); };
  const deps = { combis: COMBIS, getData, setData, midi, selection, sysex, onLayersChanged };
  panels.combis = mountCombiPanel(views.combis, deps);
  panels.songs = mountSongPanel(views.songs, deps);
  panels.layers = mountLayerPanel(views.layers, deps);
  showView(data.view);
}

portSelect.addEventListener('change', () => {
  if (!midi || !portSelect.value) return;
  midi.selectOutput(portSelect.value);
  setData({ ...data, port: portSelect.value });
});

channelSelect.addEventListener('change', () => {
  const ch = Number(channelSelect.value);
  midi?.setChannel(ch);
  setData({ ...data, channel: ch });
  panels.layers?.refresh();   // greyed lanes and zone colours depend on the channel
});

panicBtn.addEventListener('click', () => midi?.panic());

start();
