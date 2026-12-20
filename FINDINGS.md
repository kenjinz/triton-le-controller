# KORG TRITON Le – MIDI Control: Findings & Proposal

_Last updated: 2026-12-20 (Program mode switching confirmed; Programs tab added)_

## 1. Goal

The TRITON Le's buttons, knobs and LCD are broken. The goal is to control it from a PC over MIDI, starting with an
app that lists the **Combination banks** and switches combinations with one click, so the sound can be heard
immediately.

## 2. Setup

| Item | Detail |
|---|---|
| Keyboard | KORG TRITON Le (5-pin MIDI IN / OUT / THRU, no USB) |
| Interface | Roland QUAD-CAPTURE (Windows ports: input `QUAD-CAPTURE 0`, output `QUAD-CAPTURE 1`) |
| Cabling | Korg MIDI OUT → QUAD-CAPTURE MIDI IN, and QUAD-CAPTURE MIDI OUT → Korg MIDI IN |
| Software | Python 3.14 in `.venv`, with `mido` + `python-rtmidi` |

## 3. Tests performed

| # | Script | Date | Purpose |
|---|---|---|---|
| 1 | `tests/hardware/midi_receive_test.py` | 2026-12-16 | Korg → PC: decode everything the Korg sends |
| 2 | `tests/hardware/midi_send_test.py` | 2026-12-19 | PC → Korg: notes, Device Inquiry, mode request, bank/program change |
| 3 | `tests/hardware/midi_probe_test.py` | 2026-12-19 | Korg SysEx requests, mode-change A/B listening test, Combination check |
| 4 | `tests/hardware/midi_split_probe.py` | 2026-12-19 | Split/layer without SysEx: other MIDI channels, Local Control Off |
| 5 | `tests/hardware/midi_exclusive_check.py` | 2026-12-19 | Is Enable Exclusive on? (Mode Request; `--watch` while setting it blind) |
| 6 | `tests/hardware/midi_program_mode_probe.py` | 2026-12-20 | Mode Change to Program and back; select Programs A–D by ear; names checked by Program dump |

Logs: `tests/hardware/logs/`.

## 4. Findings

### Confirmed (working)

| Finding | Evidence |
|---|---|
| Korg → PC link works | 58 note on/off messages received, correct velocities |
| PC → Korg link works | Test notes played by the Korg |
| **Global MIDI channel = 4** (not the factory default 1) | Keys transmit on ch 4; Device Inquiry reply reports ch 4 |
| **Model ID = `0x63`** | Device Inquiry reply: `F0 7E 03 06 02 42 63 00 01 00 05 00 01 00 F7` |
| **Bank Select + Program Change work** | A000, A001, A002, B000, C000 all changed the sound |
| Bank mapping: A = MSB 0 / LSB 0, B = 0/1, C = 0/2 | Each audibly selected a different sound |
| Korg is most likely **already in Combination mode** | A000 plays different instruments at the low and high ends (split/layered) |
| **Local Control Off works over MIDI** (`B3 7A 00`, back on with `B3 7A 7F`) | Keys went completely silent for 15 s while 58 notes still arrived at the PC; normal again after Local On |
| Some factory combinations were **overwritten** by a previous owner | A003 does not sound like "Bass&WhirlySplit" (it still plays low/mid/high sounds) |

### Enable Exclusive: now ON (2026-12-19)

Set blind on the panel and saved; still on after a power cycle (Mode Request answered: `F0 42 33 63 42 00 00 02 00 00 F7`).
Mode byte: `00` = Combination, `06` = Global (both observed). Panel buttons: [INC] and [EXIT] dead, [ENTER] unreliable;
[DEC], VALUE dial, number keys, bank keys, [MENU], [F2], [F8], cursor keys, [GLOBAL], [REC/WRITE] work.

Procedure that worked: [GLOBAL] → [MENU] → [F2] → [F8] (page 2.1 MIDI) → ◄×4 ▼×6 ►×1 (cursor on "Exclusive") →
VALUE dial one click right → [REC/WRITE] → [F8] (Update Global Setting) → power cycle.

**Full backup done 2026-12-19** with `tools/korg_backup.py` (read-only dump requests) into `backups/` (gitignored):
3 combination banks, 4 program banks, global, drum kits, arpeggio patterns, sequencer: all complete, sizes match
Korg's MIDI Implementation. `names.txt` lists the real names. **Only 42 of 384 combinations still have their factory
name** (A: 29, B: 0, C: 13), so the app's factory list is mostly wrong for this Korg.

