"""
Is "Enable Exclusive" (GLOBAL 2.1-1b) ON on the KORG TRITON Le?

Sends the Korg Mode Request SysEx (F0 42 3g 63 12 F7) and waits for a Mode Data reply. The Korg only answers when
Exclusive is checked, so a reply = ON, silence = OFF (or wrong channel). Read-only: nothing on the Korg is changed.

  .venv\\Scripts\\python tests\\hardware\\midi_exclusive_check.py            one check (global channel 4, then all 16)
  .venv\\Scripts\\python tests\\hardware\\midi_exclusive_check.py --watch    ask every second until it answers
                                                                          (use while setting it on the panel blind)
Results are appended to logs/exclusive_check_log.txt.
"""

import argparse
import time
from pathlib import Path

import mido

import midi_send_test as t
from midi_send_test import KORG, FUNC_MODE_DATA, FUNC_MODE_REQUEST, MODE_NAMES, find_port, korg_sysex

LOG_FILE = Path(__file__).resolve().parent / "logs" / "exclusive_check_log.txt"
MODEL_LE = 0x63


def ask_mode(out, inp, channel: int, timeout: float):
    t.drain(inp)
    out.send(korg_sysex(channel, MODEL_LE, FUNC_MODE_REQUEST))
    return t.wait_sysex(inp, timeout, lambda d: d[:1] == [KORG] and len(d) >= 5 and d[3] == FUNC_MODE_DATA)


def report_on(reply, channel: int) -> None:
    mode = reply[4]
    t.log(f"RESULT: Exclusive is ON. The Korg answered on channel {channel}; "
          f"mode byte 0x{mode:02X} ({MODE_NAMES.get(mode, 'unknown')}).")


def main() -> None:
    ap = argparse.ArgumentParser(description="Check whether Enable Exclusive is on (read-only)")
    ap.add_argument("--channel", type=int, default=4)
    ap.add_argument("--watch", action="store_true", help="repeat every second until the Korg answers")
    ap.add_argument("--minutes", type=float, default=10, help="give up watching after this long")
    ap.add_argument("--out")
    ap.add_argument("--inp")
    args = ap.parse_args()

    out_name = find_port(mido.get_output_names(), args.out, "QUAD-CAPTURE", "output")
    in_name = find_port(mido.get_input_names(), args.inp, "QUAD-CAPTURE", "input")
    t._log = open(LOG_FILE, "a", encoding="utf-8")
    t.log(f"\n----- exclusive check {time.strftime('%Y-%m-%d %H:%M:%S')}  out={out_name}  in={in_name}")
    try:
        with mido.open_output(out_name) as out, mido.open_input(in_name) as inp:
            if args.watch:
                t.log(f"Watching on channel {args.channel} (Ctrl+C to stop) ...")
                deadline = time.time() + args.minutes * 60
                while time.time() < deadline:
                    reply = ask_mode(out, inp, args.channel, 1.0)
                    if reply:
                        report_on(reply, args.channel)
                        print("\a", end="")
                        return
                t.log("RESULT: no answer while watching. Exclusive is still OFF.")
                return
            for ch in [args.channel] + [c for c in range(1, 17) if c != args.channel]:
                reply = ask_mode(out, inp, ch, 1.0)
                if reply:
                    report_on(reply, ch)
                    return
            t.log("RESULT: no answer on any channel. Exclusive is OFF.")
    except KeyboardInterrupt:
        t.log("Stopped by user.")
    finally:
        t._log.close()


if __name__ == "__main__":
    main()
