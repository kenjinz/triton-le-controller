// Web MIDI handling: pick the QUAD-CAPTURE output, track status, send combination selects, and pass on messages
// from every MIDI input (the Korg's MIDI OUT, or a USB MIDI foot controller) for the footswitch feature.
// The MIDIAccess object is injected so this can be unit-tested with a fake.

import { selectCombiMessages, panicMessages } from './korg.js';

const PORT_KEYWORD = 'QUAD-CAPTURE';

// Saved id if still present, else the first output whose name contains QUAD-CAPTURE, else null.
// (Web MIDI usually reports "QUAD-CAPTURE"; mido/rtmidi adds an index: "QUAD-CAPTURE 1".)
export function pickOutput(outputs, savedId) {
  return outputs.find(o => o.id === savedId)
    ?? outputs.find(o => o.name.toUpperCase().includes(PORT_KEYWORD))
    ?? null;
}

export async function requestAccess(nav = globalThis.navigator) {
  if (!nav || typeof nav.requestMIDIAccess !== 'function') return { access: null, status: 'unsupported' };
  try {
    return { access: await nav.requestMIDIAccess({ sysex: false }), status: 'ok' };
  } catch {
    return { access: null, status: 'denied' };
  }
}

export class MidiController {
  #access;
  #port = null;
  #preferredId;
  #channel;
  #status = 'no-port';
  #onChange;
  #listener = null;

  constructor(access, { savedPortId = null, channel = 4, onChange = () => {} } = {}) {
    this.#access = access;
    this.#preferredId = savedPortId;
    this.#channel = channel;
    this.#onChange = onChange;
    access.onstatechange = () => { this.#refreshPort(); this.#attachInputs(); };
    this.#refreshPort();
  }

  // fn(bytes) for every message from any MIDI input, except clock / active sensing. One listener at a time.
  listen(fn) {
    this.#listener = fn;
    this.#attachInputs();
  }

  #attachInputs() {
    if (!this.#listener || !this.#access.inputs) return;
    for (const input of this.#access.inputs.values()) {
      if (input.state === 'disconnected') continue;
      input.onmidimessage = e => {
        const bytes = [...e.data];
        if (bytes.length && bytes[0] < 0xF8) this.#listener?.(bytes);
      };
    }
  }

  get status() { return this.#status; }
  get portId() { return this.#port?.id ?? null; }
  get channel() { return this.#channel; }

  outputs() {
    return this.#livePorts().map(p => ({ id: p.id, name: p.name }));
  }

  selectOutput(id) {
    this.#preferredId = id;
    this.#refreshPort();
  }

  setChannel(n) {
    if (!Number.isInteger(n) || n < 1 || n > 16) throw new RangeError(`Bad MIDI channel: ${n}`);
    this.#channel = n;
    this.#onChange();
  }

  // Both resolve to true only when the bytes went to an open port.
  selectCombi(bank, number) {
    return this.#sendAll(selectCombiMessages(this.#channel, bank, number));
  }

  panic() {
    return this.#sendAll(panicMessages(this.#channel));
  }

  // Ports that are present and not reported as disconnected.
  #livePorts() {
    return [...this.#access.outputs.values()].filter(p => p.state !== 'disconnected');
  }

  #refreshPort() {
    const live = this.#livePorts();
    const stillThere = this.#port && live.includes(this.#port) && this.#port.id === (this.#preferredId ?? this.#port.id);
    if (stillThere) {
      this.#onChange();          // port list may have changed; status stays as it is
      return;
    }
    const pick = pickOutput(live, this.#preferredId);
    this.#port = pick ? live.find(p => p.id === pick.id) : null;
    if (!this.#port) {
      this.#setStatus('no-port');
      return;
    }
    this.#setStatus('ready');
    this.#ensureOpen();          // turns the status to 'busy' if another program holds the port
  }

  // Real Web MIDI ports report connection 'closed' until open() succeeds, and send() on a port that can't be
  // opened silently drops the bytes. So never claim a send worked unless the port is open.
  async #ensureOpen() {
    const port = this.#port;
    if (!port) return false;
    if (typeof port.open !== 'function' || port.connection === undefined || port.connection === 'open') return true;
    try {
      await port.open();
    } catch {
      if (port === this.#port) this.#setStatus('busy');
      return false;
    }
    if (port.connection !== 'open') {
      if (port === this.#port) this.#setStatus('busy');
      return false;
    }
    return true;
  }

  async #sendAll(messages) {
    if (!this.#port) return false;
    if (!(await this.#ensureOpen())) return false;
    try {
      for (const bytes of messages) this.#port.send(bytes);
    } catch {
      this.#setStatus('busy');
      return false;
    }
    this.#setStatus('ready');
    return true;
  }

  #setStatus(status) {
    this.#status = status;
    this.#onChange();
  }
}
