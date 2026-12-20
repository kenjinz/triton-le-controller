import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickOutput, requestAccess, MidiController } from '../web/js/midi.js';

function makePort(id, name, { failing = false } = {}) {
  return { id, name, sent: [], send(bytes) { if (failing) throw new Error('InvalidAccessError'); this.sent.push(bytes); } };
}

function fakeAccess(ports) {
  const access = { outputs: new Map(ports.map(p => [p.id, p])), onstatechange: null };
  access.remove = id => { const port = access.outputs.get(id); access.outputs.delete(id); access.onstatechange?.({ port }); };
  access.add = port => { access.outputs.set(port.id, port); access.onstatechange?.({ port }); };
  return access;
}

test('pickOutput matches QUAD-CAPTURE by substring, prefers saved id', () => {
  const gs = { id: '1', name: 'Microsoft GS Wavetable Synth' };
  assert.equal(pickOutput([gs, { id: '2', name: 'QUAD-CAPTURE' }], null).id, '2');
  assert.equal(pickOutput([gs, { id: '2', name: 'QUAD-CAPTURE 1' }], null).id, '2');
  assert.equal(pickOutput([gs, { id: '2', name: 'quad-capture' }], null).id, '2');
  assert.equal(pickOutput([gs, { id: '2', name: 'QUAD-CAPTURE' }], '1').id, '1');
  assert.equal(pickOutput([gs, { id: '2', name: 'QUAD-CAPTURE' }], 'gone').id, '2');
  assert.equal(pickOutput([gs], null), null);
});

test('ready on construction; selectCombi sends verified bytes on channel 4', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  assert.equal(midi.status, 'ready');
  assert.equal(midi.channel, 4);
  assert.equal(midi.portId, 'q');
  assert.deepEqual(midi.outputs(), [{ id: 'q', name: 'QUAD-CAPTURE' }]);
  assert.equal(await midi.selectCombi('B', 7), true);
  assert.deepEqual(port.sent, [[0xB3, 0, 0], [0xB3, 0x20, 1], [0xC3, 7]]);
});

test('selectCombi sends extra messages in the same burst', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  assert.equal(await midi.selectCombi('A', 0, [[0xF0, 1, 0xF7]]), true);
  assert.deepEqual(port.sent, [[0xB3, 0, 0], [0xB3, 0x20, 0], [0xC3, 0], [0xF0, 1, 0xF7]]);
});

test('selectProgram sends bank + program on the channel', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  assert.equal(await midi.selectProgram('C', 10), true);
  assert.deepEqual(port.sent, [[0xB3, 0, 0], [0xB3, 0x20, 2], [0xC3, 10]]);
});

test('setChannel and panic', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  midi.setChannel(1);
  assert.equal(await midi.panic(), true);
  assert.deepEqual(port.sent, [[0xB0, 120, 0], [0xB0, 123, 0]]);
  assert.throws(() => midi.setChannel(0), RangeError);
  assert.throws(() => midi.setChannel(17), RangeError);
});

test('no matching port -> no-port, sends return false', async () => {
  const midi = new MidiController(fakeAccess([makePort('g', 'Microsoft GS Wavetable Synth')]), {});
  assert.equal(midi.status, 'no-port');
  assert.equal(await midi.selectCombi('A', 0), false);
});

test('manual selectOutput uses that port', async () => {
  const gs = makePort('g', 'Microsoft GS Wavetable Synth');
  const midi = new MidiController(fakeAccess([gs]), {});
  midi.selectOutput('g');
  assert.equal(midi.status, 'ready');
  await midi.selectCombi('A', 1);
  assert.equal(gs.sent.length, 3);
});

test('send throwing -> busy, onChange called, recovers on next good send', async () => {
  const port = makePort('q', 'QUAD-CAPTURE', { failing: true });
  let changes = 0;
  const midi = new MidiController(fakeAccess([port]), { onChange: () => changes++ });
  const before = changes;
  assert.equal(await midi.selectCombi('A', 0), false);
  assert.equal(midi.status, 'busy');
  assert.ok(changes > before);
  port.send = function (b) { this.sent.push(b); };
  assert.equal(await midi.selectCombi('A', 0), true);
  assert.equal(midi.status, 'ready');
});

