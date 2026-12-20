import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MidiController } from '../web/js/midi.js';
import { createSelection } from '../web/js/selection.js';
import { korgReply, fakeCombi } from './helpers/fake-korg.js';

const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ');

// The real MidiController on a fake access: the output records sends as hex, and SysEx requests are answered by the
// simulated Korg through the input (unless answer is false).
function setup({ answer = true, sysex = true, data: initial = {}, refuseBack = false, ...korgOpts } = {}) {
  const sent = [];
  const input = { id: 'in', name: 'QUAD-CAPTURE', state: 'connected', onmidimessage: null };
  const port = { id: 'q', name: 'QUAD-CAPTURE', send(bytes) {
    sent.push(hex(bytes));
    const back = bytes[0] === 0xF0 && bytes[4] === 0x4E && bytes[5] === 0x00;   // refuseBack: only 4E 00 is refused
    const answers = typeof answer === 'function' ? answer([...bytes]) : answer;   // a function picks what is answered
    const reply = answers && bytes[0] === 0xF0 ? korgReply([...bytes], { ...korgOpts, refuseMode: korgOpts.refuseMode || (refuseBack && back) }) : null;
    if (reply) setTimeout(() => input.onmidimessage({ data: Uint8Array.from(reply) }), 1);
  } };
  const access = { outputs: new Map([['q', port]]), inputs: new Map([['in', input]]), onstatechange: null };
  const midi = new MidiController(access, {});
  let data = { layers: {}, ...initial };
  const notices = [];
  const selection = createSelection({ getMidi: () => midi, getData: () => data, setData: d => { data = d; }, sysex,
    setNotice: t => notices.push(t) });
  const calls = [];
  selection.subscribe((id, live) => calls.push([id, live]));
  return { selection, sent, notices, calls, getData: () => data };
}

const lastNotice = notices => notices.at(-1) ?? '';

test('a program from Combination mode: 4E 02, then bank + program', async () => {
  const { selection, sent, calls } = setup();
  assert.equal(await selection.checkMode(), 'combi');
  assert.equal(await selection.selectProgram('B', 36), true);
  assert.deepEqual(sent.slice(-4), ['f0 42 33 63 4e 02 f7', 'b3 00 00', 'b3 20 01', 'c3 24']);
  assert.equal(selection.mode, 'program');
  assert.deepEqual(selection.currentProgram, { bank: 'B', number: 36 });
  assert.equal(selection.current, null);
  assert.deepEqual(calls.at(-1), [null, null]);
});

test('a refused mode change sends no program', async () => {
  const { selection, sent, notices } = setup({ refuseMode: true });
  await selection.checkMode();
  const before = selection.mode;
  assert.equal(await selection.selectProgram('B', 36), false);
  assert.ok(!sent.some(m => m.startsWith('c3')), JSON.stringify(sent));
  assert.equal(selection.mode, before);
  assert.match(lastNotice(notices), /^The Korg did not switch to Program mode/);
});

test('a combination from Program mode: 4E 00 first', async () => {
  const { selection, sent } = setup();
  await selection.selectProgram('B', 36);
  sent.length = 0;
  assert.equal(await selection.select('A000'), true);
  assert.deepEqual(sent, ['f0 42 33 63 4e 00 f7', 'b3 00 00', 'b3 20 00', 'c3 00']);
  assert.equal(selection.mode, 'combi');
  assert.equal(selection.currentProgram, null);
  assert.equal(selection.current, 'A000');
});

test('my version goes out right after its Program Change, after 4E 00', async () => {
  const { selection, sent } = setup({ data: { layers: { A000: { use: 'mine', base: fakeCombi('A', 0), overrides: {} } } } });
  await selection.selectProgram('B', 36);
  sent.length = 0;
  assert.equal(await selection.select('A000'), true);
  assert.equal(sent[0], 'f0 42 33 63 4e 00 f7');
  const pc = sent.indexOf('c3 00');
  assert.ok(pc > 0, JSON.stringify(sent));
  assert.ok(sent[pc + 1].startsWith('f0 42 33 63 49'), JSON.stringify(sent.map(m => m.slice(0, 20))));
});

