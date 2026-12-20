# Programs Tab – Design

_Date: 2026-12-20 · Status: approved by the owner in conversation (short design, small change)_

## Intent and why

The owner wants to **try single sounds (Programs) on their own** from the app, because the Korg's buttons are broken:
pick a Program, play it on the keys, hear its true sound. If they like it, they later pick it for a layer in the
Layers tab. Trying Programs and playing Combinations are separate activities, never at the same time.

They also noticed the Layers lanes show only `B036` with no name. The app can already read Program names ("Read
sound names from Korg" in the Layers tab), but the button only appears after a Combination has loaded and is easy to
miss. The names must be easy to get and appear everywhere a Program is shown.

## Goals

- A new **Programs** tab (`Combinations | Programs | Songs | Layers`), working like the Combinations tab: bank buttons
  A–D, 128 tiles per bank labelled `B036 Slow Choir ST`, a search box over all four banks.
- **Click a tile:** if the Korg is not in Program mode, the app sends Mode Change to Program, waits for the Korg's
  answer, then sends Bank Select + Program Change. The playing tile is highlighted; the tab's top line says
  `Program mode · B036 Slow Choir ST`.
- **Back to Combination mode automatically:** any Combination selection (Combinations grid, Songs, footswitch, Layers
  tab) first sends Mode Change to Combination when the Korg is in Program mode, then selects as today, including
  "my version" (`49`). The owner never thinks about modes.
- **Names:** with no names read yet, the Programs tab shows a prominent **Read sound names from Korg** button
  (the existing ~1½-minute read of banks A–D). Names are stored once (`data.programs`, as today) and shown in both the
  Programs tab and the Layers lanes / Sound picker. The Layers button becomes visible whenever names are missing,
  not only after a Combination has loaded.

## Non-goals

GM banks (the Korg stores no names for them); renaming Programs; Program favourites; editing Programs; a "use this
sound in a layer" shortcut (the owner picks it in Layers).

## Anti-goals

- Anything written to the Korg's memory. Only Mode Change (`4E`), Bank Select / Program Change, and read requests.
- A Combination's "my version" (`49`) landing while the Korg is still in Program mode, or one Combination's data on
  another (existing rule kept).
- A screen that lies: if the Korg does not confirm a mode change, the app says so and does not claim the Program or
  Combination is playing.
- Breaking Combinations, Songs, the footswitch, Layers, or Read names.

## Facts (hardware test 2026-12-20, `tests/hardware/midi_program_mode_probe.py`, owner listened)

- Mode Change `F0 42 33 63 4E 02 F7` → reply `23`; Mode Request then reports `02` (Program). `4E 00` → `23`, back
  to `00` (Combination).
- In Program mode, Bank Select MSB 0 / LSB 0–3 + Program Change selects Program banks A–D (A000 Big Sweep Stab,
  B036 Slow Choir ST, C010 Trancer Lead, D000 Ana Brass/Lead read back via current Program dump `10 00` → `40`).
- After returning to Combination mode, Combination A000 selects and plays as before.
- The mode survives the app; the app must not assume Combination mode at start.

## Approaches

- **Program mode (chosen).** True sound with the Program's own effects; matches "try a sound on its own". Cost: the
  app must track the mode and switch back before any Combination selection.
- Scratch combination (live `49` with one timbre = the Program over all keys, others off). Stays in Combination
  mode but plays through the borrowed Combination's effects, so not the true sound. Rejected by the owner's use case;
  kept as the fallback had the mode test failed.

## Design

- **Mode tracking (in `selection`, `web/js/app.js`):** `mode` = `'combi' | 'program' | null` (unknown). At start, a
  Mode Request sets it (no answer → unknown). Every selection goes through `selection`, which now has
  `selectCombi(id)` (existing `select`) and `selectProgram(bank, number)`.
- **Mode change:** send `4E mm`, wait for `23` (2 s). `24`/`26`/no answer → do not send the Program Change; the
  notice line explains ("The Korg did not switch to Program mode"). Unknown mode counts as "needs a switch".
- **Order:** for a Combination, `4E 00` → wait `23` → then the existing burst (Bank Select, Program Change, `49` if
  mine) with no awaits inside it. The newest-selection-wins rule (`seq`, `pending`) covers the wait, so a quick
  second click never sends a stale Program Change or `49`.
- **Program tab state:** `selection.currentProgram` (`{ bank, number }`), cleared when a Combination is selected;
  `selection.current` (Combination) is cleared when a Program is selected, so Layers shows "Pick a combination first"
  until one is picked (and the Layers tab never sends edits while in Program mode).
- **New builder in `korg-sysex.js`:** `modeChange(channel, mode)`; reply parsing reuses `parseKorgReply` /
  `korgErrorText`. The safety test that lists allowed sends gains `4E`.
- **Panel:** new `web/js/ui/program-panel.js` reusing the Combinations tab's tile/grid CSS; pure filtering in a new
  `programs.js` helper (or `nav.js`), labels via the existing `programLabel`.

## Left to the builder

Exact module/function names, CSS details, whether the read-names logic is shared via a small helper, test layout
(follow `npm test` + `tests/browser`). Mark which calls were the builder's own in the PR.
