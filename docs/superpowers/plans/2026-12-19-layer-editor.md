# Layer View and Live Layer Editor – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Layers" tab shows the selected Combination's 8 timbres as lanes over a 61-key piano, lets the owner edit
them live on the Korg (never in its memory), remembers the edits as "My version", and plays that version wherever the
Combination is selected, with an Original / My version switch.

**Architecture:** Pure modules do the bytes and rules: `korg-sysex.js` (messages, timbre parse/serialise),
`layers.js` (overrides, clamping, labels, throttle), `piano.js` geometry. `korg-live.js` talks to the Korg (read one
Combination, send the current buffer `49`, read Program banks) on top of the existing request/reply helper.
`store.js` keeps `layers` and `programs`; `app.js`'s single `selection.select()` sends PC + `49` in one burst.
`ui/layer-panel.js` + `ui/piano.js` draw the tab.

**Tech Stack:** Vanilla ES modules in the browser (Web MIDI), `node --test` unit tests, headless-Edge self-test pages
under `tests/browser/` run by `tests/ui.test.js`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-layer-editor-design.md`

## Global Constraints

- The only message that may change the Korg is the **current-buffer dump** `F0 42 3g 63 49 00 <encode7(352 bytes)> F7`.
  Never build or send `11`, `1A`, `4C`, `4D`, `50` (or any other write/dump). g = app channel − 1.
- Read one Combination: `F0 42 3g 63 1D 2b cc 00 F7` (b = 0/1/2 for A/B/C, cc = number) → reply `4D`, body
  `[00, 2b, cc, ...encoded]`, decoded ≥ 352 bytes. Timeout 2 s.
- Live send `49` → reply `23` = ok; `24 cc` / `26 cc` = error (reuse `korgErrorText`). Timeout 2 s.
- Program bank: `F0 42 3g 63 1C 1b 00 00 F7` (b = 0..3 for A..D) → reply `4C`, body `[00, 1b, 00, ...encoded]`,
  decoded ≥ 128 × 444 bytes; name = bytes 0–15 of each 444-byte record, trailing spaces trimmed. Timeout 40 s/bank.
- Combination record = 352 bytes; timbre *t* (1–8) at `128 + 28(t−1)`. Offsets: `+0` program, `+1` bank
  (0–3 = A–D, 4–5 = GM), `+2` bits 0–4 channel (16 = Global) / bits 5–7 status (0 INT, 1 Off, 2 EXT, 3 EX2),
  `+5` volume, `+7` transpose (signed byte −24..+24), `+21` top key, `+22` bottom key (MIDI note; C4 = 60).
- Le 61 keyboard = notes 36 (C2) … 96 (C7).
- Copy (exact): switch labels `Original (Korg)` / `My version`; note `not saved to the Korg`; link `Discard my edits`;
  confirm `Discard your version of A000? The Korg's original stays.`; empty state `Pick a combination first`;
  reading `Reading A000 from the Korg…`; select failure notice `A000: my version not loaded – playing the original`;
  greyed lanes `external – no sound` (EXT/EX2) and `other channel – not played from the keys`; GM label `GM 012`;
  Program read progress `Reading program bank B… (2 of 4)`; mark `✎`.
- Edits are throttled to one `49` per 150 ms while dragging/sliding, plus one final send on release.
- Real backup data never goes into tests or the repo; test data comes from `tests/helpers/fake-korg.js`.
- `npm test` stays green after every task.

## Review Focus

1. **Footswitch/selection while a throttled edit is pending:** a `49` for A000 must never be sent after a selection
   of another Combination. Test in Task 8.
2. **Korg off or refusing at select time with "My version" on:** select still succeeds (song keeps going), the header
   notice shows the failure. Test in Task 5.
3. **Odd ranges from the Korg** (bottom > top, both outside 36–96, all-zero timbres): lanes render clipped or as an
   edge stub, no exception. Tests in Tasks 2 and 7.
4. **Corrupt stored layer data** (base not 352 bytes, junk overrides, unknown `use`): dropped on load, never sent.
   Test in Task 3.
5. **No SysEx permission:** the Layers tab explains it and offers no editing; combination selecting still works.
   Test in Task 7.

---

## File Structure

