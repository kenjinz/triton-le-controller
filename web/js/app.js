// Bootstraps the page: MIDI access, saved data, header controls, the view tabs, and the panels.

import { COMBIS } from '../data/combis.js';
import { requestAccess, MidiController } from './midi.js';
import { loadData, saveData, setTheme } from './store.js';
import { createSelection } from './selection.js';
import { mountCombiPanel } from './ui/combi-panel.js';
import { mountSongPanel } from './ui/song-panel.js';
import { mountLayerPanel } from './ui/layer-panel.js';
import { mountProgramPanel } from './ui/program-panel.js';
import { mountListenPanel } from './ui/listen-panel.js';
import { createAudioInput } from './audio/audio-input.js';
import { createPlayer } from './ui/player.js';
import { connectConfig } from './config.js';
import { createNamesReader, nameBanks } from './program-names.js';
import { watchTheme, toggledChoice } from './theme.js';

const STATUS_TEXT = {
  starting: 'Starting…',
  unsupported: 'Use Chrome or Edge',
  denied: 'MIDI permission denied',
  'no-port': 'QUAD-CAPTURE not found',
  busy: 'Port busy – close other MIDI programs',
  ready: 'Ready',
};

const storage = window.localStorage;
const configStatus = document.getElementById('config-status');
const refreshNames = document.getElementById('refresh-names');
const summary = document.getElementById('names-summary');
const config = configStatus && await connectConfig(storage, (message, error = false) => {
  configStatus.textContent = message;
  configStatus.classList.toggle('error', error);
});
if (config) {
  window.addEventListener('pagehide', config.flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) config.flush(); });
}
let data = config?.data ?? loadData(storage);
const getData = () => data;
const setData = next => { data = next; if (config) config.save(data); else saveData(storage, data); };

const theme = watchTheme({ doc: document, media: window.matchMedia?.('(prefers-color-scheme: dark)'),
  getChoice: () => data.theme });
document.getElementById('theme-toggle')?.addEventListener('click', () => {
  setData(setTheme(data, toggledChoice(theme.shown())));
  theme.apply();
});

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
  const modeCheck = midi && sysex && selection.checkMode();   // Program mode is switched back on the first Combination
  // The Layers switch and Discard change which Combinations play my version: the ✎ marks elsewhere follow.
  const onLayersChanged = () => { panels.combis?.refresh(); panels.songs?.refresh(); };
  const namesReader = createNamesReader({ getMidi: () => midi, sysex, getData, setData });
  function openLayers(id) {
    if (selection.current !== id && selection.pending !== id) selection.select(id);
    showView('layers');
    panels.layers.open(id);
  }
  const audioInput = createAudioInput({ getData, setData });
  const player = createPlayer(document.body, { combis: COMBIS, getData, midi, selection, audioInput });
  playBtn?.addEventListener('click', () => player.toggle());
  const deps = { openLayers, combis: COMBIS, getData, setData, midi, selection, sysex, onLayersChanged, namesReader,
    audioInput, player };
  panels.combis = mountCombiPanel(views.combis, deps);
  panels.programs = mountProgramPanel(views.programs, deps);
  panels.songs = mountSongPanel(views.songs, deps);
  panels.layers = mountLayerPanel(views.layers, deps);
  if (views.listen) panels.listen = mountListenPanel(views.listen, deps);
  showView(data.view);
  if (refreshNames) {
    function renderSummary() {
      const { combinations, programs } = nameBanks(data);
      const count = 7 - combinations.length - programs.length;
      const dates = [...Object.values(data.korg.banks).map(b => b.syncedAt),
        ...Object.values(data.programs).map(b => b.readAt)];
      const latest = count ? new Date(Math.max(...dates.map(Date.parse))).toLocaleString() : '';
      summary.textContent = namesReader.text || (count
        ? `Names loaded · ${count}/7 banks · Last synced ${latest}` : 'No saved Korg names');
      summary.classList.toggle('error', namesReader.error);
      refreshNames.disabled = !sysex || !midi || namesReader.running;
      portSelect.disabled = !midi || !portSelect.options.length || namesReader.running;
      channelSelect.disabled = namesReader.running;
    }
    namesReader.subscribe(renderSummary);
    renderSummary();
    const read = all => {
      if (!sysex || midi?.status !== 'ready' || panels.combis.syncing) {
        summary.textContent = 'Check MIDI output and wait for any current read to finish.';
        return;
      }
      return namesReader.read(nameBanks(data, all));
    };
    refreshNames.onclick = () => read(true);
    await modeCheck;
    if (sysex && midi?.status === 'ready') read(false);
  }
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
