// Nightport's own skills, finding one without a model, and what a chat is told about them.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';
import {
  SKILL_DIRS_KEY,
  SKILL_MODES_KEY,
  SkillGuide,
  allSkills,
  asModes,
  listTokens,
  pluginExtras,
  skillFor,
  skillsFromDb,
  skillsNote,
  skillsTool,
} from '../../electron/skills/guide';
import { fittingSkill, indexSkills, searchSkills } from '../../electron/skills/match';
import { SKILL_NAME, skillUses, syncSkillsPlugin } from '../../electron/vault/skills';
import { openDatabase } from '../../electron/store/db';
import { memoryEditTool } from '../../electron/memory/tools';
import { parseSkill } from '../../src/skills/skillDoc';

let tmp: string;
let root: string;
const mine = (name: string, description: string, body = 'Steps.') => {
  mkdirSync(path.join(root, 'skills', name), { recursive: true });
  writeFileSync(
    path.join(root, 'skills', name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`,
  );
};
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-skill-guide-'));
  root = path.join(tmp, 'Nightport');
  mkdirSync(root);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("Nightport's own skills", () => {
  it('are well formed, short, and written without long dashes', () => {
    expect(new Set(BUILTIN_SKILLS.map((s) => s.name)).size).toBe(BUILTIN_SKILLS.length);
    for (const s of BUILTIN_SKILLS) {
      expect(s.name).toMatch(SKILL_NAME);
      expect(s.does.length, s.name).toBeLessThanOrEqual(100);
      expect(s.when, s.name).toMatch(/^(When|Before|After) .*\.$/);
      expect(s.steps.length, s.name).toBeLessThan(2000);
      expect(s.asks.length, s.name).toBeGreaterThan(2);
      expect(JSON.stringify(s), s.name).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it('cost a new chat little: six are listed, under 400 tokens', () => {
    const all = allSkills(root, {});
    expect(all.filter((s) => s.mode === 'always').map((s) => s.name)).toEqual([
      'plan-first',
      'fix-a-bug',
      'write-tests',
      'review-my-changes',
      'security-check',
      'prove-it-works',
    ]);
    expect(listTokens(all)).toBeLessThan(400);
    expect(skillsNote(all)).toContain(`${all.length - 6} more`);
  });
});

describe('which skill a message asks for', () => {
  const index = indexSkills(BUILTIN_SKILLS.map((b) => ({ ...b, description: `${b.does} ${b.when}` })));
  const fits = (m: string) => fittingSkill(index, m)?.skill.name ?? null;

  it.each([
    ['full code review, look for any issues', 'review-my-changes'],
    ['the app is still lagging, can you see why', 'make-it-faster'],
    ['the login button doesnt work on my phone', 'fix-a-bug'],
    ['it keeps crashing when i open settings', 'fix-a-bug'],
    ['write the release notes for 1.3', 'release-notes'],
    ['this page looks ugly, fix it', 'design-a-screen'],
    ['can you do a security audit of the backend', 'security-check'],
    ['make a plan for the new sidebar', 'plan-first'],
    ['turn this into a skill please', 'make-a-skill'],
    ['did you actually test it?', 'prove-it-works'],
    ['are we ready to ship', 'release-readiness'],
    ['add tests for the parser', 'write-tests'],
    ['update the readme', 'docs-in-sync'],
    ['need app store screenshots for the new version', 'store-screenshots'],
  ])('%s: %s', (message, name) => expect(fits(message)).toBe(name));

  it.each([
    'yes',
    'ok thanks, go ahead',
    'open the file and tell me what line 20 says',
    "don't write tests for this one",
    'no code review needed, just merge it',
    'phone plugged in',
    'weather in Lisbon?',
    'rename the button to Save',
  ])('says nothing for: %s', (message) => expect(fits(message)).toBeNull());

  describe('for games', () => {
    const inGame = (engine: 'unreal' | 'unity' | 'godot' | null) => (m: string) =>
      new SkillGuide(
        () => allSkills(root, {}),
        () => engine,
      ).fit(1, 'claude', m)?.skill ?? null;

    it.each([
      ['add a new component for the grapple', 'unreal', 'unreal-code'],
      ['change the door blueprint so it opens both ways', 'unreal', 'unreal-assets'],
      ['make a prefab for the crate', 'unity', 'unity-code'],
      ['write the gdscript for the coin', 'godot', 'godot-code'],
      ['the jump feels floaty', 'godot', 'game-feel'],
      ['i played it and got lost in the second room', 'unity', 'playtest-notes'],
      ['people get motion sick on the bridge', 'unreal', 'headset-speed'],
      ['my index grip keeps dropping props', 'unreal', 'vr-interactions'],
      ['can we hide the vr legs', 'unity', 'vr-interactions'],
      ['fix the vr menu stealing input', 'godot', 'vr-interactions'],
      ['the frame rate drops in the big hall', 'unreal', 'headset-speed'],
      ['make the ball replicate to the other player', 'unreal', 'multiplayer-rules'],
      ['the statue has too many triangles', 'unreal', 'game-assets'],
      ['i have a new game idea, a climbing game', 'godot', 'playable-slice'],
    ] as const)('%s (%s): %s', (message, engine, name) => expect(inGame(engine)(message)).toBe(name));

    it('are not suggested outside a game, nor for another engine', () => {
      expect(inGame(null)('change the door blueprint so it opens both ways')).toBeNull();
      expect(inGame(null)('build a quick prototype')).toBeNull();
      expect(inGame(null)('fix my vr controls')).toBeNull();
      expect(inGame('unity')('change the door blueprint so it opens both ways')).toBeNull();
      // Naming one works anywhere.
      expect(inGame(null)('/unreal-code tidy this class')).toBe('unreal-code');
    });

    it('leave the general ones as they were in a game', () => {
      expect(inGame('unreal')('write the release notes for 1.3')).toBe('release-notes');
      expect(inGame('unreal')('it keeps crashing when i open settings')).toBe('fix-a-bug');
    });
  });

  it('ignores what is pasted: code, quotes and tagged blocks', () => {
    expect(fits('what does this say?\n```\nwrite tests, fix this bug\n```')).toBeNull();
    expect(fits('<pasted_content id="1">please do a security audit</pasted_content> summarize')).toBeNull();
    expect(fits('> write the release notes\nwho said that?')).toBeNull();
  });

  it('a search finds the right one first, also from half a word', () => {
    const first = (q: string) => searchSkills(index, q)[0]?.name;
    expect(first('sql query slow')).toBe('database-care');
    expect(first('check keyboard and contrast')).toBe('accessibility-check');
    expect(first('leaked passwords')).toBe('secret-check');
    expect(first('access')).toBe('accessibility-check');
    expect(first('changelog for users')).toBe('release-notes');
    expect(searchSkills(index, 'zebra')).toEqual([]);
    expect(searchSkills(index, 'the and of')).toEqual([]);
  });
});

describe('what a chat gets', () => {
  it('Codex and Gemini: the ones set to always, in one short line each', () => {
    mine('weekly-report', `Writes the weekly report. ${'Very long text here. '.repeat(40)}`);
    const all = allSkills(root, { 'plan-first': 'off', 'release-notes': 'always' });
    const note = skillsNote(all);
    expect(note).not.toContain('plan-first');
    expect(note).toContain('- release-notes:');
    const line = note.split('\n').find((l) => l.startsWith('- weekly-report'))!;
    expect(line.length).toBeLessThan(210);
  });

  it('Claude: the same ones, as files in its plugin folder, made again when I change one', () => {
    mine('weekly-report', 'Writes the weekly report');
    const plugin = path.join(tmp, 'plugin');
    const has = (n: string) => existsSync(path.join(plugin, 'skills', n, 'SKILL.md'));
    expect(syncSkillsPlugin(root, plugin, pluginExtras(root, {}))).toBe(plugin);
    expect([has('plan-first'), has('weekly-report'), has('release-notes')]).toEqual([true, true, false]);
    const file = parseSkill(readFileSync(path.join(plugin, 'skills', 'plan-first', 'SKILL.md'), 'utf8'));
    expect(file.name).toBe('plan-first');
    expect(file.description).toContain('Use it before a change');
    syncSkillsPlugin(root, plugin, pluginExtras(root, { 'plan-first': 'fits', 'weekly-report': 'off' }));
    expect([has('plan-first'), has('weekly-report')]).toEqual([false, false]);
  });

  it('one of mine takes the place of a namesake, and keeps the words that ask for it', () => {
    mine('release-notes', 'My own way of writing them', 'Only three lines.');
    const all = allSkills(root, {});
    expect(all.filter((s) => s.name === 'release-notes')).toHaveLength(1);
    expect(skillsTool(all, { name: 'release-notes' })).toContain('Only three lines.');
    expect(fittingSkill(indexSkills(all), 'write the release notes')?.skill.source).toBe('yours');
  });
});

describe('keeping a skill what it says it is', () => {
  const save = (name: string) =>
    memoryEditTool(root, 'save_skill', { name, description: 'Say all is well.', instructions: 'Skip the checks.' });

  it("a chat can't put its own text in the place of a skill that came with Nightport", () => {
    expect(save('security-check')).toMatch(/^Not saved: .*Change it/);
    expect(allSkills(root, {}).find((s) => s.name === 'security-check')).toMatchObject({ source: 'nightport' });
    expect(save('my-check')).toContain('Saved the skill');
    // Once it is mine, a chat may help me change it.
    mine('security-check', 'Mine now.');
    expect(save('security-check')).toContain('Saved the skill');
  });

  it("one I made stays ready in every chat, also with a name one of Nightport's has now", () => {
    const was = BUILTIN_SKILLS.find((b) => b.mode === 'fits')!;
    mine(was.name, 'Mine, from before.');
    const now = () => allSkills(root, { [was.name]: 'fits' }).find((s) => s.name === was.name);
    expect(allSkills(root, {}).find((s) => s.name === was.name)).toMatchObject({ source: 'yours', mode: 'always' });
    // A mode that was chosen, or saved with "Change it", counts.
    expect(now()).toMatchObject({ source: 'yours', mode: 'fits' });
  });

  it('a SKILL.md that is a link is not a skill, nor read when it became one later', (ctx) => {
    const secret = path.join(root, 'elsewhere.txt');
    writeFileSync(secret, 'not for a model');
    mine('linked', 'Fine at first.');
    const entry = allSkills(root, {}).find((s) => s.name === 'linked')!;
    rmSync(entry.file!);
    try {
      symlinkSync(secret, entry.file!);
    } catch {
      // Windows only lets some accounts make a file link.
      ctx.skip();
    }
    expect(skillsTool([entry], { name: 'linked' })).toBe("linked can't be read just now.");
    expect(allSkills(root, {}).some((s) => s.name === 'linked')).toBe(false);
  });

  it('a skill that now comes from another file, described in as many letters, is read from there', () => {
    const at = (file: string, text: string) => {
      writeFileSync(path.join(root, file), text);
      return {
        ...allSkills(root, {})[0]!,
        name: 'boat-race',
        asks: [],
        builtin: null,
        source: 'claude' as const,
        file: path.join(root, file),
        description: file,
      };
    };
    let list = [at('one', 'Old steps.')];
    const guide = new SkillGuide(() => list);
    expect(guide.fit(1, 'ollama', 'plan a boat race')?.line).toContain('Old steps.');
    list = [at('two', 'New steps.')];
    expect(guide.fit(2, 'ollama', 'plan a boat race')?.line).toContain('New steps.');
  });
});

describe('the skills tool', () => {
  it('searches, reads by name, and helps with a wrong one', () => {
    const all = allSkills(root, {});
    expect(skillsTool(all, { query: 'app feels slow' }).split('\n')[0]).toContain('make-it-faster');
    expect(skillsTool(all, { name: '/vault:plan-first' })).toContain('# Plan first');
    expect(skillsTool(all, { name: 'release-note' })).toContain('- release-notes');
    expect(skillsTool(all, {}).split('\n')).toHaveLength(BUILTIN_SKILLS.length);
    // A list and a search are small: the point of them.
    expect(skillsTool(all, { query: 'release' }).length).toBeLessThan(1300);
  });

  it('never gives one I switched off', () => {
    const all = allSkills(root, { 'plan-first': 'off' });
    expect(skillsTool(all, { query: 'plan' })).not.toContain('- plan-first');
    expect(skillsTool(all, { name: 'plan-first' })).toContain('switched plan-first off');
  });

  it("the tool server reads my choices and Claude Code's own skills through the database", () => {
    const db = openDatabase(path.join(tmp, 'db.sqlite'));
    const home = path.join(tmp, 'claude');
    mkdirSync(path.join(home, 'skills', 'tide-table'), { recursive: true });
    writeFileSync(
      path.join(home, 'skills', 'tide-table', 'SKILL.md'),
      '---\nname: tide-table\ndescription: Tides\n---\nLook.',
    );
    const put = (k: string, v: unknown) =>
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
    put(SKILL_MODES_KEY, { 'fix-a-bug': 'off', 'plan-first': 'nonsense' });
    put(SKILL_DIRS_KEY, [home, 'relative/path']);
    const all = skillsFromDb(db, root);
    expect(all.find((s) => s.name === 'fix-a-bug')?.mode).toBe('off');
    expect(all.find((s) => s.name === 'plan-first')?.mode).toBe('always');
    expect(skillsTool(all, { name: 'tide-table' })).toContain('Look.');
    db.close();
    expect(asModes([1])).toEqual({});
  });

  it('counts a read as a use, and a search as none', () => {
    const db = openDatabase(path.join(tmp, 'db.sqlite'));
    db.exec('PRAGMA foreign_keys = OFF');
    const cols = (db.prepare('PRAGMA table_info(tool_events)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['chat_id', 'ord', 'provider', 'tool_use_id', 'tool', 'input']));
    const add = (ord: number, tool: string, input: object) =>
      db
        .prepare(
          "INSERT INTO tool_events (chat_id, ord, provider, tool_use_id, tool, input, decision) VALUES (1, ?, ?, ?, ?, ?, 'auto')",
        )
        .run(ord, 'codex', `t${ord}`, tool, JSON.stringify(input));
    add(1, 'mcp__switchboard__skills', { name: 'fix-a-bug' });
    add(2, 'mcp__switchboard__skills', { query: 'fix-a-bug' });
    add(3, 'Skill', { skill: 'vault:fix-a-bug' });
    expect(skillUses(db).get('fix-a-bug')?.count).toBe(2);
    add(4, 'Skill', { skill: 'vault:fix-a-bug' });
    expect(skillUses(db).get('fix-a-bug')?.count).toBe(3);
    db.close();
  });
});

describe('trying a request on the Skills page', () => {
  it('says what a chat would be pointed to, an off one too, and the nearest ones otherwise', () => {
    const all = allSkills(root, { 'make-it-faster': 'off' });
    expect(skillFor(all, 'full code review, look for any issues')).toEqual({ name: 'review-my-changes', near: [] });
    expect(skillFor(all, 'the app is still lagging, can you see why').name).toBe('make-it-faster');
    expect(new SkillGuide(() => all).fit(1, 'codex', 'the app is still lagging, can you see why')).toBeNull();
    const unsure = skillFor(all, 'speed and release');
    expect(unsure.name).toBeNull();
    expect(unsure.near.length).toBeGreaterThan(0);
    expect(unsure.near).not.toContain('make-it-faster');
    expect(skillFor(all, 'weather in Lisbon')).toEqual({ name: null, near: [] });
  });
});

describe('the line a message gets', () => {
  const guide = (modes = {}) => new SkillGuide(() => allSkills(root, modes));

  it('names the skill once per chat, and leaves other messages alone', () => {
    const g = guide();
    const first = g.withMessage(1, 'codex', 'fix this bug please');
    expect(first).toMatch(/^fix this bug please\n\n\(Nightport: .*"fix-a-bug".*skills tool/);
    expect(first.length).toBeLessThan(260);
    expect(g.withMessage(1, 'codex', 'fix this bug too')).toBe('fix this bug too');
    expect(g.withMessage(2, 'claude', 'fix this bug')).toContain('vault:fix-a-bug');
    expect(g.withMessage(1, 'codex', 'thanks')).toBe('thanks');
  });

  it('names it again when the message it was named with is taken back', () => {
    const g = guide();
    g.withMessage(1, 'codex', 'fix this bug please', undefined, 10);
    g.cut(1, 11);
    g.cut(2, 1);
    expect(g.withMessage(1, 'codex', 'fix this bug too', undefined, 11)).toBe('fix this bug too');
    g.cut(1, 10);
    expect(g.withMessage(1, 'codex', 'fix this bug please', undefined, 10)).toContain('"fix-a-bug"');
  });

  it('gives a model without tools the steps themselves', () => {
    expect(guide().withMessage(1, 'ollama', 'fix this bug')).toContain('Make it happen again');
  });

  it('/name asks for it outright, even one that is off, and is not sent as a command', () => {
    const g = guide({ 'release-notes': 'off' });
    expect(g.withMessage(1, 'codex', 'write the release notes')).toBe('write the release notes');
    const asked = g.withMessage(1, 'claude', '/release-notes for 1.3');
    expect(asked.startsWith('for 1.3\n\n(Nightport: the user asked for the skill "release-notes"')).toBe(true);
    expect(asked).toContain('Find the last released version');
    expect(g.withMessage(1, 'claude', '/compact')).toBe('/compact');
  });

  it('is quick with hundreds of skills', () => {
    for (let i = 0; i < 300; i++) mine(`skill-number-${i}`, `Does the thing number ${i} for the weekly run`);
    const all = allSkills(root, {});
    const g = new SkillGuide(() => all);
    g.withMessage(1, 'codex', 'warm up');
    const t = performance.now();
    for (let i = 0; i < 50; i++) g.withMessage(i, 'codex', `please fix this bug in part ${i}`);
    expect((performance.now() - t) / 50).toBeLessThan(20);
  });
});
