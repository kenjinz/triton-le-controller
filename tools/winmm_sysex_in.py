"""
Large-SysEx MIDI input for Windows, straight on winmm.dll (ctypes).

python-rtmidi's Windows backend drops SysEx messages over ~1 KB, but TRITON Le dumps are up to ~1.7 MB. This opens
the input with big buffers and polls them (no callback thread). Only SysEx is returned; short messages (clock,
notes) are ignored. The port must not be open in mido/rtmidi at the same time (Windows inputs are exclusive).
"""

import ctypes
import time
from ctypes import wintypes

winmm = ctypes.WinDLL("winmm")
MHDR_DONE = 0x1
MAXPNAMELEN = 32


class MIDIHDR(ctypes.Structure):
    _fields_ = [("lpData", ctypes.c_void_p), ("dwBufferLength", wintypes.DWORD),
                ("dwBytesRecorded", wintypes.DWORD), ("dwUser", ctypes.c_void_p), ("dwFlags", wintypes.DWORD),
                ("lpNext", ctypes.c_void_p), ("reserved", ctypes.c_void_p), ("dwOffset", wintypes.DWORD),
                ("dwReserved", ctypes.c_void_p * 8)]


class MIDIINCAPSW(ctypes.Structure):
    _fields_ = [("wMid", wintypes.WORD), ("wPid", wintypes.WORD), ("vDriverVersion", wintypes.UINT),
                ("szPname", wintypes.WCHAR * MAXPNAMELEN), ("dwSupport", wintypes.DWORD)]


def input_names() -> list[str]:
    names = []
    for i in range(winmm.midiInGetNumDevs()):
        caps = MIDIINCAPSW()
        winmm.midiInGetDevCapsW(i, ctypes.byref(caps), ctypes.sizeof(caps))
        names.append(caps.szPname)
    return names


class SysexIn:
    def __init__(self, keyword: str = "QUAD-CAPTURE", buffers: int = 8, size: int = 65536):
        names = input_names()
        # rtmidi appends " 0" etc. to names; winmm gives the bare driver name, so match on the keyword.
        idx = next((i for i, n in enumerate(names) if keyword.upper() in n.upper()), None)
        if idx is None:
            raise RuntimeError(f"No MIDI input containing '{keyword}'. Inputs: {names}")
        self.name = names[idx]
        self.handle = wintypes.HANDLE()
        self._check(winmm.midiInOpen(ctypes.byref(self.handle), idx, None, None, 0), "midiInOpen")
        self.bufs, self.hdrs, self.pending = [], [], bytearray()
        for _ in range(buffers):
            buf = ctypes.create_string_buffer(size)
            hdr = MIDIHDR(lpData=ctypes.cast(buf, ctypes.c_void_p), dwBufferLength=size)
            self._check(winmm.midiInPrepareHeader(self.handle, ctypes.byref(hdr), ctypes.sizeof(hdr)), "prepare")
            self._check(winmm.midiInAddBuffer(self.handle, ctypes.byref(hdr), ctypes.sizeof(hdr)), "addbuffer")
            self.bufs.append(buf)
            self.hdrs.append(hdr)
        self._check(winmm.midiInStart(self.handle), "midiInStart")
        self.messages: list[bytes] = []

    @staticmethod
    def _check(rc: int, what: str) -> None:
        if rc:
            raise RuntimeError(f"winmm {what} failed (error {rc})")

    def poll(self) -> list[bytes]:
        """Collect finished buffers; return complete SysEx messages (F0 ... F7) received since the last call."""
        for buf, hdr in zip(self.bufs, self.hdrs):
            if hdr.dwFlags & MHDR_DONE:
                self.pending += buf.raw[:hdr.dwBytesRecorded]
                hdr.dwBytesRecorded = 0
                hdr.dwFlags &= ~MHDR_DONE
                winmm.midiInAddBuffer(self.handle, ctypes.byref(hdr), ctypes.sizeof(hdr))
        while True:
            start = self.pending.find(0xF0)
            if start < 0:
                self.pending.clear()
                break
            end = self.pending.find(0xF7, start)
            if end < 0:
                del self.pending[:start]
                break
            self.messages.append(bytes(self.pending[start:end + 1]))
            del self.pending[:end + 1]
        out, self.messages = self.messages, []
        return out

    def bytes_in_flight(self) -> int:
        """Bytes of an unfinished SysEx (for progress display)."""
        return len(self.pending)

    def drain(self) -> None:
        time.sleep(0.05)
        self.poll()
        self.pending.clear()

    def close(self) -> None:
        winmm.midiInStop(self.handle)
        winmm.midiInReset(self.handle)
        for hdr in self.hdrs:
            winmm.midiInUnprepareHeader(self.handle, ctypes.byref(hdr), ctypes.sizeof(hdr))
        winmm.midiInClose(self.handle)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
