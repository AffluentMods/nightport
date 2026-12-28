// Claude skills in the vault's skills folder (a folder each, with SKILL.md). Claude chats load them
// as a local plugin: a folder in Nightport's data folder holding a manifest and a copy of the
// skills, so nothing else in the vault (an agents or hooks folder of mine) is ever read as part of a
// plugin. Codex and Gemini only load skills from their own home folders, which Nightport never
// writes, so they get a list of skills and read a SKILL.md when a task matches. No Electron imports.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { SkillInfo } from '../shared/types';
import { VAULT, absOf } from './layout';
import { parseFrontMatter, prop } from './markdown';

export const PLUGIN_NAME = 'vault';

/** How long what was found is believed while nothing is heard of the folder. */
const LOOK_AGAIN_MS = 30_000;
/** And how long at most, whatever is heard: a change the watcher never told of doesn't stay unseen for hours. */
const LOOK_ANYWAY_MS = 5 * 60_000;

/** What the last look at a vault's skills found, so that not every session start goes through all of them. */
interface Found {
  /** When it was looked for. */
  since: number;
  /** When it was last known to be right: the look itself, or the watcher's last word on something else. */
  at: number;
  skills: SkillInfo[] | null;
  /** What syncSkillsPlugin answered, by plugin folder. */
  plugins: Map<string, string | null>;
  /** The skills folder leads elsewhere: a watcher doesn't tell what changes there. */
  linked: boolean;
  /** Claude Code's own skills (claudeOwnSkills), which nobody watches. */
  own: { at: number; dirs: string; skills: OwnSkill[] } | null;
}

/** By vault, for those whose watcher tells what changes in them (rememberSkills). */
const found = new Map<string, Found>();

const nothing = (now = performance.now()): Found => ({
  since: now,
  at: now,
  skills: null,
  plugins: new Map(),
  linked: true,
  own: null,
});

const old = (at: number, ms = LOOK_AGAIN_MS) => performance.now() - at >= ms;

/** Whether the folder has to be looked at again. */
const isOld = (f: Found) => old(f.at) || old(f.since, LOOK_ANYWAY_MS);

/** From now on what is found in this vault's skills is kept until skillsHeard names something there. */
export function rememberSkills(root: string): void {
  found.set(root, nothing());
}

/**
 * The vault's watcher named a path ('' when nobody knows which), or Nightport wrote there itself. Its word on
 * something else counts too: it tells of changes in the order they came, so none in the skills was missed.
 */
export function skillsHeard(root: string, rel: string): void {
  const f = found.get(root);
  if (!f) return;
  if (!rel || /^skills(?:\/|$)/i.test(rel)) found.set(root, nothing());
  else if (!f.linked && !isOld(f)) f.at = performance.now();
}

/** What is remembered of this vault's skills, empty when it has to be looked at again; null when nothing is kept. */
function remembered(root: string): Found | null {
  const f = found.get(root);
  if (!f) return null;
  if (!isOld(f)) return f;
  const fresh = nothing();
  found.set(root, fresh);
  return fresh;
}

/** A skill's folder name: lower case words joined by hyphens, as Claude Code names skills. */
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Makes skills\<name>\SKILL.md from a short template, so the next Claude chat loads it (the plugin
 * copy is brought up to date when a chat starts). Refuses a name that's taken or not a plain name.
 */
export function createSkill(root: string, name: string, description: string): string {
  if (!SKILL_NAME.test(name) || name.length > 64)
    throw new Error('Use lower case letters, numbers and hyphens, like "weekly-report".');
  const folder = path.join(absOf(root, VAULT.skills), name);
  if (existsSync(folder)) throw new Error(`There's already a skill called ${name}.`);
  const oneLine = description.replace(/\s+/g, ' ').trim();
  mkdirSync(folder, { recursive: true });
  const title = name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  writeFileSync(
    path.join(folder, 'SKILL.md'),
    [
      '---',
      `name: ${name}`,
      `description: ${JSON.stringify(oneLine)}`,
      '---',
      '',
      `# ${title}`,
      '',
      'Write the steps here, in order: what to read first, what to do, and what a good result looks like.',
      '',
    ].join('\n'),
    { flag: 'wx' },
  );
  skillsHeard(root, VAULT.skills);
  return `${VAULT.skills}/${name}/SKILL.md`;
}

/**
 * When each skill was last used, by name: Claude's Skill tool (plugin names like vault:x count as x),
 * and any model reading a skill's SKILL.md.
 */
