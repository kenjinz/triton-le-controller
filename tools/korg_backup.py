"""
Read-only backup of the KORG TRITON Le over MIDI SysEx (needs Global "Enable Exclusive" ON).

Sends Korg dump REQUESTS only (they read data; nothing on the Korg is written or changed) and saves every reply as a
raw .syx file, exactly as received, so it can be sent back later to restore. Also writes names.txt with every
combination and program name, decoded from the dumps.

  .venv\\Scripts\\python tools\\korg_backup.py                 everything (about 3-4 minutes)
  .venv\\Scripts\\python tools\\korg_backup.py --only combi    just the 3 combination banks

Output: backups/<date_time>/  (gitignored: it is your personal sound data)
Message formats: KORG "TRITON Le MIDI Implementation" (function codes 0E/0D/34/18/1C/1D, replies 51/52/69/48/4C/4D).
"""

import argparse
import sys
import time
from pathlib import Path

import mido

from winmm_sysex_in import SysexIn

mido.set_backend("mido.backends.rtmidi")

ROOT = Path(__file__).resolve().parent.parent
KORG, MODEL = 0x42, 0x63
COMBI_SIZE, PROGRAM_SIZE = 352, 444          # bytes per record after 7->8 bit decoding (TABLE 2 / TABLE 1)
ERRORS = {0x24: "DATA LOAD ERROR", 0x26: "MIDI IN DATA FORMAT ERROR"}
LOAD_ERRORS = {0: "can't receive now (Korg busy / wrong page)", 1: "data size mismatch", 2: "the mode is wrong",
               3: "memory overflow", 0x40: "other error"}


def decode(data) -> bytes:
    """Korg 7->8 bit unpacking: each group = 1 byte of top bits (bit0 -> 1st byte) + up to 7 data bytes."""
    out = bytearray()
    for i in range(0, len(data), 8):
        msbs, rest = data[i], data[i + 1:i + 8]
        out.extend(b | (0x80 if msbs & (1 << j) else 0) for j, b in enumerate(rest))
    return bytes(out)


def names(raw: bytes, size: int) -> list[str]:
    return [raw[i:i + 16].decode("ascii", "replace").rstrip() for i in range(0, len(raw) - size + 1, size)]


# (file name, request function, request payload, reply function, header bytes after function, expected decoded size)
def jobs(only: str | None):
    combi = [(f"combi_bank_{'ABC'[b]}", 0x1D, [0x10 | b, 0x00, 0x00], 0x4D, 3, 128 * COMBI_SIZE) for b in range(3)]
    prog = [(f"program_bank_{'ABCD'[b]}", 0x1C, [0x10 | b, 0x00, 0x00], 0x4C, 3, 128 * PROGRAM_SIZE) for b in range(4)]
    other = [("global", 0x0E, [0x00], 0x51, 1, None),
             ("drumkits_all", 0x0D, [0x00, 0x00, 0x00], 0x52, 3, None),
             ("arp_patterns_all", 0x34, [0x00, 0x00, 0x00], 0x69, 3, None),
             ("sequencer", 0x18, [0x00], 0x48, 1, None)]
    return {"combi": combi, "program": prog, "other": other}.get(only, combi + prog + other)


