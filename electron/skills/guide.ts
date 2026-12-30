// Every skill there is, in one place: Nightport's own, the vault's, and the ones Claude Code has on
// this PC. What a chat is told about them is kept small: the ones set to "always" are in its starting
// text by name and one line, all others cost nothing until they fit. Two things find those: the
// `skills` tool, which any model can search, and a line Nightport adds to my message when it clearly
// asks for one (match.ts, no model involved). No Electron imports: the stdio server uses this too.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { GameEngine } from '../shared/game';
import type { ProviderId, SkillCard, SkillMode, SkillPick } from '../shared/types';
import { absOf } from '../vault/layout';
import { claudeOwnSkills, listSkills, type OwnSkill, type PluginExtras } from '../vault/skills';
import { BUILTIN_SKILLS, type BuiltinSkill } from './builtin';
import { fittingSkill, indexSkills, searchSkills, type SkillIndex } from './match';
import { hasRobloxSkills, type SkillScope } from './project';
import { ROBLOX_LIMITS, ROBLOX_SKILLS } from './roblox';

/** Settings: what I chose per skill ({ name: mode }), and the Claude config folders with skills in them. */
export const SKILL_MODES_KEY = 'skillModes';
export const SKILL_DIRS_KEY = 'skillDirs';

export type SkillModes = Record<string, SkillMode>;

const MODES: readonly SkillMode[] = ['always', 'fits', 'off'];
export const asModes = (v: unknown): SkillModes =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, m]) => MODES.includes(m as SkillMode)))
    : {};

const asDirs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((d): d is string => typeof d === 'string' && path.isAbsolute(d)) : [];

/** A skill as it is found and read: its card, the words that ask for it, and where its text is. */
export interface SkillEntry extends SkillCard {
  asks: readonly string[];
  /** Its SKILL.md on this PC; null for Nightport's own, whose text is `builtin`. */
  file: string | null;
  builtin: BuiltinSkill | null;
}

const titleOf = (name: string) => name.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** At most this much of a description goes into a chat's starting text: cut at a sentence, else a word. */
const LINE = 180;
export function shortLine(text: string, max = LINE): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = cut.lastIndexOf('. ');
  if (stop > max * 0.5) return cut.slice(0, stop + 1);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > 0 ? at : max).replace(/[\s,.;:!?-]+$/, '')}...`;
}

/** The skills for Roblox games by name: only a chat hasRobloxSkills() says yes for gets them. */
const FOR_ROBLOX: ReadonlySet<string> = new Set(ROBLOX_SKILLS.map((b) => b.name));

/**
 * One for Roblox games is found when it fits, or off, and never told to a chat from its start: that couldn't be taken
 * back once Roblox support is off for its project.
 */
const robloxMode = (mode: SkillMode | undefined): SkillMode => (mode === 'off' ? 'off' : 'fits');

/** Whether a skill comes and goes with Roblox support. One of mine I set to be in every chat doesn't. */
export const robloxOnly = (s: Pick<SkillEntry, 'name' | 'source' | 'mode'>): boolean =>
  FOR_ROBLOX.has(s.name) && (s.source === 'nightport' || (s.source === 'yours' && s.mode !== 'always'));

/**
 * Nightport's own first by group, then mine, then Claude Code's. One of mine takes the place of a namesake.
 * `roblox`: with the ones for Roblox games, for who has them (hasRobloxSkills).
 */
export function allSkills(
  root: string,
  modes: SkillModes,
  own: readonly OwnSkill[] = [],
  roblox = false,
): SkillEntry[] {
  const builtins = roblox ? [...BUILTIN_SKILLS, ...ROBLOX_SKILLS] : BUILTIN_SKILLS;
  const mine = listSkills(root)
    .map((s) => ({ ...s, key: s.folder.split('/').pop()! }))
    // My version of one for Roblox games goes where that one goes, unless I set it to be in every chat.
    .filter((s) => roblox || !robloxOnly({ name: s.key, source: 'yours', mode: modes[s.key] ?? 'always' }));
  const taken = new Set(mine.map((s) => s.key));
  const out: SkillEntry[] = [];
  for (const b of builtins) {
    if (taken.has(b.name)) continue;
    out.push({
      name: b.name,
      title: b.title,
      group: b.group,
      description: `${b.does} ${b.when}`,
      does: b.does,
      when: b.when,
      mode: FOR_ROBLOX.has(b.name) ? robloxMode(modes[b.name]) : (modes[b.name] ?? b.mode),
      source: 'nightport',
      folder: null,
      asks: b.asks,
      file: null,
      builtin: b,
    });
  }
  for (const s of mine) {
    const b = builtins.find((x) => x.name === s.key);
    out.push({
      name: s.key,
      title: b?.title ?? titleOf(s.key),
      group: b?.group ?? 'Yours',
      description: s.description,
      does: s.description,
      when: '',
      // One I put there myself is ready in every chat, also with the name of one of Nightport's: it was
      // there first. A copy made with "Change it" has its mode saved with it (skills:makeMine).
      mode: modes[s.key] ?? 'always',
      source: 'yours',
      folder: s.folder,
      asks: b?.asks ?? [],
      file: path.join(absOf(root, s.folder), 'SKILL.md'),
      builtin: null,
    });
    taken.add(s.key);
  }
  for (const s of own) {
    if (taken.has(s.name) || out.some((o) => o.name === s.name)) continue;
    out.push({
      name: s.name,
      title: titleOf(s.name),
      group: 'Claude Code',
      description: s.description,
      does: s.description,
      when: '',
      mode: modes[s.name] ?? 'fits',
      source: 'claude',
      folder: null,
      asks: [],
      file: s.file,
      builtin: null,
    });
  }
  return out;
}

/** Nightport's own skill as a SKILL.md, for Claude Code's plugin folder and for making one mine. */
export const builtinFile = (b: BuiltinSkill): string =>
  `---\nname: ${b.name}\ndescription: ${JSON.stringify(`${b.does} Use it ${b.when.charAt(0).toLowerCase()}${b.when.slice(1)}`)}\n---\n\n# ${b.title}\n\n${b.steps}\n`;