test('unplug -> no-port, replug -> ready with new port', async () => {
  const access = fakeAccess([makePort('q1', 'QUAD-CAPTURE')]);
  let changes = 0;
  const midi = new MidiController(access, { onChange: () => changes++ });
  access.remove('q1');
  assert.equal(midi.status, 'no-port');
  assert.equal(await midi.selectCombi('A', 0), false);
  const n = changes;
  access.add(makePort('q2', 'QUAD-CAPTURE'));
  assert.equal(midi.status, 'ready');
  assert.equal(midi.portId, 'q2');
  assert.ok(changes > n);
});

test('saved port id and channel are honoured', () => {
  const access = fakeAccess([makePort('q', 'QUAD-CAPTURE'), makePort('g', 'Microsoft GS Wavetable Synth')]);
  const midi = new MidiController(access, { savedPortId: 'g', channel: 9 });
  assert.equal(midi.portId, 'g');
  assert.equal(midi.channel, 9);
});

test('requestAccess statuses', async () => {
  assert.equal((await requestAccess({})).status, 'unsupported');
  assert.equal((await requestAccess({ requestMIDIAccess: () => Promise.reject(new Error('no')) })).status, 'denied');
  let opts;
  const access = {};
  const r = await requestAccess({ requestMIDIAccess: o => { opts = o; return Promise.resolve(access); } });
  assert.equal(r.status, 'ok');
  assert.equal(r.access, access);
  assert.equal(r.sysex, true);
  assert.deepEqual(opts, { sysex: true });
});

test('requestAccess falls back without sysex', async () => {
  const access = {};
  const asked = [];
  const nav = { requestMIDIAccess: o => { asked.push(o); return o.sysex ? Promise.reject(new Error('no')) : Promise.resolve(access); } };
  const r = await requestAccess(nav);
  assert.deepEqual(asked, [{ sysex: true }, { sysex: false }]);
  assert.equal(r.status, 'ok');
  assert.equal(r.access, access);
  assert.equal(r.sysex, false);
  assert.equal((await requestAccess({})).sysex, false);
});

function withInput(ports) {
  const access = fakeAccess(ports);
  const input = { id: 'in', name: 'QUAD-CAPTURE', state: 'connected', onmidimessage: null };
  access.inputs = new Map([['in', input]]);
  access.emit = bytes => input.onmidimessage({ data: Uint8Array.from(bytes) });
  return access;
}
const MODE_REPLY = [0xF0, 0x42, 0x33, 0x63, 0x42, 0x00, 0xF7];
const INQUIRY_REPLY = [0xF0, 0x7E, 0x03, 0x06, 0x02, 0x42, 0x63, 0x00, 0xF7];

test('waitSysex resolves on the matching reply, ignores others', async () => {
  const access = withInput([makePort('q', 'QUAD-CAPTURE')]);
  const midi = new MidiController(access, {});
  const wait = midi.waitSysex(b => b[4] === 0x42 && b[1] === 0x42, 1000);
  access.emit(INQUIRY_REPLY);
  access.emit(MODE_REPLY);
  assert.deepEqual(await wait, MODE_REPLY);
});

test('each SysEx reply goes to the oldest matching wait only', async () => {
  const access = withInput([makePort('q', 'QUAD-CAPTURE')]);
  const midi = new MidiController(access, {});
  const ok = b => b[4] === 0x23;
  const first = midi.waitSysex(ok, 1000);
  const second = midi.waitSysex(ok, 1000);
  const reply1 = [0xF0, 0x42, 0x33, 0x63, 0x23, 0xF7];
  const reply2 = [0xF0, 0x42, 0x33, 0x63, 0x23, 0x01, 0xF7];
  access.emit(reply1);
  access.emit(reply2);
  assert.deepEqual(await first, reply1);
  assert.deepEqual(await second, reply2);
});

test('waitSysex times out with null', async () => {
  const midi = new MidiController(withInput([makePort('q', 'QUAD-CAPTURE')]), {});
  assert.equal(await midi.waitSysex(() => true, 30), null);
});

test('SysEx never reaches the footswitch listener; other messages still do during a wait', async () => {
  const access = withInput([makePort('q', 'QUAD-CAPTURE')]);
  const midi = new MidiController(access, {});
  const got = [];
  midi.listen(b => got.push(b));
  const wait = midi.waitSysex(() => true, 1000);
  access.emit(MODE_REPLY);
  access.emit([0xB3, 80, 127]);
  assert.deepEqual(await wait, MODE_REPLY);
  assert.deepEqual(got, [[0xB3, 80, 127]]);
});

