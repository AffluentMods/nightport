// The words that differ between Windows, a Mac and Linux, in one place. What is true everywhere says "this computer"
// instead. tests/unit/system-words.test.ts finds a text that names Windows to somebody who doesn't have it.

export type System = 'windows' | 'mac' | 'linux';

export interface SystemWords {
  /** Where a folder opens. */
  files: string;
  /** Where deleted files go. */
  bin: string;
  /** What to look at when the microphone can't be used. */
  microphone: string;
  /** What the firewall may want, for a phone that reaches this computer. */
  firewall: string;
  /** The system's own voice typing, where there is a key for it in every text box. */
  voiceTyping: { title: string; tip: string } | null;
}

/**
 * In a phone's browser: the files are on a computer whose system the page isn't told, the microphone is the phone's.
 */
export const ELSEWHERE: SystemWords = {
  files: 'the file manager',
  bin: "your computer's Recycle Bin or Trash",
  microphone: 'Check that this browser may use it.',
  firewall: 'If your computer has a firewall, let Nightport through it on your own network.',
  voiceTyping: null,
};

const WORDS: Record<System, SystemWords> = {
  windows: {
    files: 'Explorer',
    bin: 'the Recycle Bin',
    microphone: 'Check that one is plugged in and that Windows lets apps use it.',
    firewall: 'Windows may ask once to let Nightport through its firewall: allow it on private networks.',
    voiceTyping: {
      title: 'Talk: press Win+H in the box (Windows voice typing)',
      tip: 'Press Win + H to talk; Windows types what you say into the box.',
    },
  },
  mac: {
    files: 'Finder',
    bin: 'the Trash',
    microphone:
      'Check that one is connected, and that Nightport is turned on in System Settings, Privacy & Security, Microphone.',
    firewall: 'Your Mac may ask whether Nightport may accept incoming connections: allow it.',
    voiceTyping: null,
  },
  linux: {
    files: 'the file manager',
    bin: 'the trash',
    microphone: "Check that one is plugged in and picked in this computer's sound settings.",
    firewall: 'If this computer has a firewall, let Nightport through it on your own network.',
    voiceTyping: null,
  },
};

/** From `navigator.platform` or `process.platform`. Anything else gets the plain words Linux has. */
export function systemFrom(platform: string): System {
  // First: "darwin" has a "win" in it.
  if (/mac|darwin|iphone|ipad/i.test(platform)) return 'mac';
  return /^win/i.test(platform) ? 'windows' : 'linux';
}

export const wordsFor = (system: System): SystemWords => WORDS[system];
