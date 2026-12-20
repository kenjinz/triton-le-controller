// Browser audio input for the Listen tab: lists inputs, opens one without the voice-call processing (echo cancel,
// noise suppression, auto gain all change a synth's sound), shows its level, lets the PC speakers play it
// (monitor), and records an exact length. Injected mediaDevices / AudioContext keep it testable with fakes.

const WORKLET = new URL('./capture-worklet.js', import.meta.url);

export async function listAudioInputs(md = navigator.mediaDevices) {
  if (!md?.enumerateDevices) return [];
  return (await md.enumerateDevices()).filter(d => d.kind === 'audioinput')
    .map(d => ({ deviceId: d.deviceId, label: d.label }));
}

export function audioSupported(md = globalThis.navigator?.mediaDevices) {
  return Boolean(md?.getUserMedia && globalThis.AudioContext && globalThis.AudioWorkletNode);
}

export async function openCapture(deviceId, { md = navigator.mediaDevices, Context = AudioContext, onPeaks = () => {} } = {}) {
  const stream = await md.getUserMedia({ audio: {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    channelCount: { ideal: 2 },
  } });
  const track = stream.getAudioTracks()[0];
  const settings = track?.getSettings?.() ?? {};
  const ctx = new Context(settings.sampleRate ? { sampleRate: settings.sampleRate } : {});
  try {
    await ctx.audioWorklet.addModule(WORKLET);
  } catch (e) {
    stream.getTracks().forEach(t => t.stop());
    await ctx.close();
    throw e;
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'capture-processor', { numberOfInputs: 1, numberOfOutputs: 0 });
  source.connect(node);
  let waiting = null;
  node.port.onmessage = e => {
    if (e.data.type === 'peaks') onPeaks(e.data.peaks);
    else if (e.data.type === 'recorded' && waiting) { const w = waiting; waiting = null; w.resolve(e.data.channels); }
  };
  let monitoring = false;
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});

  return {
    label: track?.label ?? '',
    sampleRate: ctx.sampleRate,
    channelCount: settings.channelCount ?? null,
    get monitoring() { return monitoring; },
    setMonitor(on) {
      if (on === monitoring) return;
      if (on) source.connect(ctx.destination); else source.disconnect(ctx.destination);
      monitoring = on;
    },
    // Records ms milliseconds from now; resolves with { channels: [left, right], sampleRate } or null if cancelled.
    record(ms) {
      if (waiting) throw new Error('Already recording');
      const frames = Math.round(ms / 1000 * ctx.sampleRate);
      return new Promise(resolve => {
        waiting = { resolve: channels => resolve({ channels, sampleRate: ctx.sampleRate }), cancel: () => resolve(null) };
        node.port.postMessage({ cmd: 'record', frames });
      });
    },
    cancel() {
      node.port.postMessage({ cmd: 'cancel' });
      if (waiting) { const w = waiting; waiting = null; w.cancel(); }
    },
    async close() {
      this.cancel();
      stream.getTracks().forEach(t => t.stop());
      await ctx.close().catch(() => {});
    },
  };
}

// Saves a recording through the app's own server (tools/serve.py) into the project's recordings/ folder.
// Resolves with the saved path, or null when the server can't (opened another way, or an old serve.py).
export async function saveToServer(fileName, bytes, meta, fetchFn = globalThis.fetch) {
  try {
    const put = (name, body, type) => fetchFn(`/api/recordings?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: { 'Content-Type': type, 'X-Triton-Save': '1' }, body,
    });
    const res = await put(fileName, bytes, 'audio/wav');
    if (!res.ok) return null;
    const { path } = await res.json();
    await put(fileName.replace(/\.wav$/, '.json'), JSON.stringify(meta, null, 2), 'application/json').catch(() => {});
    return path;
  } catch {
    return null;
  }
}
