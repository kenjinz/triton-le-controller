# TRITON Le Combination Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser page (Edge/Chrome, Web MIDI) that lists the TRITON Le's 384 combinations (banks A–C) with
names, and selects one on the Korg with a click.

**Architecture:** Plain HTML/CSS/JS ES modules, with no build step and no framework. The pure modules (`korg`, `store`,
`nav`, and `midi` with an injected MIDI access object) are unit-tested with Node. The UI panel wires them to the DOM.
Factory names come from a JS data file generated once from Korg's Voice Name List PDF by a Python script. The page is
served on localhost by `start.bat`.

**Tech Stack:** HTML/CSS/JavaScript (ES2022 modules), Web MIDI API, Node 26 `node --test`, Python 3.14 (`.venv`,
`mido` + `python-rtmidi`) for the mode check and generator, `pdftotext` (at `/mingw64/bin/pdftotext`).

**Spec:** `docs/superpowers/specs/2026-12-19-combi-browser-design.md`. Read it first. Background: `FINDINGS.md`.

## Global Constraints

- **Never write to the Korg.** The only MIDI the web app sends: CC#0, CC#32, Program Change, CC#120, CC#123.
- Combination select = `CC#0 = 0`, `CC#32 = bank (A=0, B=1, C=2)`, `Program Change = number (0–127)`, in that order, back-to-back.
- Banks are **A, B, C only**, 128 each, numbered 000–127. Entry ID format: bank letter + 3 digits, e.g. `A003`.
- Default MIDI channel **4** (user-facing 1–16). Default output: the port whose name contains `QUAD-CAPTURE`.
- List order always equals Korg order. Filters hide entries and never reorder them.
- Renaming never removes the factory name. An empty rename reverts to the factory name.
- Nothing is shown as "current" until the user selects something in this session.
- Web MIDI is requested **without** SysEx in this phase.
- User-entered names are rendered with `textContent`, never `innerHTML`.
- The project is not a git repo yet. Commit steps apply only if the user has approved `git init`. Otherwise skip them.

## Review Focus

1. **The browser's port name differs from mido's.** rtmidi appends an index (`QUAD-CAPTURE 1`), but Web MIDI will
   likely report just `QUAD-CAPTURE`. The port must be matched by substring. Pinned in Task 5 (`pickOutput` tests).
2. **Port held by another program** (a test script left running). `send()`/`open()` fail. The user should see "port busy –
   close other MIDI programs", not a silent no-op. Pinned in Task 5 (`send throws → status 'busy'`).
3. **QUAD-CAPTURE unplugged and replugged mid-session.** Status goes to `no-port`, then back to `ready` with the port
   re-picked automatically. Pinned in Task 5 (statechange test).
4. **Corrupt saved data or importing the wrong file.** Corrupt storage loads defaults. A bad import throws a readable
   error and leaves current data untouched. Pinned in Task 4.
5. **Held-down key repeat.** Holding Enter must not fire a stream of program changes. Ignore `keydown` with
   `e.repeat` for Enter. Checked in Task 7's manual steps.

---

## File Structure

| File | Responsibility |
|---|---|
| `midi_mode_check.py` | One-off listening check: is the Korg in Combination mode? (Task 1) |
| `tools/gen_combis.py` | Parse the PDF and write `web/data/combis.js` (Task 2) |
| `web/data/combis.js` | Generated: `export const COMBIS = [...]` (Task 2) |
| `web/js/korg.js` | Pure: IDs and MIDI byte builders (Task 3) |
| `web/js/store.js` | Pure: user data defaults/load/save/rename/favourites/import/export (Task 4) |
| `web/js/midi.js` | Port selection, status, sending, with an injected `MIDIAccess` (Task 5) |
| `web/js/nav.js` | Pure: step next/prev, filter, display name (Task 6) |
| `web/js/ui/combi-panel.js` | Combination browser panel DOM (Task 7) |
| `web/js/app.js` | Bootstraps: access, store, header (port/channel/status/panic), panel (Task 7) |
| `web/index.html`, `web/css/app.css`, `web/manifest.webmanifest`, `web/icon.svg` | Page shell (Task 7) |
| `start.bat` | Serve `web/` on localhost and open Edge (Task 7) |
| `package.json` | `{"type":"module"}` plus `test` script (Task 3) |
| `tests/*.test.js` | Node tests |