/** What skillUses has read so far, per database: it reads only tool events newer than these. */
export interface SkillUse {
  at: string;
  chatId: number;
  count: number;
}
const usesSeen = new WeakMap<DatabaseSync, { lastId: number; uses: Map<string, SkillUse> }>();
const SKILLS_TOOL = 'mcp__switchboard__skills';

export function skillUses(db: DatabaseSync): Map<string, SkillUse> {
  // The LIKE can't use an index, so the whole table was read each time the Skills page opened. Now
  // the first call reads the newest 5000 matches and each later one only rows added since.
  const seen = usesSeen.get(db);
  const rows = (
    seen
      ? db
          .prepare(
            `SELECT id, chat_id, tool, input, created_at FROM tool_events
             WHERE id > ? AND (tool IN ('Skill', '${SKILLS_TOOL}') OR input LIKE '%SKILL.md%') ORDER BY id DESC`,
          )
          .all(seen.lastId)
      : db
          .prepare(
            `SELECT id, chat_id, tool, input, created_at FROM tool_events
             WHERE tool IN ('Skill', '${SKILLS_TOOL}') OR input LIKE '%SKILL.md%' ORDER BY id DESC LIMIT 5000`,
          )
          .all()
  ) as { id: number; chat_id: number; tool: string; input: string; created_at: string }[];
  const top = (db.prepare('SELECT MAX(id) AS m FROM tool_events').get() as { m: number | null }).m ?? 0;
  const fresh = new Map<string, SkillUse>();
  for (const r of rows) {
    let name: string | null = null;
    if (r.tool === 'Skill' || r.tool === SKILLS_TOOL) {
      try {
        // The skills tool's `name` is a skill read; its `query` is only a search.
        const given = JSON.parse(r.input) as { skill?: unknown; name?: unknown };
        const v = (r.tool === 'Skill' ? given.skill : given.name) ?? null;
        if (typeof v === 'string') name = v.replace(/^\//, '').split(':').pop() ?? null;
      } catch {
        name = null;
      }
    } else {
      const m = /skills[\\/]+([a-z0-9-]+)[\\/]+SKILL\.md/i.exec(r.input);
      name = m ? m[1]!.toLowerCase() : null;
    }
    if (!name) continue;
    const had = fresh.get(name);
    // Newest first: the first seen is the last use.
    if (had) had.count += 1;
    else fresh.set(name, { at: r.created_at, chatId: r.chat_id, count: 1 });
  }
  // Newer uses win over what was read before, and add to its count.
  const uses = new Map(seen?.uses ?? []);
  for (const [name, u] of fresh) uses.set(name, { ...u, count: u.count + (uses.get(name)?.count ?? 0) });
  usesSeen.set(db, { lastId: Math.max(seen?.lastId ?? 0, top), uses });
  return new Map(uses);
}
const MAX_FILES = 2000;
const MAX_BYTES = 50 * 1024 * 1024;

export function listSkills(root: string): SkillInfo[] {
  const known = remembered(root);
  if (known?.skills) return [...known.skills];
  if (known) known.linked = isLink(absOf(root, VAULT.skills));
  const { skills, sure } = lookForSkills(root);
  if (known && sure) known.skills = [...skills];
  return skills;
}

function isLink(folder: string): boolean {
  try {
    return lstatSync(folder).isSymbolicLink();
  } catch {
    return true;
  }
}

/** Whether there is nothing at a path, and not only something that can't be read just now. */
const isNone = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException)?.code ?? '');

/** The skills there are. Not `sure`: one could not be read just then (another program had it open), so ask again. */
function lookForSkills(root: string): { skills: SkillInfo[]; sure: boolean } {
  const dir = absOf(root, VAULT.skills);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (e) {
    return { skills: [], sure: isNone(e) };
  }
  const out: SkillInfo[] = [];
  let sure = true;
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const folder = path.join(dir, name);
    try {
      if (!lstatSync(folder).isDirectory()) continue;
      const file = path.join(folder, 'SKILL.md');
      // A link could lead anywhere on this PC, and what it leads to would go to a model.
      if (!lstatSync(file).isFile()) continue;
      const props = parseFrontMatter(readFileSync(file, 'utf8')).props;
      out.push({
        name: prop(props, 'name') ?? name,
        description: (prop(props, 'description') ?? '').slice(0, 500),
        folder: `${VAULT.skills}/${name}`,
      });
    } catch (e) {
      // No SKILL.md: not a skill.
      if (!isNone(e)) sure = false;
    }
  }
  return { skills: out.sort((a, b) => a.name.localeCompare(b.name)), sure };
}

interface FileEntry {
  rel: string;
  size: number;
  mtime: number;
}

