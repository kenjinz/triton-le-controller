// The one place that changes the Korg's sound, shared by all panels so they agree on what is playing. It also keeps
// track of the Korg's mode (Combination or Program) and switches it before a selection that needs the other one.
// `current` / `currentProgram` are only what this session selected: the Korg can't report what it is playing.

import { parseCombiId } from './korg.js';
import { isMine } from './nav.js';
import { applyOverrides } from './layers.js';
import { currentCombiDump, modeChange, modeRequest, parseKorgReply } from './korg-sysex.js';
import { liveReply, NO_REPLY } from './korg-live.js';

const SWITCH_MS = 2000;   // a mode change counts only when the Korg answers 23 within this
const PROBE_MS = 500;     // mode unknown: a short try, so a Korg that never answers SysEx costs little
const MODES = { 0x00: 'combi', 0x02: 'program' };
const NOT_ANSWERING = 'The Korg does not answer (check Enable Exclusive and the MIDI OUT cable).';

export function createSelection({ getMidi, getData, setData, sysex = false, setNotice = () => {} }) {
  const listeners = new Set();
  let modeUnsupported = false;   // the Korg never answered a mode change: Combination selection goes on without 4E
  let inDoubt = false;           // a mode change went out with no clear answer: the Korg may be in either mode
  let version = 0;               // bumped on every change of `mode`, so a late answer can't undo a newer one

  const setMode = m => { sel.mode = m; version++; };

  // Sends a Mode Change and waits for the Korg's answer (the wait is registered first). Only 23 counts.
  async function switchMode(midi, target, timeoutMs) {
    const before = sel.mode, wasInDoubt = inDoubt;
    setMode(null);
    inDoubt = true;
    const v = version;
    const restore = () => { if (version === v) { sel.mode = before; inDoubt = wasInDoubt; } };
    const reply = liveReply(midi, midi.channel, timeoutMs);
    if (!(await midi.sendSysex(modeChange(midi.channel, target)))) {
      restore();   // nothing went out
      return { ok: false, sent: false, answered: false, error: null };
    }
    if (target === 'program' && sel.current !== null) {
      // From here the Korg may be in Program mode: no Combination is current, so no Layers edit (49) can go out.
      sel.current = null;
      for (const fn of listeners) fn(null, null);
    }
    const r = await reply;
    if (r.ok) {
      setMode(target);
      inDoubt = false;
      modeUnsupported = false;
      return { ok: true, sent: true, answered: true, error: null };
    }
    const answered = r.error !== NO_REPLY;
    if (answered) restore();   // refused: the Korg stayed where it was
    return { ok: false, sent: true, answered, error: r.error };
  }

  const sel = {
    current: null,
    currentProgram: null,
    mode: null,          // 'combi' | 'program' | null (unknown)
    pending: null,       // the newest selection still waiting: queued edits of `current` must not go out
    lastSentAt: -Infinity,
    seq: 0,

    // A Combination. Resolves true when its Program Change went out.
    async select(id) {
      const { bank, number } = parseCombiId(id);
      const seq = ++this.seq;
      this.pending = id;   // set before awaiting: from here on no edit of another Combination is sent
      setNotice('');
      const done = ok => { if (seq === this.seq) this.pending = null; return ok; };
      const midi = getMidi();
      if (!midi) return done(false);
      // In doubt (a mode change went out unanswered) always switches back, even for a Korg judged silent.
      if (sysex && (inDoubt || (this.mode !== 'combi' && !modeUnsupported))) {
        const known = this.mode === 'program' || inDoubt;   // the Korg answers SysEx and may be in Program mode
        const r = await switchMode(midi, 'combi', known ? SWITCH_MS : PROBE_MS);
        if (!r.sent) return done(false);   // the header status explains why
        if (!r.ok && (known || r.answered)) {
          if (seq === this.seq) {
            setNotice(`The Korg did not switch ${known ? 'back ' : ''}to Combination mode: ${r.error}`);
          }
          return done(false);
        }
        if (!r.ok) { modeUnsupported = true; inDoubt = false; }   // never answers SysEx: select as before
        if (seq !== this.seq) return false;   // a newer selection took over during the wait
      }
      // "My version" goes out in the same burst as the Program Change; the wait for the Korg's answer is registered first.
      const data = getData();
      let dump = null;
      if (isMine(id, data)) {
        try {
          const { base, overrides } = data.layers[id];
          dump = currentCombiDump(midi.channel, applyOverrides(base, overrides));
        } catch { dump = null; }   // can't be built: play the original
      }
      const live = dump ? liveReply(midi, midi.channel) : null;
      const sent = await midi.selectCombi(bank, number, dump ? [dump] : []);
      if (!done(sent)) return false;   // the header status explains why
      this.current = id;
      this.currentProgram = null;
      this.lastSentAt = performance.now();
      setData({ ...getData(), lastSelected: id });
      live?.then(r => {
        if (!r.ok && seq === this.seq) setNotice(`${id}: my version not loaded – playing the original`);
      });
      for (const fn of listeners) fn(id, live);
      return true;
    },

    // A Program (bank A–D, 0–127), in Program mode. Needs SysEx to switch modes safely.
    async selectProgram(bank, number) {
      if (!sysex) { setNotice('Trying sounds needs full MIDI control (SysEx).'); return false; }
      const seq = ++this.seq;
      this.pending = 'program';
      setNotice('');
      const done = ok => { if (seq === this.seq) this.pending = null; return ok; };
      const midi = getMidi();
      if (!midi) return done(false);
      if (modeUnsupported && !inDoubt) {
        // The Korg never answered: ask once more before sending a 4E 02 it might obey without telling us.
        await this.checkMode();
        if (seq !== this.seq) return false;
        if (modeUnsupported) { setNotice(NOT_ANSWERING); return done(false); }
      }
      if (this.mode !== 'program') {
        const r = await switchMode(midi, 'program', SWITCH_MS);
        if (!r.sent) return done(false);
        if (!r.ok) {
          if (seq === this.seq) setNotice(`The Korg did not switch to Program mode: ${r.error}`);
          return done(false);
        }
        if (seq !== this.seq) return false;   // a newer selection took over during the wait
      }
      const sent = await midi.selectProgram(bank, number);
      if (!done(sent)) return false;
      this.current = null;
      this.currentProgram = { bank, number };
      this.lastSentAt = performance.now();
      for (const fn of listeners) fn(null, null);
      return true;
    },

    // Asks the Korg which mode it is in (Mode Request 12 → 42). Silence or another mode → null.
    async checkMode() {
      const midi = getMidi();
      if (!midi || !sysex) return this.mode;
      const v = version;
      const channel = midi.channel;
      const reply = midi.waitSysex(b => parseKorgReply(b, channel)?.func === 0x42, SWITCH_MS);
      if (!(await midi.sendSysex(modeRequest(channel)))) return this.mode;
      const bytes = await reply;
      const mode = bytes ? MODES[parseKorgReply(bytes, channel).body[0]] ?? null : null;
      if (version === v) {   // no mode change went out meanwhile
        setMode(mode);
        if (mode) { modeUnsupported = false; inDoubt = false; }
      }
      return this.mode;
    },

    subscribe(fn) { listeners.add(fn); },
  };
  return sel;
}