test('sendSysex sends to the open port', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  assert.equal(await midi.sendSysex([0xF0, 0x42, 0x33, 0x63, 0x12, 0xF7]), true);
  assert.deepEqual(port.sent, [[0xF0, 0x42, 0x33, 0x63, 0x12, 0xF7]]);
  const none = new MidiController(fakeAccess([]), {});
  assert.equal(await none.sendSysex([0xF0, 0xF7]), false);
});

// A real Web MIDI port: connection 'closed' until open() succeeds; send() on a closed port silently drops bytes.
function realisticPort(id, name, { openFails = false } = {}) {
  return {
    id, name, state: 'connected', connection: 'closed', sent: [],
    open() {
      if (openFails) return Promise.reject(new DOMException('in use', 'InvalidAccessError'));
      this.connection = 'open';
      return Promise.resolve(this);
    },
    send(b) { if (this.connection === 'open') this.sent.push(b); },
  };
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('port held by another program: busy, nothing claimed as sent', async () => {
  const port = realisticPort('q', 'QUAD-CAPTURE', { openFails: true });
  const midi = new MidiController(fakeAccess([port]), {});
  await tick();
  assert.equal(midi.status, 'busy');
  assert.equal(await midi.selectCombi('A', 0), false);
  assert.equal(midi.status, 'busy');
  assert.deepEqual(port.sent, []);
});

test('closed port that opens fine: ready and sends', async () => {
  const port = realisticPort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  await tick();
  assert.equal(midi.status, 'ready');
  port.connection = 'closed';          // e.g. closed by the browser after a hiccup
  assert.equal(await midi.selectCombi('A', 2), true);
  assert.deepEqual(port.sent, [[0xB3, 0, 0], [0xB3, 0x20, 0], [0xC3, 2]]);
  assert.equal(midi.status, 'ready');
});

test('busy port freed later: next select reopens and succeeds', async () => {
  const port = realisticPort('q', 'QUAD-CAPTURE', { openFails: true });
  const midi = new MidiController(fakeAccess([port]), {});
  await tick();
  assert.equal(midi.status, 'busy');
  port.open = function () { this.connection = 'open'; return Promise.resolve(this); };
  assert.equal(await midi.selectCombi('B', 1), true);
  assert.equal(midi.status, 'ready');
});

test('listen: messages from every input, clock filtered, new inputs attached', () => {
  const input = { id: 'i1', state: 'connected', onmidimessage: null };
  const access = fakeAccess([makePort('q', 'QUAD-CAPTURE')]);
  access.inputs = new Map([['i1', input]]);
  const midi = new MidiController(access, {});
  const got = [];
  midi.listen(b => got.push(b));
  input.onmidimessage({ data: Uint8Array.from([0xB3, 82, 127]) });
  input.onmidimessage({ data: Uint8Array.from([0xF8]) });
  const usb = { id: 'i2', state: 'connected', onmidimessage: null };
  access.inputs.set('i2', usb);
  access.onstatechange({ port: usb });
  usb.onmidimessage({ data: Uint8Array.from([0xC0, 3]) });
  assert.deepEqual(got, [[0xB3, 82, 127], [0xC0, 3]]);
});

test('sendTimed passes Web MIDI timestamps relative to now; other sends stay untimed', async () => {
  const stamps = [];
  const port = { id: 'q', name: 'QUAD-CAPTURE', sent: [], send(bytes, ts) { this.sent.push(bytes); stamps.push(ts); } };
  const midi = new MidiController(fakeAccess([port]), {});
  const before = performance.now();
  assert.equal(await midi.sendTimed([{ at: 0, bytes: [0x93, 60, 100] }, { at: 1500, bytes: [0x83, 60, 64] }], 50), true);
  const after = performance.now();
  assert.deepEqual(port.sent, [[0x93, 60, 100], [0x83, 60, 64]]);
  assert.ok(stamps[0] >= before + 50 && stamps[0] <= after + 50, String(stamps[0]));
  assert.equal(stamps[1] - stamps[0], 1500);
  await midi.panic();
  assert.equal(stamps[2], undefined);
});

test('noteOn / noteOff / sustain go out on the channel', async () => {
  const port = makePort('q', 'QUAD-CAPTURE');
  const midi = new MidiController(fakeAccess([port]), {});
  assert.equal(await midi.noteOn(60, 90), true);
  assert.equal(await midi.noteOff(60), true);
  assert.equal(await midi.sustain(true), true);
  assert.deepEqual(port.sent, [[0x93, 60, 90], [0x83, 60, 0x40], [0xB3, 64, 127]]);
});
