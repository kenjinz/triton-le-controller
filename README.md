# TRITON Le Controller

Control a **KORG TRITON Le** from a PC over MIDI, for when its panel buttons, knobs or LCD no longer work.

The first part is a **Combination browser**: a page in Edge or Chrome that lists all 384 factory Combinations
(banks A, B and C) and switches the keyboard to one with a click or a key press.

## What it does

- Lists banks A–C with the name and category of every Combination. **Read names from Korg** reads the real names from the
  keyboard (see below); until a bank is synced, Korg's factory names are shown as placeholders.
- Click a name (or use the arrow keys and Enter) to select it on the keyboard instantly.
- Search by name or category, star favourites, and rename entries that a previous owner changed.
- The app saves your settings, songs and edits locally. **Export names / Import names** transfers your edits without replacing the Korg name banks.
- **Stop all notes** button for stuck notes.
- **Songs** tab: list the combinations a song needs, in order and with repeats (e.g. `A001 B008 C100 A001 C100 B008`),
  then step through them live with **Next / Previous**: on-screen buttons, Space / Page Down / Page Up / arrow keys,
  1–9 to jump, a USB page-turner pedal, or a **footswitch** (see below).
- Double-click a combination to select it and open **Layers**. Right-click for **View layers**, **Add to Layers for comparison**,
  rename or favourites. The pencil and F2 also rename.
- **Layers** keeps multiple combinations open across tab switches. Search with **+ Add combination** or use the comparison
  action to inspect another combination without changing the sound. Click its name to fold or expand it. Removing a
  section keeps your edits. The list of sections resets on reload.
- Each section shows eight timbres, their program labels and key ranges over a 61-key piano. Use **Select** to play a
  combination, or click an editable layer to select its combination and edit it in place. You can
  drag a layer's key range, pick its sound (Program), set volume and octave, switch it on or off. Switch between
  **Original (Korg)** and **My version** to compare; your version also plays from the grid, Songs and the footswitch
  (✎ mark). Lanes show the Program name next to its number (`B036 Slow Choir ST`) once the names are read.
- **Programs** tab: try single sounds on their own. Bank buttons A–D, a tile per Program with its name, and a search
  box over all four banks. Click a tile and play: the app switches the keyboard to Program mode and selects it. Picking
  any Combination (Combinations, Songs, footswitch, Layers) switches back to Combination mode by itself.
  **Read sound names from Korg** reads the Program names once (about 1½ minutes); the names are shared with the Layers
  tab, where the button shows whenever names are missing.
- Never writes to the keyboard's memory. Layer edits only change the sound currently playing (Current Combination
  dump); selecting the combination again on the keyboard brings back its stored version.
- Listens to the keyboard's MIDI OUT (and any other MIDI input) for the footswitch and for name replies.

## Songs and footswitches

A song only stores references such as `B008`; switching sends the same Bank Select + Program Change as a click, so
nothing on the keyboard is moved or overwritten. Type the steps as `A1`, `A01` or `A001`, separated by spaces.

The TRITON Le cuts held notes when the combination changes (it has no smooth sound transition), so switch in a short
gap between phrases. The switch itself takes about a millisecond.

**Footswitch (BOSS FS-5U, FS-7 or similar).** Plug it into the keyboard's **ASSIGNABLE SWITCH** jack, open the Songs
tab, click **Learn** next to *Next* and press the switch once. What the switch sends depends on the keyboard's Global
"Foot Switch Assign" setting, which can't be read on this keyboard, so the app learns it instead:

| The keyboard's switch is set to | What happens on a press |
|---|---|
| a controller (CC) | The keyboard's sound doesn't change by itself; the app selects the next step. |
| Program Up / Down | The keyboard jumps to the neighbouring combination (A001 → A002), and the app immediately sends the song's step instead (→ B008). You may hear a very short blip. |
| Off / nothing over MIDI | Nothing arrives (Learn says so after 15 s). Use a USB MIDI foot controller or a USB page-turner pedal instead. |

