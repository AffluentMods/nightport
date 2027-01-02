// What I've written of a new skill and not saved, kept while I look at another page.
export interface FreshSkill {
  /** What it should know how to do, in my words, for an AI to draft. */
  request: string;
  name: string;
  description: string;
}

let fresh: FreshSkill = { request: '', name: '', description: '' };

export const freshSkill = (): FreshSkill => fresh;
export const keepFresh = (next: FreshSkill): void => void (fresh = next);
export const dropFresh = (): void => keepFresh({ request: '', name: '', description: '' });
export const freshStarted = (): boolean => Object.values(fresh).some((v: string) => v.trim() !== '');

/** A skill's name as its folder and command have it: "Weekly report" as "weekly-report". */
export const slugOf = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
