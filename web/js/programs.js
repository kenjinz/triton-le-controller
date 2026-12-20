// The Programs tab's list: which program tiles show for a bank or a search. Pure.

import { PROGRAM_BANKS } from './korg.js';
import { programLabel } from './layers.js';

// No query: that bank's 128. A query: every bank A–D, case-insensitive match on the label, in Korg order.
export function filterPrograms(programs, { bank = 'A', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  const banks = q ? PROGRAM_BANKS : [bank];
  const out = [];
  for (const b of banks) {
    const index = PROGRAM_BANKS.indexOf(b);
    if (index < 0) continue;
    for (let number = 0; number < 128; number++) {
      const label = programLabel(index, number, programs);
      if (!q || label.toLowerCase().includes(q)) out.push({ bank: b, number, label });
    }
  }
  return out;
}
