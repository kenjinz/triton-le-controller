// The one audio input of the page (the QUAD-CAPTURE, carrying the Korg's sound), shared by the Listen tab and the
// player so they never open the device twice. Knows the input list, which input is chosen (remembered in
// data.listen.input), whether it is on, and whether its sound plays through the PC (monitor).
// Shape: createAudioInput({ getData, setData, mediaDevices?, supported?, open?, list?, Context? }).

import { pickAudioInput } from './sound.js';
import { audioSupported, listAudioInputs, openCapture } from './recorder.js';

const DENIED = 'Audio permission was refused. Allow the microphone for this page (icon left of the address bar), then try again.';

export function createAudioInput({ getData, setData, mediaDevices, supported, open = openCapture, list = listAudioInputs, Context }) {
  const md = mediaDevices ?? globalThis.navigator?.mediaDevices;
  const listeners = new Set();
  const peakListeners = new Set();
  const notify = () => { for (const fn of listeners) fn(); };
  const remember = id => setData({ ...getData(), listen: { ...getData().listen, input: id || null } });

  const input = {
    supported: supported ?? audioSupported(md),
    capture: null,
    opening: false,
    error: '',
    inputs: [],
    selectedId: null,

    get on() { return Boolean(this.capture); },
    get monitoring() { return Boolean(this.capture?.monitoring); },

    async refreshInputs() {
      if (!this.supported) return [];
      this.inputs = await list(md).catch(() => []);
      const pick = pickAudioInput(this.inputs, this.capture ? this.capture.deviceId : getData().listen.input);
      this.selectedId = pick?.deviceId ?? null;
      notify();
      return this.inputs;
    },

    // Opens (or reopens) the input. Resolves true when it is on. The first time, the browser only reveals device
    // names after permission, so the input is reopened on the QUAD-CAPTURE once its name is known.
    async open(deviceId = this.selectedId ?? getData().listen.input) {
      if (!this.supported || this.opening) return this.on;
      this.opening = true;
      this.error = '';
      notify();
      const wasMonitoring = this.monitoring;
      await this.capture?.close();
      this.capture = null;
      try {
        let capture = await open(deviceId, { md, Context, onPeaks: p => { for (const fn of peakListeners) fn(p); } });
        capture.deviceId = deviceId;
        this.capture = capture;
        await this.refreshInputs();
        const chosen = this.selectedId;
        if (chosen && chosen !== deviceId && !getData().listen.input) {
          await capture.close();
          capture = await open(chosen, { md, Context, onPeaks: p => { for (const fn of peakListeners) fn(p); } });
          capture.deviceId = chosen;
          this.capture = capture;
        }
        remember(this.capture.deviceId || chosen);
        if (wasMonitoring) this.capture.setMonitor(true);
        return true;
      } catch (e) {
        this.capture = null;
        this.error = e?.name === 'NotAllowedError' ? DENIED : `Could not open the audio input: ${e?.message ?? e}`;
        return false;
      } finally {
        this.opening = false;
        notify();
      }
    },

    // Choosing another input in a list: remembered, and reopened at once when the input is on.
    async choose(deviceId) {
      this.selectedId = deviceId || null;
      remember(deviceId);
      if (this.capture) return this.open(deviceId);
      notify();
      return false;
    },

    setMonitor(on) {
      this.capture?.setMonitor(on);
      notify();
    },

    async close() {
      await this.capture?.close();
      this.capture = null;
      notify();
    },

    subscribe(fn) { listeners.add(fn); },
    onPeaks(fn) { peakListeners.add(fn); },
  };
  md?.addEventListener?.('devicechange', () => input.refreshInputs());
  return input;
}