/** Every regular file under a folder, skipping dot entries and links (a link could lead anywhere). */
function walk(dir: string, rel: string, out: FileEntry[]): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (out.length >= MAX_FILES || name.startsWith('.')) continue;
    const abs = path.join(dir, name);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(abs, `${rel}/${name}`, out);
    else if (st.isFile()) out.push({ rel: `${rel}/${name}`, size: st.size, mtime: st.mtimeMs });
  }
}

/** Skills from elsewhere for the plugin folder, and the vault's that stay out of it. */
export interface PluginExtras {
  files: { rel: string; text: string }[];
  skip: ReadonlySet<string>;
}
const NO_EXTRAS: PluginExtras = { files: [], skip: new Set() };

const synced = new Map<string, string>();

/**
 * Brings the plugin folder in step with the vault's skills and returns it, or null when there are
 * no skills. Copies only when something changed since the last call.
 */
export function syncSkillsPlugin(root: string, pluginDir: string, extras: PluginExtras = NO_EXTRAS): string | null {
  const known = remembered(root);
  if (known?.plugins.has(pluginDir)) return known.plugins.get(pluginDir)!;
  const made = copySkills(root, pluginDir, extras);
  // Only what is known for sure is kept, the list and the copy of it alike.
  if (known?.skills) known.plugins.set(pluginDir, made);
  return made;
}

function copySkills(root: string, pluginDir: string, extras: PluginExtras): string | null {
  const skills = listSkills(root).filter((s) => !extras.skip.has(s.folder.slice(VAULT.skills.length + 1)));
  const files: FileEntry[] = [];
  for (const s of skills) walk(absOf(root, s.folder), s.folder.slice(VAULT.skills.length + 1), files);
  const signature = JSON.stringify([files, extras.files]);
  const skillsDir = path.join(pluginDir, 'skills');
  if (!skills.length && !extras.files.length) {
    rmSync(skillsDir, { recursive: true, force: true });
    synced.delete(pluginDir);
    return null;
  }
  if (synced.get(pluginDir) === signature) return pluginDir;
  mkdirSync(path.join(pluginDir, '.claude-plugin'), { recursive: true });
  writeFileSync(
    path.join(pluginDir, '.claude-plugin', 'plugin.json'),
    `${JSON.stringify({ name: PLUGIN_NAME, version: '1.0.0', description: "Skills from the Nightport vault's skills folder." }, null, 2)}\n`,
  );
  rmSync(skillsDir, { recursive: true, force: true });
  let bytes = 0;
  for (const f of files) {
    bytes += f.size;
    if (bytes > MAX_BYTES) break;
    const dest = path.join(skillsDir, ...f.rel.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(absOf(root, `${VAULT.skills}/${f.rel}`), dest);
  }
  for (const f of extras.files) {
    const dest = path.join(skillsDir, ...f.rel.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, f.text);
  }
  synced.set(pluginDir, signature);
  return pluginDir;
}

/** One of Claude Code's own skills, found on disk, for the models that can't load it themselves. */
export interface OwnSkill {
  name: string;
  description: string;
  /** Its SKILL.md, full path. */
  file: string;
}

/**
 * Claude Code's user skills (<claude config>\skills\<name>\SKILL.md) in each of the given config
 * folders (my default ~/.claude and each Claude account's), so Codex and Gemini can use them too:
 * they get the list and read a SKILL.md when a task matches. Only SKILL.md files are read; nothing
 * else in those folders is touched. Remembered for a while where the skills of the vault `root` are.
 */
export function claudeOwnSkills(configDirs: readonly string[], root = ''): OwnSkill[] {
  const known = remembered(root);
  if (!known) return lookForOwnSkills(configDirs);
  const dirs = configDirs.join('\n');
  if (known.own?.dirs !== dirs || old(known.own.at))
    known.own = { at: performance.now(), dirs, skills: lookForOwnSkills(configDirs) };
  return [...known.own.skills];
}

function lookForOwnSkills(configDirs: readonly string[]): OwnSkill[] {
  const out = new Map<string, OwnSkill>();
  for (const dir of configDirs) {
    const skills = path.join(dir, 'skills');
    let names: string[];
    try {
      names = readdirSync(skills);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.') || out.has(name)) continue;
      const file = path.join(skills, name, 'SKILL.md');
      try {
        const props = parseFrontMatter(readFileSync(file, 'utf8')).props;
        out.set(name, {
          name: prop(props, 'name') ?? name,
          description: (prop(props, 'description') ?? '').slice(0, 500),
          file,
        });
      } catch {
        // No SKILL.md: not a skill.
      }
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