---

### Task 1: Combination-mode listening check (decision gate)

**Files:**
- Create: `midi_mode_check.py` (project root, next to `midi_send_test.py`, so `import midi_send_test as t` works)

**Interfaces:**
- Consumes from `midi_send_test.py`: `find_port(names, requested, keyword, kind)`, `send_bank_program(out, channel, msb, lsb, program)`,
  `play_test_notes(out, channel)`, `ask(question) -> bool`, `log(text)`, `all_notes_off(out)`, and the module global `_log`
  (set it to an open file before calling `log`/`ask`, as `midi_probe_test.py` does).
- Produces: `mode_check_log.txt` with the user's answers and a final verdict line.

- [ ] **Step 1: Write the script.** Same CLI as `midi_probe_test.py` (`--channel` default 4, `--out`). For each slot, in
  order `A001`, `A003`, `A015` (bank A → LSB 0, programs 1, 3, 15): log what each mode would sound like (Combination:
  "Dynamic Strings" / "Bass&WhirlySplit (bass low, keys high)" / "Heavy Organ"; Program: "Acoustic Piano" / "Legato
  Strings" / "Xpanded Voice"), select it, play `play_test_notes`, plus for A003 also a low note (36) and a high note (84).
  Then ask `"Did it sound like the COMBINATION description?"`. Verdict: `Combination` if at least 2 of 3 are yes;
  `Program` if at least 2 of 3 match the Program descriptions (ask a second question per slot only when the first answer
  is no); otherwise `Unclear`. Call `all_notes_off` in `finally`.
- [ ] **Step 2: Run it with the user.** Run: `.venv\Scripts\python midi_mode_check.py`. The user listens and answers.
  Expected: `mode_check_log.txt` ends with `VERDICT: Combination`.
- [ ] **Step 3: Gate.** If the verdict is not `Combination`, **stop and report to the user**. The spec (§7.7) says the
  design must be revisited. Do not continue to Task 2.
- [ ] **Step 4: Commit** `midi_mode_check.py mode_check_log.txt` — "chore: combination-mode listening check".

---

### Task 2: Factory combination name data

**Files:**
- Create: `tools/gen_combis.py`, `web/data/combis.js` (generated), `tests/combis.test.js`

**Interfaces:**
- Produces: `web/data/combis.js` exporting
  `export const COMBIS = [{ id: "A000", bank: "A", number: 0, name: "Ballad Layer EP", category: "Keyboard" }, ...]`.
  The file has 384 entries in Korg order (A000…A127, B000…C127) and a header comment saying it is generated by
  `tools/gen_combis.py` from `Le_VoiceNameList_EFG2.pdf`.

- [ ] **Step 1: Write the failing test** `tests/combis.test.js` (needs `package.json` from Task 3. If you do this task
  first, create `package.json` here as Task 3 specifies):

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBIS } from '../web/data/combis.js';

const CATEGORIES = new Set(['Keyboard','Organ','Bell/Mallet/Perc','Strings','BrassReed','Orchestral','World',
  'Guitar/Plucked','Pads','MotionSynth','Synth','LeadSplits','BassSplits','Complex & SE','Ds/Hits']);

