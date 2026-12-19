"""
Send test for the KORG TRITON Le (needs BOTH cables):
    Korg MIDI OUT -> QUAD-CAPTURE MIDI IN
    Korg MIDI IN  <- QUAD-CAPTURE MIDI OUT

Steps (each asks you a yes/no question, all output is also saved to send_test_log.txt):
  1. Play notes on the Korg from the PC         -> does PC -> Korg work, on which channel?
  2. Ask "who are you?" (SysEx Device Inquiry)   -> is SysEx enabled? what is the model ID?
  3. Ask "which mode are you in?" (Mode Request) -> lets us see the mode without the LCD
  4. Switch to Combination mode (optional)
  5. Bank Select + Program Change                -> do bank/combi changes work?
  6. Request the current combination's data      -> can we read combination names?

Usage:
  .venv\\Scripts\\python tests\\hardware\\midi_send_test.py                  # defaults: channel 4, QUAD-CAPTURE ports
  .venv\\Scripts\\python tests\\hardware\\midi_send_test.py --channel 1
  .venv\\Scripts\\python tests\\hardware\\midi_send_test.py --list           # list MIDI ports
"""

import argparse
import sys
import time
from pathlib import Path

import mido

mido.set_backend("mido.backends.rtmidi")

LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_FILE = LOG_DIR / "send_test_log.txt"
KORG = 0x42
# Model IDs to try if Device Inquiry gives no answer: TRITON family = 0x50, 0x63 seen in Korg tables.
CANDIDATE_MODEL_IDS = [0x50, 0x63]
# TRITON-family function codes (from the TRITON MIDI implementation; to be confirmed for the Le).
FUNC_MODE_REQUEST = 0x12
FUNC_MODE_DATA = 0x42
FUNC_MODE_CHANGE = 0x4E
FUNC_CUR_COMBI_DUMP_REQ = 0x19
FUNC_CUR_COMBI_DUMP = 0x49
FUNC_CUR_PROG_DUMP_REQ = 0x10
FUNC_CUR_PROG_DUMP = 0x40
MODE_NAMES = {0x00: "Combination", 0x02: "Program", 0x04: "Sequencer",
              0x06: "Global (confirmed on Le 2026-12-19)"}  # other codes unconfirmed on the Le
MODE_COMBI = 0x00


# ----------------------------------------------------------------------------- helpers
_log = None


def log(text: str = "") -> None:
    print(text)
    _log.write(text + "\n")
    _log.flush()


def ask(question: str) -> bool:
    while True:
        try:
            ans = input(f"{question} [y/n]: ").strip().lower()
        except EOFError:
            ans = "n"
        if ans in ("y", "yes", "n", "no"):
            _log.write(f"{question} -> {ans}\n")
            return ans.startswith("y")


def hexs(data, limit: int = 24) -> str:
    data = list(data)
    s = " ".join(f"{b:02X}" for b in data[:limit])
    return s + (f" ... ({len(data)} bytes)" if len(data) > limit else "")


def korg_7bit_decode(data) -> bytes:
    """Korg packs 7 data bytes behind 1 byte holding their top bits (bit0 -> 1st byte)."""
    out = bytearray()
    data = list(data)
    for i in range(0, len(data), 8):
        group = data[i:i + 8]
        msbs, rest = group[0], group[1:]
        for j, b in enumerate(rest):
            out.append(b | (0x80 if msbs & (1 << j) else 0))
    return bytes(out)


def drain(inp) -> None:
    for _ in inp.iter_pending():
        pass


def wait_sysex(inp, timeout: float, match=None):
    """Return the first SysEx (data without F0/F7) that satisfies match(), or None."""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        for msg in inp.iter_pending():
            if msg.type == "sysex":
                log(f"    <- received SysEx: F0 {hexs(msg.data)} F7")
                if match is None or match(list(msg.data)):
                    return list(msg.data)
        time.sleep(0.005)
    return None


def play_test_notes(out, channel: int) -> None:
    """Short C-major arpeggio on the given channel (1-16)."""
    ch = channel - 1
    for note in (60, 64, 67, 72):
        out.send(mido.Message("note_on", channel=ch, note=note, velocity=90))
        time.sleep(0.18)
        out.send(mido.Message("note_off", channel=ch, note=note, velocity=0))
    time.sleep(0.3)


def all_notes_off(out) -> None:
    for ch in range(16):
        out.send(mido.Message("control_change", channel=ch, control=123, value=0))


def send_bank_program(out, channel: int, msb: int, lsb: int, program: int) -> None:
    ch = channel - 1
    out.send(mido.Message("control_change", channel=ch, control=0, value=msb))
    out.send(mido.Message("control_change", channel=ch, control=32, value=lsb))
    out.send(mido.Message("program_change", channel=ch, program=program))
    time.sleep(0.3)


