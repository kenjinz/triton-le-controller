// A simulated TRITON Le for tests: answers Korg SysEx requests with synthetic dumps (never the owner's real data).
// Names are "<bank><nnn> Test", category nnn % 16, combination category names "Cat 0".."Cat 15".
import { COMBI_SIZE, COMBI_CATEGORY_OFFSET, encode7 } from '../../web/js/korg-sysex.js';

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

export function fakeGlobal() {
  const data = new Array(850).fill(0x20);
  for (let i = 0; i < 16; i++) data.splice(COMBI_CATEGORY_OFFSET + 16 * i, 16, ...text16(`Cat ${i}`));
  return data;
}

// Returns the bytes the Korg would answer to `request` (or null for no answer).
// truncate: 'global' or a bank letter -> that dump arrives short (bytes lost in the driver); wrongBank: a bank letter
// whose reply claims to be another bank.
export function korgReply(request, { channel = 4, failBank = null, errorCode = 0, truncate = null, wrongBank = null } = {}) {
  const g = 0x30 | (channel - 1);
  if (request[1] !== 0x42 || request[2] !== g || request[3] !== 0x63) return null;
  const head = [0xF0, 0x42, g, 0x63];
  switch (request[4]) {
    case 0x12: return [...head, 0x42, 0x00, 0x00, 0x02, 0x00, 0x00, 0xF7];
    case 0x0E: return [...head, 0x51, 0x00, ...encode7(fakeGlobal()).slice(0, truncate === 'global' ? 300 : undefined), 0xF7];
    case 0x1D: {
      const bank = BANKS[request[5] & 0x03];
      if (bank === failBank) return [...head, 0x24, errorCode, 0xF7];
      const kindBank = bank === wrongBank ? (request[5] & 0xF0) | ((request[5] + 1) & 0x03) : request[5];
      const data = encode7(fakeCombiBank(bank)).slice(0, bank === truncate ? 40000 : undefined);
      return [...head, 0x4D, 0x00, kindBank, 0x00, ...data, 0xF7];
    }
    default: return null;
  }
}

// A stand-in for MidiController's sendSysex/waitSysex. The Korg listens on `channel`.
export function fakeKorg({ channel = 4, answer = true, failBank = null, errorCode = 0, truncate = null, wrongBank = null } = {}) {
  const requests = [];
  const waiters = new Set();
  const midi = {
    async sendSysex(bytes) {
      requests.push(bytes);
      const reply = answer ? korgReply(bytes, { channel, failBank, errorCode, truncate, wrongBank }) : null;
      if (reply) setTimeout(() => { for (const w of [...waiters]) w(reply); }, 1);
      return true;
    },
    waitSysex(match, timeoutMs) {
      return new Promise(resolve => {
        const w = bytes => { if (match(bytes)) { waiters.delete(w); clearTimeout(t); resolve(bytes); } };
        const t = setTimeout(() => { waiters.delete(w); resolve(null); }, timeoutMs);
        waiters.add(w);
      });
    },
  };
  return { midi, requests };
}
