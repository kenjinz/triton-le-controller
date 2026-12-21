"""Measure a Listen-tab recording (recordings/*.wav) so a sound can be described, compared and checked without ears.

    python tools/analyze_recording.py                 newest recording
    python tools/analyze_recording.py FILE.wav        one file
    python tools/analyze_recording.py A.wav B.wav     both, plus how B differs from A
    options: --json (machine-readable), --png (spectrogram + waveform image next to the WAV)

Reports level (peak, RMS, noise floor from the pre-roll), envelope (onset, attack, decay to -20/-40 dB), spectrum
(fundamental, strongest partials with note names, centroid, roll-off, octave-band balance) and stereo image
(L/R correlation, width, balance). Needs numpy only (pip install numpy).
"""
import json
import struct
import sys
import wave
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RECORDINGS = ROOT / "recordings"
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
BANDS = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]   # octave-band centres, Hz


def db(x):
    return float(20 * np.log10(x)) if x > 0 else float("-inf")


def note_name(freq):
    if freq <= 0:
        return "-"
    midi = 69 + 12 * np.log2(freq / 440.0)
    n = int(round(midi))
    cents = int(round((midi - n) * 100))
    return f"{NOTE_NAMES[n % 12]}{n // 12 - 1}{cents:+d}c"


def read_wav(path):
    with wave.open(str(path), "rb") as w:
        rate, width, count, frames = w.getframerate(), w.getsampwidth(), w.getnchannels(), w.getnframes()
        raw = w.readframes(frames)
    if width != 2:
        raise ValueError(f"{path.name}: only 16-bit PCM is supported (got {8 * width}-bit)")
    data = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    data = data.reshape(-1, count).T
    if count == 1:
        data = np.vstack([data, data])
    return data[:2], rate


def read_meta(path):
    side = path.with_suffix(".json")
    try:
        return json.loads(side.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def envelope(mono, rate, win_ms=10):
    hop = max(1, int(rate * win_ms / 1000))
    n = len(mono) // hop
    if n == 0:
        return np.zeros(1), hop
    frames = mono[: n * hop].reshape(n, hop)
    return np.sqrt((frames ** 2).mean(axis=1)), hop


def spectrum(mono, rate, start, length):
    seg = mono[start: start + length]
    if len(seg) < 2048:
        seg = mono
    n = 1 << int(np.ceil(np.log2(max(len(seg), 2048))))
    win = np.hanning(len(seg))
    mag = np.abs(np.fft.rfft(seg * win, n))
    freqs = np.fft.rfftfreq(n, 1 / rate)
    return freqs, mag


def peaks(freqs, mag, count=8, floor_db=-50):
    ref = mag.max() or 1.0
    rel = 20 * np.log10(np.maximum(mag / ref, 1e-12))
    is_peak = (rel[1:-1] > rel[:-2]) & (rel[1:-1] >= rel[2:]) & (rel[1:-1] > floor_db) & (freqs[1:-1] > 20)
    idx = np.where(is_peak)[0] + 1
    idx = idx[np.argsort(rel[idx])[::-1]]
    chosen = []
    for i in idx:   # skip peaks within a quarter tone of a stronger one
        if all(abs(np.log2(freqs[i] / freqs[j])) > 1 / 24 for j in chosen):
            chosen.append(i)
        if len(chosen) == count:
            break
    out = []
    for i in chosen:
        # parabolic interpolation for a finer frequency
        a, b, c = rel[i - 1], rel[i], rel[i + 1]
        p = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) else 0.0
        f = freqs[i] + p * (freqs[1] - freqs[0])
        out.append({"hz": round(float(f), 1), "note": note_name(f), "db": round(float(b), 1)})
    return out


def fundamental(partials):
    """Lowest partial that explains the others as harmonics (or simply the lowest strong one)."""
    if not partials:
        return None
    strong = [p for p in partials if p["db"] > -30] or partials
    best, best_score = None, -1
    for cand in sorted(strong, key=lambda p: p["hz"]):
        f0 = cand["hz"]
        score = sum(1 for p in strong if abs(p["hz"] / f0 - round(p["hz"] / f0)) < 0.03 and round(p["hz"] / f0) >= 1)
        if score > best_score:
            best, best_score = cand, score
    return best


def band_levels(freqs, mag):
    power = mag ** 2
    total = power.sum() or 1.0
    out = {}
    for centre in BANDS:
        lo, hi = centre / np.sqrt(2), centre * np.sqrt(2)
        sel = (freqs >= lo) & (freqs < hi)
        out[str(centre)] = round(10 * np.log10(max(power[sel].sum() / total, 1e-12)), 1)
    return out


