// The design notes of a game, as files in its own project (docs/game): what the specialists read before they work,
// and where what was decided is written down. They begin as drafts with what can be seen from the project itself: no
// model is asked, and nothing is made up. Only new files are ever written. No Electron imports.
import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { ENGINE_NAMES } from '../shared/game';
import type { StudioDocId } from '../shared/game-studio';
import type { BrainCardType } from '../shared/types';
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
  /** Which notes the project has already belong to it, by path. */
  like: RegExp;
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
    like: /\b(mechanics?|gameplay|combat|systems?|controls?|abilit(y|ies)|rules)\b/i,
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
  },
  architecture: {
    title: 'Technical architecture',
    type: 'project',
    holds: ['The parts of the code and what each is for', 'Where a new feature goes', 'What must not depend on what'],
    like: /\b(architecture|technical|tech|structure|readme|agents|claude|contributing|setup)\b/i,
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
  },
  'known-issues': {
    title: 'Known issues',
    type: 'note',
    holds: ['What is broken, and how to see it', 'What was tried', 'What is left as it is on purpose'],
    like: /\b(issues?|bugs?|todo|known)\b/i,
  },
};

export interface FoundNote {
  /** From the project's folder, with forward slashes. */
  path: string;
  title: string;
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
          if (out.length < MAX_NOTES && !denied(abs)) out.push({ path: at, title: titleIn(abs) ?? d.name });
        }
      }
    }
    level = next;
  }
  return out;
}

/** The first heading of a note. */
function titleIn(abs: string): string | null {
  try {
    if (statSync(abs).size > 1_000_000) return null;
    const m = /^#\s+(.+?)\s*#*\s*$/m.exec(readFileSync(abs, 'utf8').slice(0, 4000));
    return m ? m[1]!.replace(/[[\]|]/g, '').slice(0, 100) : null;
  } catch {
    return null;
  }
}

/** A link from a note in docs/game to a file of the project. */
const link = (n: FoundNote) => `- [${n.title}](../../${encodeURI(n.path)}) (${n.path})`;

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
  const near = notes
    .filter((n) => doc.like.test(n.path.replace(/[/_.-]/g, ' ')) || doc.like.test(n.title))
    .slice(0, 12);
  const known = facts(id, game);
  return [
    `${frontMatter({ id: `game-${id}`, type: doc.type, domain: 'game', status: 'draft' })}# ${doc.title}`,
    'This is a draft. Nobody has filled it in yet: the studio lead does, from the project as it is, and asks the owner of the game what only they know.',
    ['## What belongs here', ...doc.holds.map((h) => `- ${h}`)].join('\n'),
    ...(known.length ? [['## Seen in the project', ...known].join('\n')] : []),
    ...(near.length ? [['## Read these first', ...near.map(link)].join('\n')] : []),
    '## Settled\n\nNothing yet.\n',
  ].join('\n\n');
}

/** Where the project's own notes are. They stay where they are, and stay the ones that count. */
export function sourcesText(notes: readonly FoundNote[]): string {
  return [
    `${frontMatter({ id: 'game-sources', type: 'source', domain: 'game', status: 'active' })}# Notes this project had already`,
    'Read the ones your task touches. They stay where they are and still count: when one of them and a design note in this folder disagree, ask the owner of the game.',
    `${notes.map(link).join('\n')}\n`,
  ].join('\n\n');
}
