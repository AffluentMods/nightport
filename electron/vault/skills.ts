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
  return `${VAULT.skills}/${name}/SKILL.md`;
}

/**
 * When each skill was last used, by name: Claude's Skill tool (plugin names like vault:x count as x),
 * and any model reading a skill's SKILL.md.
 */
export function skillUses(db: DatabaseSync): Map<string, { at: string; chatId: number }> {
  const rows = db
    .prepare(
      `SELECT chat_id, tool, input, created_at FROM tool_events
       WHERE tool = 'Skill' OR input LIKE '%SKILL.md%' ORDER BY id DESC LIMIT 5000`,
    )
    .all() as { chat_id: number; tool: string; input: string; created_at: string }[];
  const out = new Map<string, { at: string; chatId: number }>();
  for (const r of rows) {
    let name: string | null = null;
    if (r.tool === 'Skill') {
      try {
        const v = (JSON.parse(r.input) as { skill?: unknown; command?: unknown }).skill ?? null;
        if (typeof v === 'string') name = v.replace(/^\//, '').split(':').pop() ?? null;
      } catch {
        name = null;
      }
    } else {
      const m = /skills[\\/]+([a-z0-9-]+)[\\/]+SKILL\.md/i.exec(r.input);
      name = m ? m[1]!.toLowerCase() : null;
    }
    if (name && !out.has(name)) out.set(name, { at: r.created_at, chatId: r.chat_id });
  }
  return out;
}
const MAX_FILES = 2000;
const MAX_BYTES = 50 * 1024 * 1024;

export function listSkills(root: string): SkillInfo[] {
  const dir = absOf(root, VAULT.skills);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: SkillInfo[] = [];
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const folder = path.join(dir, name);
    try {
      if (!lstatSync(folder).isDirectory()) continue;
      const text = readFileSync(path.join(folder, 'SKILL.md'), 'utf8');
      const props = parseFrontMatter(text).props;
      out.push({
        name: prop(props, 'name') ?? name,
        description: (prop(props, 'description') ?? '').slice(0, 500),
        folder: `${VAULT.skills}/${name}`,
      });
    } catch {
      // No SKILL.md: not a skill.
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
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

const synced = new Map<string, string>();

/**
 * Brings the plugin folder in step with the vault's skills and returns it, or null when there are
 * no skills. Copies only when something changed since the last call.
 */
export function syncSkillsPlugin(root: string, pluginDir: string): string | null {
  const skills = listSkills(root);
  const files: FileEntry[] = [];
  for (const s of skills) walk(absOf(root, s.folder), s.folder.slice(VAULT.skills.length + 1), files);
  const signature = JSON.stringify(files);
  const skillsDir = path.join(pluginDir, 'skills');
  if (!skills.length) {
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
 * else in those folders is touched.
 */
export function claudeOwnSkills(configDirs: readonly string[]): OwnSkill[] {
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
