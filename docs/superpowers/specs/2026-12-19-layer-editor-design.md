# Layer View and Live Layer Editor – Design

_Date: 2026-12-19 · Status: draft, awaiting the owner's approval (layout A "lanes", piano style, edits used everywhere and the Original / My version switch agreed in conversation)_

## Intent and why

A TRITON Le Combination plays up to **8 sounds** (Korg calls them *timbres*). Each timbre is one Program with its own
key range, volume and octave shift, so a Combination can **split** the keyboard (ranges side by side) and **layer**
sounds (ranges overlapping). The owner's Korg has a broken panel and LCD, so today they can hear these splits and
layers but cannot see or change them.

The owner wants to:
1. **See** the layers of a Combination (for example A000 "1 Bell Pad": choir layers C2–B3, pad + strings C4–B4,
   bells C5–C7).
2. **Play with them live** from the app (change a sound, its key range, volume or octave) and hear the result on the
   keys right away, **without ever changing the Korg's memory**. One Combination at a time. It is a playground.
3. **Use their version in songs:** an edited Combination plays as edited wherever it is selected (Combinations
   grid, Songs, footswitch), so the owner can build their own preset for a song.
4. **Compare by ear:** flip between the Korg's original and their own version to hear which sounds better.

Since Enable Exclusive is ON (2026-12-19), the Korg answers SysEx, so both are possible.

## Goals

- A **layer view** of the selected Combination, as chosen by the owner from mockups (layout "A, lanes"):
  - one **lane per timbre** (T1–T8): a bar over the keyboard from its bottom key to its top key, labelled with the
    sound (e.g. "A073 ClassicAnaPad"), an on/off box, and "vol 76 · oct +0" at the end of the lane;
  - a **piano** underneath, 61 keys C2–C7, lined up exactly with the lanes. Style (approved): tall keys, cream-white
    keys with thin dark separators, long black keys with a bevel and soft shadow, a red strip along the top edge,
    C keys labelled; a small colour mark on each key shows which zone(s) it plays;
  - an **editor row** for the selected timbre: Sound, Keys (bottom–top), Volume slider, Octave −/+;
  - a top bar with the Combination (LCD style, "A000 1 Bell Pad"), a two-way switch
    **[ Original (Korg) | My version ]**, a small "not saved to the Korg" note, and a small **"Discard my edits"**
    link (owner's idea, replaces the earlier "Reset to Korg's version" button):
    ```
    A000  1 Bell Pad      [ Original (Korg) | ● My version ]   not saved to the Korg      Discard my edits
    ```
- **Live editing** of these per-timbre settings, heard immediately: sound (Program bank + number), on/off, key range
  (bottom/top key, any key including black keys), volume (0–127), transpose (octave −/+ = ±12 semitones; range
  −24..+24).
- **"My version", remembered and used everywhere:** the app keeps the owner's edits per Combination in the browser.
  While a Combination's switch is on "My version", selecting it **anywhere** (Combinations grid, Songs, footswitch)
  plays the edited version. On "Original (Korg)" it plays the stored version. The switch position is remembered per
  Combination.
- **A/B compare:** the switch changes what the Korg plays at once; the edits are kept on both sides.
- **✎ mark:** Combinations whose switch is on "My version" show a small ✎ next to their name in the Combinations grid
  and in Songs.
- **Sound names:** the lanes and the Sound picker show Program names (e.g. "Legato Strings"), read from the Korg.

Reference mockup (owner-approved): `.superpowers/brainstorm/1163-1797685961/content/lanes-v4.html` (local only,
gitignored); generator in the session scratchpad. The builder recreates it in the app's own CSS.

## Non-goals (this version)

- **Saving to the Korg's memory** (Combination Write Request `1A`). Later feature, with its own confirmation and a
  Memory Protect check.
- Velocity zones, key/velocity slopes, pan, effects, arpeggiator, MIDI channel/status EXT/EX2 editing. Timbres whose
  status is EXT or EX2 are shown greyed ("external – no sound") and are not editable.
- Showing pressed keys or falling notes on the piano. **Parked** – but the piano is a separate component so this can
  be added later (see Design → Piano).
- Editing in the Korg's Program mode, or editing Programs themselves.

## Anti-goals (failure even if it "works")

- **Anything written to the Korg's permanent memory.** The app must never send a Write Request (`11`, `1A`) or any
  bank/all-data dump (`4C`, `4D`, `50`, …). Only *current-buffer* messages may change the Korg.
- An edit view that **lies**: if the Korg did not accept a change, the screen must not show it as playing.
- Breaking what works today: selecting combinations, the Songs tab, the footswitch, Read names from Korg.
- **One Combination's edits playing on another.** `49` overwrites whatever is current, so if A000's data arrived
  after a switch to A001, A001 would sound like A000. Must be impossible, including when the footswitch steps quickly.
- Losing the owner's work by a misclick: only "Discard my edits" (with a confirmation) deletes a version.

## Constraints and facts (from Korg's "TRITON Le MIDI Implementation" and our hardware tests)

- Global channel 4 → SysEx header `F0 42 33 63`. Model ID `63`. Korg is in Combination mode (mode `00`).
- A Combination is **352 bytes** after 7→8-bit decoding (TABLE 2). Timbre *n* (0–7) occupies bytes
  `128 + 28n … 155 + 28n`. Offsets inside a timbre block:
  - `+0` Program number (0–127), `+1` Program bank (0–5 = A…, the Le uses A–D plus GM banks),
  - `+2` bits 0–4 MIDI channel (16 = Global), bits 5–7 **status** (0 INT, 1 Off, 2 EXT, 3 EX2),
  - `+5` volume, `+7` transpose (signed, −24..+24),
  - `+21` key zone **top**, `+22` key zone **bottom** (MIDI note numbers; C4 = 60, so the Le 61 is C2 = 36 … C7 = 96 at
    octave 0).
  - Verified by decoding the 2026-12-19 backup (A000 decodes to exactly the layout above).
- **Single Combination read:** `F0 42 33 63 1D 2b cc 00 F7` (kind 2 = one Combination, b = bank 0–2, cc = number)
  → reply `4D` with ~400 bytes. Fast (<1 s).
- **Current Combination read:** `F0 42 33 63 19 00 F7` → reply `49 00 <encoded 352 bytes>` (410 bytes); verified.
- **Live change, chosen path:** *Current Combination Parameter Dump* `F0 42 33 63 49 00 <encoded 352 bytes> F7`
  replaces the Korg's **current buffer** (what is playing now) without writing memory. Korg replies `23` (load
  completed) or `24` (load error, with code). ~410 bytes ≈ 0.13 s at MIDI speed.