test('384 entries, 128 per bank, in Korg order', () => {
  assert.equal(COMBIS.length, 384);
  COMBIS.forEach((c, i) => {
    assert.equal(c.bank, 'ABC'[Math.floor(i / 128)]);
    assert.equal(c.number, i % 128);
    assert.equal(c.id, c.bank + String(c.number).padStart(3, '0'));
  });
});
test('names are non-empty, trimmed, at most 16 chars', () => {
  for (const c of COMBIS) { assert.ok(c.name.length >= 1 && c.name.length <= 16, c.id); assert.equal(c.name, c.name.trim()); }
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
```

- [ ] **Step 2: Run it.** Run: `node --test tests/combis.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `tools/gen_combis.py`.** Usage: `.venv\Scripts\python tools\gen_combis.py [pdf] [out]`, with defaults
  `Le_VoiceNameList_EFG2.pdf` and `web/data/combis.js`. It runs `pdftotext -layout` into a temp file, keeps only the text
  between the `Combinations (Preload)` heading (the one at the start of a line, not the table of contents) and the next
  line starting with `Programs (Preload)`. In that layout, the ID and name are at the start of a line (`A000 Ballad Layer EP`).
  The category is on a nearby line **without** an ID (above or below, varying). It sits in the left column before the
  arpeggio/pattern columns, and can be followed by `On`/`Off`. Match the category from the left-column text against the
  known category set (the same list as the test), and pair each ID with the closest category line that isn't claimed by a
  neighbouring ID. Names are up to 16 characters and may contain single spaces and punctuation. Cut the name where the
  layout's column gap (2+ spaces) starts. Fail loudly (non-zero exit) if any bank doesn't have exactly 128 entries or any
  category is unmatched. Write JSON-ish JS with `json.dumps(..., ensure_ascii=False)` per entry. After generating, compare
  10 random entries by eye against `pdftotext` output and note them in the commit message.
- [ ] **Step 4: Generate and test.** Run: `.venv\Scripts\python tools\gen_combis.py` then `node --test tests/combis.test.js`.
  Expected: generator prints `384 combinations written`, and all 4 tests PASS. If a category outside the set shows up and
  it really is in the PDF's category column, add it to both the test and the generator.
- [ ] **Step 5: Commit** `tools/gen_combis.py web/data/combis.js tests/combis.test.js` — "feat: factory combination names from Voice Name List".

---

### Task 3: `korg` message builders

**Files:**
- Create: `package.json`, `web/js/korg.js`, `tests/korg.test.js`

**Interfaces:**
- Produces (all exported from `web/js/korg.js`):
  - `BANKS: readonly ['A','B','C']`
  - `combiId(bank: string, number: number) -> string` → `"A003"`
  - `parseCombiId(id: string) -> {bank, number} | null` (null for anything not matching `/^[ABC]\d{3}$/` with number ≤ 127)
  - `selectCombiMessages(channel: number, bank: string, number: number) -> number[][]`. `channel` is 1–16. Throws `RangeError` on a bad channel, bank or number.
  - `panicMessages(channel: number) -> number[][]`

- [ ] **Step 1: Create `package.json`:** `{"name":"triton-le-controller","private":true,"type":"module","scripts":{"test":"node --test tests/"}}`
- [ ] **Step 2: Write failing tests** `tests/korg.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combiId, parseCombiId, selectCombiMessages, panicMessages } from '../web/js/korg.js';

test('combiId / parseCombiId', () => {
  assert.equal(combiId('A', 3), 'A003');
  assert.equal(combiId('C', 127), 'C127');
  assert.deepEqual(parseCombiId('B010'), { bank: 'B', number: 10 });
  for (const bad of ['D000', 'A128', 'a003', 'A03', '', null]) assert.equal(parseCombiId(bad), null);
});
test('select on channel 4 matches the verified bytes', () => {
  assert.deepEqual(selectCombiMessages(4, 'A', 0), [[0xB3, 0x00, 0x00], [0xB3, 0x20, 0x00], [0xC3, 0x00]]);
  assert.deepEqual(selectCombiMessages(4, 'C', 127), [[0xB3, 0x00, 0x00], [0xB3, 0x20, 0x02], [0xC3, 0x7F]]);
  assert.deepEqual(selectCombiMessages(1, 'B', 5), [[0xB0, 0x00, 0x00], [0xB0, 0x20, 0x01], [0xC0, 0x05]]);
});
test('select rejects bad input', () => {
  for (const args of [[0, 'A', 0], [17, 'A', 0], [4, 'D', 0], [4, 'A', 128], [4, 'A', -1], [4, 'A', 1.5]])
    assert.throws(() => selectCombiMessages(...args), RangeError);
});
test('panic = All Sound Off then All Notes Off', () => {
  assert.deepEqual(panicMessages(4), [[0xB3, 120, 0], [0xB3, 123, 0]]);
});
```

- [ ] **Step 3: Run it.** `node --test tests/korg.test.js` → FAIL (module not found).
- [ ] **Step 4: Implement `web/js/korg.js`** with the signatures above. No browser APIs.
- [ ] **Step 5: Run it.** `node --test tests/korg.test.js` → 4 PASS.
- [ ] **Step 6: Commit** — "feat: korg message builders".

---

### Task 4: `store` user data

**Files:**
- Create: `web/js/store.js`, `tests/store.test.js`

**Interfaces:**
- Consumes: `parseCombiId` from `korg.js`.
- Produces (exported from `web/js/store.js`). `storage` is any object with `getItem(key)`/`setItem(key, value)`. All
  mutators are pure and return a new object:
  - `STORAGE_KEY = 'tritonle.v1'`, `SCHEMA_VERSION = 1`
  - `defaultData() -> {version: 1, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null}`
  - `loadData(storage) -> Data`. Missing, corrupt or non-object data gives `defaultData()`. Missing fields are filled from defaults. Invalid IDs are dropped.
  - `saveData(storage, data) -> void`
  - `setRename(data, id, name) -> Data` (trimmed; empty deletes the rename)
  - `toggleFavourite(data, id) -> Data` (favourites kept sorted in Korg order)
  - `exportData(data) -> string` (pretty JSON)
  - `importData(text) -> Data`. Throws `Error` with a message starting `Import failed:` when the text isn't JSON or has no `renames`/`favourites`. Invalid IDs are dropped. The channel is clamped to 1–16, or defaults if invalid.

- [ ] **Step 1: Write failing tests** `tests/store.test.js` using an in-memory storage
  (`const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }`):
  - `loadData(mem())` deep-equals `defaultData()`.
  - Corrupt storage: `setItem(STORAGE_KEY, '{nope')` → `loadData` deep-equals `defaultData()`.
  - Round trip: `saveData` then `loadData` returns equal data.
  - `setRename(d, 'A003', '  My Split ')` → `renames.A003 === 'My Split'`. Then `setRename(.., 'A003', '   ')` → `'A003' in renames === false`. The original `d` is unchanged.
  - `toggleFavourite` twice on `B001` → not a favourite. Toggle `C000`, `A005`, `B001` → `favourites` deep-equals `['A005','B001','C000']`.
  - `importData(exportData(d))` deep-equals `d`.
  - `importData('not json')` and `importData('{"foo":1}')` throw `/^Import failed:/`.
  - `importData('{"renames":{"A001":"x","Z999":"y"},"favourites":["D000","A002"],"channel":40}')` gives renames `{A001:'x'}`, favourites `['A002']`, channel `16`.
- [ ] **Step 2: Run** `node --test tests/store.test.js` → FAIL.
- [ ] **Step 3: Implement `web/js/store.js`** with the signatures above.
- [ ] **Step 4: Run** `node --test tests/store.test.js` → all PASS.
- [ ] **Step 5: Commit** — "feat: user data store with import/export".

---

### Task 5: `midi` controller

**Files:**
- Create: `web/js/midi.js`, `tests/midi.test.js`

**Interfaces:**
- Consumes: `selectCombiMessages`, `panicMessages` from `korg.js`.
- Produces (exported from `web/js/midi.js`):
  - `pickOutput(outputs: Array<{id, name}>, savedId: string|null) -> {id, name} | null`. Use the saved ID if it's present, else the first whose
    name contains `QUAD-CAPTURE` (case-insensitive), else `null`.
  - `requestAccess(nav = globalThis.navigator) -> Promise<{access, status}>`, where status is `'unsupported'` (no
    `requestMIDIAccess`) / `'denied'` (rejected) / `'ok'`. Calls `requestMIDIAccess({ sysex: false })`.
  - `class MidiController`:
    - `constructor(access, { savedPortId = null, channel = 4, onChange = () => {} })`
    - `outputs() -> Array<{id, name}>` from `access.outputs.values()`
    - `get status` → `'no-port' | 'ready' | 'busy'`. `get portId`, `get channel`.
    - `selectOutput(id)`, `setChannel(n)` (1–16, else `RangeError`)
    - `selectCombi(bank, number) -> boolean`, `panic() -> boolean`. Each sends the `korg.js` messages via `output.send(bytes)`.
      If `send` throws, status becomes `'busy'` and it returns `false`. A later successful send sets status back to `'ready'`.
    - Listens to `access.onstatechange` (or `addEventListener('statechange')`). When the current port disappears, status is `'no-port'`.
      When a matching port appears, it's re-picked via `pickOutput`. Calls `onChange()` after every status, port or channel change.

- [ ] **Step 1: Write failing tests** `tests/midi.test.js` with a fake access:
  `fakeAccess(ports)` returns `{ outputs: Map(id → {id, name, sent: [], send(b){ this.sent.push(b) }}), onstatechange: null }`
  plus a helper that mutates the map and calls `onstatechange({ port })`. Tests:
  - `pickOutput([{id:'1',name:'Microsoft GS Wavetable Synth'},{id:'2',name:'QUAD-CAPTURE'}], null).id === '2'`; same with name `'QUAD-CAPTURE 1'` → `'2'`; saved ID `'1'` present → `'1'`; no match → `null`.
  - `new MidiController(fakeAccess([QUAD]), {})` → `status === 'ready'`, `channel === 4`. Then `selectCombi('B', 7)` → port `sent` deep-equals `[[0xB3,0,0],[0xB3,0x20,1],[0xC3,7]]`.
  - `setChannel(1)` then `panic()` → sent `[[0xB0,120,0],[0xB0,123,0]]`. `setChannel(0)` throws `RangeError`.
  - Port whose `send` throws → `selectCombi` returns `false`, `status === 'busy'`, `onChange` was called.
  - Remove the port and fire statechange → `status === 'no-port'`, and `selectCombi` returns `false` without throwing. Re-add a port named `QUAD-CAPTURE` with a new ID and fire → `status === 'ready'`, new `portId`.
  - `requestAccess({})` → `status 'unsupported'`; `requestAccess({ requestMIDIAccess: () => Promise.reject(new Error()) })` → `'denied'`.
- [ ] **Step 2: Run** `node --test tests/midi.test.js` → FAIL.
- [ ] **Step 3: Implement `web/js/midi.js`.**
- [ ] **Step 4: Run** `node --test tests/midi.test.js` → all PASS.
- [ ] **Step 5: Commit** — "feat: MIDI controller with port auto-pick and status".

---

### Task 6: `nav` stepping and filtering

**Files:**
- Create: `web/js/nav.js`, `tests/nav.test.js`

**Interfaces:**
- Consumes: `COMBIS` shape from Task 2, `Data` from Task 4, `combiId`/`parseCombiId` from `korg.js`.
- Produces (exported from `web/js/nav.js`):
  - `stepCombi(id: string, delta: 1 | -1) -> string`. Wraps across banks: `A127`+1 → `B000`, `C127`+1 → `A000`, `A000`−1 → `C127`.
  - `displayName(combi, data) -> string`: the user's rename if set, else the factory name, else `combi.id`.
  - `filterCombis(combis, { bank, query = '', favouritesOnly = false }, data) -> combi[]`. With an empty query and
    `favouritesOnly` false, it returns that bank's entries. Otherwise it searches **all banks**: a case-insensitive
    substring match on the rename, factory name, category or ID, and/or membership in favourites. The input order is
    always preserved.

- [ ] **Step 1: Write failing tests** `tests/nav.test.js` (use the real `COMBIS`):
  - `stepCombi` for the three wrap cases above, plus `B010`+1 → `B011`.
  - `displayName(A003, {renames:{A003:'My Split'}})` → `'My Split'`, and without a rename → `'Bass&WhirlySplit'`.
  - `filterCombis(COMBIS, {bank:'B'}, defaultData())` → length 128, first ID `B000`.
  - Query `'strings'` → non-empty, includes `A001`, results are in ascending Korg order, and IDs come from more than one bank.
  - Query `'my split'` with a rename on `C050` → `['C050']`. Query `'a003'` → includes `A003`.
  - `favouritesOnly` with favourites `['C001','A002']` → IDs `['A002','C001']`.
- [ ] **Step 2: Run** `node --test tests/nav.test.js` → FAIL.
- [ ] **Step 3: Implement `web/js/nav.js`.**
- [ ] **Step 4: Run** `node --test` (all tests) → all PASS.
- [ ] **Step 5: Commit** — "feat: combination stepping and filtering".

---

### Task 7: Page, panel, launcher

**Files:**
- Create: `web/index.html`, `web/css/app.css`, `web/js/app.js`, `web/js/ui/combi-panel.js`, `web/manifest.webmanifest`,
  `web/icon.svg`, `start.bat`

**Interfaces:**
- Consumes: everything from Tasks 2–6.
- Produces: `mountCombiPanel(root: HTMLElement, { combis, getData, setData, midi }) -> { refresh() }` in
  `combi-panel.js`. `app.js` builds the header and calls it. A future panel follows the same `mount…(root, deps)` shape.

Behaviour, from spec §7.1–7.3 and §7.6:
- **Header:** title, a port `<select>` (from `midi.outputs()`, choice saved to `data.port`), a channel `<select>` 1–16
  (saved to `data.channel`), a status pill, a Panic button. Status text: `unsupported` → "Use Edge or Chrome";
  `denied` → "MIDI permission denied"; `no-port` → "QUAD-CAPTURE not found"; `busy` → "Port busy – close other MIDI
  programs"; `ready` → "Ready".
- **Panel:**
  - A/B/C tabs, a Favourites toggle and a search box (all wired to `filterCombis`).
  - Grid cells show the ID, `displayName`, category, a "(factory name)" line when renamed, a ★/☆ toggle and a ✎ button.
  - The "Now:" bar is empty until the first selection.
  - Click or Enter calls `midi.selectCombi`. On `true`, highlight the cell and set `data.lastSelected`. On `false`, leave
    the highlight unchanged (the status pill shows why).
- **Rename:** double-click or F2 turns the name into an `<input>`. Enter or blur commits via `setRename`, Esc cancels.
- **Keys:**
  - ←/→ moves focus with `stepCombi`, switching tab when it crosses a bank (only when no filter is active; with a filter it moves within the visible list).
  - ↑/↓ moves by the current column count (from `getComputedStyle(grid).gridTemplateColumns`).
  - `1`/`2`/`3` switch tabs. `/` or Ctrl+F focus search.
  - Ignore shortcut keys while typing in an input.
  - Ignore `keydown` with `e.repeat` for Enter.
- **On load:** scroll to `data.lastSelected` without highlighting it.
- **Export/Import buttons:** export downloads `triton-le-names.json` via a Blob link. Import uses `<input type=file>`, then `importData`. On error, show `e.message` and keep the current data.
- `start.bat`: `cd /d "%~dp0web"`, start Edge at `http://localhost:8765/`, then run `"%~dp0.venv\Scripts\python.exe" -m http.server 8765 --bind 127.0.0.1`.
  If `.js` is served with the wrong MIME type (a Windows registry issue), switch to a tiny `tools/serve.py` that sets
  `text/javascript` for `.js` and `.mjs`.
- `manifest.webmanifest` links `icon.svg` with `display: standalone`, so Edge offers "Install as app".

- [ ] **Step 1: Build the shell and header** (`index.html`, `app.css`, `app.js`, `start.bat`, manifest, icon). Verify: run
  `start.bat`. Edge opens, the status pill shows "Ready" with the QUAD-CAPTURE port selected, and there are no console errors.
- [ ] **Step 2: Build `combi-panel.js`.** Verify in the browser: A shows 128 cells A000–A127. Search `organ` shows hits from
  A, B and C in order. A star survives a page reload.
- [ ] **Step 3: Manual check on the Korg** (spec §7.8). Close every Python MIDI script first. Then confirm by ear:
  A000, A127, B000, C127 select and play. → from A127 moves focus to B000 and Enter plays it. Rename A003 to "My Split",
  reload, and the name persists with "(Bass&WhirlySplit)" shown. Holding Enter fires only once. Panic stops held notes.
  Unplug the QUAD-CAPTURE USB → "QUAD-CAPTURE not found". Replug → "Ready" without a reload. Start `midi_receive_test.py`
  first, then load the page → the status explains the problem instead of silently failing. Export, clear site data,
  import → the renames are back.
- [ ] **Step 4: Run** `node --test` → all PASS.
- [ ] **Step 5: Update `FINDINGS.md` §8 (files) and §7 (mark open questions 1–3 answered).** Commit — "feat: combination browser page".