def analyze(path):
    data, rate = read_wav(path)
    meta = read_meta(path)
    left, right = data
    mono = (left + right) / 2
    pre = int(rate * (meta.get("preRollMs") or 0) / 1000)
    env, hop = envelope(mono, rate)
    env_db = 20 * np.log10(np.maximum(env, 1e-9))
    noise = env[: max(1, pre // hop)] if pre >= hop else np.sort(env)[: max(1, len(env) // 20)]
    noise_db = db(float(np.median(noise)))
    peak_i = int(np.argmax(env))
    peak_env_db = float(env_db[peak_i])

    result = {
        "file": path.name, "sound": meta.get("sound"), "phrase": meta.get("phraseLabel") or meta.get("phrase"),
        "seconds": round(len(mono) / rate, 2), "sample_rate": rate,
        "level": {
            "peak_dbfs": round(db(float(np.abs(data).max())), 1),
            "rms_dbfs": round(db(float(np.sqrt((data ** 2).mean()))), 1),
            "noise_floor_dbfs": round(noise_db, 1),
        },
    }
    if peak_env_db < -80 or peak_env_db - max(noise_db, -120) < 10:
        result["warning"] = "No clear sound above the noise floor (cables, gain, or a silent sound)."
        return result, data, rate

    threshold = max(noise_db + 12, peak_env_db - 40)
    onset_i = int(np.argmax(env_db > threshold))
    attack_i = onset_i + int(np.argmax(env_db[onset_i:] >= peak_env_db - 1))

    def fall(to_db):
        below = np.where(env_db[peak_i:] < peak_env_db - to_db)[0]
        return round(float(below[0] * hop / rate), 2) if len(below) else None

    seg_start = onset_i * hop + int(0.05 * rate)
    freqs, mag = spectrum(mono, rate, seg_start, int(1.0 * rate))
    power = mag ** 2
    centroid = float((freqs * power).sum() / (power.sum() or 1))
    cum = np.cumsum(power)
    rolloff = float(freqs[min(len(freqs) - 1, int(np.searchsorted(cum, 0.85 * cum[-1])))])
    partials = peaks(freqs, mag)
    f0 = fundamental(partials)

    sound = slice(onset_i * hop, None)
    l, r = left[sound], right[sound]
    mid, side = (l + r) / 2, (l - r) / 2
    corr = float(np.corrcoef(l, r)[0, 1]) if l.std() > 0 and r.std() > 0 else 1.0

    result["envelope"] = {
        "onset_s": round(onset_i * hop / rate, 3),
        "attack_ms": round((attack_i - onset_i) * hop / rate * 1000),
        "peak_at_s": round(peak_i * hop / rate, 2),
        "decay_to_-20db_s": fall(20), "decay_to_-40db_s": fall(40),
    }
    result["spectrum"] = {
        "fundamental": f0, "partials": partials,
        "centroid_hz": round(centroid), "rolloff85_hz": round(rolloff),
        "octave_bands_db": band_levels(freqs, mag),
    }
    result["stereo"] = {
        "correlation": round(corr, 2),
        "width_side_vs_mid_db": round(db(float(np.sqrt((side ** 2).mean()))) - db(float(np.sqrt((mid ** 2).mean()))), 1),
        "balance_r_minus_l_db": round(db(float(np.sqrt((r ** 2).mean()))) - db(float(np.sqrt((l ** 2).mean()))), 1),
    }
    return result, data, rate


def compare(a, b):
    out = {}
    if "spectrum" in a and "spectrum" in b:
        out["octave_bands_db_b_minus_a"] = {k: round(b["spectrum"]["octave_bands_db"][k] - v, 1)
                                            for k, v in a["spectrum"]["octave_bands_db"].items()}
        out["centroid_ratio"] = round(b["spectrum"]["centroid_hz"] / max(a["spectrum"]["centroid_hz"], 1), 2)
        out["attack_ms_diff"] = b["envelope"]["attack_ms"] - a["envelope"]["attack_ms"]
        out["width_db_diff"] = round(b["stereo"]["width_side_vs_mid_db"] - a["stereo"]["width_side_vs_mid_db"], 1)
    out["rms_db_diff"] = round(b["level"]["rms_dbfs"] - a["level"]["rms_dbfs"], 1)
    return out


# ---------------------------------------------------------------- picture (no matplotlib needed)
def _png(path, rgb):
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].astype(np.uint8).tobytes() for y in range(h))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def picture(path, data, rate, width=900, spec_h=300, wave_h=100):
    """Waveform on top, log-frequency spectrogram (30 Hz – 16 kHz, 70 dB range) below."""
    mono = data.mean(axis=0)
    img = np.full((wave_h + spec_h, width, 3), 236, dtype=np.float64)
    per = max(1, len(mono) // width)
    for x in range(width):
        seg = mono[x * per:(x + 1) * per]
        if not len(seg):
            break
        lo, hi = int((1 - seg.max()) * wave_h / 2), int((1 - seg.min()) * wave_h / 2)
        img[max(0, lo):min(wave_h, hi + 1), x] = (18, 48, 44)
    n_fft = 4096
    win = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1 / rate)
    rows = np.geomspace(30, min(16000, rate / 2 - 1), spec_h)[::-1]
    bins = np.clip(np.searchsorted(freqs, rows), 0, len(freqs) - 1)
    cols = []
    for x in range(width):
        centre = int((x + 0.5) * len(mono) / width)   # window centred on the column's time
        lo = centre - n_fft // 2
        seg = mono[max(0, lo): lo + n_fft]
        seg = np.pad(seg, (max(0, -lo), n_fft - len(seg) - max(0, -lo)))
        cols.append(np.abs(np.fft.rfft(seg * win))[bins])
    spec = 20 * np.log10(np.maximum(np.array(cols).T, 1e-9))
    spec = np.clip((spec - (spec.max() - 70)) / 70, 0, 1)
    colour = np.stack([spec ** 0.7 * 255, spec ** 1.6 * 230, (1 - spec) * 90 + spec ** 3 * 120], axis=-1)
    img[wave_h:] = colour
    for f in (100, 1000, 10000):   # grid lines
        y = wave_h + int(np.argmin(np.abs(rows - f)))
        img[y, :] = (120, 120, 120)
    out = path.with_suffix(".png")
    _png(out, img)
    return out