The browser app's **Read names from Korg** (Combinations tab) reads the same combination bank dumps (`1D 1b 00 00` → `4D`) plus
the Global dump (`0E` → `51`, combination category names at decoded bytes 584–839) over Web MIDI SysEx.

Windows note: python-rtmidi drops SysEx over ~1 KB, so the backup reads MIDI input through `tools/winmm_sysex_in.py`
(winmm.dll via ctypes, 64 KB buffers). Web MIDI in Edge is not affected by that limit (verified 2026-12-19: three ~51 KB bank dumps arrive complete).

The "Not working" findings below were made **before** this change.

### Program mode: confirmed (2026-12-20)

Test 6 passed with the owner listening. Mode Change `F0 42 33 63 4E 02 F7` → reply `23`, Mode Request then says `02`
(Program); `4E 00` → `23`, back to `00` (Combination). In Program mode Bank Select MSB 0 / LSB 0–3 + Program Change
selected A000 Big Sweep Stab, B036 Slow Choir ST, C010 Trancer Lead and D000 Ana Brass/Lead (names read back with a
current Program dump `10 00` → `40`), and all four were heard. Back in Combination mode, A000 `1 Bell Pad` selected and played as before.
The mode survives the app, so the app asks (Mode Request) at start instead of assuming Combination mode.
Owner's check of the Programs tab in the app (read names, click B036 and play, click a Combination and play, a Layers lane shows a name;
read names while the Korg is in Program mode; click a Program, then a Combination from Songs and with the footswitch;
reload the app with the Korg left in Program mode and click a Combination): **passed 2026-12-20** (owner tested on the Korg: it works).

### Not working (before Enable Exclusive was turned on)

| Finding | Evidence | Most likely cause |
|---|---|---|
| No reply to Korg-specific SysEx (mode request, current program/combination dump, global dump) | No reply on any of the 16 channel values | **"Enable Exclusive" is OFF** in the Korg's Global MIDI settings |
| Mode-change SysEx is ignored | Program vs Combination A/B test sounded identical (twice) | Same cause |
| No Active Sensing from the Korg | None received | Normal for this model; not a problem |
| Combination A003 answers **only on the Global channel (4)** | Notes on channels 1-3 and 5-16 were silent | Its timbres all follow the Global channel (normal for combis); other combis not tested |

**Note:** the standard Universal Device Inquiry is answered even though Korg-specific SysEx is blocked. This matches
the Exclusive filter being off.

### Consequences

| Capability | Status |
|---|---|
| Switch combination bank + number | ✅ Works |
| Hear the selected sound immediately | ✅ Works |
| Show combination names | ⚠️ Only from Korg's **published factory combination list** (wrong for any combination a previous owner overwrote) |
| Read names / data from the Korg | ✅ Works since Enable Exclusive is on (2026-12-19): names, backup and dumps read over SysEx |
| Switch the Korg's mode (Combination / Program) | ✅ Works since Enable Exclusive is on (2026-12-20): `4E mm` → `23`. App **Programs** tab built on it; owner checked it in the app on 2026-12-20: works |
| Edit a combination's splits/layers (timbre programs, key zones) | ✅ Live, without writing memory (2026-12-19): Current Combination Dump `49` accepted (reply `23`), heard immediately; reselecting the combination restores the stored version. See `tests/hardware/midi_live_edit_probe.py`. App **Layers** tab built on it (2026-12-20); owner's listening check in the app still pending |
| App takes over the keys (Local Off, app decides what each key sends) | ✅ Works, but the Korg answers on one channel only, so only one combination sounds at a time |

## 5. MIDI messages used (reference)

