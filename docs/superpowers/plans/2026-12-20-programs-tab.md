# Programs Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Programs tab that puts the Korg in Program mode and plays single Programs, switching back to Combination mode automatically whenever a Combination is selected, with Program names easy to read and shown everywhere.

**Architecture:** The shared `selection` object moves out of `app.js` into a testable `web/js/selection.js` and learns the Korg's mode (`'combi' | 'program' | null`). It sends Mode Change (`4E`) and waits for the Korg's `23` before any Bank Select / Program Change. A shared names reader (`web/js/program-names.js`) serves both the Layers tab and the new Programs tab.

**Tech Stack:** Plain ES modules, Web MIDI (SysEx), `node --test`, headless-Edge browser self-tests (`tests/ui.test.js`).

**Spec:** `docs/superpowers/specs/2026-12-20-programs-tab-design.md`

## Global Constraints

- Never write to the Korg's memory. Allowed sends: Mode Change `F0 42 3g 63 4E mm F7` (mm `00` Combination, `02` Program), Bank Select (CC#0 = 0, CC#32 = bank) + Program Change, notes/panic, read requests, and the existing `49`.
- Program banks: A–D only, CC#32 LSB A=0, B=1, C=2, D=3 (verified 2026-12-20). No GM banks.
- A mode change counts only when the Korg answers `23` within 2 s; `24` / `26` / silence = not switched.
- No Program Change and no `49` is ever sent while the Korg is (or may still be) in the other mode for that selection.
- Newest selection wins: a click superseded during a mode-change wait sends nothing after the wait.
- Without SysEx permission, Combination selection behaves exactly as today (no `4E`), and the Programs tab explains it needs SysEx.
- User-facing text style follows the existing app (short, plain, no jargon). Tests: everything runs from `npm test`; real backup data is never committed.

## Review Focus

1. **Korg already in Program mode when the app starts** (left there last session): the first Combination click must switch it back, not play a Program while showing a Combination. → Task 2 test "start-up mode check: Program mode is switched back on the first combination".
2. **Quick clicks across modes** (Program tile, then a Song step / footswitch at once): no stale Program Change after the newer Combination. → Task 2 test "a program superseded during its mode wait sends nothing".
3. **Korg silent to `4E`** (Exclusive turned off, Korg off): Combination selection must still work as today, and not wait 2 s every time. → Task 2 test "a silent Korg costs one short wait, then combinations select as before".
4. **Layers edits queued when a Program is picked:** none may go out in Program mode. → Task 2 test "pending is set during a program selection"; Task 4 browser check "no 49 after a program pick".
5. **Names read running while a tile is clicked:** a mode change mid-dump could spoil the read. → Task 4 browser check "tiles disabled while names are read".

---

### Task 1: Message builders and the simulated Korg

**Files:**
- Modify: `web/js/korg.js` (add `PROGRAM_BANKS`, `selectProgramMessages`)
- Modify: `web/js/korg-sysex.js` (add `modeChange`)
- Modify: `web/js/midi.js` (add `MidiController.selectProgram`)
- Modify: `tests/helpers/fake-korg.js` (answer `4E`, configurable mode in `12` reply)
- Test: `tests/korg.test.js`, `tests/korg-sysex.test.js`, `tests/midi.test.js`

**Interfaces:**
- Produces: `PROGRAM_BANKS = Object.freeze(['A','B','C','D'])` (korg.js); `selectProgramMessages(channel, bank, number) -> number[][]`; `modeChange(channel, mode: 'combi'|'program') -> number[]`; `midi.selectProgram(bank, number) -> Promise<boolean>`; `korgReply(request, { ..., mode = 0, refuseMode = false })`: `12` replies with mode byte `mode`, `4E` replies `23` or (refuseMode) `24 02`.

- [ ] **Step 1: Write the failing tests**
  - `korg.test.js` "selectProgramMessages: banks A–D on CC#32 0–3": `selectProgramMessages(4,'B',36)` deep-equals `[[0xB3,0,0],[0xB3,0x20,1],[0xC3,36]]`; `('D',0)` has `[0xB3,0x20,3]`; bank `'E'` and number `128` throw `RangeError`.
  - `korg-sysex.test.js` "modeChange builds 4E 02 / 4E 00": `modeChange(4,'program')` = `[0xF0,0x42,0x33,0x63,0x4E,0x02,0xF7]`, `modeChange(1,'combi')` = `[0xF0,0x42,0x30,0x63,0x4E,0x00,0xF7]`, `modeChange(4,'edit')` throws. Extend the safety test: builder filter regex becomes `/(Request|Dump|Change)$/`, add `modeChange: [[4,'program'],[4,'combi']]` to `SAMPLE_ARGS`; the forbidden list is unchanged.
  - `midi.test.js` "selectProgram sends bank + program on the channel": `await midi.selectProgram('C',10)` is `true`, `port.sent` = `[[0xB3,0,0],[0xB3,0x20,2],[0xC3,10]]`.
