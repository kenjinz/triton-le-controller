// Sync combination names from the Korg: check it answers, read the category names (Global dump), then each chosen
// bank. Only dump requests are sent: nothing on the Korg is changed. `midi` needs sendSysex(bytes) and
// waitSysex(match, timeoutMs) (MidiController). Each bank is handed to onBank as soon as it arrives, so banks read
// before a failure stay synced.

import { BANKS } from './korg.js';
import { modeRequest, globalDumpRequest, combiBankDumpRequest, parseKorgReply, korgErrorText, decode7,
  parseCombiCategories, parseCombiBank } from './korg-sysex.js';

const DEFAULT_TIMEOUTS = { mode: 2000, global: 5000, bank: 40000 };
const NO_ANSWER = 'The Korg did not answer. Check that it is on, the MIDI cables, and that Enable Exclusive is on.';
const NO_PORT = 'Could not send to the MIDI port. Check the port shown at the top.';
const ERROR_FUNCS = new Set([0x24, 0x26]);

class SyncError extends Error {}

export async function syncNames(midi, { channel, banks, onProgress = () => {}, onCategories = () => {},
  onBank = () => {}, timeouts = {} }) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const order = BANKS.filter(b => banks.includes(b));
  const synced = [];

  // Send one request and wait for its reply function (or a Korg error) on this channel.
  async function ask(request, replyFunc, timeoutMs, what) {
    const wait = midi.waitSysex(bytes => {
      const r = parseKorgReply(bytes, channel);
      return Boolean(r) && (r.func === replyFunc || ERROR_FUNCS.has(r.func));
    }, timeoutMs);
    if (!(await midi.sendSysex(request))) throw new SyncError(NO_PORT);
    const bytes = await wait;
    if (!bytes) throw new SyncError(what ? `No reply for ${what}. Try Sync names again.` : NO_ANSWER);
    const reply = parseKorgReply(bytes, channel);
    const error = korgErrorText(reply);
    if (error) throw new SyncError(what ? `${what}: ${error}.` : `${error}.`);
    return reply.body;
  }

  try {
    onProgress('Checking the Korg…');
    await ask(modeRequest(channel), 0x42, limits.mode, null);
    const global = await ask(globalDumpRequest(channel), 0x51, limits.global, 'the category names');
    onCategories(parseCombiCategories(decode7(global.slice(1))));
    for (const [i, bank] of order.entries()) {
      onProgress(`Syncing bank ${bank}… (${i + 1} of ${order.length})`);
      const body = await ask(combiBankDumpRequest(channel, bank), 0x4D, limits.bank, `bank ${bank}`);
      onBank(bank, parseCombiBank(decode7(body.slice(3))), new Date().toISOString());
      synced.push(bank);
    }
    return { synced, error: null };
  } catch (err) {
    if (!(err instanceof SyncError)) throw err;
    return { synced, error: err.message };
  }
}
