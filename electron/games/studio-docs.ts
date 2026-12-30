// The design notes of a game, as files in its own project (docs/game): what the specialists read before they work,
// and where what was decided is written down. They begin as drafts with what can be seen from the project itself: no
// model is asked, and nothing is made up. Only new files are ever written. No Electron imports.
import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { ENGINE_NAMES } from '../shared/game';
import type { StudioDocId } from '../shared/game-studio';
import type { BrainCardType } from '../shared/types';
import { redactText } from '../store/redact';
import { frontMatter } from '../vault/markdown';
import type { FoundGame } from './detect';

/** Where they are, from the project's folder. */
export const DOCS_DIR = 'docs/game';
export const SOURCES_FILE = `${DOCS_DIR}/sources.md`;
export const docFile = (id: StudioDocId) => `${DOCS_DIR}/${id}.md`;

interface Doc {
  title: string;
  type: BrainCardType;
  /** What belongs in it, one line each. */
  holds: readonly string[];
  /** Which notes the project has already belong to it, by path or title, and which sections of any of them. */
  like: RegExp;
  /** More words that say it in a section's heading, where a whole note is seldom called that. */
  part?: RegExp;
}

export const DOCS: Record<StudioDocId, Doc> = {
  vision: {
    title: 'Vision and direction',
    type: 'project',
    holds: [
      'The game in one sentence, and who it is for',
      'What the player does over and over, and why it is worth it',
      'What it must never become',
    ],
    like: /\b(vision|gdd|game[-_ ]?design|concept|pitch|overview|pillars?)\b/i,
    part: /\b(identity|core loop|goals?|non-goals?|audience|elevator)\b/i,
  },
  'art-style': {
    title: 'Art style and references',
    type: 'rule-card',
    holds: ['The look in a few words, with pictures to compare to', 'Shapes, colours and light', 'What does not fit'],
    like: /\b(art|style|visuals?|moodboard|look)\b/i,
  },
  mechanics: {
    title: 'Gameplay mechanics',
    type: 'project',
    holds: ['Each thing the player can do, and its rules', 'Where its numbers are kept', 'How they work together'],
    like: /\b(mechanics?|gameplay|combat|systems?|controls?|abilit(y|ies)|game rules)\b/i,
  },
  world: {
    title: 'World and lore',
    type: 'project',
    holds: ['The places, and how they connect', 'What happened there', 'Names that are settled'],
    like: /\b(world|lore|story|levels?|maps?|narrative|quests?)\b/i,
  },
  characters: {
    title: 'Characters',
    type: 'project',
    holds: ['Who they are and what they want', 'How each looks, moves and speaks', 'What each does in play'],
    like: /\b(characters?|enem(y|ies)|npcs?|bosses|cast)\b/i,
    part: /\b(creatures?|monsters?)\b/i,
  },
  architecture: {
    title: 'Technical architecture',
    type: 'project',
    holds: ['The parts of the code and what each is for', 'Where a new feature goes', 'What must not depend on what'],
    like: /\b(architecture|technical|tech|structure|readme|agents|claude|contributing|setup)\b/i,
    part: /\b(modules?|codebase|code (structure|layout|map)|folders?|networking|save files?|how to build|build(ing)? (and|&)|repo(sitory)?|where things are)\b/i,
  },
  budgets: {
    title: 'Performance budgets',
    type: 'rule-card',
    holds: [
      'The weakest device it has to run well on, and its frame rate',
      'Frame time, memory, triangles, draw calls and texture sizes',
      'How each is measured',
    ],
    like: /\b(performance|budgets?|optimi[sz]ation|profiling|fps)\b/i,
    part: /\b(hardware|frame ?(rate|time)|memory|draw calls)\b/i,
  },
  assets: {
    title: 'Asset requirements',
    type: 'rule-card',
    holds: [
      'Formats, scale, pivots and names',
      'What is still needed, and who makes it',
      'Where each came from, and its licence',
    ],
    like: /\b(assets?|credits|licen[cs]es?|naming|pipeline)\b/i,
    part: /\b(provenance|textures?|models|sounds?|audio)\b/i,
  },
  decisions: {
    title: 'Accepted decisions',
    type: 'adr',
    holds: ['What was decided, when and why, newest first', 'What it replaced'],
    like: /\b(decisions?|adrs?|handoff|changelog)\b/i,
  },
  rejected: {
    title: 'Rejected approaches',
    type: 'adr',
    holds: ['What was tried or proposed and turned down, and why', 'What would have to change to look at it again'],
    like: /\b(rejected|post ?mortem|lessons|retro)\b/i,
    part: /\b(deferred|abandoned|dropped|turned down|out of scope|won'?t do)\b/i,
  },
  'known-issues': {
    title: 'Known issues',
    type: 'note',
    holds: ['What is broken, and how to see it', 'What was tried', 'What is left as it is on purpose'],
    like: /\b(issues?|bugs?|todo|known)\b/i,
    part: /\b(not (yet )?(proven|tested|done)|limitations?|broken|open questions?|blockers?|still open)\b/i,
  },
};

export interface FoundNote {
  /** From the project's folder, with forward slashes. */
  path: string;
  title: string;
  /** Its sections, in its order, without the one that is its title. */
  sections: readonly NoteSection[];
  /** What stands under its title, before the first section. */
  opening: string;
  /** The day it was last written, "2026-12-28". */
  day: string;
}

export interface NoteSection {
  /** Its heading, after the heading it stands under: "Weapons > Reloading". */
  title: string;
  heading: string;
  level: number;
  /** Where a link to it goes, as GitHub and most editors have it. */
  anchor: string;
  /** Counted from 1. */
  line: number;
  /** How it begins, in a line. Empty when there is no text, or when it may hold a secret. */
  begins: string;
}

const SKIP =
  /^(\..*|node_modules|Library|Intermediate|Saved|Binaries|DerivedDataCache|Temp|Logs|Builds?|obj|bin|dist|out|Engine|Content|vendor|ThirdParty|Packages|Plugins|addons)$/i;
const MAX_DIRS = 200;
const MAX_NOTES = 60;

/** The notes the project has already: Markdown and text files near the top. Read only, and never one that's denied. */
export function findNotes(root: string, denied: (abs: string) => boolean): FoundNote[] {
  const out: FoundNote[] = [];
  let level = [''];
  let looked = 0;
  for (let depth = 0; depth <= 3 && level.length; depth++) {
    const next: string[] = [];
    for (const rel of level) {
      if (++looked > MAX_DIRS || out.length >= MAX_NOTES) return out;
      let names: Dirent[] = [];
      try {
        names = readdirSync(path.join(root, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of names.sort((a, b) => a.name.localeCompare(b.name))) {
        const at = rel ? `${rel}/${d.name}` : d.name;
        // Not a link: it could lead anywhere.
        if (d.isDirectory()) {
          if (!SKIP.test(d.name) && at.toLowerCase() !== DOCS_DIR) next.push(at);
        } else if (
          d.isFile() &&
          /\.(md|markdown|txt)$/i.test(d.name) &&
          !/^(cmakelists|requirements|license)/i.test(d.name)
        ) {
          const abs = path.join(root, at);
          if (out.length < MAX_NOTES && !denied(abs)) out.push({ path: at, ...readNote(abs, d.name) });
        }
      }
    }
    level = next;
  }
  return out;
}

const MAX_SIZE = 1_000_000;
const MAX_SECTIONS = 400;
const MAX_WORDS = 200;

/** What a line may give away that isn't shaped like a key: "Password: hunter2". */
const SECRET =
  /\b(pass(word|wd|phrase|code)?|pwd|pin|secret|token|bearer|credentials?|(api|access|private|signing|license|product)[ _-]?key)\b[^\n]{0,20}?[:=]\s*\S|\bpassword is\b|:\/\/[^\s/:@]+:[^\s/@]+@|-----BEGIN /i;
/** A section that is called this is never quoted, whatever its lines look like. */
const SECRET_PLACE =
  /\b(pass(words?|phrases?|codes?)|credentials?|secrets?|tokens?|log-?ins?|(api|access|signing|license) keys?)\b/i;
const mayHoldSecret = (text: string) => SECRET.test(text) || redactText(text).redacted;

/** Markdown as plain words: a link in it would lead nowhere from another folder. */
const plain = (text: string) =>
  text
    .replace(/<!--.*?-->|<\/?[a-z][^>]*>/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|[`[\]|]/g, '')
    .replace(/(^|\s)\*(\S[^*]*)\*(?=\s|[.,:;!?]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, '')}...`;

/** A heading's anchor as GitHub makes it; the second of the same name gets "-1". */
function anchorOf(heading: string, used: Map<string, number>): string {
  const slug = heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
  const n = used.get(slug) ?? 0;
  used.set(slug, n + 1);
  return n ? `${slug}-${n}` : slug;
}

/** A note's title, its sections and how each begins. One that can't be read is there by its name alone. */
function readNote(abs: string, name: string): Omit<FoundNote, 'path'> {
  const none = { title: name, sections: [], opening: '', day: '' };
  try {
    const at = statSync(abs);
    const day = at.mtime.toISOString().slice(0, 10);
    if (at.size > MAX_SIZE) return { ...none, day };
    return { ...none, day, ...parseNote(readFileSync(abs, 'utf8'), name) };
  } catch {
    return none;
  }
}

export function parseNote(text: string, name: string): Pick<FoundNote, 'title' | 'sections' | 'opening'> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let from = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (end > 0) from = end + 1;
  }
  const used = new Map<string, number>();
  const sections: (NoteSection & { body: string[]; hidden: boolean })[] = [];
  const opening = { body: [] as string[], hidden: false };
  let title: string | null = null;
  let fence: string | null = null;
  let comment = false;
  /** The headings this one stands under. */
  let above: { level: number; heading: string }[] = [];
  let here: { body: string[]; hidden: boolean } = opening;
  for (let i = from; i < lines.length; i++) {
    // Longer than anything a person writes in a line: the rest of it is data.
    const line = lines[i]!.slice(0, 2000);
    // One line that may give something away, and nothing of its section is quoted, whichever line it is on.
    if (mayHoldSecret(line)) here.hidden = true;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length)) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    if (comment || /^\s*<!--/.test(line)) {
      comment = !line.includes('-->');
      continue;
    }
    const m = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) {
      // Tables, pictures and rules say nothing in half a line.
      if (line.trim() && !/^\s*(\||!\[|[-*_=]{3,}\s*$)/.test(line) && here.body.join(' ').length < MAX_WORDS * 2)
        here.body.push(line.replace(/^\s*(>\s*)*([-*+]|\d+[.)])?\s+(\[[ x]\]\s+)?|^>\s*/i, ''));
      continue;
    }
    const level = m[1]!.length;
    const anchor = anchorOf(m[2]!, used);
    const heading = cut(plain(m[2]!), 100);
    if (level === 1 && title === null && !sections.length && heading) {
      title = heading;
      here = opening;
      continue;
    }
    above = above.filter((a) => a.level < level);
    const under = above.at(-1);
    above.push({ level, heading });
    here = { body: [], hidden: above.some((a) => SECRET_PLACE.test(a.heading)) };
    if (!heading || mayHoldSecret(m[2]!) || sections.length >= MAX_SECTIONS) continue;
    const next = {
      title: under && !mayHoldSecret(under.heading) ? `${under.heading} > ${heading}` : heading,
      heading,
      level,
      anchor,
      line: i + 1,
      begins: '',
      ...here,
    };
    sections.push(next);
    here = next;
  }
  const begins = (x: { body: string[]; hidden: boolean }) => (x.hidden ? '' : cut(plain(x.body.join(' ')), MAX_WORDS));
  return {
    title: title && !mayHoldSecret(title) ? title : name,
    opening: begins(opening),
    sections: sections.map(({ body, hidden, ...x }) => ({ ...x, begins: begins({ body, hidden }) })),
  };
}

