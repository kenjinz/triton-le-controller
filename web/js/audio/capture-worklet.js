// Runs in the audio thread: reports the input's peak level about 20 times a second, and on request records an exact
// number of frames (both channels; a mono input is copied to both) and sends them back in one message.

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.peaks = [0, 0];
    this.blocks = 0;
    this.want = 0;        // frames still to record
    this.chunks = [[], []];
    this.port.onmessage = e => {
      if (e.data.cmd === 'record') { this.want = e.data.frames; this.chunks = [[], []]; }
      else if (e.data.cmd === 'cancel') { this.want = 0; this.chunks = [[], []]; }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const left = input[0], right = input[1] ?? input[0];
      for (let c = 0; c < 2; c++) {
        const ch = c ? right : left;
        for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > this.peaks[c]) this.peaks[c] = a; }
      }
      if (this.want > 0) {
        const n = Math.min(this.want, left.length);
        this.chunks[0].push(left.slice(0, n));
        this.chunks[1].push(right.slice(0, n));
        this.want -= n;
        if (this.want === 0) this.finish();
      }
    }
    if (++this.blocks >= 18) {   // 18 × 128 frames ≈ 48 ms at 48 kHz
      this.port.postMessage({ type: 'peaks', peaks: this.peaks });
      this.peaks = [0, 0];
      this.blocks = 0;
    }
    return true;
  }

  finish() {
    const join = parts => {
      const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { out.set(p, at); at += p.length; }
      return out;
    };
    const channels = [join(this.chunks[0]), join(this.chunks[1])];
    this.chunks = [[], []];
    this.port.postMessage({ type: 'recorded', channels }, channels.map(c => c.buffer));
  }
}

registerProcessor('capture-processor', CaptureProcessor);