test('in Combination mode no 4E is sent', async () => {
  const { selection, sent } = setup({ mode: 0 });
  assert.equal(await selection.checkMode(), 'combi');
  assert.equal(selection.mode, 'combi');
  sent.length = 0;
  assert.equal(await selection.select('A000'), true);
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 00']);
});

test('a program superseded during its mode wait sends nothing', async () => {
  const { selection, sent } = setup();
  const p = selection.selectProgram('B', 36);
  const c = selection.select('A001');
  assert.equal(await p, false);
  assert.equal(await c, true);
  assert.ok(!sent.includes('c3 24'), JSON.stringify(sent));
  assert.equal(sent.at(-1), 'c3 01');
  assert.equal(selection.mode, 'combi');
  assert.equal(selection.current, 'A001');
});

test('a program superseded in Combination mode still switches back before the combination', async () => {
  const { selection, sent } = setup();
  await selection.checkMode();
  sent.length = 0;
  const p = selection.selectProgram('B', 36);
  const c = selection.select('A001');
  await Promise.all([p, c]);
  assert.ok(!sent.includes('c3 24'), JSON.stringify(sent));
  assert.ok(sent.indexOf('f0 42 33 63 4e 00 f7') > sent.indexOf('f0 42 33 63 4e 02 f7'), JSON.stringify(sent));
  assert.ok(sent.indexOf('c3 01') > sent.indexOf('f0 42 33 63 4e 00 f7'), JSON.stringify(sent));
  assert.equal(selection.mode, 'combi');
});

test('pending is set during a program selection', async () => {
  const { selection } = setup();
  const p = selection.selectProgram('B', 36);
  assert.equal(selection.pending, 'program');
  await p;
  assert.equal(selection.pending, null);
});

test('without SysEx: combinations as today, programs refused', async () => {
  const { selection, sent, notices } = setup({ sysex: false });
  assert.equal(await selection.select('A000'), true);
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 00']);
  assert.equal(await selection.selectProgram('B', 36), false);
  assert.equal(lastNotice(notices), 'Trying sounds needs full MIDI control (SysEx).');
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 00']);
});

test('a silent Korg costs one short wait, then combinations select as before', async () => {
  const { selection, sent, getData } = setup({ answer: false });
  const t0 = performance.now();
  assert.equal(await selection.select('A000'), true);
  assert.ok(performance.now() - t0 >= 450, `${performance.now() - t0} ms`);
  assert.deepEqual(sent.slice(-3), ['b3 00 00', 'b3 20 00', 'c3 00']);
  assert.equal(getData().lastSelected, 'A000');
  sent.length = 0;
  assert.equal(await selection.select('A001'), true);
  assert.ok(!sent.some(m => m.includes(' 4e ')), JSON.stringify(sent));
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 01']);
});

test('start-up mode check: Program mode is switched back on the first combination', async () => {
  const { selection, sent } = setup({ mode: 2 });
  assert.equal(await selection.checkMode(), 'program');
  assert.equal(selection.mode, 'program');
  sent.length = 0;
  assert.equal(await selection.select('A000'), true);
  assert.ok(sent.indexOf('f0 42 33 63 4e 00 f7') === 0 && sent.indexOf('c3 00') > 0, JSON.stringify(sent));
});

test('a refused switch back from Program mode sends no Program Change', async () => {
  const { selection, sent, notices } = setup({ mode: 2, refuseMode: true });
  await selection.checkMode();
  sent.length = 0;
  assert.equal(await selection.select('A000'), false);
  assert.ok(!sent.some(m => m.startsWith('c3')), JSON.stringify(sent));
  assert.match(lastNotice(notices), /^The Korg did not switch back to Combination mode: /);
  assert.equal(selection.current, null);
});

test('a program selection leaves lastSelected alone', async () => {
  const { selection, getData } = setup();
  await selection.select('A003');
  await selection.selectProgram('C', 5);
  assert.equal(getData().lastSelected, 'A003');
});

