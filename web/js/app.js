// Bootstraps the page: MIDI access, saved data, header controls, the view tabs, and the panels.

import { COMBIS } from '../data/combis.js';
import { requestAccess, MidiController } from './midi.js';
import { loadData, saveData } from './store.js';
import { createSelection } from './selection.js';
import { mountCombiPanel } from './ui/combi-panel.js';
import { mountSongPanel } from './ui/song-panel.js';
import { mountLayerPanel } from './ui/layer-panel.js';
import { mountProgramPanel } from './ui/program-panel.js';
import { mountListenPanel } from './ui/listen-panel.js';
import { createAudioInput } from './audio/audio-input.js';
import { createPlayer } from './ui/player.js';
import { createNamesReader } from './program-names.js';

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
const playBtn = document.getElementById('play-toggle');

function showStatus(status) {
  statusEl.dataset.status = status;
  statusEl.textContent = STATUS_TEXT[status] ?? status;
}

for (let ch = 1; ch <= 16; ch++) channelSelect.add(new Option(String(ch), String(ch)));
channelSelect.value = String(data.channel);

let midi = null;

// The one place that changes the Korg's sound (and its mode), shared by all panels: built in start(), once SysEx
// permission is known.
let selection = null;

const tabs = [...document.querySelectorAll('.tab')];
const views = {
  combis: document.getElementById('panel-root'),
  programs: document.getElementById('programs-root'),
  songs: document.getElementById('songs-root'),
  layers: document.getElementById('layers-root'),
  listen: document.getElementById('listen-root'),
};
const panels = {};

function showView(view) {
  if (!views[view]) view = 'combis';   // a page without that tab (the self-tests)
  for (const [name, root] of Object.entries(views)) if (root) root.hidden = name !== view;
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
  selection = createSelection({ getMidi: () => midi, getData, setData, sysex,
    setNotice: t => { if (noticeEl) noticeEl.textContent = t; } });
  if (midi && sysex) selection.checkMode();   // Program mode is switched back on the first Combination
  // The Layers switch and Discard change which Combinations play my version: the ✎ marks elsewhere follow.
  const onLayersChanged = () => { panels.combis?.refresh(); panels.songs?.refresh(); };
  const namesReader = createNamesReader({ getMidi: () => midi, sysex, getData, setData });
  const audioInput = createAudioInput({ getData, setData });
  const player = createPlayer(document.body, { combis: COMBIS, getData, midi, selection, audioInput });
  playBtn?.addEventListener('click', () => player.toggle());
  const deps = { combis: COMBIS, getData, setData, midi, selection, sysex, onLayersChanged, namesReader, audioInput, player };
  panels.combis = mountCombiPanel(views.combis, deps);
  panels.programs = mountProgramPanel(views.programs, deps);
  panels.songs = mountSongPanel(views.songs, deps);
  panels.layers = mountLayerPanel(views.layers, deps);
  if (views.listen) panels.listen = mountListenPanel(views.listen, deps);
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
