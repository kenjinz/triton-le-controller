import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteMessages } from '../web/js/korg.js';
import {
  PHRASES, PRE_ROLL_MS, phraseEvents, phraseDuration, encodeWav, levels, levelVerdict, recordingFileName, waveformColumns,
} from '../web/js/audio/sound.js';

test('noteMessages: note on / off on the channel, values checked', () => {
  assert.deepEqual(noteMessages(4, 60, 100), [[0x93, 60, 100], [0x83, 60, 0x40]]);
  assert.deepEqual(noteMessages(1, 0, 1), [[0x90, 0, 1], [0x80, 0, 0x40]]);
  assert.throws(() => noteMessages(4, 128, 100), RangeError);
  assert.throws(() => noteMessages(4, 60, 0), RangeError);
  assert.throws(() => noteMessages(0, 60, 100), RangeError);
});

test('phraseEvents: every note gets an on and an off, in time order, on the channel', () => {
  for (const key of Object.keys(PHRASES)) {
    const ev = phraseEvents(4, key);
    assert.equal(ev.length, PHRASES[key].notes.length * 2, key);
    assert.ok(ev.every((e, i) => i === 0 || ev[i - 1].at <= e.at), key);
    assert.ok(ev.every(e => (e.bytes[0] & 0x0F) === 3), key);
    const ons = ev.filter(e => (e.bytes[0] & 0xF0) === 0x90).map(e => e.bytes[1]).sort();
    const offs = ev.filter(e => (e.bytes[0] & 0xF0) === 0x80).map(e => e.bytes[1]).sort();
    assert.deepEqual(ons, offs, key);
  }
  assert.deepEqual(phraseEvents(4, 'note'), [{ at: 0, bytes: [0x93, 60, 100] }, { at: 1500, bytes: [0x83, 60, 0x40] }]);
  assert.deepEqual(phraseEvents(4, 'range').map(e => e.at), [0, 1200, 1500, 2700, 3000, 4200]);
  assert.throws(() => phraseEvents(4, 'nope'), RangeError);
});

test('phraseDuration: pre-roll + last note-off + tail', () => {
  assert.equal(phraseDuration('note'), PRE_ROLL_MS + 1500 + 2000);
  assert.equal(phraseDuration('range'), PRE_ROLL_MS + 4200 + 2000);
  assert.throws(() => phraseDuration('nope'), RangeError);
});

test('encodeWav: 16-bit PCM header and interleaved, clipped samples', () => {
  const left = Float32Array.from([0, 1, -1, 2]);
  const right = Float32Array.from([0.5, -0.5, 0, -2]);
  const wav = encodeWav([left, right], 48000);
  const v = new DataView(wav.buffer);
  const ascii = (at, n) => String.fromCharCode(...wav.slice(at, at + n));
  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(ascii(36, 4), 'data');
  assert.equal(wav.length, 44 + 4 * 2 * 2);
  assert.equal(v.getUint32(4, true), wav.length - 8);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(28, true), 48000 * 4);
  assert.equal(v.getUint16(34, true), 16);
  const s = i => v.getInt16(44 + i * 2, true);
  assert.deepEqual([s(0), s(1), s(2), s(3), s(4), s(5), s(6), s(7)], [0, 16384, 32767, -16384, -32768, 0, 32767, -32768]);
  assert.throws(() => encodeWav([], 48000), RangeError);
});

test('levels and levelVerdict: silence, quiet, ok, clipped', () => {
  assert.equal(levels([new Float32Array(10)]).peakDb, -Infinity);
  const half = levels([Float32Array.from([0.5, -0.5])]);
  assert.ok(Math.abs(half.peakDb - -6.02) < 0.01 && Math.abs(half.rmsDb - -6.02) < 0.01);
  assert.equal(levelVerdict({ peakDb: -Infinity }).kind, 'silent');
  assert.equal(levelVerdict({ peakDb: -60 }).kind, 'silent');
  assert.equal(levelVerdict({ peakDb: -40 }).kind, 'quiet');
  assert.equal(levelVerdict({ peakDb: -12 }).kind, 'ok');
  assert.equal(levelVerdict({ peakDb: 0 }).kind, 'clipped');
});

test('recordingFileName: time stamp, safe label, phrase', () => {
  const when = new Date(2026, 11, 20, 14, 5, 9);
  assert.equal(recordingFileName('A001 Piano Pad', 'chord', when), '2026-12-20_140509_A001-Piano-Pad_chord.wav');
  assert.equal(recordingFileName('Program B036 Slow Choir/ST*', 'note', when), '2026-12-20_140509_Program-B036-Slow-Choir-ST_note.wav');
  assert.equal(recordingFileName('', 'hold', when), '2026-12-20_140509_unknown_hold.wav');
  assert.match(recordingFileName('x'.repeat(200), 'note', when), /^2026-12-20_140509_x{48}_note\.wav$/);
});

test('waveformColumns: min and max per column', () => {
  const cols = waveformColumns(Float32Array.from([0.1, -0.2, 0.5, -0.9]), 2);
  assert.ok(Math.abs(cols[0][0] - -0.2) < 1e-6 && Math.abs(cols[0][1] - 0.1) < 1e-6);
  assert.ok(Math.abs(cols[1][0] - -0.9) < 1e-6 && Math.abs(cols[1][1] - 0.5) < 1e-6);
});

test('pickAudioInput: saved, then QUAD-CAPTURE, then a real device', async () => {
  const { pickAudioInput } = await import('../web/js/audio/sound.js');
  const def = { deviceId: 'default', label: 'Default - Microphone' };
  const mic = { deviceId: 'm', label: 'Microphone (Realtek)' };
  const qc = { deviceId: 'q', label: 'IN (QUAD-CAPTURE)' };
  assert.equal(pickAudioInput([def, mic, qc], null), qc);
  assert.equal(pickAudioInput([def, mic, qc], 'm'), mic);
  assert.equal(pickAudioInput([def, mic, qc], 'gone'), qc);
  assert.equal(pickAudioInput([def, mic], null), mic);
  assert.equal(pickAudioInput([def], null), def);
  assert.equal(pickAudioInput([], null), null);
});