| Action | Message (Global channel 4 → status nibble 3) |
|---|---|
| Select bank | `B3 00 00` (CC#0 MSB = 0), `B3 20 bb` (CC#32 LSB: A=0, B=1, C=2 for Combinations) |
| Select Program bank (Program mode) | `B3 00 00`, `B3 20 bb` (A=0, B=1, C=2, D=3), then `C3 nn`; confirmed 2026-12-20 |
| Select combination | `C3 nn` (Program Change, nn = 0–127) |
| Device Inquiry | `F0 7E 7F 06 01 F7` → reply as above |
| Mode Change | `F0 42 33 63 4E mm F7` (mm: 00 = Combination, 02 = Program) → reply `23`; confirmed 2026-12-20 |
| Mode Request | `F0 42 33 63 12 F7` → mode byte as above (00 / 02 / 06 Global) |
| Korg SysEx header | `F0 42 33 63 <function> ... F7` (needs Enable Exclusive ON) |

## 6. Proposal

### Phase 1 – Combination browser app (feasible now)

- Lists combination banks (A, B, C, and D if present) with **factory names** from Korg's published name list.
- Clicking an entry sends Bank Select + Program Change on channel 4 → the sound changes instantly.
- Lets you **rename** entries that don't match (for combinations a previous owner changed), stored locally.
- Planned features to decide during design: desktop vs browser app (Web MIDI in Chrome/Edge), list vs grid layout,
  search by name, favourites / set lists.
- Auto-detects the QUAD-CAPTURE ports; channel configurable (default 4).

### Phase 2 – Unlock full control (optional)

If "Global → MIDI → Enable Exclusive" can be turned on **once**, the app could also:
- read the real combination names from the Korg (dumps over SysEx),
- switch modes (Combination / Program / Sequencer),
- back up and restore all sounds to the PC.

Ways to get there:
1. Use any panel buttons that still work to turn it on blind (a button sequence can be worked out).
2. Repair the panel / LCD (replacement parts are still sold for the TRITON Le).

## 7. Open questions / next checks

1. ~~Does the Le have a 4th combination bank (D)?~~ **No.** The Voice Name List shows Combinations in banks A–C only
   (3 × 128 = 384). D is a Program bank.
2. ~~Obtain the factory combination name list.~~ **Done.** `Le_VoiceNameList_EFG2.pdf` → `web/data/combis.js`
   (generated by `tools/gen_combis.py`).
3. Confirm Combination mode: run `tests/hardware/midi_mode_check.py` (plays A001/A003/A015 and compares them with the Combination vs
   Program descriptions). **Confirmed 2026-12-19: Combination mode** (A001, A003, A015 all matched).
4. ~~Design decisions for the app.~~ **Done.** See `docs/superpowers/specs/2026-12-19-combi-browser-design.md`.
5. **Footswitch:** the Korg's Global "Foot Switch Assign" can't be read (Exclusive off, LCD broken). The Songs tab's
   *Learn* button shows what the ASSIGNABLE SWITCH actually sends (CC or Program Change). Not yet tried with a real
   switch.

## 8. Files in this project

| File | Purpose |
|---|---|
| `tests/hardware/midi_receive_test.py` | Shows everything the Korg sends |
| `tests/hardware/midi_send_test.py` | Basic PC → Korg tests (notes, inquiry, bank/program change) |
| `tests/hardware/midi_probe_test.py` | SysEx and mode-change probe |
| `tests/hardware/logs/` | Hardware test results |
| `FINDINGS.md` | This summary |
| `tests/hardware/midi_mode_check.py` | Listening check: Combination vs Program mode |
| `tests/hardware/midi_split_probe.py` | Split/layer probe: other channels + Local Off (one step per run) |
| `tests/hardware/midi_program_mode_probe.py` | Mode Change to Program and back, Programs A–D by ear (log: `logs/program_mode_probe_log.txt`) |
| `tests/hardware/midi_live_edit_probe.py` | Live layer edit of A000 via Current Combination Dump `49` (read / bells-off / choir-up / restore) |
| `start.bat` | **Starts the Combination browser** (local server + Edge) |
| `web/` | The browser app (Web MIDI): `index.html`, `js/`, `css/`, `data/combis.js` |
| `tools/gen_combis.py` | Regenerates `web/data/combis.js` from the Voice Name List PDF |
| `tools/serve.py` | Local web server used by `start.bat` |
| `tools/korg_backup.py` | Read-only full SysEx backup of the Korg into `backups/<date_time>/` (+ `names.txt`) |
| `tools/winmm_sysex_in.py` | Windows MIDI input for large SysEx (used by the backup) |
| `tests/` | Automated tests: `npm test` (unit + browser UI with a fake MIDI port) |
| `docs/superpowers/` | Design spec and build plan |