/** What the plugin folder gets besides the vault's skills, and which of those it leaves out. */
export function pluginExtras(root: string, modes: SkillModes): PluginExtras {
  // All of mine have to be known here, or a copy that belongs to Roblox games would go to every Claude chat.
  const all = allSkills(root, modes, [], true);
  return {
    files: all
      .filter((s) => s.builtin && s.mode === 'always')
      .map((s) => ({ rel: `${s.name}/SKILL.md`, text: builtinFile(s.builtin!) })),
    skip: new Set(all.filter((s) => s.source === 'yours' && s.mode !== 'always').map((s) => s.name)),
  };
}

const line = (s: SkillEntry) => `- ${s.name}: ${shortLine(s.description) || '(no description)'}`;

/** The list for Codex and Gemini stays under this many characters, whatever is on. */
const NOTE_MAX = 6000;

/** What Codex and Gemini are told at the start of a chat ('' with nothing on). Claude loads the same ones itself. */
export function skillsNote(skills: readonly SkillEntry[]): string {
  const listed: string[] = [];
  let size = 0;
  for (const s of skills) {
    if (s.mode !== 'always') continue;
    const l = line(s);
    if (size + l.length > NOTE_MAX) break;
    size += l.length + 1;
    listed.push(l);
  }
  const more = skills.filter((s) => s.mode !== 'off').length - listed.length;
  if (!listed.length && more <= 0) return '';
  return [
    "the user's skills are tested instructions for kinds of tasks. When a task matches one, read it first with the skills tool (name) and follow it:",
    ...listed,
    ...(more > 0
      ? [`${more} more: search them with the skills tool (query) when a task is of a kind not listed here.`]
      : []),
  ].join('\n');
}

// ---- The tool ----

export const SKILLS_TOOL_DEF = {
  name: 'skills',
  description:
    "the user's skills: tested instructions for kinds of tasks (planning, bugs, reviews, security, design, releases, research and the user's own). query finds the ones that fit a task; name reads one. Look here before a sizeable task none of your listed skills covers. Neither: lists all.",
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 300, description: 'The kind of task, in a few words' },
      name: { type: 'string', maxLength: 100, description: 'A skill to read, by name' },
    },
    additionalProperties: false,
  },
} as const;