class Backup:
    def __init__(self, out, inp, channel: int, folder: Path):
        self.out, self.inp, self.g = out, inp, 0x30 | (channel - 1)
        self.folder, self.log_lines, self.decoded = folder, [], {}

    def log(self, text: str = "") -> None:
        print(text, flush=True)
        self.log_lines.append(text)

    def request(self, func: int, payload) -> None:
        self.inp.drain()
        self.out.send(mido.Message("sysex", data=[KORG, self.g, MODEL, func, *payload]))

    def wait(self, reply_func: int, timeout: float):
        """Return the SysEx data of the reply, or (error_func, code), or None on timeout."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            for msg in self.inp.poll():
                d = list(msg[1:-1])
                if d[:3] != [KORG, self.g, MODEL] or len(d) < 4:
                    continue
                if d[3] == reply_func:
                    return d
                if d[3] in ERRORS:
                    return (d[3], d[4] if len(d) > 4 else None)
            time.sleep(0.02)
        return None

    def check_exclusive(self) -> bool:
        self.request(0x12, [])
        reply = self.wait(0x42, 2.0)
        return isinstance(reply, list)

    def run_job(self, name, func, payload, reply_func, header, expected) -> bool:
        timeout = 15 + (expected or 120_000) * 8 / 7 / 3125 * 1.5     # MIDI = 3125 bytes/s, plus margin
        self.log(f"  {name:<18} requesting ... (up to {timeout:.0f} s)")
        t0 = time.monotonic()
        self.request(func, payload)
        reply = self.wait(reply_func, timeout)
        if reply is None:
            self.log(f"  {name:<18} FAILED: no reply")
            return False
        if isinstance(reply, tuple):
            self.log(f"  {name:<18} FAILED: {ERRORS[reply[0]]} code {reply[1]} "
                     f"({LOAD_ERRORS.get(reply[1], '?') if reply[0] == 0x24 else ''})")
            return False
        raw = decode(reply[4 + header:])
        (self.folder / f"{name}.syx").write_bytes(bytes([0xF0, *reply, 0xF7]))
        ok = expected is None or len(raw) >= expected
        status = "ok" if ok else f"INCOMPLETE (expected {expected} bytes)"
        self.log(f"  {name:<18} {status}: {len(reply) + 2} MIDI bytes -> {len(raw)} data bytes "
                 f"in {time.monotonic() - t0:.1f} s")
        self.decoded[name] = raw
        return ok

    def write_names(self) -> None:
        lines = []
        for prefix, kind, size, banks in (("combi_bank_", "Combinations", COMBI_SIZE, "ABC"),
                                          ("program_bank_", "Programs", PROGRAM_SIZE, "ABCD")):
            present = [b for b in banks if prefix + b in self.decoded]
            if not present:
                continue
            lines.append(f"== {kind} ==")
            for b in present:
                for i, n in enumerate(names(self.decoded[prefix + b], size)):
                    lines.append(f"{b}{i:03d}  {n}")
            lines.append("")
        if lines:
            (self.folder / "names.txt").write_text("\n".join(lines), encoding="utf-8")
            self.log(f"  names.txt written ({sum(1 for l in lines if l[:1].isalpha() and l[1:4].isdigit())} names)")


def main() -> None:
    ap = argparse.ArgumentParser(description="Read-only SysEx backup of the TRITON Le")
    ap.add_argument("--only", choices=["combi", "program", "other"])
    ap.add_argument("--channel", type=int, default=4)
    ap.add_argument("--out", default=None)
    ap.add_argument("--inp", default="QUAD-CAPTURE", help="part of the input name")
    args = ap.parse_args()

    out_name = args.out or next((n for n in mido.get_output_names() if "QUAD-CAPTURE" in n.upper()), None)
    if not out_name:
        sys.exit(f"MIDI output not found. Outputs: {mido.get_output_names()}")

    folder = ROOT / "backups" / time.strftime("%Y-%m-%d_%H%M%S")
    folder.mkdir(parents=True)
    # Input via winmm directly: python-rtmidi drops SysEx over ~1 KB on Windows.
    with mido.open_output(out_name) as out, SysexIn(args.inp) as inp:
        b = Backup(out, inp, args.channel, folder)
        b.log(f"TRITON Le backup {time.strftime('%Y-%m-%d %H:%M:%S')}  out={out_name}  in={inp.name}  ch={args.channel}")
        if not b.check_exclusive():
            b.log("No answer to Mode Request: Enable Exclusive is off (or wrong channel). Nothing backed up.")
            folder.joinpath("backup_log.txt").write_text("\n".join(b.log_lines), encoding="utf-8")
            sys.exit(1)
        b.log("Korg answers SysEx. Please don't touch the Korg until this finishes.\n")
        results = [b.run_job(*job) for job in jobs(args.only)]
        b.write_names()
        b.log(f"\n{sum(results)}/{len(results)} parts saved to {folder}")
        folder.joinpath("backup_log.txt").write_text("\n".join(b.log_lines), encoding="utf-8")
    sys.exit(0 if all(results) else 2)


if __name__ == "__main__":
    main()
