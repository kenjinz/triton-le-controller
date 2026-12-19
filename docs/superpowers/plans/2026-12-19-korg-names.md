# Sync Combination Names from the Korg – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Sync names" button in the Combinations tab reads the chosen banks' real names and categories from the
TRITON Le over Web MIDI SysEx, stores them, and the whole app shows them.

**Architecture:** A pure `korg-sysex.js` builds/parses Korg SysEx (per KORG's "TRITON Le MIDI Implementation").
`MidiController` gains SysEx send + "wait for a reply" next to the footswitch listener. A small `korg-sync.js` runs
the request sequence and reports progress; `store.js` keeps the result per bank; `nav.js` decides which name and
category to show; the combination panel gets the Sync bar.

**Tech Stack:** Vanilla ES modules in the browser (Web MIDI), `node --test` unit tests, headless-Edge UI self-test
(`tests/browser/ui-selftest.html`, run by `tests/ui.test.js`). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-korg-names-design.md`

## Global Constraints

- Only dump **requests** and the Mode Request are ever sent to the Korg; nothing that writes or changes it.
- Combination switching must keep working when SysEx permission is refused or a sync fails.
- Korg header: `F0 42 3g 63 …` with g = app channel − 1 (default channel 4 → `33`).
- Mode Request `F0 42 3g 63 12 F7` → reply func `42`. Timeout 2 s.
- Global dump request `F0 42 3g 63 0E 00 F7` → reply func `51`, 1 header byte (`00`), then data. Timeout 5 s.
  Combination category names = decoded bytes 584–839, 16 × 16 characters.
- Combination bank request `F0 42 3g 63 1D 1b 00 00 F7` (b = 0, 1, 2 for A, B, C) → reply func `4D`, 3 header
  bytes, then 128 × 352 decoded bytes. Name = bytes 0–15 (trailing spaces trimmed); category = byte 118 bits 0–3.
  Timeout 40 s per bank.
- Error replies: func `24` = DATA LOAD ERROR + code (0 can't receive now, 1 size mismatch, 2 wrong mode, 3 memory
  overflow, 0x40 other); func `26` = MIDI IN DATA FORMAT ERROR + code.
- Korg 7→8-bit packing: groups of up to 8 bytes; first byte holds bit 7 of the following bytes (bit0 → 1st).
- Name shown: app rename → Korg name (bank synced; blank Korg name → id) → factory name (bank not synced).
  Category: Korg category name (synced) → factory category. No "factory name" hints for synced banks.
- Export/Import names stay. Exported files do not contain the Korg names; importing keeps the current Korg names.
- Copy (exact): button "Sync names"; bar title "Sync names from Korg:"; progress "Syncing bank B… (2 of 3)";
  success "Synced banks A, B, C (384 names)."; status line "Korg names: A, B, C · synced 19 Dec 19:10" or
  "Factory names – press Sync names". Per-bank line: "A: synced 19 Dec 19:10 · B: never …".
- Test data is synthetic (built with `encode7`). The real backup in `backups/` is never committed.

## Review Focus

1. **SysEx permission refused** → combinations still switch; Sync shows "Allow full MIDI control (SysEx) in the
   browser to sync names" and sends nothing. (Task 2, Task 6)
2. **Korg off / Exclusive off** → Mode Request times out → "The Korg did not answer. Check that it is on, the MIDI
   cables, and that Enable Exclusive is on." Nothing stored changes. (Task 5)
3. **Bank fails after another succeeded** (timeout or error `24`) → the good bank is stored with its time, the
   failed one keeps its previous names, the message names the failed bank and reason. (Task 5)
4. **Footswitch keeps working during a sync**, and SysEx bytes never reach the footswitch listener. (Task 2)
5. **Replies for another channel/device** (different g, other model, Device Inquiry replies) are ignored, not taken
   as answers. (Task 1, Task 5)

---

### Task 1: Korg SysEx module

**Files:**
- Create: `web/js/korg-sysex.js`
- Test: `tests/korg-sysex.test.js`

**Interfaces:**
- Produces:
  - `COMBI_SIZE = 352`, `COMBI_CATEGORY_OFFSET = 584`
  - `encode7(data: number[]) -> number[]`, `decode7(bytes: number[]) -> number[]`
  - `modeRequest(channel) -> number[]`, `globalDumpRequest(channel) -> number[]`,
    `combiBankDumpRequest(channel, bank: 'A'|'B'|'C') -> number[]` (full messages incl. F0/F7)
  - `parseKorgReply(bytes: number[], channel) -> { func: number, body: number[] } | null` – body = bytes after the
    function byte, without F7; null if not `F0 42 3g 63 … F7` for this channel.
  - `korgErrorText(reply: {func, body}) -> string | null` – text for func `24`/`26`, else null.
  - `parseCombiCategories(globalDecoded: number[]) -> string[]` (16 trimmed names)
  - `parseCombiBank(bankDecoded: number[]) -> { name: string, category: number }[]` (128 entries)

- [ ] **Step 1: Write the failing tests** in `tests/korg-sysex.test.js`:
  - `encode7/decode7 round trip`: for lengths 0, 1, 7, 8, 352, 45056 with values 0–255, `decode7(encode7(x))`
    deep-equals x; `encode7([0x80, 1])` equals `[0x01, 0x00, 0x01]`.
  - `request bytes on channel 4`: `modeRequest(4)` → `[F0,42,33,63,12,F7]`; `globalDumpRequest(4)` →
    `[F0,42,33,63,0E,00,F7]`; `combiBankDumpRequest(4,'C')` → `[F0,42,33,63,1D,12,00,00,F7]`;
    `combiBankDumpRequest(1,'A')` starts `[F0,42,30,63,1D,10]`; bad bank throws RangeError.
  - `parseKorgReply filters`: accepts `[F0,42,33,63,42,00,F7]` on channel 4 → `{func:0x42, body:[0]}`; returns null
    for channel 5, for model `0x50`, for `[F0,7E,03,06,02,…,F7]`, and for a message without F7.
  - `korgErrorText`: func `24` body `[2]` → contains "wrong mode"; func `26` → contains "format"; func `4D` → null.
  - `parseCombiBank`: build 128 synthetic records (name `Combi 007` padded with spaces to 16, byte 118 = `0xF5`)
    → entry 7 is `{ name: 'Combi 007', category: 5 }`; an all-space name gives `''`; 127 → `'Combi 127'`.
  - `parseCombiCategories`: 850-byte global with names at 584 + 16·i → 16 trimmed names in order.

- [ ] **Step 2: Run** `node --test tests/korg-sysex.test.js` – expected FAIL (module missing).

- [ ] **Step 3: Implement `web/js/korg-sysex.js`** with the values in Global Constraints. Names: ASCII 0x20–0x7E,
  other bytes become `?`, then trim end.

- [ ] **Step 4: Run** `node --test tests/korg-sysex.test.js` – expected PASS.

- [ ] **Step 5: Commit** `git add web/js/korg-sysex.js tests/korg-sysex.test.js && git commit -m "Add Korg SysEx message building and parsing"`

---

### Task 2: SysEx in Web MIDI access and MidiController

**Files:**
- Modify: `web/js/midi.js` (`requestAccess`, `MidiController`: inputs, new methods)
- Modify: `web/js/app.js` (pass `sysex` flag in deps)
- Test: `tests/midi.test.js`

**Interfaces:**
- Produces:
  - `requestAccess(nav) -> { access, status, sysex: boolean }` – tries `{ sysex: true }`, on rejection retries
    `{ sysex: false }` (then `sysex: false`); unsupported/denied as today with `sysex: false`.
  - `MidiController#sendSysex(bytes: number[]) -> Promise<boolean>` (same open-port rules as `selectCombi`).
  - `MidiController#waitSysex(match: (bytes) => boolean, timeoutMs: number) -> Promise<number[] | null>` – resolves
    with the first incoming message starting `F0` for which `match` is true, or null on timeout. Several waits may
    be pending.
  - Inputs are attached at construction (not only after `listen()`). Messages starting `F0` go only to SysEx
    waiters; all other messages < `F8` go to the `listen()` listener as today.
  - deps gain `sysex: boolean` (from `requestAccess`) in `app.js`.

- [ ] **Step 1: Write the failing tests** in `tests/midi.test.js` (extend `fakeAccess` with `inputs`, each input
  having `onmidimessage`, and a helper `emit(bytes)`):
  - `requestAccess falls back without sysex`: nav whose `requestMIDIAccess({sysex:true})` rejects and `({sysex:false})`
    resolves → `{ status: 'ok', sysex: false }`; resolving the first call → `sysex: true`.
  - `waitSysex resolves on matching reply, ignores others`: start `waitSysex(b => b[4] === 0x42, 1000)`, emit a
    Device Inquiry reply then `[F0,42,33,63,42,00,F7]` → resolves with the latter.
  - `waitSysex times out with null` (timeout 30 ms).
  - `SysEx never reaches the footswitch listener; notes still do while a wait is pending`: `listen(fn)`, pending
    wait, emit `[F0,…,F7]` and `[0xB3,80,127]` → fn got only the CC.
  - `sendSysex sends bytes to the open port` → port.sent contains the message; returns true; returns false with no port.

- [ ] **Step 2: Run** `node --test tests/midi.test.js` – expected FAIL.

- [ ] **Step 3: Implement** the interfaces above in `web/js/midi.js`; in `app.js` keep `sysex` from
  `requestAccess` and add it to `deps`.

- [ ] **Step 4: Run** `npm test` – expected all PASS (existing footswitch and UI tests included).

- [ ] **Step 5: Commit** `git add web/js/midi.js web/js/app.js tests/midi.test.js && git commit -m "Web MIDI: request SysEx, send it and wait for replies"`

---

### Task 3: Store Korg names per bank

**Files:**
- Modify: `web/js/store.js`
- Test: `tests/store.test.js`

**Interfaces:**
- Produces:
  - `SCHEMA_VERSION = 2`; `defaultData().korg = { categories: [], banks: {} }`
  - Bank shape: `banks.A = { syncedAt: ISO string, combis: [{ name, category }] × 128 }`
  - `setKorgCategories(data, categories: string[]) -> Data`
  - `setKorgBank(data, bank, combis, syncedAt: string) -> Data`
  - `exportData(data)` omits `korg`; `normalize` keeps only valid banks (A–C, exactly 128 entries with string name
    and integer category 0–15, parsable `syncedAt`) and up to 16 string categories.

- [ ] **Step 1: Write the failing tests**: update `defaults` (version 2, `korg` field); `setKorgBank` then
  save/load round trip keeps the bank; a stored bank with 127 entries or bank `D` is dropped on load; a v1 object
  (no `korg`) loads with empty `korg`; `exportData` result has no `korg` key; `importData` of an exported file gives
  empty `korg` (the panel keeps the current one – Task 6).

- [ ] **Step 2: Run** `node --test tests/store.test.js` – expected FAIL.

- [ ] **Step 3: Implement** in `store.js`.

- [ ] **Step 4: Run** `node --test tests/store.test.js` – expected PASS.

- [ ] **Step 5: Commit** `git add web/js/store.js tests/store.test.js && git commit -m "Store synced Korg names per bank"`

---

### Task 4: Which name and category to show

**Files:**
- Modify: `web/js/nav.js`
- Test: `tests/nav.test.js`

**Interfaces:**
- Consumes: Task 3 `data.korg` shape.
- Produces:
  - `baseName(combi, data) -> string` – synced bank: Korg name, or `combi.id` if blank; else factory name or id.
  - `displayName(combi, data) -> string` – rename, else `baseName`.
  - `displayCategory(combi, data) -> string` – synced: `data.korg.categories[category]` or `''` if missing; else
    factory category.
  - `isSynced(bank, data) -> boolean`
  - `filterCombis` searches rename, `baseName`, `displayCategory`, id (factory name no longer searched for synced
    banks).

- [ ] **Step 1: Write the failing tests**: factory fallback when not synced; Korg name + category when bank A synced
  (bank B still factory); blank Korg name → id; rename beats Korg name; search for an old factory name of a synced
  combi finds nothing, search for its Korg name and Korg category finds it.

- [ ] **Step 2: Run** `node --test tests/nav.test.js` – expected FAIL.

- [ ] **Step 3: Implement** in `nav.js`.

- [ ] **Step 4: Run** `node --test tests/nav.test.js` – expected PASS.

- [ ] **Step 5: Commit** `git add web/js/nav.js tests/nav.test.js && git commit -m "Show Korg names and categories for synced banks"`

---

### Task 5: Sync sequence

**Files:**
- Create: `web/js/korg-sync.js`
- Create: `tests/helpers/fake-korg.js` (shared with nothing else; synthetic Korg replying to requests)
- Test: `tests/korg-sync.test.js`

**Interfaces:**
- Consumes: Task 1 builders/parsers, Task 2 `sendSysex`/`waitSysex`.
- Produces:
  - `syncNames(midi, { channel, banks: string[], onProgress?(text), onCategories?(names), onBank?(bank, combis, syncedAt) }) -> Promise<{ synced: string[], error: string | null }>`
  - Order: Mode Request (2 s) → global (5 s) → each bank in A, B, C order (40 s). `onProgress` gets
    "Checking the Korg…", then "Syncing bank B… (2 of 3)". `onBank` is called per bank as soon as it is parsed.
    On the first failure it stops and returns `error` text naming the step and bank; banks done before stay synced.
  - `fakeKorg({ channel = 4, answer = true, failBank = null, errorCode = null })` → `{ midi, requests }`, an object
    with `sendSysex`/`waitSysex` that replies with synthetic `encode7` dumps (names `"<bank><nnn> Test"`, category
    `nnn % 16`), never replies when `answer` is false, and replies func `24` with `errorCode` for `failBank`.

- [ ] **Step 1: Write the failing tests**:
  - `syncs chosen banks in order`: banks `['C','A']` → requests are mode, global, A, C; `synced` `['A','C']`;
    `onBank('A', …)` got 128 entries with entry 5 `{ name: 'A005 Test', category: 5 }`; progress texts as above.
  - `no answer`: `answer: false` → `error` is the "The Korg did not answer…" text from Review Focus 2, `onBank` never
    called, only the mode request sent (use short timeouts via an optional `timeouts` option in tests).
  - `bank error after success`: `failBank: 'B', errorCode: 2` → `synced: ['A']`, error mentions bank B and
    "wrong mode", C not requested.
  - `ignores replies on another channel`: fake Korg on channel 5, sync on channel 4 → treated as no answer.

- [ ] **Step 2: Run** `node --test tests/korg-sync.test.js` – expected FAIL.

- [ ] **Step 3: Implement** `web/js/korg-sync.js` (accept optional `timeouts: { mode, global, bank }` in ms,
  defaults 2000/5000/40000). Also update `package.json` test glob only if `tests/helpers/` would be picked up as a
  test (it is not: the glob is `tests/*.test.js`).

- [ ] **Step 4: Run** `node --test tests/korg-sync.test.js` – expected PASS.

- [ ] **Step 5: Commit** `git add web/js/korg-sync.js tests/helpers/fake-korg.js tests/korg-sync.test.js && git commit -m "Add the name sync sequence"`

---

### Task 6: Sync bar in the Combinations tab

**Files:**
- Modify: `web/js/ui/combi-panel.js` (toolbar button, sync bar, status line, names/categories via Task 4, import
  keeps `korg`)
- Modify: `web/css/app.css` (sync bar, status line; match existing `.toolbar`/`.message` style)
- Modify: `tests/browser/ui-selftest.html` (fake port answers SysEx using `encode7`)
- Modify: `README.md`, `FINDINGS.md` (one short section each: how to sync names; Enable Exclusive needed)

**Interfaces:**
- Consumes: Task 2 deps (`midi`, `sysex`), Task 3 setters, Task 4 name helpers, Task 5 `syncNames`.
- Behaviour:
  - "Sync names" button (in `.file-actions`, before Export) opens the bar (spec sketch): A/B/C check boxes, all
    ticked; per-bank line from `data.korg.banks[b].syncedAt` ("never" if absent), time formatted `19 Dec 19:10`;
    `~1 min` estimate (≈20 s per ticked bank, shown as "~20 s"/"~40 s"/"~1 min"); Start, Cancel.
  - Start disabled when no bank ticked, while syncing, or when `!sysex` (then the bar shows the Review Focus 1
    text). While syncing: progress text in the bar; check boxes disabled. `onCategories`/`onBank` call
    `setData(setKorgCategories/ setKorgBank)` and re-render immediately. End: success copy, or the error in the
    bar styled as `.error`; Cancel/close hides the bar (only when not syncing).
  - Status line under the toolbar: Global Constraints copy.
  - Grid `.cat`, LCD meta, renamed-cell hint use `displayCategory`/`baseName`; LCD meta for a renamed combi in a
    synced bank: `"<category>  ·  Korg name: <baseName>"`, not synced: unchanged (`factory name:`).
  - Import: `setData({ ...imported, port, channel, korg: current.korg })`.

- [ ] **Step 1: Write the failing self-test checks** in `ui-selftest.html`: extend `port.send` so a message starting
  `f0` is answered through `MIDI_IN` like `fakeKorg` (inline small encoder: import `encode7` from
  `/web/js/korg-sysex.js` in the module script and install the responder before `app.js` loads). Checks:
  - before sync: status line "Factory names – press Sync names"; A003 shows "Bass&WhirlySplit".
  - Sync opens bar listing Bank A/B/C ticked and "A: never"; untick B and C → Start sends mode, global, bank A
    requests only (`SENT` contains `f0 42 33 63 1d 10 00 00 f7` and no `1d 11`).
  - after sync: A003 shows "A003 Test" with its Korg category; B000 still the factory name; status line starts
    "Korg names: A"; success text "Synced banks A (128 names)."; data survives reload of `loadData`.
  - renamed A003 ("My Split" from the existing rename check) still shows "My Split", LCD meta contains
    "Korg name: A003 Test".
  - no answer: make the responder silent, use a 50 ms test timeout hook (`window.SYNC_TIMEOUTS`, read by the panel
    and passed as `timeouts`) → error text shown, bank A names unchanged.
  - existing checks updated only where the copy changed.

- [ ] **Step 2: Run** `npm test` – expected FAIL on the new UI checks.

- [ ] **Step 3: Implement** the panel, CSS and docs changes.

- [ ] **Step 4: Run** `npm test` – expected all PASS.

- [ ] **Step 5: Hardware check (manual, with the real Korg):** run `start.bat`, allow SysEx in Edge, Sync all banks;
  expected "Synced banks A, B, C (384 names)." in about 1 minute and names matching
  `backups/2026-12-19_190606/names.txt` (e.g. A000 "1 Bell Pad", A002 "Solo Strings").
  If bank dumps (≈51 KB) never arrive in Edge, switch `combiBankDumpRequest` use in `korg-sync.js` to 128 single
  requests per bank (`F0 42 3g 63 1D 2b nn 00 F7`, reply `4D 00 2b nn` + 352 bytes, 2 s timeout each) and note it
  in FINDINGS.md.

- [ ] **Step 6: Commit** `git add web tests README.md FINDINGS.md && git commit -m "Add Sync names: read combination names from the Korg"`