| File | Responsibility |
|---|---|
| `web/js/korg-sysex.js` (modify) | + `combiDumpRequest`, `programBankDumpRequest`, `currentCombiDump`, `parseTimbres`, `withTimbre`, `parseProgramBank`, `PROGRAM_SIZE` |
| `web/js/korg-sync.js` (modify) | export the existing `ask` as `askKorg` + `KorgError` for reuse |
| `web/js/korg-live.js` (create) | `readCombi`, `sendLive`, `liveReply`, `readProgramBanks` |
| `web/js/layers.js` (create, pure) | overrides, clamping, labels, zones, note names, throttle |
| `web/js/store.js` (modify) | `layers`, `programs`, view `layers`, schema 3 |
| `web/js/midi.js` (modify) | `selectCombi(bank, number, after = [])` one burst |
| `web/js/app.js` (modify) | select-time `49`, `#notice`, third tab, mount layer panel |
| `web/js/nav.js` (modify) | `isMine(id, data)` |
| `web/js/ui/piano.js` (create) | `keyGeometry` (pure) + `mountPiano` |
| `web/js/ui/layer-panel.js` (create) | the Layers tab |
| `web/js/ui/combi-panel.js`, `web/js/ui/song-panel.js` (modify) | ✎ mark |
| `web/index.html`, `web/css/app.css` (modify) | tab button, `#notice`, styles |
| `tests/helpers/fake-korg.js` (modify) | single Combination, `49`, Program banks |
| `tests/browser/layers-selftest.html` (create), `tests/ui.test.js` (modify) | browser checks for the tab |

---

### Task 1: Korg messages and timbre bytes

**Files:**
- Modify: `web/js/korg-sysex.js`, `web/js/korg-sync.js`
- Modify: `tests/helpers/fake-korg.js`
- Test: `tests/korg-sysex.test.js`

**Interfaces:**
- Produces (korg-sysex.js):
  - `PROGRAM_SIZE = 444`, `TIMBRE_COUNT = 8`
  - `combiDumpRequest(channel, bank: 'A'|'B'|'C', number: 0..127) -> number[]`
  - `programBankDumpRequest(channel, bank: 'A'|'B'|'C'|'D') -> number[]`
  - `currentCombiDump(channel, record: number[352]) -> number[]` (throws `RangeError` if length ≠ 352 or a byte is not 0..255)
  - `parseTimbres(record) -> Timbre[8]`, `Timbre = { program, bank, channel, status, volume, transpose, top, bottom }`
    (`channel` 0..16, `status` 0..3, `transpose` signed)
  - `withTimbre(record, t: 1..8, fields: Partial<Timbre>) -> number[]` (new array; writes only given fields; keeps the
    other bits of byte `+2`; transpose stored as `v & 0xFF`)
  - `parseProgramBank(decoded) -> string[128]`
- Produces (korg-sync.js): `export class KorgError extends Error`, `export async function askKorg(midi, channel,
  request, replyFunc, timeoutMs, what, accept = () => true) -> body` (the current inner `ask`, moved to module level,
  throwing `KorgError`; `SyncError` becomes `KorgError`; `syncNames` behaviour unchanged).
- Produces (fake-korg.js): `fakeCombi(bank, number) -> number[352]`, `fakeProgramBank(bank) -> number[]`; `korgReply`
  gains options `refuseLive = false` and answers `1D` kind 2, `49`, `1C`.

- [ ] **Step 1: Write the failing tests** in `tests/korg-sysex.test.js`:

```js
test('single combination request', () => {
  assert.deepEqual(combiDumpRequest(4, 'B', 5), [0xF0, 0x42, 0x33, 0x63, 0x1D, 0x21, 0x05, 0x00, 0xF7]);
});
test('program bank request', () => {
  assert.deepEqual(programBankDumpRequest(4, 'D'), [0xF0, 0x42, 0x33, 0x63, 0x1C, 0x13, 0x00, 0x00, 0xF7]);
});
test('current combination dump round-trips', () => {
  const rec = fakeCombi('A', 0);
  const msg = currentCombiDump(4, rec);
  assert.deepEqual(msg.slice(0, 6), [0xF0, 0x42, 0x33, 0x63, 0x49, 0x00]);
  assert.equal(msg.at(-1), 0xF7);
  assert.deepEqual(decode7(msg.slice(6, -1)).slice(0, 352), rec);
  assert.throws(() => currentCombiDump(4, rec.slice(1)), RangeError);
});
test('parseTimbres reads the fake layout', () => {
  const t = parseTimbres(fakeCombi('A', 0));
  assert.deepEqual(t[0], { program: 1, bank: 0, channel: 16, status: 0, volume: 100, transpose: 0, top: 59, bottom: 36 });
  assert.deepEqual(t[1], { program: 2, bank: 1, channel: 16, status: 0, volume: 90, transpose: 12, top: 127, bottom: 60 });
  assert.equal(t[2].status, 1); assert.equal(t[3].status, 2); assert.equal(t[4].channel, 0);
});
test('withTimbre writes only the given fields and keeps the channel bits', () => {
  const rec = fakeCombi('A', 0);
  const out = withTimbre(rec, 1, { status: 1, transpose: -12, top: 71 });
  const t = parseTimbres(out)[0];
  assert.deepEqual([t.status, t.channel, t.transpose, t.top, t.bottom], [1, 16, -12, 71, 36]);
  assert.notEqual(out, rec); assert.equal(parseTimbres(rec)[0].status, 0);
});
test('program bank names', () => {
  const names = parseProgramBank(fakeProgramBank('C'));
  assert.equal(names.length, 128); assert.equal(names[73], 'C073 Prog');
});
test('no builder can produce a write or memory dump', () => {
  const built = [modeRequest(4), globalDumpRequest(4), combiBankDumpRequest(4, 'A'), combiDumpRequest(4, 'A', 0),
    programBankDumpRequest(4, 'A'), currentCombiDump(4, fakeCombi('A', 0))];
  const funcs = new Set(built.map(m => m[4]));
  for (const bad of [0x11, 0x1A, 0x4C, 0x4D, 0x50]) assert.ok(!funcs.has(bad), bad.toString(16));
});
```

  Fake layout for `fakeCombi(bank, number)` (name `"<id> Test"`, byte 118 = number % 16):
  T1 INT ch16 bank 0 prog 1 keys 36–59 vol 100 tr 0 · T2 INT ch16 bank 1 prog 2 keys 60–127 vol 90 tr +12 ·
  T3 Off ch16 keys 0–127 · T4 EXT ch16 · T5 INT ch 0 keys 0–127 · T6–T8 Off ch16 keys 0–127, vol 0.
  `fakeProgramBank(bank)`: 128 × 444 bytes, names `"<bank><nnn> Prog"`.

- [ ] **Step 2: Run `npm test`** – Expected: the new tests FAIL (functions not exported).
- [ ] **Step 3: Implement** the korg-sysex.js functions, the `askKorg`/`KorgError` move in korg-sync.js, and the
  fake-korg additions (`1D` with `request[5] & 0xF0 === 0x20` → `[...head, 0x4D, 0x00, request[5], request[6],
  ...encode7(fakeCombi(...)), 0xF7]`; `49` → `[...head, 0x23, 0xF7]` or `[...head, 0x24, 0x02, 0xF7]` when
  `refuseLive`; `1C` → `[...head, 0x4C, 0x00, request[5], 0x00, ...encode7(fakeProgramBank(...)), 0xF7]`).
- [ ] **Step 4: Run `npm test`** – Expected: all PASS (including the unchanged korg-sync tests).
- [ ] **Step 5: Commit** `git commit -m "Korg SysEx: single combination, program bank, current-buffer dump, timbres"`

---

### Task 2: Layer rules (pure)

**Files:**
- Create: `web/js/layers.js`
- Test: `tests/layers.test.js`

**Interfaces:**
- Consumes: `parseTimbres`, `withTimbre` (Task 1).
- Produces:
  - `KEYS = { low: 36, high: 96 }`
  - `noteName(n) -> string` (`60 → 'C4'`, `0 → 'C-1'`, `127 → 'G9'`, sharps as `C#4`)
  - `applyOverrides(base, overrides) -> number[]` – overrides `{ t1: { top: 71 }, … }`; unknown keys/fields ignored.
  - `setOverride(overrides, t, field, value) -> overrides` (new object)
  - `clampField(timbre, field, value) -> number` – volume 0..127; transpose −24..24; top ≥ bottom and bottom ≤ top,
    both 0..127; status only 0 or 1; program 0..127; bank 0..3.
  - `isEditable(timbre, globalChannel) -> { editable: boolean, reason: string|null }` – EXT/EX2 →
    `'external – no sound'`; INT with channel ∉ {16, globalChannel − 1} → `'other channel – not played from the
    keys'`; Off → editable (can be switched on).
  - `programLabel(bank, program, programs) -> string` – A–D: `"A073 ClassicAnaPad"` when the name is stored, else
    `"A073"`; bank ≥ 4: `"GM 073"`.
  - `transposeLabel(st) -> string` – multiples of 12: `"oct +1"`, `"oct 0"`, `"oct -2"`; else `"+7 st"`.
  - `zoneColours(timbres) -> (string|null)[8]` – one colour per distinct (bottom, top) pair among editable sounding
    timbres, from a fixed 8-colour palette, in timbre order; others `null`.
  - `throttle(send, ms) -> { push(value), flush(), cancel() }` – sends the first value at once, then at most one per
    `ms` with the latest value; `flush()` sends a pending value now; `cancel()` drops it.

