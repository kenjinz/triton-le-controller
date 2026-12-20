// Sync combination names from the Korg: check it answers, read the category names (Global dump), then each chosen
// bank. Only dump requests are sent: nothing on the Korg is changed. `midi` needs sendSysex(bytes) and
// waitSysex(match, timeoutMs) (MidiController). Each bank is handed to onBank as soon as it arrives, so banks read
// before a failure stay synced.

import { BANKS } from './korg.js';
import { modeRequest, globalDumpRequest, combiBankDumpRequest, parseKorgReply, korgErrorText, decode7,
  parseCombiCategories, parseCombiBank, COMBI_SIZE, COMBI_CATEGORY_OFFSET } from './korg-sysex.js';

const DEFAULT_TIMEOUTS = { mode: 2000, global: 5000, bank: 40000 };
const NO_ANSWER = 'The Korg did not answer. Check that it is on, the MIDI cables, and that Enable Exclusive is on.';
const NO_PORT = 'Could not send to the MIDI port. Check the port shown at the top.';
const ERROR_FUNCS = new Set([0x24, 0x26]);
const BANK_BYTES = 128 * COMBI_SIZE;
const GLOBAL_BYTES = COMBI_CATEGORY_OFFSET + 16 * 16;

export class KorgError extends Error {}

// Send one request and wait for its reply function (or a Korg error) on this channel.
// `retryHint` ends the no-reply text for a named request.
// `accept(body)` can reject a reply of the right function that belongs to another request (e.g. another bank).
export async function askKorg(midi, channel, request, replyFunc, timeoutMs, what, accept = () => true,
  retryHint = 'Try Read names from Korg again.') {
  const wait = midi.waitSysex(bytes => {
    const r = parseKorgReply(bytes, channel);
    return Boolean(r) && ((r.func === replyFunc && accept(r.body)) || ERROR_FUNCS.has(r.func));
  }, timeoutMs);
  if (!(await midi.sendSysex(request))) throw new KorgError(NO_PORT);
  const bytes = await wait;
  if (!bytes) throw new KorgError(what ? `No reply for ${what}. ${retryHint}` : NO_ANSWER);
  const reply = parseKorgReply(bytes, channel);
  const error = korgErrorText(reply);
  if (error) throw new KorgError(what ? `${what}: ${error}.` : `${error}.`);
  return reply.body;
}

export async function syncNames(midi, { channel, banks, onProgress = () => {}, onCategories = () => {},
  onBank = () => {}, timeouts = {} }) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const order = BANKS.filter(b => banks.includes(b));
  const synced = [];

  try {
    onProgress('Checking the Korg…');
    await askKorg(midi, channel, modeRequest(channel), 0x42, limits.mode, null);
    const global = decode7((await askKorg(midi, channel, globalDumpRequest(channel), 0x51, limits.global, 'the category names')).slice(1));
    // A dump can end in F7 with bytes lost on the way; never store a short one.
    if (global.length < GLOBAL_BYTES) throw new KorgError('the category names: incomplete data from the Korg. Try again.');
    onCategories(parseCombiCategories(global));
    for (const [i, bank] of order.entries()) {
      onProgress(`Reading bank ${bank}… (${i + 1} of ${order.length})`);
      const index = BANKS.indexOf(bank);
      const body = await askKorg(midi, channel, combiBankDumpRequest(channel, bank), 0x4D, limits.bank, `bank ${bank}`,
        b => (b[1] & 0x30) === 0x10 && (b[1] & 0x03) === index);   // header: reserved, kind|bank, number; kind 1 = one bank
      const data = decode7(body.slice(3));
      if (data.length < BANK_BYTES) throw new KorgError(`bank ${bank}: incomplete data from the Korg. Try again.`);
      onBank(bank, parseCombiBank(data), new Date().toISOString());
      synced.push(bank);
    }
    return { synced, error: null };
  } catch (err) {
    if (!(err instanceof KorgError)) throw err;
    return { synced, error: err.message };
  }
}
