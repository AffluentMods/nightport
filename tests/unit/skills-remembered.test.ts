import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { saveNote, saveSkill } from '../../electron/vault/editing';
import { VaultIndexer } from '../../electron/vault/indexer';
import {
  claudeOwnSkills,
  createSkill,
  listSkills,
  rememberSkills,
  skillsHeard,
  syncSkillsPlugin,
} from '../../electron/vault/skills';

const asked = vi.hoisted(() => ({ n: 0, busy: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const counted = <F extends (...a: never[]) => unknown>(f: F) =>
    ((...a: Parameters<F>) => {
      asked.n += 1;
      // Another program has this one open, and lets nobody read it.
      if (asked.busy && String(a[0]).endsWith(asked.busy)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return f(...a);
    }) as F;
  return {
    ...fs,
    lstatSync: counted(fs.lstatSync as never),
    readdirSync: counted(fs.readdirSync as never),
    readFileSync: counted(fs.readFileSync as never),
  };
});

let tmp: string;
let root: string;
let plugin: string;
const skill = (dir: string, name: string, description: string) => {
  mkdirSync(path.join(dir, name), { recursive: true });
  writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nSteps.\n`);
};
const names = () => listSkills(root).map((s) => s.name);
const copied = (rel: string) => existsSync(path.join(plugin, 'skills', rel));

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-skills-kept-'));
  root = path.join(tmp, 'Nightport');
  plugin = path.join(tmp, 'plugin');
  skill(path.join(root, 'skills'), 'one', 'First');
  rememberSkills(root);
});
afterEach(() => {
  asked.busy = '';
  vi.restoreAllMocks();
  rmSync(tmp, { recursive: true, force: true });
});

describe('skills at every session start', () => {
  it('are looked for once, and again only when something in their folder changed', () => {
    expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
    expect(names()).toEqual(['one']);
    asked.n = 0;
    expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
    expect(names()).toEqual(['one']);
    expect(asked.n).toBe(0);

    skill(path.join(root, 'skills'), 'two', 'Second');
    skillsHeard(root, 'chats/x/notes.md');
    skillsHeard(root, 'skills-old/x.md');
    expect(names()).toEqual(['one']);
    skillsHeard(root, 'skills/two');
    expect(names()).toEqual(['one', 'two']);
    expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
    expect(copied('two/SKILL.md')).toBe(true);

    // A script beside it counts too, and a word that names nothing means anything may have changed.
    writeFileSync(path.join(root, 'skills', 'two', 'run.py'), 'print(1)');
    skillsHeard(root, 'Skills/two/run.py');
    syncSkillsPlugin(root, plugin);
    expect(copied('two/run.py')).toBe(true);
    rmSync(path.join(root, 'skills', 'two'), { recursive: true });
    skillsHeard(root, '');
    expect(names()).toEqual(['one']);
  });

  it('are known at once after Nightport wrote one itself', () => {
    expect(names()).toEqual(['one']);
    createSkill(root, 'two', 'Second');
    expect(names()).toEqual(['one', 'two']);
    saveSkill(root, 'three', 'Third', 'Steps.');
    expect(names()).toEqual(['one', 'three', 'two']);
    saveNote(root, 'skills/one/SKILL.md', '---\nname: one\ndescription: New words\n---\n');
    expect(listSkills(root)[0]!.description).toBe('New words');
  });

  it('are looked for again after half a minute without a word from the watcher', () => {
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    rememberSkills(root);
    syncSkillsPlugin(root, plugin);
    skill(path.join(root, 'skills'), 'two', 'Second');
    now += 29_000;
    expect(names()).toEqual(['one']);
    // It tells of other changes, so it would have told of this one: nothing to look for.
    skillsHeard(root, 'chats/x/notes.md');
    now += 29_000;
    expect(names()).toEqual(['one']);
    now += 1_001;
    expect(names()).toEqual(['one', 'two']);
    // A word that comes after a long silence doesn't make old answers good again.
    skill(path.join(root, 'skills'), 'three', 'Third');
    now += 31_000;
    skillsHeard(root, 'chats/x/notes.md');
    expect(names()).toEqual(['one', 'three', 'two']);
  });

  it('are looked for after five minutes in any case, whatever the watcher tells of', () => {
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    rememberSkills(root);
    expect(names()).toEqual(['one']);
    skill(path.join(root, 'skills'), 'two', 'Second');
    // Never told of: a watcher can lose one.
    for (let s = 0; s < 280; s += 20) {
      now += 20_000;
      skillsHeard(root, 'chats/x/notes.md');
      expect(names()).toEqual(['one']);
    }
    now += 20_001;
    expect(names()).toEqual(['one', 'two']);
  });

  it('are looked for again when one could not be read just then', () => {
    skill(path.join(root, 'skills'), 'two', 'Second');
    asked.busy = path.join('two', 'SKILL.md');
    expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
    expect(names()).toEqual(['one']);
    expect(copied('two/SKILL.md')).toBe(false);
    // Nothing says when the other program is done with it.
    asked.busy = '';
    expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
    expect(copied('two/SKILL.md')).toBe(true);
    expect(names()).toEqual(['one', 'two']);
    asked.n = 0;
    expect(names()).toEqual(['one', 'two']);
    syncSkillsPlugin(root, plugin);
    expect(asked.n).toBe(0);
    // The folder of all of them just the same.
    skillsHeard(root, '');
    asked.busy = 'skills';
    expect(names()).toEqual([]);
    asked.busy = '';
    expect(names()).toEqual(['one', 'two']);
  });

  it('are looked for every half minute when their folder leads elsewhere, which nobody watches', () => {
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const elsewhere = path.join(tmp, 'elsewhere');
    renameSync(path.join(root, 'skills'), elsewhere);
    symlinkSync(elsewhere, path.join(root, 'skills'), 'junction');
    rememberSkills(root);
    expect(names()).toEqual(['one']);
    skill(elsewhere, 'two', 'Second');
    now += 20_000;
    skillsHeard(root, 'chats/x/notes.md');
    now += 10_001;
    expect(names()).toEqual(['one', 'two']);
  });

  it("keep Claude Code's own for half a minute, whatever is heard", () => {
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    rememberSkills(root);
    const home = path.join(tmp, '.claude');
    skill(path.join(home, 'skills'), 'mine', 'Mine');
    const own = () => claudeOwnSkills([home], root).map((s) => s.name);
    names();
    expect(own()).toEqual(['mine']);
    asked.n = 0;
    expect(own()).toEqual(['mine']);
    expect(asked.n).toBe(0);
    skill(path.join(home, 'skills'), 'other', 'Other');
    expect(claudeOwnSkills([home, tmp], root).map((s) => s.name)).toEqual(['mine', 'other']);
    skill(path.join(home, 'skills'), 'third', 'Third');
    expect(claudeOwnSkills([home, tmp], root)).toHaveLength(2);
    now += 20_000;
    skillsHeard(root, 'chats/x/notes.md');
    now += 10_001;
    expect(claudeOwnSkills([home, tmp], root)).toHaveLength(3);
  });

  it('hear of every change from the watcher of the vault, notes or not', async () => {
    const db = openDatabase(':memory:');
    const heard: string[] = [];
    const indexer = new VaultIndexer({
      root,
      db,
      log: { file: '', info: () => undefined, warn: () => undefined, error: () => undefined },
      heard: (rel) => {
        heard.push(rel);
        skillsHeard(root, rel);
      },
    });
    try {
      indexer.watch();
      expect(syncSkillsPlugin(root, plugin)).toBe(plugin);
      writeFileSync(path.join(root, 'skills', 'one', 'run.py'), 'print(1)');
      await vi.waitFor(() => expect(heard).toContain('skills/one/run.py'), { timeout: 10_000, interval: 20 });
      syncSkillsPlugin(root, plugin);
      expect(copied('one/run.py')).toBe(true);
    } finally {
      indexer.close();
      db.close();
    }
  });
});
