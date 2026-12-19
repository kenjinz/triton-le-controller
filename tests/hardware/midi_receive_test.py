"""
Receive test for the KORG TRITON Le over MIDI (Korg MIDI OUT -> interface MIDI IN).

What it shows:
  * every MIDI message coming from the Korg, decoded in plain words
  * whether "Active Sensing" heartbeats arrive (proves the cable/driver link works
    even if you touch nothing on the keyboard)
  * which MIDI channel(s) the Korg transmits on -> that is its Global MIDI channel
  * Korg SysEx messages (mode changes, data dumps), decoded where possible

Usage:
  .venv\\Scripts\\python tests\\hardware\\midi_receive_test.py            # auto-picks the QUAD-CAPTURE input
  .venv\\Scripts\\python tests\\hardware\\midi_receive_test.py --list     # list MIDI inputs and exit
  .venv\\Scripts\\python tests\\hardware\\midi_receive_test.py --port "QUAD-CAPTURE 0"
Press Ctrl+C to stop and see a summary.
"""

import argparse
import sys
import time
from collections import Counter

import mido

mido.set_backend("mido.backends.rtmidi")

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
CC_NAMES = {
    0: "Bank Select MSB", 1: "Modulation", 7: "Volume", 10: "Pan", 11: "Expression",
    32: "Bank Select LSB", 64: "Damper/Sustain", 121: "Reset All Controllers",
    123: "All Notes Off",
}
# Korg SysEx function IDs commonly used by the TRITON family (to be confirmed for the Le).
KORG_FUNCTIONS = {
    0x4E: "Mode Change",
    0x42: "Mode Data (reply)",
    0x40: "Current Program Parameter Dump",
    0x4C: "Program Parameter Dump",
    0x49: "Current Combination Parameter Dump",
    0x4D: "Combination Parameter Dump",
    0x23: "Data Load Completed",
    0x24: "Data Load Error",
    0x21: "Write Completed",
    0x22: "Write Error",
}


def note_name(n: int) -> str:
    return f"{NOTE_NAMES[n % 12]}{n // 12 - 1}"


def describe_sysex(data) -> str:
    data = list(data)  # mido strips the F0/F7 framing
    hex_preview = " ".join(f"{b:02X}" for b in data[:16]) + (" ..." if len(data) > 16 else "")
    text = f"SysEx {len(data) + 2} bytes: F0 {hex_preview} F7"
    if data[:1] == [0x42] and len(data) >= 4:
        channel = (data[1] & 0x0F) + 1
        model, func = data[2], data[3]
        func_name = KORG_FUNCTIONS.get(func, "unknown function")
        text += f"\n      -> KORG, global ch {channel}, model ID 0x{model:02X}, function 0x{func:02X} ({func_name})"
    elif data[:1] == [0x7E] and len(data) >= 4 and data[2:4] == [0x06, 0x02]:
        text += "\n      -> Universal Device Inquiry reply (identity)"
    return text


def describe(msg) -> str:
    t = msg.type
    ch = f"ch {msg.channel + 1:>2}" if hasattr(msg, "channel") else "     "
    if t == "note_on" and msg.velocity > 0:
        return f"{ch}  Note ON   {note_name(msg.note):<4} (#{msg.note}) vel {msg.velocity}"
    if t in ("note_off", "note_on"):
        return f"{ch}  Note OFF  {note_name(msg.note):<4} (#{msg.note})"
    if t == "control_change":
        name = CC_NAMES.get(msg.control, f"CC#{msg.control}")
        return f"{ch}  Control   {name} = {msg.value}"
    if t == "program_change":
        return f"{ch}  Program Change -> {msg.program} (shown on Korg as {msg.program:03d})"
    if t == "pitchwheel":
        return f"{ch}  Pitch Bend {msg.pitch}"
    if t == "aftertouch":
        return f"{ch}  Aftertouch {msg.value}"
    if t == "polytouch":
        return f"{ch}  Poly Aftertouch {note_name(msg.note)} = {msg.value}"
    if t == "sysex":
        return f"       {describe_sysex(msg.data)}"
    return f"{ch}  {msg}"


def pick_port(requested: str | None) -> str:
    names = mido.get_input_names()
    if not names:
        sys.exit("No MIDI input ports found. Is the QUAD-CAPTURE connected and its driver installed?")
    if requested:
        if requested not in names:
            sys.exit(f"Port '{requested}' not found. Available: {names}")
        return requested
    for n in names:
        if "QUAD-CAPTURE" in n.upper():
            return n
    print(f"No QUAD-CAPTURE input found; using first port. Available: {names}")
    return names[0]


def main() -> None:
    ap = argparse.ArgumentParser(description="KORG TRITON Le MIDI receive test")
    ap.add_argument("--port", help="exact MIDI input port name")
    ap.add_argument("--list", action="store_true", help="list MIDI input ports and exit")
    ap.add_argument("--show-sensing", action="store_true",
                    help="print every Active Sensing message (normally only summarised)")
    args = ap.parse_args()

    if args.list:
        for n in mido.get_input_names():
            print(n)
        return

    port_name = pick_port(args.port)
    counts: Counter = Counter()
    channels: Counter = Counter()
    sensing_count = 0
    first_sensing_at = None
    last_status = 0.0
    start = time.monotonic()

    with mido.open_input(port_name) as port:
        # mido's rtmidi backend ignores Active Sensing by default; we want to see it,
        # because the Korg sends it continuously -> proof the link works.
        try:
            port._rt.ignore_types(sysex=False, timing=True, active_sense=False)
        except Exception:
            pass

        print(f"Listening on '{port_name}'. Play keys, move the wheels or pedals on the Korg.")
        print("Press Ctrl+C to stop.\n")
        try:
            while True:
                for msg in port.iter_pending():
                    elapsed = time.monotonic() - start
                    if msg.type == "active_sensing":
                        sensing_count += 1
                        if first_sensing_at is None:
                            first_sensing_at = elapsed
                            print(f"[{elapsed:7.2f}s] Active Sensing heartbeat received -> link Korg -> PC is OK")
                        elif args.show_sensing:
                            print(f"[{elapsed:7.2f}s] Active Sensing")
                        continue
                    counts[msg.type] += 1
                    if hasattr(msg, "channel"):
                        channels[msg.channel + 1] += 1
                    print(f"[{elapsed:7.2f}s] {describe(msg)}")

                now = time.monotonic()
                if now - last_status > 10:
                    last_status = now
                    if sensing_count == 0 and not counts and now - start > 5:
                        print("... nothing received yet. Check: Korg powered on? Cable from Korg MIDI OUT "
                              "to QUAD-CAPTURE MIDI IN? Try playing a few keys.")
                time.sleep(0.001)
        except KeyboardInterrupt:
            pass

    print("\n===== Summary =====")
    print(f"Active Sensing heartbeats: {sensing_count}")
    if counts:
        for t, c in counts.most_common():
            print(f"  {t:<16} {c}")
    else:
        print("  No musical messages received.")
    if channels:
        main_ch = channels.most_common(1)[0][0]
        print(f"Channels seen: {dict(sorted(channels.items()))}")
        print(f"-> The Korg most likely uses MIDI channel {main_ch} as its Global MIDI channel.")
    if sensing_count == 0 and not counts:
        print("Nothing arrived: check power, cable direction (Korg OUT -> interface IN) and the driver.")


if __name__ == "__main__":
    main()
