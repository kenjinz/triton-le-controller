# Listen Tab – Design

_Date: 2026-12-20 · Status: asked for by the owner in conversation; built on `feature/listen-tab` as an experiment
that can be dropped without touching anything else_

## Intent

The owner wants to hear a Combination or Program on the PC and have Claude analyse the sound later. MIDI carries no
audio and the TRITON Le has no USB audio, so the Korg's own sound must come in through the QUAD-CAPTURE's audio
inputs (two cables from OUTPUT L/MONO and R). A software TRITON (KORG Collection) was the other option, but it is
not the Le's sound and could not be confirmed to load the owner's PCG.

## Goals

- A **Listen** tab: choose the audio input (QUAD-CAPTURE picked automatically), L/R meters, optional monitoring
  through the PC.
- **Play & record**: the app plays a fixed test phrase on the current sound over MIDI (Web MIDI timestamps, fixed
  velocity 100) and records an exact length: 0.3 s pre-roll + phrase + release tail. **Record 10 s (I play)**.
- Per recording: waveform, peak/RMS, a level verdict (silent → cables; clipped → gain), player, and a saved copy.
- Recordings saved to `recordings/` by `tools/serve.py` (WAV + JSON metadata), so Claude can open them;
  `tools/analyze_recording.py` measures them (numpy only, spectrogram PNG without matplotlib).

## Non-goals / anti-goals

- No REAPER dependency (its bridge is optional and REAPER would compete for the QUAD-CAPTURE). REAPER's analysis tools
  can still be used on a WAV later.
- Nothing new is sent to the Korg besides note on/off (and All Notes Off on Stop); no memory writes.
- No voice-call processing on the input (echo cancellation, noise suppression and auto gain are turned off).
- Another web site must not be able to write files through the local server: uploads need the custom
  `X-Triton-Save` header (forces a CORS preflight that is never granted), a safe file name, and real WAV/JSON content.

## Design

- `web/js/audio/sound.js` (pure, unit-tested): phrases, WAV encoder, levels and verdict, file names, waveform
  columns, input choice. `web/js/audio/recorder.js`: getUserMedia + an AudioWorklet (`capture-worklet.js`) that
  reports peaks and records an exact frame count. `web/js/ui/listen-panel.js`: the tab.
- `MidiController.sendTimed(events, leadMs)` sends with Web MIDI timestamps; `cancelTimed()` drops pending ones where
  the browser supports `MIDIOutput.clear()`; Stop also sends All Notes Off now and after the phrase's length.
- Settings `data.listen = { input, phrase }` (not exported: the input is this PC's device).

## To verify on the hardware

Cables in, levels sensible, phrase audible in the recording, timing (onset ≈ 0.3 s), Stop ends notes.
