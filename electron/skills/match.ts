// Finding the right skill without asking a model: a word search over names, what they do and when they
// run (the `skills` tool and the Skills page), and a strict match of what I typed against the words
// that ask for a skill (the one line a message gets). Runs on this PC and costs nothing. Pure.

export interface Findable {
  name: string;
  title: string;
  description: string;
  /** Phrases that ask for it; none for skills that didn't come with Nightport. */
  asks: readonly string[];
}

/** Words that say nothing about which skill is meant. */
const COMMON = new Set(
  (
    'a an and are as at be been but by can could did do does for from get give go had has have he her how i if in into is it its ' +
    'just let like make me my need no not of on one or our out please she should so some than that the their them then there ' +
    'these they this to up us use used user users using want was we were what when where which who why will with would you your ' +
    'skill skills task tasks work works working any all also about after before'
  ).split(' '),
);

/** One word in its plain form, so tests, tested and testing are all "test". Rough, and the same on both sides. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && /(?:ch|sh|ss|x)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  // "stopp" and "stop", "release" and "releas" (from "releasing") meet in the middle.
  if (w.length > 3 && w.at(-1) === w.at(-2) && !/[sl]/.test(w.at(-1)!)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** The words of a text, in order: lower case, plain form, apostrophes dropped (doesn't: doesnt). */
export const wordsOf = (text: string): string[] =>
  (
    text
      .toLowerCase()
      .replace(/['\u2019]/g, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map(stem);

const COMMON_STEMS = new Set([...COMMON].map(stem));

interface Indexed<T extends Findable> {
  skill: T;
  /** How much a word says about this skill, from where it stands. */
  weight: Map<string, number>;
  asks: string[][];
}

export interface SkillIndex<T extends Findable> {
  entries: Indexed<T>[];
  /** In how many skills a word is found. */
  seen: Map<string, number>;
}

export function indexSkills<T extends Findable>(skills: readonly T[]): SkillIndex<T> {
  const seen = new Map<string, number>();
  const entries = skills.map((skill) => {
    const weight = new Map<string, number>();
    const put = (text: string, w: number) => {
      for (const word of wordsOf(text))
        if (!COMMON_STEMS.has(word)) weight.set(word, Math.max(weight.get(word) ?? 0, w));
    };
    put(skill.description, 1);
    for (const a of skill.asks) put(a, 2);
    put(`${skill.name} ${skill.title}`, 3);
    for (const word of weight.keys()) seen.set(word, (seen.get(word) ?? 0) + 1);
    return { skill, weight, asks: skill.asks.map(wordsOf).filter((p) => p.length > 0) };
  });
  return { entries, seen };
}

/** The skills that fit a search best, best first. A word that few skills have counts for more. */
export function searchSkills<T extends Findable>(index: SkillIndex<T>, query: string, limit = 5): T[] {
  const words = [...new Set(wordsOf(query))].filter((w) => !COMMON_STEMS.has(w));
  if (!words.length) return [];
  const total = index.entries.length;
  const scored = index.entries.flatMap(({ skill, weight }) => {
    let score = 0;
    let hits = 0;
    for (const w of words) {
      let at = weight.get(w) ?? 0;
      // Half a word typed ("access") finds the whole one, for less.
      if (!at && w.length >= 3) for (const [k, v] of weight) if (k.startsWith(w)) at = Math.max(at, v * 0.6);
      if (!at) continue;
      hits += 1;
      score += at * Math.log(1 + total / (index.seen.get(w) ?? 1));
    }
    return hits ? [{ skill, score: score * (hits / words.length) }] : [];
  });
  return scored
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, limit)
    .map((s) => s.skill);
}

/** Only the start of a message says what is wanted; the rest is usually pasted. */
const LOOKED_AT = 600;

/** What I wrote myself, without the code, quotes and pasted blocks in it. */
export const ownWords = (text: string): string =>
  text
    .replace(/```[\s\S]*?(?:```|$)/g, ' . ')
    .replace(/<([a-z][\w-]*)[^>]*>[\s\S]*?<\/\1>/gi, ' . ')
    .replace(/^\s*>.*$/gm, ' . ')
    .replace(/https?:\/\/\S+/g, ' ')
    .slice(0, LOOKED_AT);

/** How well a phrase is said here: its words in order with at most two others between each. 0 when it isn't. */
function said(phrase: readonly string[], words: readonly string[]): number {
  for (let start = words.indexOf(phrase[0]!); start >= 0; start = words.indexOf(phrase[0]!, start + 1)) {
    let at = start;
    let ok = true;
    for (const p of phrase.slice(1)) {
      const next = words.slice(at + 1, at + 4).indexOf(p);
      if (next < 0) {
        ok = false;
        break;
      }
      at += next + 1;
    }
    if (ok) return phrase.length;
  }
  return 0;
}

const NEGATED = new Set(
  ["don't", 'dont', 'not', 'no', 'without', 'skip', 'never'].map((w) => stem(w.replace("'", ''))),
);

/**
 * The one skill a message clearly asks for, or null. Strict on purpose: a wrong hint costs more than a
 * missed one, since every model can still look for a skill itself.
 *  - "/name" at the start names it outright (whole: also for a skill that is switched off).
 *  - One of its phrases, in one sentence, and not after "don't".
 *  - For skills without phrases (the vault's own): every word of a name of two or more words.
 *  `suits` leaves out skills that are for another kind of project; naming one with "/name" still works.
 *  `near`: of two that fit equally well, the one with more of it is meant.
 */
export function fittingSkill<T extends Findable>(
  index: SkillIndex<T>,
  message: string,
  suits: (skill: T) => boolean = () => true,
  near: (skill: T) => number = () => 0,
): { skill: T; asked: boolean } | null {
  const slash = /^\s*\/([a-z0-9][a-z0-9-]*)(?=\s|$)/i.exec(message)?.[1]?.toLowerCase();
  if (slash) {
    const named = index.entries.find((e) => e.skill.name.toLowerCase() === slash);
    return named ? { skill: named.skill, asked: true } : null;
  }
  const sentences = ownWords(message)
    .split(/[.!?;\n]+/)
    .map(wordsOf)
    .filter((s) => s.length > 0);
  let best: { skill: T; score: number; asked: boolean } | null = null;
  let tie = false;
  for (const { skill, asks } of index.entries) {
    if (!suits(skill)) continue;
    const phrases = asks.length ? asks : [wordsOf(skill.name)].filter((p) => p.length > 1);
    let score = 0;
    for (const words of sentences)
      for (const p of phrases) {
        const n = said(p, words);
        if (!n) continue;
        const first = words.indexOf(p[0]!);
        if (words.slice(Math.max(0, first - 3), first).some((w) => NEGATED.has(w))) continue;
        // A longer phrase is surer; so is one near the start of the message.
        score = Math.max(score, n + (words === sentences[0] ? 0.5 : 0));
      }
    if (!score) continue;
    const closer = best && score === best.score ? near(skill) - near(best.skill) : 0;
    if (!best || score > best.score || closer > 0) {
      best = { skill, score, asked: false };
      tie = false;
    } else if (score === best.score && closer === 0) tie = true;
  }
  // Two that fit equally well: say nothing, and leave it to the model.
  return best && !tie ? { skill: best.skill, asked: false } : null;
}