def finite(v):
    """JSON has no Infinity: silence (-inf dB) becomes null."""
    if isinstance(v, dict):
        return {k: finite(x) for k, x in v.items()}
    if isinstance(v, list):
        return [finite(x) for x in v]
    if isinstance(v, float) and not np.isfinite(v):
        return None
    return v


def main(argv):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")   # the report uses · and the Windows console default can't print it
    as_json = "--json" in argv
    want_png = "--png" in argv
    files = [Path(a) for a in argv if not a.startswith("--")]
    if not files:
        waves = sorted(RECORDINGS.glob("*.wav"))
        if not waves:
            print(f"No recordings in {RECORDINGS}")
            return 1
        files = [waves[-1]]
    results = []
    for f in files:
        res, data, rate = analyze(f)
        if want_png:
            res["picture"] = str(picture(f, data, rate))
        results.append(res)
    report = {"recordings": results}
    if len(results) == 2:
        report["b_vs_a"] = compare(*results)
    if as_json:
        print(json.dumps(finite(report), indent=2))
        return 0
    for r in results:
        print(f"== {r['file']}  ({r.get('sound') or 'unknown sound'} · {r.get('phrase') or ''})")
        lv = r["level"]
        print(f"   level   peak {lv['peak_dbfs']} dBFS · RMS {lv['rms_dbfs']} dBFS · noise floor {lv['noise_floor_dbfs']} dBFS")
        if "warning" in r:
            print(f"   WARNING {r['warning']}")
            continue
        e, s, st = r["envelope"], r["spectrum"], r["stereo"]
        print(f"   envelope onset {e['onset_s']} s · attack {e['attack_ms']} ms · -20 dB after {e['decay_to_-20db_s']} s"
              f" · -40 dB after {e['decay_to_-40db_s']} s")
        f0 = s["fundamental"]
        print(f"   pitch   {f0['hz']} Hz ({f0['note']})" if f0 else "   pitch   -")
        print("   partials " + ", ".join(f"{p['hz']} Hz {p['note']} {p['db']} dB" for p in s["partials"]))
        print(f"   colour  centroid {s['centroid_hz']} Hz · 85% roll-off {s['rolloff85_hz']} Hz")
        print("   bands   " + "  ".join(f"{k}:{v}" for k, v in s["octave_bands_db"].items()))
        print(f"   stereo  correlation {st['correlation']} · width {st['width_side_vs_mid_db']} dB · balance R-L {st['balance_r_minus_l_db']} dB")
        if "picture" in r:
            print(f"   picture {r['picture']}")
    if "b_vs_a" in report:
        print("== second vs first: " + json.dumps(report["b_vs_a"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