- [ ] **Step 1: Write the failing tests** in `tests/layers.test.js`, covering: `noteName` (60, 0, 127, 61);
  `applyOverrides` changes only named fields and ignores `{ t9: …, t1: { bogus: 1 } }`; `clampField` keeps
  `bottom ≤ top` (`clampField({top: 59, bottom: 36}, 'bottom', 70) === 59`), clamps transpose 30 → 24 and volume −1 → 0;
  `isEditable` returns the two exact reasons for the fake T4 and T5 with globalChannel 4, editable for T1 and T3;
  `programLabel(0, 73, {})` = `'A073'`, with `programs = { A: { names: [...] } }` → `'A073 ClassicAnaPad'`,
  `programLabel(4, 73, {})` = `'GM 073'`; `transposeLabel` for 12, 0, −24, 7; `zoneColours` gives T1/T2 different
  colours and the same colour for two timbres with equal ranges; an all-zero record (`new Array(352).fill(0)`)
  parses and gets colours without throwing; `throttle` with `mock.timers` (node:test): push 1,2,3 within 150 ms →
  sends `[1]` then `[1,3]` after 150 ms; `cancel()` after a push drops it; `flush()` sends now.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `web/js/layers.js`.
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Layer rules: overrides, limits, labels, zones, throttle"`

---

### Task 3: Stored layers and Program names

**Files:**
- Modify: `web/js/store.js`
- Test: `tests/store.test.js`

