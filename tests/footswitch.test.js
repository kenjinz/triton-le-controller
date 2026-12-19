import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learnBinding, isPress, describeBinding, bindingNote, normalizeBinding, describeMessage }
  from '../web/js/footswitch.js';

test('learn a CC switch (normal and reversed polarity)', () => {
  assert.deepEqual(learnBinding([0xB3, 82, 127]), { kind: 'cc', channel: 4, cc: 82, downHigh: true });
  assert.deepEqual(learnBinding([0xB3, 82, 0]), { kind: 'cc', channel: 4, cc: 82, downHigh: false });
});

test('learn a Program Up/Down switch; Bank Select, notes and mode messages are skipped', () => {
  assert.equal(learnBinding([0xB3, 0, 0]), null);
  assert.equal(learnBinding([0xB3, 32, 1]), null);
  assert.equal(learnBinding([0xB3, 123, 0]), null);
  assert.equal(learnBinding([0x93, 60, 100]), null);
  assert.deepEqual(learnBinding([0xC3, 5]), { kind: 'pc', channel: 4 });
});

test('isPress: press only, matching channel and controller', () => {
  const cc = { kind: 'cc', channel: 4, cc: 82, downHigh: true };
  assert.equal(isPress(cc, [0xB3, 82, 127]), true);
  assert.equal(isPress(cc, [0xB3, 82, 0]), false);         // release
  assert.equal(isPress(cc, [0xB3, 64, 127]), false);
  assert.equal(isPress(cc, [0xB0, 82, 127]), false);       // other channel
  const rev = { ...cc, downHigh: false };
  assert.equal(isPress(rev, [0xB3, 82, 0]), true);
  assert.equal(isPress(rev, [0xB3, 82, 127]), false);
  const pc = { kind: 'pc', channel: 4 };
  assert.equal(isPress(pc, [0xC3, 9]), true);
  assert.equal(isPress(pc, [0xB3, 0, 0]), false);
  assert.equal(isPress(null, [0xC3, 9]), false);
});

test('descriptions and side-effect notes', () => {
  assert.equal(describeBinding(null), 'Not set');
  assert.equal(describeBinding({ kind: 'cc', channel: 4, cc: 82, downHigh: true }), 'CC#82, ch 4');
  assert.equal(describeBinding({ kind: 'pc', channel: 4 }), 'Program Change, ch 4');
  assert.match(bindingNote({ kind: 'cc', channel: 4, cc: 64, downHigh: true }), /damper/);
  assert.equal(bindingNote({ kind: 'cc', channel: 4, cc: 82, downHigh: true }), '');
  assert.match(bindingNote({ kind: 'pc', channel: 4 }), /blip/);
  assert.equal(describeMessage([0xB3, 82, 127]), 'CC#82 = 127, ch 4');
  assert.equal(describeMessage([0x93, 60, 0]), 'Note off 60, ch 4');
});

test('normalizeBinding drops bad saved values', () => {
  assert.equal(normalizeBinding(null), null);
  assert.equal(normalizeBinding({ kind: 'cc', channel: 4, cc: 0 }), null);
  assert.equal(normalizeBinding({ kind: 'cc', channel: 20, cc: 82 }), null);
  assert.equal(normalizeBinding({ kind: 'x', channel: 4 }), null);
  assert.deepEqual(normalizeBinding({ kind: 'cc', channel: 4, cc: 82 }), { kind: 'cc', channel: 4, cc: 82, downHigh: true });
  assert.deepEqual(normalizeBinding({ kind: 'pc', channel: 1, cc: 5 }), { kind: 'pc', channel: 1 });
});
