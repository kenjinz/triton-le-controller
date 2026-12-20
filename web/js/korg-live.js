// Live Korg I/O for the layer editor: read one Combination, send the current buffer (the only message that changes
// the Korg, and only its edit buffer), and read Program bank names. `midi` needs sendSysex and waitSysex.

import { BANKS } from './korg.js';
import { KorgError, askKorg } from './korg-sync.js';
import { modeRequest, combiDumpRequest, programBankDumpRequest, currentCombiDump, parseProgramBank, parseKorgReply,
  korgErrorText, decode7, COMBI_SIZE, PROGRAM_SIZE } from './korg-sysex.js';

const PROGRAM_BANKS = ['A', 'B', 'C', 'D'];
const NO_PORT = 'Could not send to the MIDI port. Check the port shown at the top.';
export const NO_REPLY = 'The Korg did not answer.';   // liveReply's error when nothing came back
const BANK_BYTES = 128 * PROGRAM_SIZE;
const DEFAULT_TIMEOUTS = { mode: 2000, bank: 40000 };

// Register the wait for the reply to a current-buffer dump. Call before sending.
export async function liveReply(midi, channel, timeoutMs = 2000) {
  const bytes = await midi.waitSysex(b => {
    const r = parseKorgReply(b, channel);
    return Boolean(r) && (r.func === 0x23 || r.func === 0x24 || r.func === 0x26);
  }, timeoutMs);
  if (!bytes) return { ok: false, error: NO_REPLY };
  const reply = parseKorgReply(bytes, channel);
  const error = korgErrorText(reply);
  return error ? { ok: false, error: `${error}.` } : { ok: true, error: null };
}

export async function sendLive(midi, channel, record) {
  const reply = liveReply(midi, channel);
  if (!(await midi.sendSysex(currentCombiDump(channel, record)))) {
    return { ok: false, error: NO_PORT };
  }
  return reply;
}

export async function readCombi(midi, channel, bank, number, timeoutMs = 2000) {
  const index = BANKS.indexOf(bank);
  const what = `${bank}${String(number).padStart(3, '0')}`;
  try {
    const body = await askKorg(midi, channel, combiDumpRequest(channel, bank, number), 0x4D, timeoutMs, what,
      b => b[1] === (0x20 | index) && b[2] === number, 'Try again.');
    const record = decode7(body.slice(3));
    if (record.length < COMBI_SIZE) throw new KorgError('incomplete data from the Korg. Try again.');
    return { record: record.slice(0, COMBI_SIZE), error: null };
  } catch (err) {
    if (!(err instanceof KorgError)) throw err;
    return { record: null, error: err.message };
  }
}

export async function readProgramBanks(midi, { channel, banks, onProgress = () => {}, onBank = () => {}, timeouts = {} }) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const order = PROGRAM_BANKS.filter(b => banks.includes(b));
  const read = [];
  try {
    onProgress('Checking the Korg…');
    await askKorg(midi, channel, modeRequest(channel), 0x42, limits.mode, null);
    for (const [i, bank] of order.entries()) {
      onProgress(`Reading program bank ${bank}… (${i + 1} of ${order.length})`);
      const index = PROGRAM_BANKS.indexOf(bank);
      const body = await askKorg(midi, channel, programBankDumpRequest(channel, bank), 0x4C, limits.bank,
        `program bank ${bank}`, b => (b[1] & 0x03) === index, 'Try again.');
      const data = decode7(body.slice(3));
      if (data.length < BANK_BYTES) throw new KorgError(`program bank ${bank}: incomplete data from the Korg. Try again.`);
      onBank(bank, parseProgramBank(data));
      read.push(bank);
    }
    return { read, error: null };
  } catch (err) {
    if (!(err instanceof KorgError)) throw err;
    return { read, error: err.message };
  }
}
