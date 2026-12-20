import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNamesReader, hasProgramNames } from '../web/js/program-names.js';
import { fakeKorg } from './helpers/fake-korg.js';

function setup(opts = {}, sysex = true, timeouts = {}) {
  const { midi, requests } = fakeKorg(opts);
  midi.channel = 4;
  let data = { layers: {} };
  const reader = createNamesReader({ getMidi: () => midi, sysex, getData: () => data, setData: d => { data = d; }, timeouts });
  return { reader, requests, getData: () => data };
}

test('reads A–D once and stores them', async () => {
  const { reader, getData } = setup();
  assert.equal(hasProgramNames(getData()), false);
  await reader.read();
  assert.equal(getData().programs.B.names[36], 'B036 Prog');
  assert.equal(hasProgramNames(getData()), true);
  assert.equal(reader.running, false);
  assert.equal(reader.text, '');
  assert.equal(reader.error, false);
});

test('a second read while running is ignored', async () => {
  const { reader, requests } = setup();
  await Promise.all([reader.read(), reader.read()]);
  assert.equal(requests.filter(r => r[4] === 0x12).length, 1);
  assert.equal(requests.filter(r => r[4] === 0x1C).length, 4);
});

test('an error is kept for the panels', async () => {
  const { reader } = setup({ answer: false }, true, { mode: 20, bank: 30 });
  await reader.read();
  assert.equal(reader.error, true);
  assert.match(reader.text, /^Sound names not read:/);
  assert.equal(reader.running, false);
});

test('no SysEx: read does nothing', async () => {
  const { reader, requests } = setup({}, false);
  await reader.read();
  assert.equal(requests.length, 0);
});
