# TRITON Le Combination Browser – Design

_Date: 2026-12-19 · Status: draft for approval_

## 1. Intent and why

The owner's KORG TRITON Le has broken buttons, knobs and LCD. The only way to choose a sound is over MIDI from a PC.
They mostly play at home and need an easy way to **see the combinations and jump between them**.

This is Phase 1 of a longer plan: move the Korg's functions into the app one at a time (layers, mode switching, bank
jumping, eventually full editing). Phase 1 only lists the Combination banks and selects one with a click. The code
must be laid out so later features can be added as new panels without restructuring.

Background facts come from `FINDINGS.md` and the test logs (`send_test_log.txt`, `probe_log.txt`).

## 2. Goals

- Show all 384 combinations (banks **A, B, C**, 000–127 each) with names.
- One click (or one key press) selects a combination, and the Korg plays it immediately.
- Easy stepping between sounds: next/previous, search, favourites.
- Let the user rename entries whose factory name is wrong, and keep those names between sessions.
- Leave a clean structure for future panels.

## 3. Non-goals (Phase 1)

- Reading anything from the Korg (names, current combination, mode). This is impossible while the Korg's
  "Enable Exclusive" is off.
- Mode switching, editing combinations or programs, layers, backups. These are all later phases and need Exclusive on.
- Program-mode banks (A–D, GM).
- Browsers other than Chromium-based ones (Edge, Chrome).

## 4. Anti-goals (failure even if it "works")

- **Writing anything to the Korg.** The app must never send a write or store message. The previous owner's
  combinations must stay exactly where they are. Phase 1 sends only Bank Select, Program Change, and the "all notes off"
  panic message (Section 7).
- **Reordering or renumbering combinations.** Bank/number is the identity of each entry. The app's list order always
  matches the Korg's positions, and favourites and search only filter.
- Overwriting the factory name when the user renames an entry. The factory name stays visible as a secondary label.
- Pretending to know the Korg's state. At startup nothing is highlighted as current, because the Korg can't tell us.

## 5. Constraints (verified by tests)

