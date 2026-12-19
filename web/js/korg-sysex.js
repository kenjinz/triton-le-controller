// KORG TRITON Le System Exclusive: request messages, reply parsing, 7<->8-bit packing. Pure functions.
// Source: KORG "TRITON Le MIDI Implementation" (function codes 12/0E/1D, replies 42/51/4D, errors 24/26).
// Needs Global "Enable Exclusive" ON on the Korg (FINDINGS.md). Only requests that READ data are built here.

import { BANKS } from './korg.js';

const KORG = 0x42;
const MODEL = 0x63;

export const COMBI_SIZE = 352;              // bytes per combination after decoding (TABLE 2)
export const COMBI_CATEGORY_OFFSET = 584;   // combination category names in the Global dump (TABLE 3)
const COMBI_CATEGORY_BYTE = 118;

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

export function globalDumpRequest(channel) {
  return [...header(channel), 0x0E, 0x00, 0xF7];
}

export function combiBankDumpRequest(channel, bank) {
  const b = BANKS.indexOf(bank);
  if (b < 0) throw new RangeError(`Bad bank: ${bank}`);
  return [...header(channel), 0x1D, 0x10 | b, 0x00, 0x00, 0xF7];   // kind 1 = one bank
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
