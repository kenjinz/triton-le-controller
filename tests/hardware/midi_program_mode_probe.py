"""
Can the app switch the TRITON Le to Program mode, play single Programs, and switch back to Combination mode?

Only "current state" messages are sent: Mode Change (4E), Bank Select + Program Change, notes, and read requests
(Mode Request 12, current Program 10 / Combination 19). Nothing is written to the Korg's memory.

  .venv\\Scripts\\python tests\\hardware\\midi_program_mode_probe.py              both steps
  .venv\\Scripts\\python tests\\hardware\\midi_program_mode_probe.py --step program   Program mode, play 4 Programs
  .venv\\Scripts\\python tests\\hardware\\midi_program_mode_probe.py --step back      back to Combination mode, A000

Each Program's name is read back from the Korg, so the log proves which sound was selected. Listen while it plays.
Close the browser app first: Windows lets only one program open the MIDI input.
Results are appended to logs/program_mode_probe_log.txt.
"""

import argparse
import sys
import time
from pathlib import Path

import mido

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from winmm_sysex_in import SysexIn  # noqa: E402

LOG_FILE = Path(__file__).resolve().parent / "logs" / "program_mode_probe_log.txt"
MODES = {0x00: "Combination", 0x02: "Program", 0x04: "Sequencer", 0x06: "Global"}
# (bank letter, LSB, number, name in the 2026-12-19 backup)
PROGRAMS = [("A", 0, 0, "Big Sweep Stab"), ("B", 1, 36, "Slow Choir ST"),
            ("C", 2, 10, "Trancer Lead"), ("D", 3, 0, "Ana Brass/Lead")]
_log = None


def log(text=""):
    print(text, flush=True)
    _log.write(text + "\n")
    _log.flush()


def decode7(b):
    out = []
    for i in range(0, len(b), 8):
        hi = b[i]
        out += [x | (((hi >> j) & 1) << 7) for j, x in enumerate(b[i + 1:i + 8])]
    return out


def name_of(data):
    return bytes(data[:16]).decode("latin1").rstrip()


class Korg:
    def __init__(self, out, inp, channel):
        self.out, self.inp, self.ch = out, inp, channel - 1

    def sysex(self, *body):
        self.out.send(mido.Message("sysex", data=[0x42, 0x30 | self.ch, 0x63, *body]))

    def wait(self, funcs, timeout=2.0):
        end = time.time() + timeout
        while time.time() < end:
            for m in self.inp.poll():
                d = list(m)
                if d[:4] == [0xF0, 0x42, 0x30 | self.ch, 0x63] and d[4] in funcs:
                    return d
            time.sleep(0.01)
        return None

    def mode(self):
        self.inp.drain()
        self.sysex(0x12)
        d = self.wait({0x42})
        return None if d is None else d[5]

    def set_mode(self, mode):
        self.inp.drain()
        self.sysex(0x4E, mode)
        d = self.wait({0x23, 0x24, 0x26}, 1.5)
        reply = "none" if d is None else ("23 ok" if d[4] == 0x23 else f"{d[4]:02X} error {d[5]:02X}")
        time.sleep(0.3)
        now = self.mode()
        log(f"  Mode Change -> {MODES[mode]}: reply {reply}; Mode Request now says "
            f"{'no answer' if now is None else f'{now:02X} ({MODES.get(now, 'unknown')})'}")
        return now == mode

    def select(self, lsb, number):
        for msg in ([0xB0 | self.ch, 0x00, 0x00], [0xB0 | self.ch, 0x20, lsb], [0xC0 | self.ch, number]):
            self.out.send(mido.Message.from_bytes(msg))
        time.sleep(0.4)

    def read_name(self, req, resp):
        self.inp.drain()
        self.sysex(req, 0x00)
        d = self.wait({resp, 0x24}, 3.0)
        if not d or d[4] != resp:
            return None
        return name_of(decode7(d[6:-1]))

    def play(self, seconds=3.0):
        ch = self.ch
        on = lambda n, v=90: self.out.send(mido.Message("note_on", channel=ch, note=n, velocity=v))
        off = lambda n: self.out.send(mido.Message("note_off", channel=ch, note=n, velocity=0))
        chord = (48, 60, 64, 67, 72)          # C3 + C major around C4
        for n in chord:
            on(n)
        time.sleep(seconds * 0.6)
        for n in chord:
            off(n)
        for n in (72, 76, 79, 84):            # a short run up high
            on(n, 100)
            time.sleep(0.15)
            off(n)
        time.sleep(seconds * 0.25)


def step_program(k):
    log("\n=== Program mode ===")
    if not k.set_mode(0x02):
        log("RESULT: the Korg did not switch to Program mode.")
        return False
    ok = True
    for letter, lsb, number, expected in PROGRAMS:
        k.select(lsb, number)
        got = k.read_name(0x10, 0x40)
        match = "matches" if got == expected else f"expected '{expected}'"
        log(f"  {letter}{number:03d}: Korg says '{got}' ({match}) - playing ...")
        ok &= got == expected
        k.play()
        time.sleep(0.8)
    log(f"RESULT: Program mode {'works, all 4 Programs selected as expected' if ok else 'had mismatches (see above)'}.")
    return ok


def step_back(k):
    log("\n=== Back to Combination mode ===")
    if not k.set_mode(0x00):
        log("RESULT: the Korg did not switch back to Combination mode.")
        return False
    k.select(0, 0)
    got = k.read_name(0x19, 0x49)
    log(f"  Combination A000: Korg says '{got}' ({'matches' if got == '1 Bell Pad' else 'expected 1 Bell Pad'}) - playing ...")
    k.play()
    ok = got == "1 Bell Pad"
    log(f"RESULT: {'back in Combination mode, A000 selects as before' if ok else 'Combination A000 did not read back as expected'}.")
    return ok


def main():
    global _log
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", choices=["all", "program", "back"], default="all")
    ap.add_argument("--channel", type=int, default=4)
    args = ap.parse_args()
    out_name = next(n for n in mido.get_output_names() if "QUAD-CAPTURE" in n.upper())
    _log = open(LOG_FILE, "a", encoding="utf-8")
    log(f"\n----- program mode probe {time.strftime('%Y-%m-%d %H:%M:%S')}  step={args.step}")
    with mido.open_output(out_name) as out, SysexIn() as inp:
        k = Korg(out, inp, args.channel)
        start = k.mode()
        log(f"  mode at start: {'no answer' if start is None else f'{start:02X} ({MODES.get(start, 'unknown')})'}")
        if start is None:
            log("RESULT: the Korg did not answer a Mode Request. Is it on, and is the browser app closed?")
            return
        try:
            if args.step in ("all", "program"):
                step_program(k)
        finally:
            if args.step in ("all", "back"):
                step_back(k)
        for ch in range(16):
            out.send(mido.Message("control_change", channel=ch, control=123, value=0))


if __name__ == "__main__":
    main()