| Item | Value |
|---|---|
| MIDI output port | `QUAD-CAPTURE 1` (input `QUAD-CAPTURE 0` is unused in Phase 1) |
| Korg global MIDI channel | **4** (status nibble 3) |
| Select combination | `B3 00 00` (CC#0 = 0), `B3 20 bb` (CC#32: A=0, B=1, C=2), `C3 nn` (Program Change 0–127) |
| Banks | A, B, C only. The Voice Name List confirms 3 × 128 combinations, and D is a program bank. |
| Korg mode | Believed to be Combination already (split/layered sound on A000). It can't be changed or confirmed over MIDI. |
| Windows MIDI | A port can be opened by only one program at a time. The test scripts must be closed while the app runs. |
| Machine | Windows 11, Edge/Chrome, Python 3.14 in `.venv`, Node 26 available |

## 6. Approaches considered

| Approach | Trade-off |
|---|---|
| **A. Browser app with Web MIDI (chosen)** | No install. Web MIDI supports everything the Korg uses (notes, CC, program change, SysEx with a permission prompt), so later phases aren't limited. Rich UI is easiest to build here. Downsides: Chromium only, opens in a browser, and file saving goes through dialogs. Edge can install it as an app with its own window, and a wrapper (Tauri/Electron) can turn it into an .exe later without a rewrite. |
| B. Python desktop app (tkinter/Qt + mido) | Reuses the test code, but UI toolkits get clumsy for the future editor. It reaches no more of the Korg than A. |
| C. Python backend + browser front end | Most flexible, but two processes to run for no current gain. |

**The user chose A**, after confirming that the browser doesn't limit which Korg functions can be reached.

## 7. Design

### 7.1 Screen

```
+----------------------------------------------------------------------------+
| TRITON Le   [Combination]          Port: QUAD-CAPTURE 1 ▾  Ch: 4 ▾  ● Ready |
|----------------------------------------------------------------------------|
| [ A ] [ B ] [ C ]   [★ Favourites]   Search: [ strings           ]  [Panic] |
|----------------------------------------------------------------------------|
| A000 Ballad Layer EP   ☆ | A001 Dynamic Strings ☆ | A002 Wave Sequencer  ☆ |
|      Keyboard            |      Strings           |      MotionSynth       |
| A003 My Octave Split ★ ✎ | ...                                              |
|      (Bass&WhirlySplit)  |                                                  |
+----------------------------------------------------------------------------+
| Now: A003 My Octave Split                                                  |
+----------------------------------------------------------------------------+
```

- **Bank tabs A / B / C**, each showing 128 entries in a responsive grid, in Korg order.
- Each entry shows its number, its display name (the user's name, or else the factory name, or else just the number),
  and its category. If renamed, the factory name appears in brackets underneath.
- **Click** an entry to select it. The entry is highlighted, and the "Now:" bar shows it.
- **Search** filters across all banks by name (user's or factory) or category. **Favourites** filters to starred entries.
  Filters never change the order.
- **Rename** via a pencil icon or double-click, with inline edit. An empty name reverts to the factory name.
- **Panic** sends All Notes Off (CC#123) and All Sound Off (CC#120) on the channel, for stuck notes.
- **Status indicator** shows: no Web MIDI support / permission denied / port not found / ready.

### 7.2 Keyboard shortcuts

| Key | Action |
|---|---|
| ← / → | Previous / next combination (wraps across banks: A127 → B000, C127 → A000) |
| ↑ / ↓ | Move one row up/down in the grid |
| Enter | Select the focused entry (arrow keys only move focus) |
| 1 / 2 / 3 | Switch to bank tab A / B / C |
| Ctrl+F or / | Focus search |
| F2 | Rename focused entry |

Decision: arrow keys only **move focus**, and Enter or a click selects. This prevents a stream of program changes while
navigating. _(My call: switch to "select on arrow" if the user prefers stepping to sound instantly.)_

### 7.3 MIDI behaviour

- On load, request Web MIDI access **without** SysEx (Phase 1 doesn't need it, and that avoids the permission prompt).
- Auto-pick the first output whose name contains `QUAD-CAPTURE`, preferring `QUAD-CAPTURE 1`. Otherwise use the saved
  choice, or else ask the user to choose. React to plug/unplug (`statechange`) and update the status.
- Selecting sends three messages in this order: CC#0 = 0, CC#32 = bank, Program Change = number. They're sent
  back-to-back. The tests did this with no delay and it worked.
- The channel is configurable 1–16 (default 4). Port and channel are saved.

### 7.4 Data

- **Factory names:** a generated data file (`combis` list of `{bank, number, name, category}`), produced once by a
  Python script that parses `Le_VoiceNameList_EFG2.pdf` (via `pdftotext -layout`, which is available on the machine).
  Both the generator script and the generated file are kept in the project. A first rough pass extracted all
  384 entries (128 per bank). The builder must make sure full 16-character names and categories come through
  correctly, and spot-check them against the PDF.
- **User data** (`localStorage`, versioned JSON): `{version, renames: {"A003": "My Octave Split"}, favourites: ["A003"],
  port, channel, lastSelected}`. `lastSelected` is only used to scroll the list there on reload. It is **not** shown as the
  Korg's current sound.
- **Export / import** user data as a JSON file, so the renames survive a browser reset or move to another PC.

### 7.5 Structure (for future phases)

Plain HTML + CSS + JavaScript ES modules, with no build step and no framework:

- `midi` module: port discovery, status, and a small `send` API (`selectCombi(bank, number)`, `panic()`). Future
  SysEx features extend this module.
- `korg` module: pure functions that build message bytes (bank/program, later SysEx). No browser APIs, so they can be
  unit-tested.
- `store` module: user data load/save/migrate, export/import.
- `ui` modules: one per panel. The Combination browser is the first panel, and the header can later hold a panel switcher
  (Program, Layers, Global…).

### 7.6 Running it

- A launcher `start.bat` serves the folder on `http://localhost:<port>` (Python `http.server` from `.venv`) and opens
  Edge. Localhost is a secure origin, which Web MIDI SysEx and "install as app" need later, and it keeps the saved
  data tied to one stable address. _(My call.)_
- Optionally, Edge's "Install this site as an app" gives it its own window and taskbar icon. A web app manifest is
  included so this works.

### 7.7 First step: confirm Combination mode (before any UI work)

The whole app assumes the Korg is in Combination mode. In Program mode, the same messages select **programs** and
every name would be wrong, and Phase 1 can't read the mode back. The only evidence so far is that A000 sounded
split/layered. So the build starts with a short listening check (a small script reusing `midi_send_test.py` helpers)
that selects a few slots whose combination and program sounds are very different, plays notes, and asks the user:

| Slot | Combination mode (expected) | Program mode |
|---|---|---|
| A001 | Dynamic Strings | Acoustic Piano |
| A003 | Bass&WhirlySplit (bass/keys split) | Legato Strings |
| A015 | Heavy Organ | Xpanded Voice |

A previous owner may have overwritten some slots, so the result is judged across all three, not one.

- **Combination confirmed** → build as designed.
- **Program mode** → stop and revisit with the user: the data would come from the PDF's Program section (banks A–D +
  GM), and the "Program-mode banks" non-goal is reversed.

### 7.8 Testing

- Unit tests for the `korg` message builders, the factory-name data (384 entries, 128 per bank, no blank names), and the
  `store` (rename, revert, favourites, import/export, version migration). They run with Node's built-in test runner
  (`node --test`).
- Manual check on the real Korg: select A000, A127, B000, C127, a renamed entry, a favourite and next/previous across a
  bank boundary, and confirm the Panic button.

## 8. Left to the builder

- Exact visual styling, colours, grid sizing.
- Generator parsing details, as long as names match the PDF.
- localhost port number and the exact launcher script.
- How the status indicator and rename editor look.

## 9. Future phases (not in this build)

1. Turn on Enable Exclusive (panel repair or a working panel). Then: read real combination names from the Korg, read and
   switch modes, back up and restore.
2. Program-mode browser (banks A–D, GM).
3. Combination editing: timbres/layers, key splits, volumes, effects.
