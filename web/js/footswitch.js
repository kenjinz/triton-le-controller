// Footswitch "learn": bind whatever MIDI message a footswitch produces to Next / Previous. Pure functions.
//
// A footswitch plugged into the Korg's pedal jack is reported on the Korg's MIDI OUT, but what it sends depends on
// the Korg's Global "Foot Switch Assign" setting, which can't be read from this keyboard. So instead of guessing, the
// app listens for one press and remembers the message:
//   - a Control Change (switch assigned to a controller, or a USB MIDI foot controller): the Korg's sound is not
//     changed by the switch, the app picks the next step;
//   - a Program Change (switch assigned to Program Up/Down): the Korg has already moved to the neighbouring
//     combination, the app immediately sends the step from the song instead, so the song order wins.

const CC = 0xB0;
const PC = 0xC0;
// Bank Select comes before a Program Change; channel-mode messages (120+) are not switches.
const IGNORED_CC = new Set([0, 32]);

// CCs that also change the Korg's own sound when pressed.
const SIDE_EFFECTS = {
  64: 'This is the damper (sustain) pedal: it also holds notes on the Korg while pressed.',
  66: 'This is sostenuto: it also holds notes on the Korg while pressed.',
  67: 'This is the soft pedal: it also changes the Korg’s sound while pressed.',
};

// The binding for the first message of a press, or null if the message can't come from a switch.
export function learnBinding(bytes) {
  const [status, data1 = 0, data2 = 0] = bytes;
  const type = status & 0xF0;
  const channel = (status & 0x0F) + 1;
  if (type === CC && !IGNORED_CC.has(data1) && data1 < 120) {
    // A press normally sends 127; with reversed polarity it sends 0. Whatever came first is "pressed".
    return { kind: 'cc', channel, cc: data1, downHigh: data2 >= 64 };
  }
  if (type === PC) return { kind: 'pc', channel };
  return null;
}

// True when `bytes` is a press of the bound switch (the release of a CC switch is not a press).
export function isPress(binding, bytes) {
  if (!binding) return false;
  const [status, data1 = 0, data2 = 0] = bytes;
  if ((status & 0x0F) + 1 !== binding.channel) return false;
  const type = status & 0xF0;
  if (binding.kind === 'cc') return type === CC && data1 === binding.cc && (data2 >= 64) === binding.downHigh;
  if (binding.kind === 'pc') return type === PC;
  return false;
}

export function describeBinding(binding) {
  if (!binding) return 'Not set';
  if (binding.kind === 'pc') return `Program Change, ch ${binding.channel}`;
  return `CC#${binding.cc}, ch ${binding.channel}`;
}

export function bindingNote(binding) {
  if (!binding) return '';
  if (binding.kind === 'pc') {
    return 'The Korg’s switch is set to change the program itself. The app sends the song’s step right after it, '
      + 'so you may hear a very short blip of the neighbouring sound.';
  }
  return SIDE_EFFECTS[binding.cc] ?? '';
}

export function normalizeBinding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const channel = Number.isInteger(raw.channel) && raw.channel >= 1 && raw.channel <= 16 ? raw.channel : null;
  if (!channel) return null;
  if (raw.kind === 'pc') return { kind: 'pc', channel };
  if (raw.kind === 'cc' && Number.isInteger(raw.cc) && raw.cc >= 0 && raw.cc < 120 && !IGNORED_CC.has(raw.cc)) {
    return { kind: 'cc', channel, cc: raw.cc, downHigh: raw.downHigh !== false };
  }
  return null;
}

// Short human-readable form of any MIDI message, for the "last MIDI received" line.
export function describeMessage(bytes) {
  const [status, d1 = 0, d2 = 0] = bytes;
  const ch = (status & 0x0F) + 1;
  switch (status & 0xF0) {
    case 0x80: return `Note off ${d1}, ch ${ch}`;
    case 0x90: return d2 ? `Note on ${d1}, ch ${ch}` : `Note off ${d1}, ch ${ch}`;
    case CC: return `CC#${d1} = ${d2}, ch ${ch}`;
    case PC: return `Program Change ${d1}, ch ${ch}`;
    case 0xE0: return `Pitch bend, ch ${ch}`;
    default: return [...bytes].map(b => b.toString(16).padStart(2, '0')).join(' ');
  }
}