const READ_MAX = 40_000;

/** A skill's instructions, without its front matter, and where its other files are. */
export function skillText(s: SkillEntry): string {
  if (s.builtin) return s.builtin.game === 'roblox' ? `${ROBLOX_LIMITS}\n\n${s.builtin.steps}` : s.builtin.steps;
  // Looked at again: the file may have become a link since the list was made. Claude Code follows links
  // in its own folder, where people put them on purpose, so those stay as Claude Code has them.
  if (s.source === 'yours' && !lstatSync(s.file!).isFile()) throw new Error(`${s.name} is a link, not a file.`);
  const text = readFileSync(s.file!, 'utf8').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  const dir = path.dirname(s.file!);
  let others: string[] = [];
  try {
    others = readdirSync(dir).filter((f) => f !== 'SKILL.md' && !f.startsWith('.'));
  } catch {
    // Only its text, then.
  }
  const body = text.trim();
  return [
    body.length > READ_MAX ? `${body.slice(0, READ_MAX)}\n\n(Cut here. The rest is in ${s.file}.)` : body,
    ...(others.length ? [`Its other files (${others.slice(0, 20).join(', ')}) are in ${dir}`] : []),
  ].join('\n\n');
}

export function skillsTool(skills: readonly SkillEntry[], args: { query?: unknown; name?: unknown }): string {
  const name = typeof args.name === 'string' ? args.name.trim().replace(/^\//, '').toLowerCase() : '';
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const usable = skills.filter((s) => s.mode !== 'off');
  if (name) {
    const plain = name.replace(/^vault:/, '');
    const s = skills.find((x) => x.name.toLowerCase() === name) ?? skills.find((x) => x.name.toLowerCase() === plain);
    if (s?.mode === 'off') return `the user switched ${s.name} off. Work without it, or ask them.`;
    if (s) {
      try {
        return `# ${s.title}\n\n${skillText(s)}`;
      } catch {
        return `${s.name} can't be read just now.`;
      }
    }
    const near = searchSkills(indexSkills(usable), plain.replace(/[-_:]/g, ' '), 3);
    return `There is no skill called ${name}.${near.length ? ` Close ones:\n${near.map(line).join('\n')}` : ''}`;
  }
  if (query) {
    const hits = searchSkills(indexSkills(usable), query);
    return hits.length
      ? `${hits.map(line).join('\n')}\nRead the one that fits with name. If none does, work without one.`
      : 'No skill fits that. Work without one.';
  }
  return usable.length ? usable.map((s) => `- ${s.name}: ${shortLine(s.does, 90)}`).join('\n') : 'No skills are on.';
}

/** The skills as a chat's tool sees them. It reads what I chose from the database and never writes it. */
export function skillsFromDb(db: DatabaseSync, root: string, scope: SkillScope | null = null): SkillEntry[] {
  const get = (key: string): unknown => {
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
      return row ? JSON.parse(row.value) : null;
    } catch {
      return null;
    }
  };
  return allSkills(
    root,
    asModes(get(SKILL_MODES_KEY)),
    claudeOwnSkills(asDirs(get(SKILL_DIRS_KEY)), root),
    scope !== null && hasRobloxSkills(db, scope),
  );
}

// ---- The line a message gets ----

/** Models that can't be counted on to call a tool get the instructions themselves. */
const NO_TOOL: ReadonlySet<ProviderId> = new Set<ProviderId>(['ollama', 'api']);

/** Whether a skill is for this kind of project. One for games is no help elsewhere, nor Unity's in Unreal. */
export const isFor = (s: SkillEntry, engine: GameEngine | null): boolean => {
  const game = s.builtin?.game;
  return !game || (engine !== null && (game === 'any' || game === engine));
};

