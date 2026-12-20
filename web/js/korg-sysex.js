// KORG TRITON Le System Exclusive: request messages, reply parsing, 7<->8-bit packing. Pure functions.
// Source: KORG "TRITON Le MIDI Implementation" (function codes 12/0E/1D, replies 42/51/4D, errors 24/26).
// Needs Global "Enable Exclusive" ON on the Korg (FINDINGS.md). Every message built here only READS data, except
// currentCombiDump (func 49), which changes the Korg's current Combination buffer (what is playing now), and
// modeChange (func 4E), which switches Combination/Program mode. Neither touches the Korg's memory.

import { BANKS } from './korg.js';

const KORG = 0x42;
const MODEL = 0x63;

export const COMBI_SIZE = 352;              // bytes per combination after decoding (TABLE 2)
export const COMBI_CATEGORY_OFFSET = 584;   // combination category names in the Global dump (TABLE 3)
const COMBI_CATEGORY_BYTE = 118;
export const PROGRAM_SIZE = 444;            // bytes per program after decoding
export const TIMBRE_COUNT = 8;
const TIMBRE_OFFSET = 128;                  // timbre 1 starts here in a combination record
const TIMBRE_SIZE = 28;
const PROGRAM_BANKS = ['A', 'B', 'C', 'D'];

const LOAD_ERRORS = {
  0: "the Korg can't receive this now", 1: 'data size mismatch', 2: 'the Korg is in the wrong mode', 3: 'memory overflow',
  0x40: 'other error',
};

function header(channel) {
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new RangeError(`Bad MIDI channel: ${channel}`);
  return [0xF0, KORG, 0x30 | (channel - 1), MODEL];
}

// Korg packing: each group = one byte with bit 7 of the next (up to) 7 bytes (bit0 -> first), then those bytes.
export function encode7(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 7) {
    const group = data.slice(i, i + 7);
    out.push(group.reduce((msbs, b, j) => msbs | ((b >> 7) << j), 0), ...group.map(b => b & 0x7F));
  }
  return out;
}

export function decode7(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 8) {
    const msbs = bytes[i];
    bytes.slice(i + 1, i + 8).forEach((b, j) => out.push(b | ((msbs >> j) & 1 ? 0x80 : 0)));
  }
  return out;
}

export function modeRequest(channel) {
  return [...header(channel), 0x12, 0xF7];
}

// Mode Change (func 4E): switches the Korg between Combination (00) and Program (02) mode. Writes nothing to memory.
export function modeChange(channel, mode) {
  const mm = mode === 'combi' ? 0x00 : mode === 'program' ? 0x02 : undefined;
  if (mm === undefined) throw new RangeError(`Bad mode: ${mode}`);
  return [...header(channel), 0x4E, mm, 0xF7];
}

export function globalDumpRequest(channel) {
  return [...header(channel), 0x0E, 0x00, 0xF7];
}

export function combiBankDumpRequest(channel, bank) {
  const b = BANKS.indexOf(bank);
  if (b < 0) throw new RangeError(`Bad bank: ${bank}`);
  return [...header(channel), 0x1D, 0x10 | b, 0x00, 0x00, 0xF7];   // kind 1 = one bank
}

export function combiDumpRequest(channel, bank, number) {
  const b = BANKS.indexOf(bank);
  if (b < 0) throw new RangeError(`Bad bank: ${bank}`);
  if (!Number.isInteger(number) || number < 0 || number > 127) throw new RangeError(`Bad combination number: ${number}`);
  return [...header(channel), 0x1D, 0x20 | b, number, 0x00, 0xF7];   // kind 2 = one combination
}

export function programBankDumpRequest(channel, bank) {
  const b = PROGRAM_BANKS.indexOf(bank);
  if (b < 0) throw new RangeError(`Bad bank: ${bank}`);
  return [...header(channel), 0x1C, 0x10 | b, 0x00, 0x00, 0xF7];
}

// Current Combination Dump: replaces the Korg's current (edit) buffer with this 352-byte record. Memory is untouched.
export function currentCombiDump(channel, record) {
  if (!Array.isArray(record) || record.length !== COMBI_SIZE || record.some(b => !Number.isInteger(b) || b < 0 || b > 255)) {
    throw new RangeError(`A combination record is ${COMBI_SIZE} bytes of 0..255`);
  }
  return [...header(channel), 0x49, 0x00, ...encode7(record), 0xF7];
}

// { func, body } for a complete Korg TRITON Le message on this channel, else null. Body excludes func and F7.
export function parseKorgReply(bytes, channel) {
  const h = header(channel);
  if (bytes.length < 6 || bytes.at(-1) !== 0xF7 || h.some((b, i) => bytes[i] !== b)) return null;
  return { func: bytes[4], body: bytes.slice(5, -1) };
}

export function korgErrorText({ func, body }) {
  if (func === 0x24) return `Korg data load error: ${LOAD_ERRORS[body[0]] ?? `code ${body[0]}`}`;
  if (func === 0x26) return `Korg reports a MIDI data format error (code ${body[0]})`;
  return null;
}

function text(bytes) {
  return String.fromCharCode(...bytes.map(b => (b >= 0x20 && b <= 0x7E ? b : 0x3F))).trimEnd();
}

export function parseCombiCategories(globalDecoded) {
  return Array.from({ length: 16 }, (_, i) =>
    text(globalDecoded.slice(COMBI_CATEGORY_OFFSET + 16 * i, COMBI_CATEGORY_OFFSET + 16 * (i + 1))));
}

export function parseCombiBank(bankDecoded) {
  return Array.from({ length: 128 }, (_, i) => {
    const rec = bankDecoded.slice(i * COMBI_SIZE, (i + 1) * COMBI_SIZE);
    return { name: text(rec.slice(0, 16)), category: rec[COMBI_CATEGORY_BYTE] & 0x0F };
  });
}

const signed = b => (b > 127 ? b - 256 : b);

export function parseTimbres(record) {
  return Array.from({ length: TIMBRE_COUNT }, (_, i) => {
    const at = TIMBRE_OFFSET + TIMBRE_SIZE * i;
    return {
      program: record[at], bank: record[at + 1], channel: record[at + 2] & 0x1F, status: record[at + 2] >> 5,
      volume: record[at + 5], transpose: signed(record[at + 7]), top: record[at + 21], bottom: record[at + 22],
    };
  });
}

// A copy of `record` with only the given fields of timbre t (1..8) changed.
export function withTimbre(record, t, fields) {
  if (!Number.isInteger(t) || t < 1 || t > TIMBRE_COUNT) throw new RangeError(`Bad timbre: ${t}`);
  const out = record.slice();
  const at = TIMBRE_OFFSET + TIMBRE_SIZE * (t - 1);
  const { program, bank, channel, status, volume, transpose, top, bottom } = fields;
  if (program !== undefined) out[at] = program;
  if (bank !== undefined) out[at + 1] = bank;
  if (channel !== undefined || status !== undefined) {
    out[at + 2] = ((status ?? out[at + 2] >> 5) << 5) | ((channel ?? out[at + 2] & 0x1F) & 0x1F);
  }
  if (volume !== undefined) out[at + 5] = volume;
  if (transpose !== undefined) out[at + 7] = transpose & 0xFF;
  if (top !== undefined) out[at + 21] = top;
  if (bottom !== undefined) out[at + 22] = bottom;
  return out;
}

export function parseProgramBank(decoded) {
  return Array.from({ length: 128 }, (_, i) => text(decoded.slice(i * PROGRAM_SIZE, i * PROGRAM_SIZE + 16)));
}
