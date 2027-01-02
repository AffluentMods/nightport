// What the free AI's parts say, out of its status. Kept apart from the parts so that it can be tested.
import type { FreeAiChoice, FreeAiSize, FreeAiStatus } from '../../electron/shared/free-ai';

export const SIZE_TITLE: Record<FreeAiSize, string> = { small: 'Small and quick', large: 'Larger and better' };
const SIZE_NEEDS: Record<FreeAiSize, string> = {
  small: 'Fits most computers',
  large: 'Needs a strong graphics card',
};

/** In the units of the shop, as problems.ts does: 1 GB is 1000 MB. */
const amount = (bytes: number): [string, string] => {
  if (bytes < 950_000_000) return [String(Math.round(bytes / 1e6)), 'MB'];
  const gb = bytes / 1e9;
  return [gb >= 9.95 ? String(Math.round(gb)) : String(Number(gb.toFixed(1))), 'GB'];
};
export const inGb = (bytes: number): string => amount(bytes).join(' ');

/** "1.9 of 5 GB", or "300 MB of 5 GB". */
export function soFar(received: number, total: number): string {
  const [here, a] = amount(received);
  const [all, b] = amount(total);
  return a === b || received === 0 ? `${here} of ${all} ${b}` : `${here} ${a} of ${all} ${b}`;
}

export function timeLeft(seconds: number | null): string {
  if (seconds === null) return '';
  if (seconds < 60) return 'Less than a minute left';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left`;
  return `About ${Math.round(minutes / 60)} hours left`;
}

/** The line under a size's name. */
export function aboutSize(c: FreeAiChoice): string {
  if (c.installed) return `Takes ${inGb(c.disk)}`;
  return `About ${Math.round(c.download / 1e9)} GB. ${c.fit === 'fits' ? SIZE_NEEDS[c.size] : c.why}`;
}

export function fitTag(c: FreeAiChoice, here: string): { text: string; tone: 'ok' | 'warn' | 'off' } {
  if (c.installed) return { text: `On this ${here}`, tone: 'ok' };
  if (c.fit === 'fits') return { text: `Fits this ${here}`, tone: 'ok' };
  if (c.fit === 'slow') return { text: `Slow on this ${here}`, tone: 'warn' };
  return c.fit === 'room'
    ? { text: 'Not enough room', tone: 'warn' }
    : { text: `Too big for this ${here}`, tone: 'off' };
}

/** The size to begin with: the one that is here, else the first that can be had. */
export function firstPick(choices: FreeAiChoice[]): FreeAiSize | null {
  const can = (c: FreeAiChoice) => c.fit === 'fits' || c.fit === 'slow';
  return (choices.find((c) => c.installed) ?? choices.find(can) ?? null)?.size ?? null;
}

/** What goes on, on the left above the bar; what belongs beside it is on the right. */
export function progressWords(s: FreeAiStatus): { left: string; right: string; note: string } {
  const left = soFar(s.received, s.total);
  const note = 'You can look around. Nightport tells you when it is ready, and carries on if the internet drops.';
  switch (s.state) {
    case 'waiting':
      return { left, right: 'Waiting for the internet', note: 'It goes on by itself once you are online.' };
    case 'paused':
      return { left, right: 'Paused', note: 'What was downloaded so far is kept.' };
    case 'byHand':
      return {
        left: 'Waiting for Ollama',
        right: '',
        note: 'Install Ollama, the free program that runs the AI, from its own page. Nightport sees when it is there and goes on by itself.',
      };
    case 'removing':
      return { left: 'Removing it', right: '', note: 'This takes a moment.' };
    default:
      if (s.step === 'check')
        return { left, right: 'Checking the download', note: 'Nightport makes sure it comes from its maker.' };
      if (s.step === 'start') return { left, right: 'Starting it', note };
      if (s.step === 'wake')
        return { left, right: 'Waking it up', note: 'The first time can take a few minutes. After that it is quick.' };
      return { left, right: timeLeft(s.secondsLeft), note };
  }
}

/** One line for a list: where it stands. */
export function shortState(s: FreeAiStatus): string {
  switch (s.state) {
    case 'working':
      if (s.step === 'wake') return 'Waking it up';
      return [`Downloading, ${soFar(s.received, s.total)}`, timeLeft(s.secondsLeft)].filter(Boolean).join('. ');
    case 'waiting':
      return `Waiting for the internet, ${soFar(s.received, s.total)}`;
    case 'paused':
      return `Paused, ${soFar(s.received, s.total)}`;
    case 'byHand':
      return 'Waiting for Ollama to be installed';
    case 'failed':
      return s.problem?.title ?? 'It did not work';
    case 'removing':
      return 'Removing it';
    case 'ready':
      return 'Ready. Works with no internet';
    case 'idle':
      return 'Free and private. Works with no internet';
  }
}