- Why not single *Parameter Change* (`41`): in **Combination Play** mode, Korg's TABLE 4 only allows Program, pan,
  volume and status to be changed. Key zones and transpose are Combination **Edit** parameters and would need a
  Mode Change to Combi Edit first, which we have not tested and which may change how the Korg behaves (panel,
  footswitch, Program Change). The whole-buffer dump changes everything in one message and keeps the Korg in Play.
  *(This replaces "approach A" that was floated earlier in the conversation; the owner left this technical choice to
  Claude.)*
- **Leaving a Combination** (Program Change from the app, the Korg's panel or the footswitch) reloads the stored
  version on the Korg; the live edit is gone from the Korg.
- **Programs:** one Program bank dump `F0 42 33 63 1C 1b 00 00 F7` (b = 0–3, A–D) → reply `4C`, 128 × 444 bytes
  decoded, name = bytes 0–15. About 21 s and 65 KB per bank; Web MIDI in Edge handles these sizes (verified for 51 KB
  combination banks).
- Web MIDI SysEx permission and the shared request/reply machinery already exist (`web/js/midi.js`,
  `web/js/korg-sysex.js`, `web/js/korg-sync.js`). Selecting a Combination goes through one place
  (`select(id)` in `web/js/app.js`).

## Approaches considered

- **Live changes by whole current-buffer dump (`49`) – chosen.** One message changes all settings, works in
  Combination Play, gets a clear ok/error reply, and makes "resend my remembered edits" a single message. Cost:
  ~0.13 s per send, so dragging a range is throttled (see below).
- Per-parameter Parameter Change (`41`). Small messages, but key range and octave need Combi Edit mode (untested,
  side effects unknown). Kept as the fallback if the hardware check below fails.
- App-side splitting (Local Off, app routes key ranges to different MIDI channels). Ruled out by the 2026-12-19
  probe: the Korg plays only one Combination on one channel in this mode.

**Hardware check – passed 2026-12-19** (`tests/hardware/midi_live_edit_probe.py`, log in
`tests/hardware/logs/live_edit_probe_log.txt`): on A000, a live `49` read back with `19` was accepted (reply `23`)
and heard at once. T1–T3 set to Off silenced every key from C5 to C7. T4–T6 top key B3 → B4 added the choir to
C4–B4. Reselecting A000 (Program Change) reloaded the stored version, confirmed by reading it back. The `41`
fallback is not needed.

## Design

**Where:** a new **"Layers"** tab next to Combinations and Songs. It always shows the **currently selected**
Combination (whatever the Combinations tab, Songs tab or footswitch last selected). With nothing selected it says
"Pick a combination first". *(Claude's call: keeps the Combinations grid uncluttered and gives the wide piano the full
width.)*

**Opening a Combination in the Layers tab:** the app reads that one Combination from the Korg (`1D` kind 2) so the view
always shows what the Korg really stores. While reading: "Reading A000 from the Korg…". If SysEx is unavailable or
the Korg does not answer, the view explains why (same wording family as Read names) and shows nothing editable.

**What is stored per edited Combination** (browser, in the existing stored object):
- `overrides`: per-timbre field changes, e.g. `{ "t7": { "top": 71, "vol": 90 } }` – the owner's edits, the truth;
- `base`: the full 352-byte record as last read from the Korg, so the edited version can be sent on selection without
  reading first (refreshed every time the Layers tab reads the Combination);
- `use`: `"mine"` or `"original"` – the switch position.

**Selecting a Combination anywhere** (one place: `select(id)` in `web/js/app.js`, used by the grid, Songs and the
footswitch): send Bank Select + Program Change as today; if this Combination has `use: "mine"`, send
`49` = `base` + `overrides` **immediately after, in the same burst, without awaiting anything in between**. MIDI keeps
the order, so a later selection's Program Change always lands after it and A000's data can never land on A001. The
original sounds for only the ~0.13 s the `49` takes; notes held across a switch may cut off, as with any Combination
change. If the Korg replies `24`/`26` or nothing within 2 s, the header status says "A000: my version not loaded –
playing the original"; nothing else changes.

A Combination changed on the Korg's own panel (number keys, bank keys) is not seen by the app as a selection and
plays the original; this Korg's panel is mostly unusable, so that is accepted. *(Claude's call.)*

