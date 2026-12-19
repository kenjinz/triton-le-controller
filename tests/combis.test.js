import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBIS } from '../web/data/combis.js';

const CATEGORIES = new Set(['Keyboard', 'Organ', 'Bell/Mallet/Perc', 'Strings', 'BrassReed', 'Orchestral', 'World',
  'Guitar/Plucked', 'Pads', 'MotionSynth', 'Synth', 'LeadSplits', 'BassSplits', 'Complex & SE', 'Ds/Hits', 'Rhythmic Pattern']);

test('384 entries, 128 per bank, in Korg order', () => {
  assert.equal(COMBIS.length, 384);
  COMBIS.forEach((c, i) => {
    assert.equal(c.bank, 'ABC'[Math.floor(i / 128)]);
    assert.equal(c.number, i % 128);
    assert.equal(c.id, c.bank + String(c.number).padStart(3, '0'));
  });
});

// Korg names are max 16 chars; the PDF prints B126 with typeset quotes ("Dude,That's SICK", 18) - kept verbatim.
const LONG_NAME_EXCEPTIONS = new Set(['B126']);

test('names are non-empty, trimmed, at most 16 chars', () => {
  for (const c of COMBIS) {
    const max = LONG_NAME_EXCEPTIONS.has(c.id) ? 18 : 16;
    assert.ok(c.name.length >= 1 && c.name.length <= max, c.id);
    assert.equal(c.name, c.name.trim());
  }
});

test('every category is a known Korg combination category', () => {
  for (const c of COMBIS) assert.ok(CATEGORIES.has(c.category), `${c.id}: ${c.category}`);
});

test('spot checks against the PDF', () => {
  const by = Object.fromEntries(COMBIS.map(c => [c.id, c]));
  assert.deepEqual([by.A000.name, by.A000.category], ['Ballad Layer EP', 'Keyboard']);
  assert.deepEqual([by.A001.name, by.A001.category], ['Dynamic Strings', 'Strings']);
  assert.deepEqual([by.A003.name, by.A003.category], ['Bass&WhirlySplit', 'BassSplits']);
  assert.deepEqual([by.A015.name, by.A015.category], ['Heavy Organ', 'Organ']);
  assert.equal(by.A127.name, 'Gospel Organ');
  assert.equal(by.B000.name, 'Amp Driven Wurly');
  assert.equal(by.C123.name, '*Dance with me!*');
  assert.equal(by.C127.name, 'Init.Combination');
});
