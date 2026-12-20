// Navigation helpers: step between combinations, filter the list, pick the label to show. Pure functions.

import { BANKS, combiId, parseCombiId } from './korg.js';

const TOTAL = BANKS.length * 128;

// Next/previous combination in Korg order, wrapping A127 -> B000 and C127 -> A000.
export function stepCombi(id, delta) {
  const { bank, number } = parseCombiId(id);
  const index = (BANKS.indexOf(bank) * 128 + number + delta + TOTAL) % TOTAL;
  return combiId(BANKS[Math.floor(index / 128)], index % 128);
}

// A synced bank shows what the Korg holds (which includes factory names nobody changed); the factory list is only a
// placeholder for banks not synced yet.
export function isSynced(bank, data) {
  return Boolean(data.korg?.banks?.[bank]);
}

function korgEntry(combi, data) {
  const { bank, number } = parseCombiId(combi.id);
  return data.korg?.banks?.[bank]?.combis[number] ?? null;
}

// True when the owner chose to play their edited version of this combination.
export function isMine(id, data) {
  return data.layers?.[id]?.use === 'mine';
}

// The name without the app's rename.
export function baseName(combi, data) {
  const k = korgEntry(combi, data);
  if (k) return k.name || combi.id;
  return combi.name || combi.id;
}

export function displayName(combi, data) {
  return data.renames[combi.id] || baseName(combi, data);
}

export function displayCategory(combi, data) {
  const k = korgEntry(combi, data);
  if (k) return data.korg.categories[k.category] ?? '';
  return combi.category ?? '';
}

// Without a query or favourites filter: that bank only. Otherwise: all banks, filtered. Order is never changed.
export function filterCombis(combis, { bank, query = '', favouritesOnly = false }, data) {
  const q = query.trim().toLowerCase();
  if (!q && !favouritesOnly) return combis.filter(c => c.bank === bank);
  const favourites = new Set(data.favourites);
  return combis.filter(c => {
    if (favouritesOnly && !favourites.has(c.id)) return false;
    if (!q) return true;
    return [data.renames[c.id] ?? '', baseName(c, data), displayCategory(c, data), c.id]
      .some(s => s.toLowerCase().includes(q));
  });
}
