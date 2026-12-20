import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncNames } from '../web/js/korg-sync.js';
import { fakeKorg } from './helpers/fake-korg.js';

const FAST = { mode: 50, global: 50, bank: 200 };
const kind = req => ({ 0x12: 'mode', 0x0E: 'global', 0x1D: `bank ${'ABC'[req[5] & 3]}` }[req[4]]);

function recorder() {
  const r = { progress: [], categories: null, banks: {} };
  r.opts = {
    onProgress: t => r.progress.push(t),
    onCategories: c => { r.categories = c; },
    onBank: (bank, combis, syncedAt) => { r.banks[bank] = { combis, syncedAt }; },
  };
  return r;
}

test('syncs the chosen banks in Korg order', async () => {
  const { midi, requests } = fakeKorg();
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['C', 'A'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result, { synced: ['A', 'C'], error: null });
  assert.deepEqual(requests.map(kind), ['mode', 'global', 'bank A', 'bank C']);
  assert.equal(r.banks.A.combis.length, 128);
  assert.deepEqual(r.banks.A.combis[5], { name: 'A005 Test', category: 5 });
  assert.equal(r.banks.C.combis[127].name, 'C127 Test');
  assert.ok(!Number.isNaN(Date.parse(r.banks.A.syncedAt)));
  assert.equal(r.categories[15], 'Cat 15');
  assert.deepEqual(r.progress, ['Checking the Korg…', 'Reading bank A… (1 of 2)', 'Reading bank C… (2 of 2)']);
});

test('no answer: clear message, nothing stored, only the check sent', async () => {
  const { midi, requests } = fakeKorg({ answer: false });
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result.synced, []);
  assert.equal(result.error,
    'The Korg did not answer. Check that it is on, the MIDI cables, and that Enable Exclusive is on.');
  assert.deepEqual(r.banks, {});
  assert.equal(r.categories, null);
  assert.deepEqual(requests.map(kind), ['mode']);
});

test('a bank error after a good bank keeps the good one and stops', async () => {
  const { midi, requests } = fakeKorg({ failBank: 'B', errorCode: 2 });
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A', 'B', 'C'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result.synced, ['A']);
  assert.match(result.error, /bank B/);
  assert.match(result.error, /wrong mode/);
  assert.deepEqual(Object.keys(r.banks), ['A']);
  assert.deepEqual(requests.map(kind), ['mode', 'global', 'bank A', 'bank B']);
});

test('a bank that never arrives is reported by name', async () => {
  const { midi } = fakeKorg();
  const quiet = { ...midi, sendSysex: async b => (b[4] === 0x1D ? true : midi.sendSysex(b)) };
  const result = await syncNames(quiet, { channel: 4, banks: ['B'], timeouts: FAST });
  assert.deepEqual(result.synced, []);
  assert.match(result.error, /bank B/);
});

test('replies on another channel are not taken as answers', async () => {
  const { midi } = fakeKorg({ channel: 5 });
  const result = await syncNames(midi, { channel: 4, banks: ['A'], timeouts: FAST });
  assert.match(result.error, /did not answer/);
});

test('nothing sent when the port is unavailable', async () => {
  const result = await syncNames({ sendSysex: async () => false, waitSysex: async () => null },
    { channel: 4, banks: ['A'], timeouts: FAST });
  assert.match(result.error, /MIDI port/);
});

test('a short bank dump is an error and is not stored', async () => {
  const { midi } = fakeKorg({ truncate: 'B' });
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A', 'B'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result.synced, ['A']);
  assert.match(result.error, /bank B.*incomplete/);
  assert.deepEqual(Object.keys(r.banks), ['A']);
});

test('a short Global dump is an error and no categories are stored', async () => {
  const { midi } = fakeKorg({ truncate: 'global' });
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A'], timeouts: FAST, ...r.opts });
  assert.match(result.error, /category names.*incomplete/);
  assert.equal(r.categories, null);
  assert.deepEqual(r.banks, {});
});

test('a reply for a different bank is not taken for the requested one', async () => {
  const { midi } = fakeKorg({ wrongBank: 'A' });
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result.synced, []);
  assert.match(result.error, /bank A/);
  assert.deepEqual(r.banks, {});
});

test('a single-combination 4D reply is not taken as a bank dump', async () => {
  const { korgReply, fakeCombi } = await import('./helpers/fake-korg.js');
  const { encode7 } = await import('../web/js/korg-sysex.js');
  const waiters = new Set();
  const deliver = bytes => { for (const w of [...waiters]) w(bytes); };
  const midi = {
    async sendSysex(bytes) {
      const reply = korgReply(bytes);
      // The Layers tab's read of A005 (kind 2, bank A) is answered just before bank A.
      if (bytes[4] === 0x1D) setTimeout(() => deliver([0xF0, 0x42, 0x33, 0x63, 0x4D, 0x00, 0x20, 0x05, ...encode7(fakeCombi('A', 5)), 0xF7]), 1);
      if (reply) setTimeout(() => deliver(reply), 2);
      return true;
    },
    waitSysex(match, timeoutMs) {
      return new Promise(resolve => {
        const w = b => { if (match(b)) { waiters.delete(w); clearTimeout(t); resolve(b); } };
        const t = setTimeout(() => { waiters.delete(w); resolve(null); }, timeoutMs);
        waiters.add(w);
      });
    },
  };
  const r = recorder();
  const result = await syncNames(midi, { channel: 4, banks: ['A'], timeouts: FAST, ...r.opts });
  assert.deepEqual(result, { synced: ['A'], error: null });
  assert.equal(r.banks.A.combis[5].name, 'A005 Test');
});
