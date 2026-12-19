// Navigation helpers: step between combinations, filter the list, pick the label to show. Pure functions.

import { BANKS, combiId, parseCombiId } from './korg.js';

const TOTAL = BANKS.length * 128;

// Next/previous combination in Korg order, wrapping A127 -> B000 and C127 -> A000.
export function stepCombi(id, delta) {
  const { bank, number } = parseCombiId(id);
  const index = (BANKS.indexOf(bank) * 128 + number + delta + TOTAL) % TOTAL;
  return combiId(BANKS[Math.floor(index / 128)], index % 128);
}

export function displayName(combi, data) {
  return data.renames[combi.id] || combi.name || combi.id;
}

// Without a query or favourites filter: that bank only. Otherwise: all banks, filtered. Order is never changed.
export function filterCombis(combis, { bank, query = '', favouritesOnly = false }, data) {
  const q = query.trim().toLowerCase();
  if (!q && !favouritesOnly) return combis.filter(c => c.bank === bank);
  const favourites = new Set(data.favourites);
  return combis.filter(c => {
    if (favouritesOnly && !favourites.has(c.id)) return false;
    if (!q) return true;
    return [data.renames[c.id] ?? '', c.name, c.category, c.id].some(s => s.toLowerCase().includes(q));
  });
}
