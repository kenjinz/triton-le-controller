// A simulated TRITON Le for tests: answers Korg SysEx requests with synthetic dumps (never the owner's real data).
// Names are "<bank><nnn> Test", category nnn % 16, combination category names "Cat 0".."Cat 15".
import { COMBI_SIZE, PROGRAM_SIZE, COMBI_CATEGORY_OFFSET, encode7 } from '../../web/js/korg-sysex.js';

const BANKS = ['A', 'B', 'C'];
const text16 = s => [...s.padEnd(16, ' ')].map(c => c.charCodeAt(0));

export function fakeCombiBank(bank) {
  const data = [];
  for (let i = 0; i < 128; i++) {
    const rec = new Array(COMBI_SIZE).fill(0);
    rec.splice(0, 16, ...text16(`${bank}${String(i).padStart(3, '0')} Test`));
    rec[118] = i % 16;
    data.push(...rec);
  }
  return data;
}

// One combination: T1 INT ch16 bank 0 prog 1 keys 36-59 vol 100 | T2 INT ch16 bank 1 prog 2 keys 60-127 vol 90 tr +12 |
// T3 Off | T4 EXT | T5 INT ch 0 | T6-T8 Off vol 0. gm: T6 uses GM bank 4, program 12 instead.
export function fakeCombi(bank, number, { gm = false } = {}) {
  const rec = new Array(COMBI_SIZE).fill(0);
  rec.splice(0, 16, ...text16(`${bank}${String(number).padStart(3, '0')} Test`));
  rec[118] = number % 16;
  const set = (t, { program = 0, bank: b = 0, channel = 16, status = 0, volume = 0, transpose = 0, top = 127, bottom = 0 }) => {
    const at = 128 + 28 * (t - 1);
    Object.assign(rec, { [at]: program, [at + 1]: b, [at + 2]: (status << 5) | channel, [at + 5]: volume,
      [at + 7]: transpose & 0xFF, [at + 21]: top, [at + 22]: bottom });
  };
  set(1, { program: 1, volume: 100, top: 59, bottom: 36 });
  set(2, { program: 2, bank: 1, volume: 90, transpose: 12, bottom: 60 });
  set(3, { status: 1 }); set(4, { status: 2 }); set(5, { channel: 0 });
  for (const t of [6, 7, 8]) set(t, { status: 1 });
  if (gm) set(6, { status: 1, bank: 4, program: 12 });
  return rec;
}

export function fakeProgramBank(bank) {
  const data = [];
  for (let i = 0; i < 128; i++) {
    const rec = new Array(PROGRAM_SIZE).fill(0);
    rec.splice(0, 16, ...text16(`${bank}${String(i).padStart(3, '0')} Prog`));
    data.push(...rec);
  }
  return data;
}

export function fakeGlobal() {
  const data = new Array(850).fill(0x20);
  for (let i = 0; i < 16; i++) data.splice(COMBI_CATEGORY_OFFSET + 16 * i, 16, ...text16(`Cat ${i}`));
  return data;
}

// Returns the bytes the Korg would answer to `request` (or null for no answer).
// truncate: 'global' or a bank letter -> that dump arrives short (bytes lost in the driver); wrongBank: a bank letter
// whose reply claims to be another bank; gm: single Combinations come with a GM timbre (see fakeCombi).
export function korgReply(request, { channel = 4, failBank = null, errorCode = 0, truncate = null, wrongBank = null,
  refuseLive = false, gm = false, mode = 0, refuseMode = false } = {}) {
  const g = 0x30 | (channel - 1);
  if (request[1] !== 0x42 || request[2] !== g || request[3] !== 0x63) return null;
  const head = [0xF0, 0x42, g, 0x63];
  switch (request[4]) {
    case 0x12: return [...head, 0x42, mode, 0x00, 0x02, 0x00, 0x00, 0xF7];   // as the real Korg: mode right after 42
    case 0x0E: return [...head, 0x51, 0x00, ...encode7(fakeGlobal()).slice(0, truncate === 'global' ? 300 : undefined), 0xF7];
    case 0x1D: {
      if ((request[5] & 0xF0) === 0x20) {
        return [...head, 0x4D, 0x00, request[5], request[6], ...encode7(fakeCombi(BANKS[request[5] & 0x03], request[6], { gm })), 0xF7];
      }
      const bank = BANKS[request[5] & 0x03];
      if (bank === failBank) return [...head, 0x24, errorCode, 0xF7];
      const kindBank = bank === wrongBank ? (request[5] & 0xF0) | ((request[5] + 1) & 0x03) : request[5];
      const data = encode7(fakeCombiBank(bank)).slice(0, bank === truncate ? 40000 : undefined);
      return [...head, 0x4D, 0x00, kindBank, 0x00, ...data, 0xF7];
    }
    case 0x49: return refuseLive ? [...head, 0x24, 0x02, 0xF7] : [...head, 0x23, 0xF7];
    case 0x4E: return refuseMode ? [...head, 0x24, 0x02, 0xF7] : [...head, 0x23, 0xF7];
    case 0x1C: {
      const bank = ['A', 'B', 'C', 'D'][request[5] & 0x03];
      return [...head, 0x4C, 0x00, request[5], 0x00, ...encode7(fakeProgramBank(bank)), 0xF7];
    }
    default: return null;
  }
}

// A stand-in for MidiController's sendSysex/waitSysex. The Korg listens on `channel`.
export function fakeKorg({ channel = 4, answer = true, failBank = null, errorCode = 0, truncate = null, wrongBank = null,
  refuseLive = false, mode = 0, refuseMode = false } = {}) {
  const requests = [];
  const waiters = new Set();
  const midi = {
    async sendSysex(bytes) {
      requests.push(bytes);
      const reply = answer ? korgReply(bytes, { channel, failBank, errorCode, truncate, wrongBank, refuseLive, mode, refuseMode }) : null;
      if (reply) setTimeout(() => { for (const w of waiters) if (w(reply)) break; }, 1);   // oldest matching wait only
      return true;
    },
    waitSysex(match, timeoutMs) {
      return new Promise(resolve => {
        const w = bytes => { if (!match(bytes)) return false; waiters.delete(w); clearTimeout(t); resolve(bytes); return true; };
        const t = setTimeout(() => { waiters.delete(w); resolve(null); }, timeoutMs);
        waiters.add(w);
      });
    },
  };
  return { midi, requests };
}
