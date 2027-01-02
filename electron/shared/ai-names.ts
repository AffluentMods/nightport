// What an AI is called in words that were written down earlier. Every screen takes today's names from
// PROVIDER_NAMES (types.ts). ChatGPT was called Codex before 2.0: what is saved stays as it is, and is shown in the
// new word. Codex is still the name of its program, so a sentence about that one keeps it.
import { PROVIDER_IDS, PROVIDER_NAMES, type ProviderId } from './types';

const OLD: Partial<Record<ProviderId, string>> = { codex: 'Codex' };

/** A line of Nightport's own as it was saved, in the words of today. What stands in quotes is a title or my words. */
export const inNewWords = (saved: string): string =>
  saved.replace(/"[^"\n]*"|(?<![\w./@-])Codex\b(?! (?:app|CLI|program)\b| isn['’]t installed|[./-]\w)/g, (m) =>
    m === 'Codex' ? PROVIDER_NAMES.codex : m,
  );

/** An AI's name as it was saved, "Codex (Work)", by its name of today. The account's own name stays. */
export const nameOfToday = (saved: string): string => saved.replace(/^Codex(?=$|,| \()/, PROVIDER_NAMES.codex);

/** Which AI a saved name means, by its name now or before. */
export const providerCalled = (name: string | null): ProviderId | null =>
  PROVIDER_IDS.find((p) => PROVIDER_NAMES[p] === name || OLD[p] === name) ?? null;

/** The names a search finds an AI by: its own, and the one it had. */
export const searchNames = (p: ProviderId): string => [PROVIDER_NAMES[p], OLD[p]].filter(Boolean).join(' ');
