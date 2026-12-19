"""
Follow-up probe for the KORG TRITON Le (both cables connected, Global channel 4, model ID 0x63).

Findings so far: Device Inquiry is answered, Bank Select + Program Change work,
but the Korg Mode Request (F0 42 33 63 12 F7) got no reply.

This probe:
  1. Sends several read-only Korg SysEx requests and logs ANY reply
     -> tells us if Korg SysEx ("Enable Exclusive") works at all.
  2. Blind mode-change A/B test: Program mode vs Combination mode, same number A000.
     If they sound different, mode switching works even without replies.
  3. Leaves the Korg in Combination mode and plays a low+high test so you can hear
     whether it's a layered/split Combination.

Only *request* messages and mode changes are sent. Nothing is written to the Korg's memory.
Output is saved to probe_log.txt (and probe_reply_*.syx for any SysEx reply).

Usage:  .venv\\Scripts\\python tests\\hardware\\midi_probe_test.py [--channel 4] [--model 0x63]
"""

import argparse
import time
from pathlib import Path

import mido

import midi_send_test as t  # shared helpers: log, ask, hexs, play_test_notes, ...
from midi_send_test import korg_sysex, find_port

LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_FILE = LOG_DIR / "probe_log.txt"
MODE_COMBI, MODE_PROGRAM = 0x00, 0x02

# Read-only Korg TRITON-family requests (no write requests!).
REQUESTS = [
    (0x12, [], "Mode Request"),
    (0x10, [], "Current Program Parameter Dump Request"),
    (0x19, [], "Current Combination Parameter Dump Request"),
    (0x0E, [0x00], "Global Data Dump Request"),
]


def collect_all_sysex(inp, seconds: float):
    """Collect every SysEx arriving within `seconds` (keeps waiting while data flows)."""
    got = []
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        for msg in inp.iter_pending():
            if msg.type == "sysex":
                got.append(list(msg.data))
                t.log(f"    <- received SysEx ({len(msg.data) + 2} bytes): F0 {t.hexs(msg.data)} F7")
                end = max(end, time.monotonic() + 1.0)  # big dumps take a while at MIDI speed
        time.sleep(0.005)
    return got


def save_syx(name: str, data) -> None:
    with open(name, "wb") as f:
        f.write(bytes([0xF0, *data, 0xF7]))
    t.log(f"    saved {name}")


def step_requests(out, inp, channel: int, model: int) -> bool:
    t.log("\n=== Part 1: read-only Korg SysEx requests ===")
    any_reply = False
    for func, payload, name in REQUESTS:
        t.drain(inp)
        msg = korg_sysex(channel, model, func, *payload)
        out.send(msg)
        t.log(f"  -> {name}: F0 {t.hexs(msg.data)} F7")
        replies = collect_all_sysex(inp, 2.0)
        if not replies:
            t.log("     (no reply)")
        for i, r in enumerate(replies):
            any_reply = True
            save_syx(LOG_DIR / f"probe_reply_{func:02X}_{i}.syx", r)
            if r[:1] == [0x42] and len(r) >= 4:
                t.log(f"     Korg reply: function 0x{r[3]:02X}")
                if r[3] == 0x42 and len(r) >= 5:
                    t.log(f"     Current mode byte = 0x{r[4]:02X} ({t.MODE_NAMES.get(r[4], 'unknown')})")
    # Same Mode Request on every channel nibble, in case the SysEx channel differs.
    if not any_reply:
        t.log("  No replies on channel 4; trying Mode Request with all 16 channel values ...")
        for ch in range(1, 17):
            t.drain(inp)
            out.send(korg_sysex(ch, model, 0x12))
            replies = collect_all_sysex(inp, 0.4)
            if replies:
                any_reply = True
                t.log(f"  Reply when using channel {ch}!")
                save_syx(LOG_DIR / f"probe_reply_mode_ch{ch}.syx", replies[0])
                break
    t.log("RESULT: Korg SysEx replies " + ("WORK." if any_reply else
          "do NOT arrive -> 'Enable Exclusive' is most likely off on the Korg."))
    return any_reply


