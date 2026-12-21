// Web MIDI handling: pick the QUAD-CAPTURE output, track status, send combination selects, and pass on messages
// from every MIDI input (the Korg's MIDI OUT, or a USB MIDI foot controller) for the footswitch feature.
// The MIDIAccess object is injected so this can be unit-tested with a fake.

import { selectCombiMessages, selectProgramMessages, panicMessages, noteMessages, sustainMessage } from './korg.js';

const PORT_KEYWORD = 'QUAD-CAPTURE';

// Saved id if still present, else the first output whose name contains QUAD-CAPTURE, else null.
// (Web MIDI usually reports "QUAD-CAPTURE"; mido/rtmidi adds an index: "QUAD-CAPTURE 1".)
export function pickOutput(outputs, savedId) {
  return outputs.find(o => o.id === savedId)
    ?? outputs.find(o => o.name.toUpperCase().includes(PORT_KEYWORD))
    ?? null;
}

// Asks for SysEx (needed to read names from the Korg); if that is refused, falls back to plain MIDI so selecting
// combinations still works. `sysex` says which one was granted.
export async function requestAccess(nav = globalThis.navigator) {
  if (!nav || typeof nav.requestMIDIAccess !== 'function') return { access: null, status: 'unsupported', sysex: false };
  try {
    return { access: await nav.requestMIDIAccess({ sysex: true }), status: 'ok', sysex: true };
  } catch {
    try {
      return { access: await nav.requestMIDIAccess({ sysex: false }), status: 'ok', sysex: false };
    } catch {
      return { access: null, status: 'denied', sysex: false };
    }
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
  #sysexWaiters = new Set();

  constructor(access, { savedPortId = null, channel = 4, onChange = () => {} } = {}) {
    this.#access = access;
    this.#preferredId = savedPortId;
    this.#channel = channel;
    this.#onChange = onChange;
    access.onstatechange = () => { this.#refreshPort(); this.#attachInputs(); };
    this.#refreshPort();
    this.#attachInputs();
  }

  // fn(bytes) for every message from any MIDI input, except SysEx and clock / active sensing. One listener at a time.
  listen(fn) {
    this.#listener = fn;
  }

  // Resolves with the first incoming SysEx message (F0 ... F7) for which match(bytes) is true, or null after
  // timeoutMs. Several waits can be pending; each SysEx message goes to the oldest one it matches only (so two waits
  // for the same reply take two replies), never to the listen() listener.
  waitSysex(match, timeoutMs) {
    return new Promise(resolve => {
      const waiter = bytes => {
        if (!match(bytes)) return false;
        this.#sysexWaiters.delete(waiter);
        clearTimeout(timer);
        resolve(bytes);
        return true;
      };
      const timer = setTimeout(() => { this.#sysexWaiters.delete(waiter); resolve(null); }, timeoutMs);
      this.#sysexWaiters.add(waiter);
    });
  }

  #attachInputs() {
    if (!this.#access.inputs) return;
    for (const input of this.#access.inputs.values()) {
      if (input.state === 'disconnected') continue;
      input.onmidimessage = e => {
        const bytes = [...e.data];
        if (!bytes.length) return;
        if (bytes[0] === 0xF0) {
          for (const w of this.#sysexWaiters) if (w(bytes)) break;   // Set order = oldest first
        }
        else if (bytes[0] < 0xF8) this.#listener?.(bytes);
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
  // `after` messages go out in the same burst, so no other selection can land between the Program Change and them.
  selectCombi(bank, number, after = []) {
    return this.#sendAll([...selectCombiMessages(this.#channel, bank, number), ...after]);
  }

  selectProgram(bank, number) {
    return this.#sendAll(selectProgramMessages(this.#channel, bank, number));
  }

  panic() {
    return this.#sendAll(panicMessages(this.#channel));
  }

  // Playing from the app (on-screen piano, PC keys). Resolve true when the bytes went out.
  noteOn(note, velocity = 100) {
    return this.#sendAll([noteMessages(this.#channel, note, velocity)[0]]);
  }

  noteOff(note) {
    return this.#sendAll([noteMessages(this.#channel, note, 1)[1]]);
  }

  sustain(on) {
    return this.#sendAll([sustainMessage(this.#channel, on)]);
  }

  sendSysex(bytes) {
    return this.#sendAll([bytes]);
  }

  // Drops timed messages not sent yet (where the browser supports MIDIOutput.clear()); then panic() stops what sounds.
  cancelTimed() {
    try { this.#port?.clear?.(); } catch { /* not supported: panic() still ends the notes */ }
  }

  // [{ at, bytes }]: each message goes out `at` ms after the port is ready (+ leadMs), timed by the browser through
  // Web MIDI timestamps, so a busy page can't stretch a test phrase.
  sendTimed(events, leadMs = 0) {
    return this.#sendAll(events.map(e => e.bytes), events.map(e => leadMs + e.at));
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

  async #sendAll(messages, offsets = null) {
    if (!this.#port) return false;
    if (!(await this.#ensureOpen())) return false;
    try {
      const base = offsets ? performance.now() : 0;
      messages.forEach((bytes, i) => {
        if (offsets) this.#port.send(bytes, base + offsets[i]);
        else this.#port.send(bytes);
      });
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
