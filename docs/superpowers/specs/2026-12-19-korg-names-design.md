# Read Combination Names from the Korg – Design

_Date: 2026-12-19 · Status: approved (approach A, with the owner's changes: Sync names with bank choice; factory names only as placeholder)_

> **Update 2026-12-19:** after trying it, the owner renamed the button to **"Read names from Korg"** ("Sync" did not say
> which way the names go). Bar title "Read names from Korg → app:" with the line "Nothing on the Korg is changed.";
> progress/result copy says "Reading"/"Read" instead of "Syncing"/"Synced".

## Intent and why

The Combinations tab shows Korg's **factory** names (`web/data/combis.js`). A backup made on 2026-12-19 showed that only
42 of the 384 combinations on this Korg still carry their factory name (A: 29, B: 0, C: 13), so the list is mostly
wrong. Since Enable Exclusive is now ON, the app can read the real names (and categories) from the Korg itself.
This is also the first SysEx feature in the browser app; the later split/layer editor builds on the same connection.

## Goals

- A **"Sync names"** button in the Combinations tab. It first shows **which banks will be synced** (A, B, C
  check boxes, all ticked, with the last sync time per bank); nothing is read until Start is pressed. It reads the
  chosen banks' names and categories, shows progress, and remembers the result between sessions.
- The list, search, LCD strip and Songs tab show the Korg names.
- Clear messages when it can't work (SysEx permission refused, no reply = Exclusive off / cable, Korg error).

## Non-goals

- Writing names back to the Korg (renaming on the Korg itself).
- Programs, drum kits, restore, the split/layer editor (later).
- Reading automatically at start-up (the user presses the button; a read takes about a minute).

## Anti-goals

- The app must never change anything on the Korg while reading: only dump **requests** are sent.
- Switching combinations must keep working if SysEx is refused or the read fails.

## Approaches

- **A. Read live from the Korg over Web MIDI SysEx – chosen.** Always current; groundwork for the editor.
  Edge asks once for "full MIDI control" permission.
- B. Import the PC backup files into the app. No new permission, but only as fresh as the last backup, and the
  editor would still need A.

## Design

**MIDI access** (`web/js/midi.js`): request Web MIDI with `sysex: true`. If that is refused, retry without SysEx so
selecting combinations still works; the read button then explains that SysEx permission is needed.
`MidiController` gains `sendSysex(bytes)` and a way to wait for a matching SysEx reply from the inputs with a
timeout, alongside the existing footswitch listener (both must work at once).

**Korg SysEx** (new pure module, `web/js/korg-sysex.js`, unit-tested): message bytes and parsing, per KORG's
"TRITON Le MIDI Implementation":
- Mode Request `F0 42 3g 63 12 F7` → reply func `42` (quick "is Exclusive on?" check before the long read).
- Global dump request `F0 42 3g 63 0E 00 F7` → reply func `51`; combination category names at decoded bytes
  584–839 (16 × 16 characters).
- Combination bank dump request `F0 42 3g 63 1D 1b 00 00 F7` (b = 0..2) → reply func `4D`, 3 header bytes, then
  128 records × 352 decoded bytes. Name = bytes 0–15 (trailing spaces trimmed), category = byte 118 bits 0–3.
- Korg 7→8-bit decoding; error replies `24` (data load error, with code) and `26` (format error).
- g = global channel − 1 (the app's channel setting, default 4).

**Sync flow** ("Sync names" button in the combination panel toolbar; Export/Import names stay – the owner will judge
later whether they clutter the UI). Pressing it opens a small bar:

```
Sync names from Korg:  [✓] Bank A   [✓] Bank B   [✓] Bank C    ~1 min   [Start] [Cancel]
                       A: synced 19 Dec 19:10 · B: synced 19 Dec 19:10 · C: never
```

Start runs: mode check (2 s timeout) → global, for category names (5 s) → each ticked bank (40 s each; ~17 s
expected). Progress in the bar: "Syncing bank B… (2 of 3)". On success: "Synced banks A, B, C (384 names)." Start is
disabled while syncing and when no bank is ticked. Banks are stored one by one as they arrive; a failure never
replaces a bank that was not read successfully.

**Storage** (`web/js/store.js`): new `korg` field in the saved data:
`{ categories: [16 names], banks: { "A": { syncedAt: ISO string, combis: [128 × { name, category }] } } }` (~15 KB).
Schema version bump with migration (old data simply has no `korg`). Export/import of names files does **not**
include it (it can always be synced again) – builder's call, can change.

**Display** (`web/js/nav.js` and panels): the Korg names already include the factory names of combinations nobody
changed, so the factory list (`web/data/combis.js`) is only a **placeholder for banks not synced yet**. Per bank:
synced → Korg name and Korg category; not synced → factory name and category. A rename made in the app still wins
over both. All "factory name: …" hints are removed from the grid, LCD strip and search once a bank is synced; when a
rename hides a Korg name, the LCD meta shows "Korg name: …". A small line near the toolbar says which banks show
Korg names ("Korg names: A, B, C · synced 19 Dec 19:10") or "Factory names – press Sync names".

**Tests**: unit tests for `korg-sysex.js` with synthetic dumps built by an encoder in the test (the real backup is
personal and is never committed); store migration; display priority; the browser UI self-test's fake MIDI port
answers the SysEx requests so the button flow is tested end to end, including the "no reply" case.

## Left to the builder

Exact wording and placement of the button and status line (match the existing panel style); how the reply-waiting
helper is structured; whether the global read and bank reads share one helper.