**Interfaces:**
- Produces:
  - `SCHEMA_VERSION = 3`; `defaultData()` gains `layers: {}`, `programs: {}`; `view` accepts `'layers'`.
  - Layer entry: `data.layers[id] = { base: number[352], overrides: { t1..t8: {...} }, use: 'mine'|'original' }`.
  - `setLayer(data, id, entry) -> data`, `discardLayer(data, id) -> data`, `setProgramBank(data, bank, names,
    readAt) -> data` (`data.programs[bank] = { readAt, names }`).
  - `exportData` keeps `layers` (owner's work), drops `korg` and `programs`; `importData` accepts files that only
    have `layers`.

- [ ] **Step 1: Write the failing tests**: round-trip of a valid entry; on load, entries are **dropped** when `base`
  isn't 352 integers 0..255, `use` isn't `'mine'`/`'original'`, or the id is invalid; junk inside `overrides` is
  dropped field by field (keep `t1..t8` keys with known fields and integer values only); `programs` bank kept only
  with 128 strings and a parseable `readAt`; `view: 'layers'` survives load; v2 data loads with `layers: {}`; export
  contains `layers` but not `programs`.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement** in `store.js` (follow `normalizeKorg`'s style).
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Store: layer versions and program names"`

---

### Task 4: Talking to the Korg live

**Files:**
- Create: `web/js/korg-live.js`
- Modify: `web/js/midi.js`
- Test: `tests/korg-live.test.js`, `tests/midi.test.js`

**Interfaces:**
- Consumes: `askKorg`, `KorgError` (Task 1), builders/parsers (Task 1).
- Produces:
  - `MidiController.selectCombi(bank, number, after: number[][] = []) -> Promise<boolean>` – Bank Select, Program
    Change, then each `after` message, **in one synchronous send loop** (one `#sendAll` call).
  - `liveReply(midi, channel, timeoutMs = 2000) -> Promise<{ ok: boolean, error: string|null }>` – registers the wait
    immediately (call it **before** sending); ok on `23`, error text from `korgErrorText` on `24`/`26`, `'The Korg
    did not answer.'` on timeout.
  - `sendLive(midi, channel, record) -> Promise<{ ok, error }>` – `liveReply` then `sendSysex(currentCombiDump(...))`;
    a failed send → `{ ok: false, error: 'Could not send to the MIDI port. Check the port shown at the top.' }`.
  - `readCombi(midi, channel, bank, number) -> Promise<{ record: number[352]|null, error: string|null }>` – accepts
    only a `4D` whose body `[1] === 0x20 | b` and `[2] === number`; decoded shorter than 352 → error
    `'incomplete data from the Korg. Try again.'`.
  - `readProgramBanks(midi, { channel, banks, onProgress, onBank, timeouts }) -> Promise<{ read: string[], error }>`
    – like `syncNames`: Mode Request check, then each bank in A–D order, progress `Reading program bank B… (2 of 4)`,
    reject short dumps and other-bank replies (`body[1] & 0x03`).

- [ ] **Step 1: Write the failing tests**:
  - midi.test.js: `selectCombi('A', 0, [[0xF0, 1, 0xF7]])` → the fake port's sent list is exactly
    `[[B3 00 00], [B3 20 00], [C3 00], [F0 01 F7]]`.
  - korg-live.test.js (using `fakeKorg`): `readCombi` returns `fakeCombi('B', 5)` for B005; an answer for B006
    when B005 was asked is ignored (timeout error); `sendLive` → `{ ok: true }` and the request starts `… 49 00`;
    with `refuseLive` → `{ ok: false, error: /wrong mode/ }`; with `answer: false` → `'The Korg did not answer.'`;
    `readProgramBanks(['D','A'])` reads A then D, progress strings exact, names `'A000 Prog'`.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement** `korg-live.js` and the `after` parameter.
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Live Korg I/O: read one combination, send the current buffer, read program names"`

---

### Task 5: "My version" plays wherever a Combination is selected

**Files:**
- Modify: `web/js/app.js`, `web/js/nav.js`, `web/js/ui/combi-panel.js`, `web/js/ui/song-panel.js`,
  `web/index.html`, `web/css/app.css`, `tests/browser/ui-selftest.html`
- Test: `tests/nav.test.js`, `tests/browser/ui-selftest.html`

**Interfaces:**
- Consumes: `applyOverrides` (Task 2), `currentCombiDump` (Task 1), `liveReply` (Task 4), `selectCombi(…, after)`.
- Produces:
  - `isMine(id, data) -> boolean` in nav.js (`data.layers?.[id]?.use === 'mine'`).
  - `selection.select(id)` unchanged signature/return; when `isMine`, sends `[currentCombiDump(ch, applyOverrides(base,
    overrides))]` as `after`, with `liveReply` registered first. Listeners are now called `fn(id, live)` where `live`
    is that promise or `null`.
  - Header `<output id="notice" class="notice">` (index.html and ui-selftest.html): set to
    `A000: my version not loaded – playing the original` when `live` resolves not ok; cleared on the next select.
  - `✎` (`<span class="mine-mark" title="My version">✎</span>`) after the name in the Combinations grid cells and the
    Song step list when `isMine`.

- [ ] **Step 1: Write the failing tests**: nav.test.js for `isMine`. In ui-selftest.html, before `app.js` is imported,
  seed `localStorage` with a v3 object whose `layers.A005 = { base: fakeCombi('A', 5), overrides: { t1: { top: 71 } },
  use: 'mine' }` (import `fakeCombi` from the helper); then add checks:
  - click A005 → `SENT` = bank select, PC `c3 05`, then one line starting `f0 42 33 63 49 00`, and nothing else;
  - the A005 cell shows `✎`, A004 doesn't;
  - click A004 → no `49` sent;
  - set `window.KORG_SILENT = true`, click A005 → the select still happens (LCD shows A005) and after 2.2 s `#notice`
    reads `A005: my version not loaded – playing the original`; reset `KORG_SILENT`, click A004 → notice empty.
  (Keep the existing checks; adjust the first check's expectations only if seeding changes them.) In
  `tests/ui.test.js` raise `--virtual-time-budget` from 8000 to 20000: the 2 s Korg timeout exceeds the old budget.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Play my version wherever a combination is selected; ✎ mark"`

---

### Task 6: Piano component

**Files:**
- Create: `web/js/ui/piano.js`
- Modify: `web/css/app.css`
- Test: `tests/piano.test.js`

**Interfaces:**
- Produces:
  - `keyGeometry(low, high) -> Array<{ note, black: boolean, left: number, width: number }>` – percentages of the
    full width; white keys equal width; black keys 58 % of a white key wide, centred on the boundary with the
    classic offsets (C# −0.12, D# +0.12, F# −0.14, G# 0, A# +0.14 of a white key). `low`/`high` must be white keys.
  - `spanOf(geometry, bottom, top) -> { left, right, clippedLow: boolean, clippedHigh: boolean } | null` – from the
    left edge of `max(bottom, low)` to the right edge of `min(top, high)`; `null` when the range doesn't touch the
    keyboard (caller shows an edge stub).
  - `noteAt(geometry, fraction) -> note` – black keys win where they overlap (upper part not needed: one value per x).
  - `mountPiano(root, { low = 36, high = 96 }) -> { element, setMarks(marks: Map<note, string[]>) }` – DOM only;
    approved look: tall keys (≈190 px), cream-white keys (`#fffdf2`) with thin dark separators, long black keys
    (≈60 % height) with bevel and soft shadow, red strip on top, C labels, zone colour marks at the bottom of each key.
    No Korg knowledge. Key elements carry `data-note` (future pressed-key view).

- [ ] **Step 1: Write the failing tests**: 36..96 → 61 keys, 36 white; white key width = 100/36; C#2 is black and
  its centre is left of the C2/D2 boundary; `spanOf(g, 0, 59)` → left 0, `clippedLow` true, right = right edge of B3
  (= 14 × 100/36); `spanOf(g, 97, 127)` → `null`; `noteAt(g, 0.5 / 36)` → 36; importing piano.js in node doesn't touch
  `document`.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement** (reference look: `.superpowers/brainstorm/1163-1797685961/content/lanes-v4.html`).
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Piano component: geometry and approved look"`

---

### Task 7: Layers tab – view, switch, discard

**Files:**
- Create: `web/js/ui/layer-panel.js`, `tests/browser/layers-selftest.html`
- Modify: `web/js/app.js`, `web/index.html`, `web/css/app.css`, `tests/ui.test.js`

**Interfaces:**
- Consumes: Tasks 1–6; `selection` (`current`, `select`, `subscribe(fn(id, live))`), `getData/setData`, `midi`,
  `sysex`.
- Produces: `mountLayerPanel(root, deps) -> { refresh() }`; third tab button
  `<button id="tab-layers" class="tab" … data-view="layers">Layers</button>` and `<section id="layers-root" hidden>`.
  `tests/ui.test.js` runs every page in a list: `ui-selftest.html` (≥ 25 checks) and `layers-selftest.html` (≥ 15).

Behaviour (spec "Design"):
- No `selection.current` → `Pick a combination first`. No SysEx → the same explanation text family as Read names,
  nothing editable.
- On show / selection change: `Reading A000 from the Korg…`, `readCombi` → base. If a layer entry exists, update its
  `base`. Show **original** values when `use` is `'original'` or no entry, else `applyOverrides`.
- Top bar: LCD-style id + name, switch `Original (Korg)` | `My version` (`aria-pressed`), note `not saved to the
  Korg`, `Discard my edits` (only when overrides exist).
- Switch → Original: `setLayer(..., use: 'original')` then `selection.select(id)` (sends PC only). Switch → My version:
  ensure an entry (`overrides: {}` if new), `use: 'mine'`, `selection.select(id)`; await `live`; if not ok, set `use`
  back to `'original'` and show the error line.
- Discard: `confirm('Discard your version of A000? The Korg\'s original stays.')`; yes → `discardLayer`, then
  `selection.select(id)`.
- Lanes T1–T8: on/off box, bar via `spanOf` (clip arrows ◂ ▸ when clipped; edge stub labelled with the real range
  when `null`), label `programLabel`, meta `vol N · transposeLabel`. Non-editable timbres greyed with their `reason`,
  no handles. Off timbres faded, box unchecked. Piano marks from `zoneColours`.

- [ ] **Step 1: Write the failing checks** in `layers-selftest.html` (same harness as ui-selftest; `KORG_REPLY = b =>
  korgReply(b, window.KORG_OPTS ?? {})`): Layers tab with nothing selected shows `Pick a combination first`; select
  A000 in Combinations, open Layers → request `… 1d 20 00 00 f7` sent, 8 lanes, T1 label `A001` until program names
  exist, T4 greyed `external – no sound`, T5 greyed `other channel – not played from the keys`, T3 box unchecked;
  T1 bar spans C2–B3; T2 clipped high; switch shows `Original (Korg)` active; click `My version` → a `49` is sent,
  ✎ appears on A000 in the grid, `Discard my edits` hidden (no edits yet); click `Original (Korg)` → only `c3 00`
  sent; with `KORG_OPTS = { refuseLive: true }` clicking `My version` leaves `Original (Korg)` active and shows an
  error; with `KORG_SILENT` the read shows the no-answer text; a second page load with SysEx refused (fake
  `requestMIDIAccess` rejecting `{sysex:true}`) shows the permission text and still selects combinations.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement** the panel, tab wiring in app.js (`views.layers`, `panels.layers`), CSS.
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Layers tab: lanes over the piano, Original / My version switch, discard"`

---

### Task 8: Layers tab – live editing and sound names

**Files:**
- Modify: `web/js/ui/layer-panel.js`, `web/css/app.css`, `tests/browser/layers-selftest.html`

**Interfaces:**
- Consumes: `clampField`, `setOverride`, `throttle`, `isEditable` (Task 2); `sendLive`, `readProgramBanks` (Task 4);
  `setLayer`, `setProgramBank` (Task 3); `noteAt` (Task 6).

Behaviour (spec "Editing", "Program names"):
- Any edit while Original is showing first switches to My version (without the PC: just set `use: 'mine'` and send
  the edited record), so the original is never edited.
- Bar handles (pointer drag) set bottom/top via `noteAt`, snapping to semitones; the editor row (Sound, Keys
  bottom–top shown with `noteName`, Volume slider, Octave −/+ = ±12) edits the selected lane; on/off box toggles
  status 0 ↔ 1.
- Every edit: `clampField` → `setOverride` → store → `throttle(150).push(record)`; pointer-up / slider `change` →
  `flush()`. Each send goes through `sendLive`; ok → remember these overrides as confirmed; not ok → restore the last
  confirmed overrides, re-render, show the error line.
- **Ordering guard:** on any selection change, `cancel()` the throttle; the throttled sender also checks
  `selection.current === id` before sending.
- Sound picker: text input with a datalist of A–D labels from `programLabel`; only an exact label is accepted.
  `Read sound names from Korg` button (also shown inside the picker when no names are stored) runs
  `readProgramBanks` for A–D with the progress text and stores each bank as it arrives.

- [ ] **Step 1: Write the failing checks** in `layers-selftest.html`: set T1 volume to 80 via the slider → after
  `change`, exactly one new `49` and its decoded T1 volume is 80; three quick slider `input` events + `change` →
  at most 2 `49`s, last one has the final value; octave + on T1 → transpose 12 in the sent record; dragging T1's top
  handle to the D4 position → top 62; editing while Original is active flips the switch to My version and ✎ appears;
  with `refuseLive` an edit is undone (slider back, error line shown); **ordering:** start a slider drag (input
  events), then click A001 in Combinations before release → `SENT` after the `c3 01` contains no `49`; `Read sound
  names from Korg` sends 4 `1c` requests, progress text seen, T1 label becomes `A001 A001 Prog`; picking
  `B002 B002 Prog` in T1's picker sends a record with T1 bank 1, program 2.
- [ ] **Step 2: Run `npm test`** – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`** – Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Layers tab: live editing, throttled sends, sound names"`

---

### Task 9: Hardware check with the owner and docs

**Files:**
- Modify: `FINDINGS.md`, `README.md` (feature list)

- [ ] **Step 1:** Owner starts `start.bat`; on A000: open Layers (lanes match the 2026-12-19 probe: bells C5…,
  choir C-1…B3 clipped low, pad + strings C4–B4); press `Read sound names from Korg` (~85 s); switch T1–T3 off →
  top keys silent; drag the choir's top to B4 → choir + pad on C4–B4; toggle Original / My version and hear the
  difference; select A001 then A000 in the grid → A000 comes back as My version within a moment; Discard → original.
- [ ] **Step 2:** Record results and anything tuned (throttle) in FINDINGS.md; add "Layers tab" to README.
- [ ] **Step 3: Run `npm test`** – Expected: PASS.
- [ ] **Step 4: Commit** `git commit -m "Layers tab verified on the Korg; docs"`
