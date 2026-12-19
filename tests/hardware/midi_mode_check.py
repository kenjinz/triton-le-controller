"""
Listening check: is the KORG TRITON Le in Combination mode or Program mode?

The Korg can't tell us its mode (Enable Exclusive is off), but the same bank/number sounds very different in the two
modes. This plays three slots and asks you which description it matches. Nothing is written to the Korg.

Usage:  .venv\\Scripts\\python tests\\hardware\\midi_mode_check.py [--channel 4] [--out "QUAD-CAPTURE 1"]
Result: mode_check_log.txt (last line: VERDICT: Combination / Program / Unclear)
"""

import argparse
import time
from pathlib import Path

import mido

import midi_send_test as t
from midi_send_test import find_port

LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_FILE = LOG_DIR / "mode_check_log.txt"

# (slot, program number in bank A, combination description, program description, play low/high split test)
SLOTS = [
    ("A001", 1, "Dynamic Strings (a string ensemble)", "Acoustic Piano", False),
    ("A003", 3, "Bass&WhirlySplit (bass on low notes, electric piano/keys on high notes)", "Legato Strings", True),
    ("A015", 15, "Heavy Organ (a rock organ)", "Xpanded Voice (a voice/choir-like sound)", False),
]


def play_low_high(out, channel: int) -> None:
    ch = channel - 1
    for note in (36, 84):
        out.send(mido.Message("note_on", channel=ch, note=note, velocity=95))
        time.sleep(0.9)
        out.send(mido.Message("note_off", channel=ch, note=note, velocity=0))
        time.sleep(0.3)


def verdict(answers) -> str:
    """answers: list of 'combi' / 'program' / 'neither'."""
    if answers.count("combi") >= 2:
        return "Combination"
    if answers.count("program") >= 2:
        return "Program"
    return "Unclear"


def main() -> None:
    ap = argparse.ArgumentParser(description="TRITON Le Combination-mode listening check")
    ap.add_argument("--channel", type=int, default=4)
    ap.add_argument("--out")
    args = ap.parse_args()

    out_name = find_port(mido.get_output_names(), args.out, "QUAD-CAPTURE", "output")
    t._log = open(LOG_FILE, "w", encoding="utf-8")
    t.log(f"KORG TRITON Le mode check - {time.strftime('%Y-%m-%d %H:%M:%S')}")
    t.log(f"Output: {out_name}   Channel: {args.channel}")

    answers = []
    with mido.open_output(out_name) as out:
        try:
            for slot, program, combi_desc, prog_desc, split in SLOTS:
                t.log(f"\n=== {slot} ===")
                t.log(f"  Combination mode would sound like: {combi_desc}")
                t.log(f"  Program mode would sound like:     {prog_desc}")
                t.send_bank_program(out, args.channel, 0, 0, program)
                t.play_test_notes(out, args.channel)
                if split:
                    t.log("  Now a low note, then a high note ...")
                    play_low_high(out, args.channel)
                if t.ask("Did it sound like the COMBINATION description?"):
                    answers.append("combi")
                elif t.ask("Did it sound like the PROGRAM description?"):
                    answers.append("program")
                else:
                    answers.append("neither")
            t.log(f"\nAnswers: {dict(zip([s[0] for s in SLOTS], answers))}")
            t.log(f"VERDICT: {verdict(answers)}")
        except KeyboardInterrupt:
            t.log("\nStopped by user.")
        finally:
            t.all_notes_off(out)
            t._log.close()


if __name__ == "__main__":
    main()
