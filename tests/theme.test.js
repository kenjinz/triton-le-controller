import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTheme, toggledChoice, applyTheme, watchTheme } from '../web/js/theme.js';

test('resolveTheme: an explicit choice wins, null follows Windows', () => {
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme(null, true), 'dark');
  assert.equal(resolveTheme(null, false), 'light');
});

test('toggledChoice is the opposite of what is shown', () => {
  assert.equal(toggledChoice('light'), 'dark');
  assert.equal(toggledChoice('dark'), 'light');
});

test('applyTheme sets the page theme and the toggle', () => {
  const attrs = {};
  const btn = { textContent: '', title: '', setAttribute: (k, v) => { attrs[k] = v; } };
  const doc = { documentElement: { dataset: {} }, getElementById: id => (id === 'theme-toggle' ? btn : null) };
  applyTheme(doc, 'dark');
  assert.equal(doc.documentElement.dataset.theme, 'dark');
  assert.equal(btn.textContent, '☀');
  assert.equal(btn.title, 'Switch to light theme');
  assert.equal(attrs['aria-label'], 'Switch to light theme');
  applyTheme(doc, 'light');
  assert.equal(doc.documentElement.dataset.theme, 'light');
  assert.equal(btn.textContent, '☾');
  assert.equal(attrs['aria-label'], 'Switch to dark theme');
  applyTheme({ documentElement: { dataset: {} }, getElementById: () => null }, 'dark');   // a page without the toggle
});

test('watchTheme follows Windows only while no theme was chosen', () => {
  const doc = { documentElement: { dataset: {} }, getElementById: () => null };
  const media = { matches: false, listeners: [], addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); } };
  const flip = dark => { media.matches = dark; for (const fn of media.listeners) fn({ matches: dark }); };
  let choice = null;
  const theme = watchTheme({ doc, media, getChoice: () => choice });
  assert.equal(doc.documentElement.dataset.theme, 'light');
  flip(true);
  assert.equal(doc.documentElement.dataset.theme, 'dark');
  assert.equal(theme.shown(), 'dark');
  choice = 'light';
  theme.apply();
  assert.equal(doc.documentElement.dataset.theme, 'light');
  flip(false); flip(true);
  assert.equal(doc.documentElement.dataset.theme, 'light');
});