/** Adds the skill a message asks for, once per chat and skill. The message itself stays as I wrote it. */
export class SkillGuide {
  private index: { key: string; of: SkillIndex<SkillEntry> } | null = null;
  /** Which skills a chat was already pointed to, and with which message. */
  private readonly told = new Map<number, Map<string, number>>();

  constructor(
    /** What a chat has now: not every chat has the ones for Roblox games. */
    private readonly skills: (chatId: number) => SkillEntry[],
    /** The engine of the game a chat works on; null when its project is no game. */
    private readonly engineOf: (chatId: number) => GameEngine | null = () => null,
  ) {}

  private current(chatId: number): SkillIndex<SkillEntry> {
    const all = this.skills(chatId);
    const key = all.map((s) => [s.name, s.mode, s.source, s.file, s.description].join('\n')).join('\n\n');
    if (this.index?.key !== key) this.index = { key, of: indexSkills(all) };
    return this.index.of;
  }

  /** What to add to this message, and the skill it is about; null when none clearly fits. */
  fit(
    chatId: number,
    provider: ProviderId,
    text: string,
    item = 0,
  ): { skill: string; line: string; asked: boolean } | null {
    const engine = this.engineOf(chatId);
    // In a Roblox game its own skill goes before a general one that fits as well.
    const hit = fittingSkill(
      this.current(chatId),
      text,
      (s) => isFor(s, engine),
      (s) => (FOR_ROBLOX.has(s.name) ? 1 : 0),
    );
    if (!hit) return null;
    const { skill, asked } = hit;
    if (!asked && (skill.mode === 'off' || this.told.get(chatId)?.has(skill.name))) return null;
    let how: string;
    if (NO_TOOL.has(provider)) {
      try {
        how = `Follow these steps:\n\n${skillText(skill)}`;
      } catch {
        return null;
      }
    } else if (provider === 'claude' && skill.mode === 'always' && skill.source !== 'claude')
      how = `Load it with the Skill tool (vault:${skill.name}) and follow it.`;
    else if (skill.mode === 'off') how = `Follow these steps:\n\n${skillText(skill)}`;
    else how = `Read it with the skills tool (name: ${skill.name}) and follow it.`;
    const told = this.told.get(chatId) ?? new Map<string, number>();
    told.set(skill.name, item);
    this.told.set(chatId, told);
    return {
      skill: skill.name,
      asked,
      line: asked
        ? `(Nightport: the user asked for the skill "${skill.name}". ${how})`
        : `(Nightport: the user's skill "${skill.name}" looks right for this. ${how} Leave it if it plainly doesn't fit.)`,
    };
  }

  /** The chat was cut back to before a message of it: what it was pointed to since, it may be again. */
  cut(chatId: number, messageId: number): void {
    const told = this.told.get(chatId);
    for (const [skill, item] of told ?? []) if (item >= messageId) told!.delete(skill);
  }

  /** The message ([item]) as the model gets it. */
  withMessage(chatId: number, provider: ProviderId, text: string, sent = text, item = 0): string {
    const f = this.fit(chatId, provider, text, item);
    if (!f) return sent;
    // "/name rest" would be taken for a command by Claude Code: the skill is named in the line instead.
    const body = f.asked ? sent.replace(/^\s*\/[a-z0-9][a-z0-9-]*\s*/i, '') : sent;
    return `${body}\n\n${f.line}`.trim();
  }
}

/** Which skill a request would be pointed to (the Skills page's "Try a request"): what fit() finds, telling no chat. */
export function skillFor(skills: readonly SkillEntry[], text: string): SkillPick {
  const index = indexSkills(skills);
  // No project is known here: what fits anywhere goes first, then the ones for games.
  const hit = fittingSkill(index, text, (s) => isFor(s, null)) ?? fittingSkill(index, text);
  if (hit) return { name: hit.skill.name, near: [] };
  return {
    name: null,
    near: searchSkills(index, text, 6)
      .filter((s) => s.mode !== 'off')
      .slice(0, 3)
      .map((s) => s.name),
  };
}

/** About how many tokens the skills that are always on add to a new chat (four characters each, as elsewhere). */
export const listTokens = (skills: readonly SkillEntry[]): number => Math.round(skillsNote(skills).length / 4);