- [ ] **Step 2: Run `npm test`**: the new tests fail (`selectProgramMessages` / `modeChange` / `selectProgram` not defined).
- [ ] **Step 3: Implement** the four additions; `selectProgram` mirrors `selectCombi` via `#sendAll`; update the header comment of `korg-sysex.js` (it lists `4E` as the only non-read besides `49`). Fake Korg: add `case 0x4E` and use `mode` in the `0x12` reply's mode byte (index 5).
- [ ] **Step 4: Run `npm test`**: all pass.
- [ ] **Step 5: Commit** `Program select and Mode Change messages; fake Korg answers 4E`.

### Task 2: Mode-aware `selection` module

**Files:**
- Create: `web/js/selection.js`
- Modify: `web/js/app.js` (use `createSelection`, run `checkMode()` after MIDI starts)
- Test: `tests/selection.test.js` (new)

**Interfaces:**
- Consumes: Task 1 builders, `midi.selectCombi/selectProgram/sendSysex/waitSysex`, `liveReply(midi, channel, timeoutMs)` from `korg-live.js` (waits for `23`/`24`/`26`).
- Produces:
  ```
  createSelection({ getMidi, getData, setData, sysex, setNotice }) -> {
    current, pending, lastSentAt, seq,          // as today
    mode,                                       // 'combi' | 'program' | null
    currentProgram,                             // { bank, number } | null
    select(id) -> Promise<boolean>,             // a Combination (existing callers unchanged)
    selectProgram(bank, number) -> Promise<boolean>,
    checkMode() -> Promise<'combi'|'program'|null>,
    subscribe(fn)                               // fn(id, live) on a Combination, fn(null, null) on a Program
  }
  ```
  `setNotice(text)` writes the header notice (`''` clears). Keep the name `select` (spec says `selectCombi`; renaming would touch every panel for nothing; builder's call recorded here).

Rules the code must follow (spec "Design"):
- `select(id)`: `++seq`, `pending = id` first. If `sysex` and `mode !== 'combi'` and not `modeUnsupported`: send `modeChange('combi')`, wait (2 s if `mode === 'program'`, 500 ms if `null`). If `mode === 'program'` and no `23` → notice `The Korg did not switch back to Combination mode: <reason>`, return false. If `mode === null` and no answer → set internal `modeUnsupported = true` and carry on. After the wait, if `seq` moved on, return false having sent nothing more. Then the existing burst (`selectCombi` + `49` if mine, its `liveReply` registered first). On success: `mode = 'combi'` only if a `23` was seen or mode was already `'combi'`; `currentProgram = null`; rest as today.
- `selectProgram(bank, number)`: without `sysex` → notice `Trying sounds needs full MIDI control (SysEx).`, false. `++seq`; `pending = 'program'`. If `mode !== 'program'`: send `modeChange('program')`, wait 2 s; no `23` → notice `The Korg did not switch to Program mode: <reason>`, false. Superseded after the wait → false, nothing sent. Then `midi.selectProgram`; on success `mode = 'program'`, `currentProgram = { bank, number }`, `current = null`, `lastSentAt` updated, listeners `(null, null)`. `lastSelected` is not touched.
- `checkMode()`: Mode Request `12` → `42` (2 s): byte `00` → `'combi'`, `02` → `'program'`, anything else or silence → `null`; sets `mode`.

- [ ] **Step 1: Write the failing tests** in `tests/selection.test.js`, using the real `MidiController` on a fake access (as `tests/midi.test.js`) whose port records sends and answers SysEx through `korgReply` from `tests/helpers/fake-korg.js` via `input.onmidimessage` (add an input to the fake access). Record sends as hex strings.
  - "a program from Combination mode: 4E 02, then bank + program": sends end `['f0 42 33 63 4e 02 f7','b3 00 00','b3 20 01','c3 24']`; `mode === 'program'`, `currentProgram` deep-equals `{bank:'B',number:36}`, `current === null`; a subscriber got `(null, null)`.
  - "a refused mode change sends no program": `refuseMode: true` → returns false, no `c3` sent, `mode` unchanged, notice starts `The Korg did not switch to Program mode`.
  - "a combination from Program mode: 4E 00 first": after a program, `select('A000')` sends `'f0 42 33 63 4e 00 f7'` then `'b3 00 00','b3 20 00','c3 00'`; `mode === 'combi'`, `currentProgram === null`.
  - "my version goes out right after its Program Change, after 4E 00": with `data.layers.A000 = { use:'mine', base: fakeCombi('A',0), overrides:{} }`, the send right after `'c3 00'` starts `'f0 42 33 63 49'`.
  - "in Combination mode no 4E is sent" (mode `'combi'` after `checkMode()` with fake mode 0).
  - "a program superseded during its mode wait sends nothing": `selectProgram('B',36)` then immediately `select('A001')`, await both; no `'c3 24'` anywhere, last send is `'c3 01'`.
  - "pending is set during a program selection": right after calling `selectProgram` (before awaiting), `pending === 'program'`.
  - "without SysEx: combinations as today, programs refused": `sysex: false` → `select('A000')` sends exactly the 3 select bytes; `selectProgram` returns false with the SysEx notice.
  - "a silent Korg costs one short wait, then combinations select as before": port never answers; first `select('A000')` resolves true after ≥ 450 ms with the select bytes sent; a second `select('A001')` sends no `4e`.
  - "start-up mode check: Program mode is switched back on the first combination": fake mode `2` → `checkMode()` returns `'program'`; `select('A000')` sends `4e 00` before `c3 00`.
- [ ] **Step 2: Run `npm test`**: `selection.test.js` fails (module missing).
- [ ] **Step 3: Implement `createSelection`** in `web/js/selection.js` from the existing object in `app.js` plus the rules above; `app.js` builds it with `getMidi: () => midi`, `setNotice: t => { if (noticeEl) noticeEl.textContent = t; }`, and calls `selection.checkMode()` once after the `MidiController` is created when `sysex` is true.
- [ ] **Step 4: Run `npm test`**: all pass, including the existing browser self-tests (Combinations, Songs, Layers unchanged).
- [ ] **Step 5: Commit** `Selection knows the Korg's mode and switches it before selecting`.

### Task 3: Shared Program names reader; Layers button when names are missing

**Files:**
- Create: `web/js/program-names.js`
- Modify: `web/js/ui/layer-panel.js` (use the reader instead of its own `state.names*`), `web/js/app.js` (create it, pass in deps as `namesReader`)
- Test: `tests/program-names.test.js` (new), `tests/browser/layers-selftest.html`

**Interfaces:**
- Consumes: `readProgramBanks` (`korg-live.js`), `setProgramBank` (`store.js`).
- Produces:
  ```
  createNamesReader({ getMidi, sysex, getData, setData }) -> {
    running: boolean, text: string, error: boolean,
    read() -> Promise<void>,        // no-op while running, without MIDI, or without SysEx
    subscribe(fn)                   // fn() on every progress / bank / end
  }
  hasProgramNames(data) -> boolean  // any of A–D read
  ```

- [ ] **Step 1: Write the failing tests**
  - `program-names.test.js` "reads A–D once and stores them": fake midi answering via `korgReply`; after `read()`, `getData().programs.B.names[36] === 'B036 Prog'`, `running === false`, `text === ''`.
  - "a second read while running is ignored": two `read()` calls → exactly one `12` and four `1c` requests sent.
  - "an error is kept for the panels": silent Korg → `error === true`, `text` starts `Sound names not read:`.
  - Layers browser self-test, new check "Read sound names button shows while names are missing, before a combination is read": with nothing selected, `#layers-root .read-names` is not hidden.
- [ ] **Step 2: Run `npm test`**: new tests fail.
- [ ] **Step 3: Implement** the reader (moves `readNames()` logic out of `layer-panel.js`, text unchanged). In `layer-panel.js`: `busy()` uses `namesReader.running`; `readNamesBtn.hidden = !sysex || !midi || (hasProgramNames(getData()) && !namesReader.running && !namesReader.text)`; subscribe to the reader to re-render.
- [ ] **Step 4: Run `npm test`**: all pass.
- [ ] **Step 5: Commit** `One Program names reader for all tabs; Layers offers it whenever names are missing`.

### Task 4: The Programs tab

**Files:**
- Create: `web/js/programs.js` (pure), `web/js/ui/program-panel.js`, `tests/browser/programs-selftest.html`
- Modify: `web/index.html` (tab button `id="tab-programs"` `data-view="programs"` between Combinations and Songs; `<section id="programs-root" hidden>`), `web/js/app.js` (`views.programs`, `panels.programs = mountProgramPanel(...)`), `web/js/store.js` (`view` may be `'programs'`), `web/css/app.css`, `tests/ui.test.js` (`PAGES` gets `{ page: 'programs-selftest.html', min: 8 }`), the other two self-test pages (add the tab button + section so `app.js` finds them)
- Test: `tests/programs.test.js` (new), `tests/store.test.js`

**Interfaces:**
- Consumes: `selection` (Task 2), `namesReader` / `hasProgramNames` (Task 3), `programLabel(bank, program, programs)` (`layers.js`), `PROGRAM_BANKS` (Task 1).
- Produces: `filterPrograms(programs, { bank, query }) -> { bank, number, label }[]` (no query: that bank's 128; query: all banks, case-insensitive match on the label, Korg order); `mountProgramPanel(root, { getData, setData, midi, selection, sysex, namesReader }) -> { refresh() }`.

Panel behaviour (spec "Goals"): top line `Program mode · B036 Slow Choir ST` when `selection.mode === 'program'` and a Program was picked, `Program mode` if mode is program with none picked, else `Click a sound to try it (the Korg switches to Program mode)`. Bank buttons A–D, search box, grid of tiles reusing `.grid` / `.cell` / `.cell.current` styles. With no names: a large **Read sound names from Korg** button above the grid (tiles still show `B036`); with names: a small quiet "Read names again". Without MIDI or SysEx: tiles disabled and the existing NO_SYSEX wording. While `namesReader.running`: tiles disabled, progress text shown. Clicking a tile calls `selection.selectProgram(bank, number)`; the playing tile gets `.current`; a Combination selection elsewhere clears it (subscriber receives a non-null id).

- [ ] **Step 1: Write the failing tests**
  - `programs.test.js` "filterPrograms: one bank, then search over all": no query, bank `'B'` → 128 items, item 36 label `'B036 Slow Choir ST'` given `programs.B.names[36] = 'Slow Choir ST'`; query `'choir'` returns matches from several banks in A→D order; unnamed banks label as `'C010'`.
  - `store.test.js`: `view: 'programs'` round-trips.
  - `programs-selftest.html` (copy the harness of `layers-selftest.html`), checks: tab exists and opens; big read button visible with no names; after clicking it tiles read `B036 B036 Prog`; tiles disabled while names are read; clicking B036 sends `f0 42 33 63 4e 02 f7` then `b3 00 00`, `b3 20 01`, `c3 24`; top line `Program mode · B036 B036 Prog`; tile has `.current`; then clicking Combination A000 on the Combinations tab sends `4e 00` before `c3 00` and the Programs top line no longer says Program mode; no `f0 42 33 63 49` sent after the program pick until a Combination is picked; Layers lane labels show `B002 B002 Prog` (names shared).
- [ ] **Step 2: Run `npm test`**: new tests fail.
- [ ] **Step 3: Implement** `programs.js`, `program-panel.js`, HTML, CSS (big button styled like existing primary buttons), store, app wiring.
- [ ] **Step 4: Run `npm test`**: all pass.
- [ ] **Step 5: Commit** `Programs tab: try single sounds in Program mode`.

### Task 5: Docs and the owner's check on the real Korg

**Files:**
- Modify: `README.md` (Programs tab section; Layers names note), `FINDINGS.md` (Program mode confirmed 2026-12-20, test 6 in the tests table, MIDI reference row for `4E`, files table row for `tests/hardware/midi_program_mode_probe.py`)

- [ ] **Step 1:** Update both docs.
- [ ] **Step 2:** Run `npm test`: all pass.
- [ ] **Step 3:** Owner check with `start.bat`: read names (Programs tab), click B036 and play, click a Combination and play, check a Layers lane shows a name. Record the result in FINDINGS.
- [ ] **Step 4: Commit** `Docs: Programs tab; Program mode confirmed`.
