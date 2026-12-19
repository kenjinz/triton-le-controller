"""
Does the TRITON Le accept a live change of the current Combination from the PC?

Sends a CURRENT COMBINATION PARAMETER DUMP (func 49) = replaces only what is playing now (the edit buffer).
Nothing is written to the Korg's memory: no Write Request is ever sent. Selecting the Combination again
(Program Change, --step restore) makes the Korg reload its stored version.

  .venv\\Scripts\\python tests\\hardware\\midi_live_edit_probe.py --step read        show A000's timbres (read-only)
  .venv\\Scripts\\python tests\\hardware\\midi_live_edit_probe.py --step bells-off   T1-T3 off  -> C5..C7 should go silent
  .venv\\Scripts\\python tests\\hardware\\midi_live_edit_probe.py --step choir-up    T4-T6 top key B3 -> B4 (choir also on C4-B4)
  .venv\\Scripts\\python tests\\hardware\\midi_live_edit_probe.py --step restore     reselect A000 -> stored version back

Results are appended to logs/live_edit_probe_log.txt.
"""

import argparse
import sys
import time
from pathlib import Path

import mido

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from winmm_sysex_in import SysexIn  # noqa: E402

LOG_FILE = Path(__file__).resolve().parent / "logs" / "live_edit_probe_log.txt"
HDR = [0x42, 0x30, 0x63]          # Korg, 3g (g filled in), model 63
COMBI_SIZE, TIMBRE0, TIMBRE_SIZE = 352, 128, 28
NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
STATUS = ["INT", "Off", "EXT", "EX2"]
_log = None


def log(text=""):
    print(text)
    _log.write(text + "\n")
    _log.flush()


def note(n):
    return f"{NOTES[n % 12]}{n // 12 - 1}"


def decode7(b):
    out = []
    for i in range(0, len(b), 8):
        hi = b[i]
        out += [x | (((hi >> j) & 1) << 7) for j, x in enumerate(b[i + 1:i + 8])]
    return out


def encode7(d):
    out = []
    for i in range(0, len(d), 7):
        g = d[i:i + 7]
        out.append(sum(((x >> 7) & 1) << j for j, x in enumerate(g)))
        out += [x & 0x7F for x in g]
    return out


class Korg:
    def __init__(self, out, inp, channel):
        self.out, self.inp, self.g = out, inp, channel - 1

    def sysex(self, *body):
        self.out.send(mido.Message("sysex", data=[0x42, 0x30 | self.g, 0x63, *body]))

    def wait(self, funcs, timeout=2.0):
        end = time.time() + timeout
        while time.time() < end:
            for m in self.inp.poll():
                d = list(m)
                if d[:4] == [0xF0, 0x42, 0x30 | self.g, 0x63] and d[4] in funcs:
                    return d
            time.sleep(0.01)
        return None

    def select_a000(self):
        ch = self.g
        for msg in ([0xB0 | ch, 0x00, 0x00], [0xB0 | ch, 0x20, 0x00], [0xC0 | ch, 0x00]):
            self.out.send(mido.Message.from_bytes(msg))
        time.sleep(0.4)

    def read_current(self):
        self.inp.drain()
        self.sysex(0x19, 0x00)
        d = self.wait({0x49, 0x24})
        if not d or d[4] != 0x49:
            log(f"  no current-combination dump (reply: {d[:6] if d else 'none'})")
            return None
        data = decode7(d[6:-1])[:COMBI_SIZE]
        log(f"  read current combination: {len(d)} bytes, decoded {len(data)}")
        return data

    def send_current(self, data):
        self.inp.drain()
        self.sysex(0x49, 0x00, *encode7(data))
        d = self.wait({0x23, 0x24, 0x26})
        if d is None:
            log("  RESULT: no reply to the 49 dump")
        elif d[4] == 0x23:
            log("  RESULT: Korg replied 23 = DATA LOAD COMPLETED (accepted)")
        else:
            log(f"  RESULT: Korg replied {d[4]:02X} error code {d[5]:02X} (refused)")
        return d is not None and d[4] == 0x23


def show(data):
    name = bytes(data[:16]).decode("latin1").rstrip()
    log(f"  name: {name}")
    for t in range(8):
        p = data[TIMBRE0 + t * TIMBRE_SIZE:TIMBRE0 + (t + 1) * TIMBRE_SIZE]
        tr = p[7] - 256 if p[7] > 127 else p[7]
        log(f"   T{t + 1} {STATUS[p[2] >> 5]:3} prog {'ABCDEFG'[p[1]] if p[1] < 7 else '?'}{p[0]:03d}  "
            f"keys {note(p[22])}-{note(p[21])}  vol {p[5]}  transp {tr:+d}")


def timbre(data, t, off):
    return TIMBRE0 + (t - 1) * TIMBRE_SIZE + off


def main():
    global _log
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True, choices=["read", "bells-off", "choir-up", "restore"])
    ap.add_argument("--channel", type=int, default=4)
    args = ap.parse_args()
    out_name = next(n for n in mido.get_output_names() if "QUAD-CAPTURE" in n.upper())
    _log = open(LOG_FILE, "a", encoding="utf-8")
    log(f"\n----- live edit probe {time.strftime('%Y-%m-%d %H:%M:%S')}  step={args.step}")
    with mido.open_output(out_name) as out, SysexIn() as inp:
        k = Korg(out, inp, args.channel)
        k.select_a000()
        log("  selected A000 (stored version)")
        data = k.read_current()
        if data is None:
            return
        show(data)
        if args.step == "bells-off":
            for t in (1, 2, 3):
                i = timbre(data, t, 2)
                data[i] = (data[i] & 0x1F) | (1 << 5)      # status Off, keep MIDI channel bits
            log("  sending A000 with T1-T3 Off ...")
            if k.send_current(data):
                show(k.read_current() or data)
        elif args.step == "choir-up":
            for t in (4, 5, 6):
                data[timbre(data, t, 21)] = 71             # top key B4
            log("  sending A000 with T4-T6 top key B4 ...")
            if k.send_current(data):
                show(k.read_current() or data)
        elif args.step == "restore":
            log("  (A000 was just reselected; the values above are the stored version)")


if __name__ == "__main__":
    main()