The **Last MIDI received** line shows what the keyboard sends, which helps when setting this up. Avoid the DAMPER
jack: it also sustains notes. The FS-5U has a polarity switch; either position works with Learn. The switch only acts
while the Songs tab is open.

## Requirements

- KORG TRITON Le connected with **both** MIDI cables (keyboard MIDI IN ← interface MIDI OUT, and MIDI OUT → MIDI IN).
- A USB MIDI interface. Developed with a Roland QUAD-CAPTURE; any interface works (choose it in the **Output** list).
- Windows with **Microsoft Edge** or Google Chrome (Web MIDI).
- Python 3 (only to run the tiny local web server and the optional test scripts).
- The keyboard can be in either mode: the app asks at start and switches when needed (Combination mode for the
  Combinations, Songs and Layers tabs, Program mode for the Programs tab).
- For **Read names from Korg**: Global "Enable Exclusive" ON on the keyboard.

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

## Programs tab

Click a Program tile to hear it. The first click sends **Mode Change** (`F0 42 33 63 4E 02 F7`); the keyboard answers
`23` and the app then sends Bank Select (CC#0 = 0, CC#32 = 0–3 for banks A–D) and Program Change. If the keyboard does
not confirm the mode change, the app says so and does not claim the sound is playing. Choosing a Combination anywhere
sends `4E 00` first. Nothing is written to the keyboard's memory. With no names read yet, press the big
**Read sound names from Korg** button (about 1½ minutes, banks A–D, Enable Exclusive ON); **Read names again** refreshes them.
The GM banks have no stored names and are not listed.

## Local configuration and first launch

The bundled server stores personal data in `config/` beside `web/`. On the first launch, open the app in the
same browser profile and at the same localhost address as before to migrate its existing data. If files already
exist, the app adds missing songs, edits, favourites and banks. File entries take precedence on conflicts.
The original browser copy is retained under `tritonle.v1.before-migration`.

| File | Contents |
| --- | --- |
| `korg-names.json` | Combination names, categories, program names and bank read times |
| `layer-edits.json` | Original combination data and your layer edits |
| `songs.json` | Songs and active song |
| `settings.json` | Custom names, favourites, MIDI preferences, footswitch bindings and last selection |

Wait for **Saved locally** before closing. To back up or transfer everything, copy the whole `config/` folder
with the app closed. Use one running server and one editing window at a time. On a conflicting save, export
your edits before reloading. The browser also keeps a recovery copy under `tritonle.v1.unsaved`.

## Read names from the keyboard

Saved names appear even offline. With MIDI and SysEx available, startup requests only missing banks.
The full first read takes about 2½ minutes. Completed banks are saved independently. **Refresh from Korg**
reads all seven banks again, for example after changing names on the keyboard.

**Read names from Korg** (Combinations tab) opens a bar where you tick the banks to read (A, B, C; the bar shows when each was
last synced) and press **Start**. It takes about 20 s per bank. The names and categories are saved locally and
used everywhere in the app; a rename made in the app still wins. Only dump *requests* are sent, nothing on the
keyboard changes.

Needs: Global **Enable Exclusive** ON on the keyboard (see `FINDINGS.md` for how it was set without a display), and
"full MIDI control" (SysEx) allowed when Edge asks. If SysEx is refused the app still selects sounds.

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
.venv\Scripts\python.exe tests\config_server_test.py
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
| `tests/hardware/midi_program_mode_probe.py` | Mode Change to Program and back, Programs A–D by ear (the Programs tab relies on it) |

## Project layout

```
web/              the browser app (index.html, js/, css/, data/combis.js)
tools/            name generator, local web server, SysEx backup (korg_backup.py)
tests/            automated tests (npm test); tests/browser/ = UI self-test page
tests/hardware/   manual hardware checks and their logs
docs/superpowers/  design spec and build plan
```

## License

[MIT](LICENSE). The factory Combination names in `web/data/combis.js` come from KORG's published Voice Name List.

TRITON and KORG are trademarks of KORG Inc. This is an independent project, not affiliated with KORG.
