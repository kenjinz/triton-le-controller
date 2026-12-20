// What the Korg plays as far as this session knows, as a label: "A001 Piano Pad", "Program B036 Slow Choir ST", or
// null. Pure.

import { PROGRAM_BANKS } from './korg.js';
import { displayName } from './nav.js';
import { programLabel } from './layers.js';

export function playingLabel(selection, data, combis) {
  if (selection.mode === 'program' && selection.currentProgram) {
    const { bank, number } = selection.currentProgram;
    return `Program ${programLabel(PROGRAM_BANKS.indexOf(bank), number, data.programs)}`;
  }
  if (selection.current) {
    const combi = combis.find(c => c.id === selection.current);
    return combi ? `${combi.id} ${displayName(combi, data)}` : selection.current;
  }
  return null;
}
