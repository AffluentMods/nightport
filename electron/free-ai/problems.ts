// What can go wrong with the free AI, each said once: one cause, one button (the approved screen "It did not work").
import type { FreeAiProblem, FreeAiProblemCode } from '../shared/free-ai';

/** Stops the work for good until somebody presses the button. Everything else is tried again. */
export class Stop extends Error {
  constructor(
    readonly code: FreeAiProblemCode,
    /** What the log gets. Never shown. */
    readonly detail = '',
    /** For `room`: what is needed and what is free, in bytes. */
    readonly space?: { needs: number; free: number },
  ) {
    super(detail || code);
  }
}

/** "5 GB", "1.9 GB", "300 MB": what a person compares, so in the units of the shop and not in GiB. */
export function inGb(bytes: number): string {
  if (bytes < 950_000_000) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  const gb = bytes / 1e9;
  return `${gb >= 9.95 ? Math.round(gb) : Number(gb.toFixed(1))} GB`;
}

export function problemOf(e: Stop): FreeAiProblem {
  const again = 'Try again';
  switch (e.code) {
    case 'room':
      return {
        code: e.code,
        title: 'There is not enough room',
        text: e.space
          ? `The private AI needs ${inGb(e.space.needs)} more and this computer has ${inGb(e.space.free)} free. What was downloaded so far is kept.`
          : 'The disk is full. What was downloaded so far is kept.',
        button: 'I made room, try again',
      };
    case 'notSigned':
      return {
        code: e.code,
        title: 'This download is not safe to open',
        text: 'It does not carry the signature of Ollama, the company that makes the program. Nightport did not open it and has deleted it.',
        button: 'Download it again',
      };
    case 'damaged':
      return {
        code: e.code,
        title: 'The download arrived damaged',
        text: 'It is not the file its maker published. Nightport did not open it and has deleted it.',
        button: 'Download it again',
      };
    case 'changed':
      return {
        code: e.code,
        title: 'The private AI is not what it was',
        text: 'Something on this computer changed its program since Nightport checked it, so Nightport did not start it. Get the program again: the AI itself is kept.',
        button: 'Get it again',
      };
    case 'missing':
      return {
        code: e.code,
        title: 'The download is not there',
        text: 'The address of its maker did not have the file. This can pass by itself. You can also get the program from its own page.',
        button: again,
      };
    case 'wontStart':
      return {
        code: e.code,
        title: 'The private AI did not start',
        text: 'Everything is downloaded, but the program did not answer. Starting the computer again often helps.',
        button: again,
      };
    case 'portTaken':
      return {
        code: e.code,
        title: 'Another program is in the way',
        text: 'Something else on this computer uses the place the private AI answers at (127.0.0.1:11434). Close it, then try again.',
        button: again,
      };
    case 'tooOld':
      return {
        code: e.code,
        title: 'Ollama on this computer is too old',
        text: 'This AI needs a newer version. Open Ollama and let it update, then try again.',
        button: again,
      };
    case 'notRemoved':
      return {
        code: e.code,
        title: 'Not everything could be removed',
        text: 'A file was still in use. Wait a moment, then remove it again.',
        button: 'Remove it again',
      };
    case 'other':
      return {
        code: e.code,
        title: 'The download stopped',
        text: 'It was tried several times and did not go on. What was downloaded so far is kept.',
        button: again,
      };
  }
}

const FULL = /no space left|not enough space|disk full|ENOSPC/i;
export const isFull = (e: unknown): boolean =>
  (e as NodeJS.ErrnoException)?.code === 'ENOSPC' || FULL.test(e instanceof Error ? e.message : String(e));