def set_mode(out, inp, channel: int, model: int, mode: int) -> None:
    msg = korg_sysex(channel, model, t.FUNC_MODE_CHANGE, mode)
    out.send(msg)
    t.log(f"  -> Mode Change to {t.MODE_NAMES[mode]}: F0 {t.hexs(msg.data)} F7")
    collect_all_sysex(inp, 0.8)  # log any acknowledgement; also gives the Korg time to switch


def step_mode_ab(out, inp, channel: int, model: int) -> bool:
    t.log("\n=== Part 2: mode-change A/B test (Program A000 vs Combination A000) ===")
    t.log("Listen carefully: you will hear the same notes twice, once per mode.")
    for attempt in range(2):
        set_mode(out, inp, channel, model, MODE_PROGRAM)
        t.send_bank_program(out, channel, 0, 0, 0)
        t.log("  Sound 1 (Program mode, A000) ...")
        t.play_test_notes(out, channel)
        time.sleep(0.6)
        set_mode(out, inp, channel, model, MODE_COMBI)
        t.send_bank_program(out, channel, 0, 0, 0)
        t.log("  Sound 2 (Combination mode, A000) ...")
        t.play_test_notes(out, channel)
        if t.ask("Did Sound 1 and Sound 2 sound DIFFERENT?"):
            t.log("RESULT: mode change WORKS (Korg accepts mode-change SysEx).")
            return True
        if attempt == 0 and not t.ask("Play the comparison once more?"):
            break
    t.log("RESULT: no audible difference -> mode-change SysEx is probably ignored "
          "(Enable Exclusive off).")
    return False


def step_combi_check(out, channel: int) -> None:
    t.log("\n=== Part 3: what does the current sound look like? ===")
    t.log("Playing a low note, a high note, then both together ...")
    ch = channel - 1
    for notes in ([36], [84], [36, 84]):
        for n in notes:
            out.send(mido.Message("note_on", channel=ch, note=n, velocity=95))
        time.sleep(0.9)
        for n in notes:
            out.send(mido.Message("note_off", channel=ch, note=n, velocity=0))
        time.sleep(0.3)
    t.ask("Did the low and high notes sound like DIFFERENT instruments (a split/layered Combination)?")


def main() -> None:
    ap = argparse.ArgumentParser(description="KORG TRITON Le follow-up probe")
    ap.add_argument("--channel", type=int, default=4)
    ap.add_argument("--model", type=lambda s: int(s, 0), default=0x63)
    ap.add_argument("--out")
    ap.add_argument("--in", dest="inp")
    args = ap.parse_args()

    out_name = find_port(mido.get_output_names(), args.out, "QUAD-CAPTURE", "output")
    in_name = find_port(mido.get_input_names(), args.inp, "QUAD-CAPTURE", "input")

    t._log = open(LOG_FILE, "w", encoding="utf-8")
    t.log(f"KORG TRITON Le probe - {time.strftime('%Y-%m-%d %H:%M:%S')}")
    t.log(f"Output: {out_name}   Input: {in_name}   Channel: {args.channel}   Model: 0x{args.model:02X}")

    with mido.open_output(out_name) as out, mido.open_input(in_name) as inp:
        try:
            inp._rt.ignore_types(sysex=False, timing=True, active_sense=True)
        except Exception:
            pass
        try:
            sysex_ok = step_requests(out, inp, args.channel, args.model)
            mode_ok = step_mode_ab(out, inp, args.channel, args.model)
            step_combi_check(out, args.channel)
            t.log("\n===== Summary =====")
            t.log(f"SysEx replies (names readable): {'yes' if sysex_ok else 'no'}")
            t.log(f"Mode change accepted:           {'yes' if mode_ok else 'no'}")
        except KeyboardInterrupt:
            t.log("\nStopped by user.")
        finally:
            t.all_notes_off(out)
            t.log(f"\nDone. Tell Claude 'done' - it will read {LOG_FILE} and any probe_reply_*.syx files.")
            t._log.close()


if __name__ == "__main__":
    main()
