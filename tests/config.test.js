import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultData, saveData, STORAGE_KEY } from '../web/js/store.js';
import { connectConfig } from '../web/js/config.js';
import { createNamesReader, nameBanks } from '../web/js/program-names.js';
import { fakeKorg } from './helpers/fake-korg.js';

function browser() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
}

function server() {
  const snapshot = { revision: '0', data: null };
  async function api(body) {
    if (body) {
      if (body.revision !== snapshot.revision) throw new Error('conflict');
      snapshot.revision = String(Number(snapshot.revision) + 1);
      snapshot.data = structuredClone(body.data);
    }
    return structuredClone(snapshot);
  }
  return { snapshot, api };
}

test('migrate once, keep user edits on disk and import missing data from another port', async () => {
  const a = browser(), b = browser(), { snapshot, api } = server();
  const original = { ...defaultData(), channel: 8, renames: { A000: 'First' }, favourites: ['B003'] };
  saveData(a, original);
  await connectConfig(a, () => {}, api);
  assert.deepEqual(snapshot.data, original);
  assert.deepEqual(JSON.parse(a.getItem(STORAGE_KEY + '.before-migration')), original);
  saveData(b, { ...defaultData(), renames: { A000: 'Other', B002: 'Second' } });
  const second = await connectConfig(b, () => {}, api);
  assert.deepEqual(second.data.renames, { A000: 'First', B002: 'Second' });
  second.save({ ...second.data, favourites: [] });
  await second.flush();
  const next = await connectConfig(a, () => {}, api);
  assert.deepEqual(next.data.favourites, []);
  assert.equal(next.data.channel, 8);
});

test('failed file save replays the latest browser copy on restart', async () => {
  const storage = browser(), { snapshot, api } = server();
  const config = await connectConfig(storage, () => {}, body => {
    if (body?.data.channel === 9) throw new Error('offline');
    return api(body);
  });
  config.save({ ...config.data, channel: 9 });
  await config.flush();
  assert.equal(snapshot.data.channel, 4);
  await connectConfig(storage, () => {}, api);
  assert.equal(snapshot.data.channel, 9);
});

test('a stale tab cannot replace a newer disk snapshot', async () => {
  const { snapshot, api } = server();
  const messages = [];
  const a = await connectConfig(browser(), () => {}, api);
  const other = browser();
  const b = await connectConfig(other, msg => messages.push(msg), api);
  a.save({ ...a.data, channel: 5 });
  await a.flush();
  b.save({ ...b.data, channel: 7 });
  await b.flush();
  assert.match(messages.at(-1), /another window/);
  assert.equal(snapshot.data.channel, 5);
  assert.equal((await connectConfig(other, () => {}, api)).data.channel, 5);
  assert.equal(JSON.parse(other.getItem(STORAGE_KEY + '.unsaved')).channel, 7);
});

test('missing banks sync once, resume after partial read and reload without MIDI', async () => {
  const { midi, requests } = fakeKorg();
  midi.channel = 4;
  const { api } = server();
  const config = await connectConfig(browser(), () => {}, api);
  let data = config.data;
  const reader = createNamesReader({ getMidi: () => midi, sysex: true, getData: () => data,
    setData: d => { data = d; config.save(d); } });
  await reader.read({ combinations: ['A'], programs: ['D'] });
  requests.length = 0;
  await reader.read(nameBanks(data));
  assert.equal(requests.filter(r => r[4] === 0x1d).length, 2);
  assert.equal(requests.filter(r => r[4] === 0x1c).length, 3);
  await config.flush();
  const fresh = await connectConfig(browser(), () => {}, api);
  assert.equal(fresh.data.korg.categories[1], 'Cat 1');
  assert.equal(fresh.data.korg.banks.C.combis[2].name, 'C002 Test');
  assert.equal(fresh.data.programs.B.names[36], 'B036 Prog');
  requests.length = 0;
  await reader.read(nameBanks(fresh.data));
  assert.equal(requests.length, 0);
  await reader.read(nameBanks(fresh.data, true));
  assert.equal(requests.filter(r => r[4] === 0x1c).length, 4);
  assert.equal(requests.filter(r => r[4] === 0x1d).length, 3);
});