test('a program switch with no answer leaves no combination current', async () => {
  const { selection, sent, calls } = setup({ answer: b => b[4] === 0x12 });   // answers 12, never 4E
  await selection.checkMode();
  await selection.select('A000');
  assert.equal(selection.current, 'A000');
  sent.length = 0;
  assert.equal(await selection.selectProgram('B', 36), false);
  assert.deepEqual(sent, ['f0 42 33 63 4e 02 f7']);
  assert.equal(selection.current, null);
  assert.deepEqual(calls.at(-1), [null, null]);
});

test('Program mode confirmed, switch back refused: no combination current', async () => {
  const { selection, sent, notices } = setup({ refuseBack: true });
  await selection.checkMode();
  await selection.select('A000');
  assert.equal(selection.current, 'A000');
  sent.length = 0;
  const p = selection.selectProgram('B', 36);
  const c = selection.select('A001');
  assert.equal(await p, false);
  assert.equal(await c, false);
  assert.equal(selection.mode, 'program');
  assert.equal(selection.current, null);
  assert.equal(selection.pending, null);
  assert.ok(!sent.some(m => m.startsWith('c3')), JSON.stringify(sent));
  assert.match(notices.at(-1), /^The Korg did not switch back to Combination mode: /);
});

test('a silent Korg: a program click sends no 4E 02, and combinations go on as before', async () => {
  const { selection, sent, notices } = setup({ answer: false });
  assert.equal(await selection.select('A000'), true);   // the probe finds the Korg silent
  sent.length = 0;
  assert.equal(await selection.selectProgram('B', 36), false);
  assert.ok(!sent.some(m => m.includes(' 4e ')) && !sent.some(m => m.startsWith('c3')), JSON.stringify(sent));
  assert.equal(notices.at(-1), 'The Korg does not answer (check Enable Exclusive and the MIDI OUT cable).');
  sent.length = 0;
  assert.equal(await selection.select('A001'), true);
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 01']);
});

test('a Korg judged silent that may have left Combination mode gets 4E 00 before any Program Change', async () => {
  let talks = false;   // silent at first; later it answers Mode Requests but never a Mode Change
  const { selection, sent } = setup({ answer: b => talks && b[4] === 0x12 });
  assert.equal(await selection.select('A000'), true);
  talks = true;
  assert.equal(await selection.selectProgram('B', 36), false);   // 4E 02 went out, no answer: may be in Program mode
  assert.ok(sent.includes('f0 42 33 63 4e 02 f7'), JSON.stringify(sent));
  sent.length = 0;
  assert.equal(await selection.select('A001'), false);
  assert.equal(sent[0], 'f0 42 33 63 4e 00 f7');
  assert.ok(!sent.some(m => m.startsWith('c3')), JSON.stringify(sent));
});

test('a definite mode answer clears the doubt', async () => {
  let talks = true;
  const { selection, sent } = setup({ answer: b => talks || b[4] === 0x12 });
  await selection.checkMode();
  talks = false;
  assert.equal(await selection.selectProgram('B', 36), false);   // no answer to 4E 02: in doubt
  assert.equal(await selection.checkMode(), 'combi');            // the Korg says it stayed in Combination mode
  sent.length = 0;
  assert.equal(await selection.select('A001'), true);
  assert.deepEqual(sent, ['b3 00 00', 'b3 20 00', 'c3 01']);
});

test('a combination superseded during its own 4E 00 wait sends no Program Change and no 49', async () => {
  const { selection, sent } = setup({ mode: 2,
    data: { layers: { A000: { use: 'mine', base: fakeCombi('A', 0), overrides: {} } } } });
  await selection.checkMode();
  sent.length = 0;
  const a = selection.select('A000');
  const b = selection.select('A001');
  assert.equal(await a, false);
  assert.equal(await b, true);
  assert.ok(!sent.includes('c3 00') && !sent.some(m => m.startsWith('f0 42 33 63 49')), JSON.stringify(sent.map(m => m.slice(0, 20))));
  assert.equal(sent.at(-1), 'c3 01');
  assert.equal(selection.current, 'A001');
});