/** From docs/game to a file of the project. What would end the link, or start its anchor, is written out. */
const hrefOf = (n: FoundNote) =>
  `../../${encodeURI(n.path).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
const link = (n: FoundNote) => `[${n.title}](${hrefOf(n)}) (${n.path}${n.day ? `, last changed ${n.day}` : ''})`;
const sectionLink = (n: FoundNote, s: NoteSection) =>
  `- [${s.title}](${hrefOf(n)}#${encodeURIComponent(s.anchor)}), line ${s.line}`;

const NOTES_SHOWN = 8;
const SECTIONS_OF_ONE = 6;
const SECTIONS_SHOWN = 16;

export interface Related {
  note: FoundNote;
  /** The sections about it, or the first ones of a note that is about it as a whole. */
  sections: NoteSection[];
  /** How many more there are. */
  more: number;
}

/** What the notes the project has already say about a topic: the ones that are about it first, then parts of others. */
export function relatedNotes(id: StudioDocId, notes: readonly FoundNote[]): Related[] {
  const { like, part } = DOCS[id];
  const whole = (n: FoundNote) => like.test(n.path.replace(/[/_.-]/g, ' ')) || like.test(n.title);
  const found = notes.map((note) => {
    // By its own heading: under a chapter that fits, only the chapter is named, not each part of it.
    const about = note.sections.filter((s) => like.test(s.heading) || part?.test(s.heading));
    const all = whole(note);
    return { note, all, about: about.length ? about : all ? note.sections.filter((s) => s.level <= 2) : [] };
  });
  // The same words under two names (AGENTS.md and CLAUDE.md) are read once.
  const seen = new Set<string>();
  const once = ({ note }: { note: FoundNote }) => {
    if (!note.opening && !note.sections.length) return true;
    const key = JSON.stringify([note.title, note.opening, note.sections]);
    return !seen.has(key) && Boolean(seen.add(key));
  };
  let room = SECTIONS_SHOWN;
  return [...found.filter((f) => f.all), ...found.filter((f) => !f.all && f.about.length)]
    .filter(once)
    .slice(0, NOTES_SHOWN)
    .map(({ note, about }) => {
      const sections = about.slice(0, Math.min(SECTIONS_OF_ONE, room));
      room -= sections.length;
      return { note, sections, more: about.length - sections.length };
    });
}

function relatedText({ note, sections, more }: Related): string {
  return [
    `### ${link(note)}`,
    // Quoted line by line, so nothing in it can pass for a heading or a word of this draft.
    ...(note.opening && !sections.length ? [`> ${note.opening}`] : []),
    ...(sections.length
      ? [
          [
            ...sections.map((s) => sectionLink(note, s) + (s.begins ? `\n  > ${s.begins}` : '')),
            ...(more > 0 ? [`- ${more} more ${more === 1 ? 'section' : 'sections'} in that file`] : []),
          ].join('\n'),
        ]
      : []),
  ].join('\n\n');
}

function facts(id: StudioDocId, game: FoundGame | null): string[] {
  if (!game) return [];
  const on = [game.vr ? 'a headset' : '', game.android ? 'Android' : ''].filter(Boolean);
  if (id === 'architecture')
    return [
      `- Made with ${ENGINE_NAMES[game.engine]}${game.version ? ` ${game.version}` : ''}.`,
      ...(game.engine === 'unreal' ? [`- ${game.code ? 'It has C++ of its own.' : 'Blueprints only, no C++.'}`] : []),
      ...(on.length ? [`- Set up for ${on.join(' and ')}.`] : []),
      ...(game.engine === 'unreal' && game.tests.length
        ? [`- Its automated tests are called ${game.tests.slice(0, 5).join(', ')}.`]
        : []),
    ];
  if (id === 'budgets' && on.length) return [`- It is set up for ${on.join(' and ')}, so that is what to measure on.`];
  return [];
}

/** A design note as it starts: a draft with what is known, and what belongs in it. */
export function docText(id: StudioDocId, game: FoundGame | null, notes: readonly FoundNote[]): string {
  const doc = DOCS[id];
  const near = relatedNotes(id, notes);
  const known = facts(id, game);
  return [
    `${frontMatter({ id: `game-${id}`, type: doc.type, domain: 'game', status: 'draft' })}# ${doc.title}`,
    'This is a draft. Nobody has filled it in yet: the studio lead does, from the project as it is, and asks the owner of the game what only they know.',
    ['## What belongs here', ...doc.holds.map((h) => `- ${h}`)].join('\n'),
    ...(known.length ? [['## Seen in the project', ...known].join('\n')] : []),
    ...(near.length
      ? [
          '## Read these first',
          'Found by their headings in the notes this project has already. The quotes are how each part began when this draft was made, not something decided here: read the file, which is the one that counts.',
          ...near.map(relatedText),
        ]
      : notes.length
        ? [
            '## Read these first',
            `No heading in this project's own notes names this, so look through them: ${notes
              .slice(0, 6)
              .map((n) => `[${n.path.replace(/[[\]|]/g, '')}](${hrefOf(n)})`)
              .join(', ')}${notes.length > 6 ? ` and ${notes.length - 6} more` : ''}.`,
          ]
        : []),
    '## Settled\n\nNothing yet.\n',
  ].join('\n\n');
}

/** Where the project's own notes are. They stay where they are, and stay the ones that count. */
export function sourcesText(notes: readonly FoundNote[]): string {
  return [
    `${frontMatter({ id: 'game-sources', type: 'source', domain: 'game', status: 'active' })}# Notes this project had already`,
    'Read the ones your task touches. They stay where they are and still count: when one of them and a design note in this folder disagree, ask the owner of the game.',
    `${notes
      .map((n) => {
        const parts = n.sections.filter((s) => s.level <= 2);
        return [
          `- ${link(n)}`,
          ...parts.slice(0, 12).map((s) => `  ${sectionLink(n, s)}`),
          ...(parts.length > 12 ? [`  - ${parts.length - 12} more`] : []),
        ].join('\n');
      })
      .join('\n')}\n`,
  ].join('\n\n');
}