def korg_sysex(channel: int, model: int, func: int, *payload) -> mido.Message:
    return mido.Message("sysex", data=[KORG, 0x30 | (channel - 1), model, func, *payload])


def find_port(names, requested, keyword, kind):
    if requested:
        if requested not in names:
            sys.exit(f"{kind} port '{requested}' not found. Available: {names}")
        return requested
    for n in names:
        if keyword in n.upper():
            return n
    sys.exit(f"No {kind} port containing '{keyword}'. Available: {names}")


# ----------------------------------------------------------------------------- steps
def step_notes(out, channel: int) -> int | None:
    log("\n=== Step 1: play notes on the Korg from the PC ===")
    log(f"Playing 4 notes on channel {channel} ...")
    play_test_notes(out, channel)
    if ask("Did the Korg play 4 notes?"):
        log(f"OK: PC -> Korg works on channel {channel}.")
        return channel
    log("No sound. Scanning all 16 channels; answer 'y' as soon as you hear notes.")
    for ch in range(1, 17):
        if ch == channel:
            continue
        log(f"  channel {ch} ...")
        play_test_notes(out, ch)
        if ask(f"  Heard notes on channel {ch}?"):
            log(f"OK: Korg receives on channel {ch}.")
            return ch
    log("FAIL: no sound on any channel. Check the cable QUAD-CAPTURE MIDI OUT -> Korg MIDI IN,\n"
        "      the Korg volume/audio output, and that the Korg is not in Global/Media mode.")
    return None


def step_device_inquiry(out, inp) -> int | None:
    log("\n=== Step 2: SysEx Device Inquiry (\"who are you?\") ===")
    drain(inp)
    out.send(mido.Message("sysex", data=[0x7E, 0x7F, 0x06, 0x01]))
    log("    -> sent: F0 7E 7F 06 01 F7")
    reply = wait_sysex(inp, 2.0, lambda d: d[:1] == [0x7E] and d[2:4] == [0x06, 0x02])
    if not reply:
        log("No reply. Either SysEx ('Enable Exclusive') is off, or the Le doesn't answer Device Inquiry.")
        return None
    # F0 7E 0g 06 02 42 [family lo] [family hi] [member lo] [member hi] [version x4] F7
    global_ch = (reply[1] & 0x0F) + 1
    manufacturer = reply[4]
    family = reply[5] if len(reply) > 5 else None
    log(f"OK: reply from manufacturer 0x{manufacturer:02X} ({'KORG' if manufacturer == KORG else '?'}), "
        f"global channel {global_ch}, family/model ID 0x{family:02X}")
    log(f"    full reply: {hexs(reply, 64)}")
    return family


def step_mode_request(out, inp, channel: int, models) -> tuple[int | None, int | None]:
    log("\n=== Step 3: ask which mode the Korg is in ===")
    for model in models:
        drain(inp)
        msg = korg_sysex(channel, model, FUNC_MODE_REQUEST)
        out.send(msg)
        log(f"    -> sent (model 0x{model:02X}): F0 {hexs(msg.data)} F7")
        reply = wait_sysex(inp, 1.5, lambda d: d[:1] == [KORG] and len(d) >= 5 and d[3] == FUNC_MODE_DATA)
        if reply:
            mode = reply[4]
            log(f"OK: model ID 0x{model:02X} works. Current mode byte = 0x{mode:02X} "
                f"(probably {MODE_NAMES.get(mode, 'unknown')})")
            return model, mode
    log("No Mode Data reply for any model ID tried. SysEx is probably disabled on the Korg,\n"
        "or the Le uses a different model ID / function code than the TRITON.")
    return None, None


def step_mode_change(out, inp, channel: int, model: int, mode: int | None) -> int | None:
    log("\n=== Step 4: switch to Combination mode ===")
    if not ask("Send 'switch to Combination mode' now?"):
        log("Skipped.")
        return mode
    drain(inp)
    msg = korg_sysex(channel, model, FUNC_MODE_CHANGE, MODE_COMBI)
    out.send(msg)
    log(f"    -> sent: F0 {hexs(msg.data)} F7")
    wait_sysex(inp, 1.0)  # log any acknowledgement
    time.sleep(0.5)
    # confirm
    drain(inp)
    out.send(korg_sysex(channel, model, FUNC_MODE_REQUEST))
    reply = wait_sysex(inp, 1.5, lambda d: d[:1] == [KORG] and len(d) >= 5 and d[3] == FUNC_MODE_DATA)
    if reply:
        mode = reply[4]
        log(f"Mode is now 0x{mode:02X} ({MODE_NAMES.get(mode, 'unknown')})")
    play_test_notes(out, channel)
    ask("Did the sound change (Combination sounds are usually layered/richer)?")
    return mode