**The switch:**
- **Original (Korg):** sends Program Change for this Combination again, so the Korg reloads its stored version
  (verified). `use` becomes `"original"`; the lanes show the original values.
- **My version:** sends `base` + `overrides` as `49`. `use` becomes `"mine"`; the lanes show the edited values.
- Editing anything while "Original" is showing first switches to "My version", then applies the edit, so the
  original is never edited. A Combination with no edits yet starts "My version" as an exact copy of the original.
- **Discard my edits:** asks "Discard your version of A000? The Korg's original stays." On yes: deletes the stored
  entry and switches to Original. Only shown when there are edits.

**Editing:** every change updates the app's copy of the 352 bytes, then sends `49`.
- Dragging a bar end or the volume slider sends at most one `49` every 150 ms and always once more on release
  (latest value wins). *(Claude's call; tune on hardware.)*
- Bar ends snap to semitones; the bottom key can never pass the top key.
- Sound picker: grouped by bank A–D, searchable by name; shows "A073 ClassicAnaPad".
- On/off box toggles status INT ↔ Off.
- If the Korg replies `24`/`26` or nothing within 2 s: the change is undone in the view and an error line explains it.

**Timbres the keys don't play:** a timbre with status INT whose MIDI channel is neither "Global" (16) nor the Global
channel (4) does not sound from the Le's own keys. Its lane is greyed with "other channel – not played from the
keys", like EXT/EX2. Channel editing stays out of scope. *(Claude's call.)*

**GM sounds:** Program bank values above D (the Le's GM banks) are labelled "GM 012" (bank byte kept as read). The
Sound picker offers banks A–D only; a timbre that already uses a GM sound keeps it until the owner picks another.
*(Claude's call.)*

**Ranges outside the 61 keys:** many timbres use C-1…G9. The bar is clipped at the piano edge with a small arrow
("continues below C2" / "above C7"); the editor shows the real note names.

**Program names:** a "Read sound names from Korg" action (in the Layers tab, also offered the first time a Sound
picker opens) reads Program banks A–D once (~85 s, progress "Reading program bank B… (2 of 4)"), stored in the
browser like combination names. Before that, lanes show only "A073". Read-only, like Read names.

**Piano component:** a separate module that draws the keyboard for a note range and a per-key colour mark, and can
later receive "key down/up" (parked: pressed keys / falling notes). It knows nothing about Korg data.

**Modules (builder may refine):**
- `korg-sysex.js`: + single-Combination request, Program bank request, `49` message builder, timbre parse/serialise
  for the 352-byte record, Program name parse.
- new `layers.js` (pure): apply/merge overrides, build the "my version" record, throttle logic, note-name helpers.
- `store.js`: per-Combination `{ overrides, base, use }` and Program names (new keys in the existing stored object).
- new `ui/layer-panel.js` and `ui/piano.js`; `app.js`/`nav.js` for the new tab and the select-time `49`;
  `ui/combi-panel.js` and `ui/song-panel.js` for the ✎ mark.

**Safety net in code:** the only message that may change the Korg is `49` (current buffer). A unit test asserts that
the module can build no `11`, `1A`, `4C`, `4D`, `50` *sends*. Another test: selecting A000 (mine) then A001 at once
sends PC(A000), 49(A000), PC(A001) in that order and nothing after.

## Left to the builder

Exact colours per zone, CSS details (match the approved mockup and the app's existing silver-panel style), throttle
value after the hardware check, file/function names beyond the list above, test layout (follow the existing
`npm test` + `tests/browser` pattern, real backup data never committed).
