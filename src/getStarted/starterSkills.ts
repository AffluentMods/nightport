// What I build decides which skills are Always ready: three at most for each kind, since each one adds a
// line to every new chat. The rest stay on When it fits, where they cost nothing until a task asks. No React.
import type { Focus } from './recommend';

const FOR: Record<Focus, string[]> = {
  'phone-app': ['design-a-screen', 'store-screenshots', 'release-readiness'],
  website: ['design-a-screen', 'accessibility-check', 'clear-wording'],
  software: ['make-it-faster', 'refactor-safely', 'docs-in-sync'],
  'mobile-games': ['make-it-faster', 'design-a-screen', 'handoff'],
  roblox: ['make-it-faster', 'design-a-screen', 'handoff'],
  research: ['research-with-sources', 'clear-wording', 'ask-me-first'],
};

/** The skills that go with what I picked, each once. */
export function starterSkills(focus: Focus[]): string[] {
  return [...new Set(focus.flatMap((f) => FOR[f]))];
}

/**
 * What to change for these picks. Only a skill on When it fits is turned on: one I set to Off stays off,
 * and one that was Always ready already isn't Get started's to turn off later (`mine`).
 */
export function skillChanges(
  focus: Focus[],
  skills: { name: string; mode?: string | null }[],
  mine: string[],
): { on: string[]; off: string[]; mine: string[] } {
  const want = starterSkills(focus);
  const mode = new Map(skills.map((s) => [s.name, s.mode]));
  const on = want.filter((n) => mode.get(n) === 'fits');
  const off = mine.filter((n) => !want.includes(n) && mode.get(n) === 'always');
  const kept = mine.filter((n) => want.includes(n) && mode.get(n) === 'always');
  return { on, off, mine: want.filter((n) => on.includes(n) || kept.includes(n)) };
}

/** "design-a-screen" as it is shown: "Design a screen". */
export const skillTitle = (name: string): string => {
  const words = name.replaceAll('-', ' ');
  return words[0]!.toUpperCase() + words.slice(1);
};