def step_bank_program(out, channel: int) -> None:
    log("\n=== Step 5: Bank Select + Program Change ===")
    log("Korg bank map: bank A = MSB 0 / LSB 0, B = 0/1, C = 0/2, D = 0/3.")
    tests = [("A", 0, 0, 0), ("A", 0, 0, 1), ("A", 0, 0, 2), ("B", 0, 1, 0), ("C", 0, 2, 0)]
    results = []
    for bank, msb, lsb, prog in tests:
        log(f"  -> bank {bank} (MSB {msb}, LSB {lsb}), number {prog:03d}, then notes ...")
        send_bank_program(out, channel, msb, lsb, prog)
        play_test_notes(out, channel)
        changed = ask(f"  Did the sound change for bank {bank} {prog:03d}?")
        results.append((bank, prog, changed))
    log("  Results: " + ", ".join(f"{b}{p:03d}={'changed' if c else 'same'}" for b, p, c in results))
    if not any(c for *_, c in results[1:3]):
        log("  Program Change seems ignored -> 'Program Change'/'Combi Change' filter may be off on the Korg.")
    elif not any(c for *_, c in results[3:]):
        log("  Program Change works but banks don't -> 'Bank Change' filter may be off on the Korg.")
    else:
        log("  Bank + program changes work.")


def step_dump_current(out, inp, channel: int, model: int, mode: int | None) -> None:
    log("\n=== Step 6: request the current sound's data (to read its name) ===")
    is_combi = mode in (None, MODE_COMBI)
    req, resp, what = ((FUNC_CUR_COMBI_DUMP_REQ, FUNC_CUR_COMBI_DUMP, "Combination") if is_combi
                       else (FUNC_CUR_PROG_DUMP_REQ, FUNC_CUR_PROG_DUMP, "Program"))
    drain(inp)
    msg = korg_sysex(channel, model, req)
    out.send(msg)
    log(f"    -> sent current {what} dump request: F0 {hexs(msg.data)} F7")
    reply = wait_sysex(inp, 3.0, lambda d: d[:1] == [KORG] and len(d) > 5 and d[3] == resp)
    if not reply:
        log("No dump received. (Needs SysEx enabled; function code may differ on the Le.)")
        return
    payload = reply[4:]
    # Some Korg dumps start with extra header bytes before the packed data; try a few offsets.
    for skip in range(0, 3):
        decoded = korg_7bit_decode(payload[skip:])
        name = decoded[:16].decode("ascii", errors="replace")
        log(f"    name guess (skip {skip} header bytes): '{name}'")
    log(f"    dump size: {len(reply) + 2} bytes. Saved raw dump to current_dump.syx")
    with open(LOG_DIR / "current_dump.syx", "wb") as f:
        f.write(bytes([0xF0, *reply, 0xF7]))
    ask(f"Does one of those name guesses match a real {what} name?")


# ----------------------------------------------------------------------------- main
def main() -> None:
    global _log
    ap = argparse.ArgumentParser(description="KORG TRITON Le MIDI send test")
    ap.add_argument("--channel", type=int, default=4, help="Korg Global MIDI channel (default 4)")
    ap.add_argument("--out", help="exact MIDI output port name")
    ap.add_argument("--in", dest="inp", help="exact MIDI input port name")
    ap.add_argument("--list", action="store_true", help="list MIDI ports and exit")
    args = ap.parse_args()

    if args.list:
        print("Inputs: ", mido.get_input_names())
        print("Outputs:", mido.get_output_names())
        return

    out_name = find_port(mido.get_output_names(), args.out, "QUAD-CAPTURE", "output")
    in_name = find_port(mido.get_input_names(), args.inp, "QUAD-CAPTURE", "input")

    _log = open(LOG_FILE, "w", encoding="utf-8")
    log(f"KORG TRITON Le send test - {time.strftime('%Y-%m-%d %H:%M:%S')}")
    log(f"Output: {out_name}   Input: {in_name}   Channel: {args.channel}")
    log("Turn the Korg's volume up to a comfortable level.")

    with mido.open_output(out_name) as out, mido.open_input(in_name) as inp:
        try:
            inp._rt.ignore_types(sysex=False, timing=True, active_sense=True)
        except Exception:
            pass
        try:
            channel = step_notes(out, args.channel)
            if channel is None:
                return
            family = step_device_inquiry(out, inp)
            models = ([family] if family is not None else []) + \
                     [m for m in CANDIDATE_MODEL_IDS if m != family]
            model, mode = step_mode_request(out, inp, channel, models)
            if model is not None and mode != MODE_COMBI:
                mode = step_mode_change(out, inp, channel, model, mode)
            step_bank_program(out, channel)
            if model is not None:
                step_dump_current(out, inp, channel, model, mode)
        except KeyboardInterrupt:
            log("\nStopped by user.")
        finally:
            all_notes_off(out)
            log(f"\nDone. Please send me the file {LOG_FILE} (and current_dump.syx if it was created).")
            _log.close()


if __name__ == "__main__":
    main()
