// KORG TRITON Le: combination IDs and MIDI message bytes. Pure functions, no browser APIs.
// Verified on the hardware (FINDINGS.md): CC#0 = 0, CC#32 = bank (A=0, B=1, C=2), Program Change = number.

export const BANKS = Object.freeze(['A', 'B', 'C']);

const ID_PATTERN = /^([ABC])(\d{3})$/;

export function combiId(bank, number) {
  return bank + String(number).padStart(3, '0');
}

export function parseCombiId(id) {
  if (typeof id !== 'string') return null;
  const m = ID_PATTERN.exec(id);
  if (!m) return null;
  const number = Number(m[2]);
  return number <= 127 ? { bank: m[1], number } : null;
}

function statusChannel(channel) {
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new RangeError(`Bad MIDI channel: ${channel}`);
  return channel - 1;
}

export function selectCombiMessages(channel, bank, number) {
  const ch = statusChannel(channel);
  const bankIndex = BANKS.indexOf(bank);
  if (bankIndex < 0) throw new RangeError(`Bad bank: ${bank}`);
  if (!Number.isInteger(number) || number < 0 || number > 127) throw new RangeError(`Bad number: ${number}`);
  return [[0xB0 | ch, 0x00, 0x00], [0xB0 | ch, 0x20, bankIndex], [0xC0 | ch, number]];
}

export const PROGRAM_BANKS = Object.freeze(['A', 'B', 'C', 'D']);

// Program mode: Bank Select (CC#0 = 0, CC#32 = 0..3 for A..D) + Program Change.
export function selectProgramMessages(channel, bank, number) {
  const ch = statusChannel(channel);
  const bankIndex = PROGRAM_BANKS.indexOf(bank);
  if (bankIndex < 0) throw new RangeError(`Bad bank: ${bank}`);
  if (!Number.isInteger(number) || number < 0 || number > 127) throw new RangeError(`Bad number: ${number}`);
  return [[0xB0 | ch, 0x00, 0x00], [0xB0 | ch, 0x20, bankIndex], [0xC0 | ch, number]];
}

// [Note On, Note Off] for one key, used by the Listen tab's test phrases.
export function noteMessages(channel, note, velocity) {
  const ch = statusChannel(channel);
  if (!Number.isInteger(note) || note < 0 || note > 127) throw new RangeError(`Bad note: ${note}`);
  if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) throw new RangeError(`Bad velocity: ${velocity}`);
  return [[0x90 | ch, note, velocity], [0x80 | ch, note, 0x40]];
}

// Damper pedal (CC#64): 127 = held, 0 = released.
export function sustainMessage(channel, on) {
  return [0xB0 | statusChannel(channel), 64, on ? 127 : 0];
}

export function panicMessages(channel) {
  const ch = statusChannel(channel);
  return [[0xB0 | ch, 120, 0], [0xB0 | ch, 123, 0]];
}
