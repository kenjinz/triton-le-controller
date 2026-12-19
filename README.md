# TRITON Le Controller

Control a **KORG TRITON Le** from a PC over MIDI, for when its panel buttons, knobs or LCD no longer work.

The first part is a **Combination browser**: a page in Edge or Chrome that lists all 384 factory Combinations
(banks A, B and C) and switches the keyboard to one with a click or a key press.

## What it does

- Lists banks A–C with the factory name and category of every Combination.
- Click a name (or use the arrow keys and Enter) to select it on the keyboard instantly.
- Search by name or category, star favourites, and rename entries that a previous owner changed.
- Renames and favourites are stored in the browser; **Export names / Import names** saves them to a JSON file.
- **Stop all notes** button for stuck notes.
- Only selects sounds. It never writes anything to the keyboard.

## Requirements

- KORG TRITON Le connected with **both** MIDI cables (keyboard MIDI IN ← interface MIDI OUT, and MIDI OUT → MIDI IN).
- A USB MIDI interface. Developed with a Roland QUAD-CAPTURE; any interface works (choose it in the **Output** list).
- Windows with **Microsoft Edge** or Google Chrome (Web MIDI).
- Python 3 (only to run the tiny local web server and the optional test scripts).
- The keyboard must be in **Combination mode** (the mode can't be changed over MIDI while "Enable Exclusive" is off).

## Run it

```bat
python -m venv .venv
.venv\Scripts\pip install mido python-rtmidi
start.bat
```

`start.bat` serves the `web/` folder on `http://localhost:8765/` and opens Edge. Close its window to stop.

The default MIDI channel is **4**, because that is this keyboard's Global MIDI channel. Change it in the header if
yours uses another channel (factory default is 1).

## How it works

Selecting a Combination sends three standard MIDI messages on the Global channel:

| Message | Bytes (channel 4) |
|---|---|
| Bank Select MSB | `B3 00 00` |
| Bank Select LSB (A = 0, B = 1, C = 2) | `B3 20 bb` |
| Program Change (0–127) | `C3 nn` |

Reading names or switching modes needs Korg SysEx, which only works when **Global → MIDI → Enable Exclusive** is on.
See [FINDINGS.md](FINDINGS.md) for everything that was tested on the hardware.

## Factory names

`web/data/combis.js` is generated from KORG's *TRITON Le Voice Name List* PDF. The PDF is not included. Download it
from [KORG's support page](https://www.korg.com/us/support/download/manual/1/217/1661/) and regenerate with:

```bat
.venv\Scripts\python tools\gen_combis.py Le_VoiceNameList_EFG2.pdf
```

(`pdftotext` from Poppler must be on PATH.)

## Tests

```bat
npm test
```

Runs the unit tests and a browser UI test (the real page in headless Edge with a fake MIDI port; skipped if Edge
is not installed). Needs Node 20+.

### Hardware checks (manual)

These talk to the real keyboard and ask you what you hear, so they are not part of `npm test`. Results are written to
`tests/hardware/logs/`.

| Script | Purpose |
|---|---|
| `tests/hardware/midi_receive_test.py` | Shows everything the keyboard sends |
| `tests/hardware/midi_send_test.py` | Notes, Device Inquiry, bank/program change |
| `tests/hardware/midi_probe_test.py` | Korg SysEx and mode-change probe |
| `tests/hardware/midi_mode_check.py` | Listening check: Combination vs Program mode |

## Project layout

```
web/              the browser app (index.html, js/, css/, data/combis.js)
tools/            name generator and local web server
tests/            automated tests (npm test); tests/browser/ = UI self-test page
tests/hardware/   manual hardware checks and their logs
docs/superpowers/  design spec and build plan
```

## License

[MIT](LICENSE). The factory Combination names in `web/data/combis.js` come from KORG's published Voice Name List.

TRITON and KORG are trademarks of KORG Inc. This is an independent project, not affiliated with KORG.
