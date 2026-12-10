// The public edition never names its first owner. In this repository the person the app works
// for is written by a personal handle, in comments, in what models are told and in a few on-screen
// lines. For the public build (a Vite plugin, edition.config.ts) and the public repository
// (export-public.mjs) every such mention becomes "the user".
//
// One thing is left as it is: the fixed id that messages from the person are stored under. It is
// a value in every existing database (and in the first migration's CHECK), always written as a
// quoted token, never shown, and renaming it is a database migration of its own.

// Spelled in two parts so this file doesn't hold the word it removes.
const NAME = ['affl', 'uent'].join('');

/** The id as code writes it: 'x', "x" or `x`, and nothing else inside the quotes. */
const QUOTED_ID = new RegExp(`(['"\`])${NAME}\\1`, 'g');
/** The same, where the line says the value is shown to someone (a label, not an id): `// shown`. */
const QUOTED_SHOWN = new RegExp(`(['"\`])${NAME}\\1(?=[^\\n\\r]*// shown)`, 'g');
/** An object key in code: the id again, as a property name at the start of a line. */
const KEY = new RegExp(`(^|\\n)([ \\t]*)${NAME}(?=:[ \\t])`, 'g');
// The handle, any capital, with 's or a bare s (a typo'd possessive); never the company's name.
// It may follow an escape in a string ("...\\nname's note"), where there is no word boundary.
const MENTION = new RegExp(`(?:(?<=\\\\[nrt])|\\b)(${NAME})('s|s)?\\b(?![ -]?(?:labs|mods))`, 'gi');
const HOLD = '\u0000ID\u0000';

// The owner's other projects turn up as examples (in comments, in what tools tell a model, in
// tests). Each becomes a made-up name. Spelled in parts, like the handle.
const j = (...parts) => parts.join('');
const PROJECTS = [
  [j('Ze', 'st', 'SS', 'H'), 'Skylark'],
  [j('ze', 'st', 'ss', 'h'), 'skylark'],
  [j('Rec', 'ipe', 'Spe', 'llbook'), 'PantryPlanner'],
  [j('rec', 'ipe', 'spe', 'llbook'), 'pantryplanner'],
  [j('Dun', 'geon', 'Wi', 'th', 'Fri', 'ends'), 'HarborGame'],
  [j('Ear', 'loom'), 'Lanternfish'],
  [j('ear', 'loom'), 'lanternfish'],
  [j('Ze', 'st'), 'Sky'],
  [j('ze', 'st'), 'sky'],
];
const PROJECT_WORD = new RegExp(PROJECTS.map(([from]) => from).join('|'), 'g');
/** One written as two words, however they are spaced: its spacing and capitals are kept. */
const TWO_WORDS = new RegExp(`\\b(${j('r', 'ec', 'ipe')})(\\s+)(${j('s', 'pe', 'llbook')})\\b`, 'gi');
const PROJECT_ANY = new RegExp([...PROJECTS.map(([from]) => from), TWO_WORDS.source].join('|'), 'i');
const toMadeUp = new Map(PROJECTS);
const cased = (like, word) => (like[0] === like[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word);

/** The text with every mention of the handle and of the owner's projects made neutral. The quoted id is left alone. */
export function neutralWords(input) {
  const text = PROJECT_ANY.test(input)
    ? input
        .replace(TWO_WORDS, (_m, a, gap, b) => `${cased(a, 'pantry')}${gap}${cased(b, 'planner')}`)
        .replace(PROJECT_WORD, (m) => toMadeUp.get(m) ?? m)
    : input;
  if (!text.toLowerCase().includes(NAME)) return text;
  const held = text
    .replace(QUOTED_SHOWN, (_m, q) => `${q}the user${q}`)
    .replace(QUOTED_ID, (_m, q) => `${q}${HOLD}${q}`)
    .replace(KEY, (_m, start, indent) => `${start}${indent}${HOLD}`);
  // Always the same words for the same text: code and its tests are rewritten alike, so a string
  // one builds and the other expects must come out identical. A capital only where there was one.
  const out = held.replace(MENTION, (_m, name, tail) => {
    const capital = name[0] !== name[0].toLowerCase();
    return `${capital ? 'The user' : 'the user'}${tail ?? ''}`;
  });
  return out.split(HOLD).join(NAME);
}

/** Mentions left after neutralWords (there should be none): line numbers, never the text. */
export function leftoverMentions(text) {
  const lines = text.replace(QUOTED_ID, '').replace(KEY, '$1$2').split(/\r?\n/);
  const found = [];
  lines.forEach((line, i) => {
    // The company (its legal name, its site and its GitHub name) is not the person.
    const rest = line.replace(new RegExp(`${NAME}[ -]?(labs|mods)`, 'gi'), '');
    if (new RegExp(`${NAME}`, 'i').test(rest) || PROJECT_ANY.test(line)) found.push(i + 1);
  });
  return found;
}

/**
 * A Vite plugin for the public build: project source only, before anything else reads it. Never
 * the migrations: each is checksummed against what an existing database ran, so their text
 * (two comments use the handle) can't change.
 */
export function neutralWordsPlugin() {
  return {
    name: 'nightport-neutral-words',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('node_modules') || !/\.(ts|tsx|mts|css|html)(\?.*)?$/.test(id)) return null;
      const out = neutralWords(code);
      return out === code ? null : { code: out, map: null };
    },
  };
}
