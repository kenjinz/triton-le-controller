"""
Split/layer probe: can the app build its own splits on the KORG TRITON Le without Korg SysEx?

Two questions, each answered by ear (the Korg can't report anything back while Enable Exclusive is off):

  channels  Does the current Combination answer on MIDI channels other than the Global channel (4)?
            Factory combis can have timbres set to fixed channels. If any answer, the app can send a key range to
            that channel (and Program Change it) = a limited PC-side split.
  local     Does the Korg obey Local Control Off (CC#122 = 0)? If yes, its keys go silent while still sending MIDI,
            so the app can decide what each key plays. Local is switched back On at the end (and a power cycle
            restores it anyway, because nothing is written to Global memory).

Runs one step per call and never waits for keyboard input, so it can be driven step by step:

  .venv\\Scripts\\python tests\\hardware\\midi_split_probe.py --step baseline --combi A003
  .venv\\Scripts\\python tests\\hardware\\midi_split_probe.py --step channels --combi A003 [--channels 1,2,3]
  .venv\\Scripts\\python tests\\hardware\\midi_split_probe.py --step local --seconds 15

Results are appended to logs/split_probe_log.txt.
"""

import argparse
import time
from pathlib import Path

import mido

import midi_send_test as t
from midi_send_test import find_port

LOG_FILE = Path(__file__).resolve().parent / "logs" / "split_probe_log.txt"
BANK_LSB = {"A": 0, "B": 1, "C": 2}
# Low, middle and high notes so a timbre is heard whatever its key zone (Le 61 default range C2..C7 = 36..96).
PROBE_NOTES = (36, 60, 84)


def parse_combi(text: str) -> tuple[str, int]:
    bank, num = text[0].upper(), int(text[1:])
    if bank not in BANK_LSB or not 0 <= num <= 127:
        raise argparse.ArgumentTypeError(f"bad combination '{text}' (use A000..C127)")
    return bank, num


def parse_channels(text: str) -> list[int]:
    chans = [int(c) for c in text.split(",") if c.strip()]
    if any(not 1 <= c <= 16 for c in chans):
        raise argparse.ArgumentTypeError("channels must be 1..16")
    return chans


def countdown(seconds: int, what: str) -> None:
    t.log(f"  {what} in {seconds} s ...")
    time.sleep(seconds)


def play_notes(out, channel: int, notes=PROBE_NOTES, length: float = 0.6, gap: float = 0.15) -> None:
    ch = channel - 1
    for n in notes:
        out.send(mido.Message("note_on", channel=ch, note=n, velocity=100))
        time.sleep(length)
        out.send(mido.Message("note_off", channel=ch, note=n, velocity=0))
        time.sleep(gap)


def select_combi(out, channel: int, combi: tuple[str, int]) -> None:
    bank, num = combi
    t.log(f"  Selecting combination {bank}{num:03d} on channel {channel}")
    t.send_bank_program(out, channel, 0, BANK_LSB[bank], num)
    time.sleep(0.5)


def step_baseline(out, args) -> None:
    t.log("\n=== BASELINE: low, middle, high note on the Global channel ===")
    select_combi(out, args.channel, args.combi)
    countdown(args.lead, "Playing")
    play_notes(out, args.channel)
    t.log("  Done. Expect to hear 3 notes (this is the reference).")


def step_channels(out, args) -> None:
    chans = args.channels or [c for c in range(1, 17) if c != args.channel]
    t.log(f"\n=== CHANNELS: low/mid/high notes on channels {chans} ===")
    select_combi(out, args.channel, args.combi)
    countdown(args.lead, "Scan starts")
    start = time.time()
    for c in chans:
        play_notes(out, c, length=0.35, gap=0.05)
        time.sleep(0.25)
    t.log(f"  Done ({time.time() - start:.0f} s). Any sound at all = some channel in {chans} answers.")


def step_local(out, inp, args) -> None:
    ch = args.channel - 1
    t.log("\n=== LOCAL: Local Control Off (CC#122 = 0) ===")
    countdown(args.lead, "Local Off is sent")
    t.drain(inp)
    out.send(mido.Message("control_change", channel=ch, control=122, value=0))
    t.log(f"  Local Off sent. PLAY THE KORG'S KEYS NOW for {args.seconds} s.")
    received, deadline = 0, time.time() + args.seconds
    try:
        while time.time() < deadline:
            for msg in inp.iter_pending():
                if msg.type == "note_on" and msg.velocity > 0:
                    received += 1
            time.sleep(0.01)
    finally:
        out.send(mido.Message("control_change", channel=ch, control=122, value=127))
        t.log("  Local On sent again (keys should sound normally now).")
    t.log(f"  Notes received from the Korg during the window: {received}")
    if received == 0:
        t.log("  WARNING: no keys arrived, so this run proves nothing. Re-run and play during the window.")


def main() -> None:
    ap = argparse.ArgumentParser(description="TRITON Le split/layer probe (no SysEx)")
    ap.add_argument("--step", choices=["baseline", "channels", "local"], required=True)
    ap.add_argument("--combi", type=parse_combi, default=parse_combi("A003"))
    ap.add_argument("--channels", type=parse_channels)
    ap.add_argument("--channel", type=int, default=4, help="Global MIDI channel (default 4)")
    ap.add_argument("--seconds", type=int, default=15, help="playing window for --step local")
    ap.add_argument("--lead", type=int, default=5, help="seconds of warning before sound starts")
    ap.add_argument("--out")
    ap.add_argument("--inp")
    args = ap.parse_args()

    out_name = find_port(mido.get_output_names(), args.out, "QUAD-CAPTURE", "output")
    t._log = open(LOG_FILE, "a", encoding="utf-8")
    t.log(f"\n----- split probe {time.strftime('%Y-%m-%d %H:%M:%S')}  step={args.step}  out={out_name}")
    try:
        with mido.open_output(out_name) as out:
            try:
                if args.step == "local":
                    in_name = find_port(mido.get_input_names(), args.inp, "QUAD-CAPTURE", "input")
                    with mido.open_input(in_name) as inp:
                        step_local(out, inp, args)
                elif args.step == "channels":
                    step_channels(out, args)
                else:
                    step_baseline(out, args)
            finally:
                t.all_notes_off(out)
    finally:
        t._log.close()


if __name__ == "__main__":
    main()
