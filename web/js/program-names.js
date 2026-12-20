// The "Read sound names from Korg" job (~85 s), shared by the Layers and Programs tabs: one read at a time, its
// progress and error kept here so every tab shows the same. Reads banks A–D and stores each as it arrives.
// Shape: createNamesReader({ getMidi, sysex, getData, setData }) -> { running, text, error, read(), subscribe(fn) }.

import { readProgramBanks } from './korg-live.js';
import { syncNames } from './korg-sync.js';
import { setProgramBank, setKorgBank, setKorgCategories } from './store.js';
import { BANKS, PROGRAM_BANKS } from './korg.js';

export const hasProgramNames = data => PROGRAM_BANKS.some(b => data?.programs?.[b]);

export function nameBanks(data, refresh = false) {
  return {
    combinations: BANKS.filter(b => refresh || !data.korg.banks[b]),
    programs: PROGRAM_BANKS.filter(b => refresh || !data.programs[b]),
  };
}

export function createNamesReader({ getMidi, sysex, getData, setData, timeouts = {} }) {
  const listeners = new Set();
  const notify = () => { for (const fn of [...listeners]) fn(); };
  const reader = {
    running: false,
    text: '',      // progress while running, or the error afterwards
    error: false,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async read({ combinations = [], programs = PROGRAM_BANKS } = {}) {
      if (!combinations.length && !programs.length) return;
      const midi = getMidi();
      if (reader.running || !midi || !sysex) return;
      reader.running = true;
      reader.error = false;
      reader.text = 'Checking the Korg…';
      notify();
      let error = 'something went wrong. Try again.';   // kept if the read throws
      try {
        const channel = midi.channel;
        if (combinations.length) {
          const result = await syncNames(midi, {
            channel, banks: combinations, timeouts,
            onProgress: text => { reader.text = text; notify(); },
            onCategories: names => setData(setKorgCategories(getData(), names)),
            onBank: (bank, list, date) => { setData(setKorgBank(getData(), bank, list, date)); notify(); },
          });
          if (result.error || !programs.length) { error = result.error; return; }
        }
        ({ error } = await readProgramBanks(midi, {
          channel, banks: programs, timeouts,
          onProgress: text => { reader.text = text; notify(); },
          onBank: (bank, names) => { setData(setProgramBank(getData(), bank, names, new Date().toISOString())); notify(); },
        }));
      } finally {
        reader.running = false;   // always: a stuck "running" would block every later read
        reader.text = error ? `Sound names not read: ${error}` : '';
        reader.error = Boolean(error);
        notify();
      }
    },
  };
  return reader;
}
