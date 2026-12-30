// The drafts in docs/game: what they take from the notes a project has already, and what they never take.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { docText, findNotes, parseNote, relatedNotes, sourcesText } from '../../electron/games/studio-docs';

let dir: string;
const put = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const notes = (denied: (abs: string) => boolean = () => false) => findNotes(dir, denied);

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-docs-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the sections of a note', () => {
  it('knows its title, where each section is, what it stands under and how it begins', () => {
    const n = parseNote(
      [
        '---',
        'title: not this',
        '---',
        '# Moor',
        '',
        'A walk in the fog.',
        '',
        '## Weapons & tools',
        '- **Lantern**: burns for [an hour](lamp.md)',
        '- Rope from `make_*.py`',
        '### Reloading',
        '| a | b |',
        '## Weapons & tools',
      ].join('\r\n'),
      'DESIGN.md',
    );
    expect(n.title).toBe('Moor');
    expect(n.opening).toBe('A walk in the fog.');
    expect(n.sections.map((s) => [s.title, s.anchor, s.line, s.begins])).toEqual([
      ['Weapons & tools', 'weapons--tools', 8, 'Lantern: burns for an hour Rope from make_*.py'],
      ['Weapons & tools > Reloading', 'reloading', 11, ''],
      ['Weapons & tools', 'weapons--tools-1', 13, ''],
    ]);
  });

  it('takes no heading from code or a comment', () => {
    const n = parseNote('# A\n```sh\n# install\n```\n~~~\n## no\n```\n~~~\n<!--\n## hidden\n-->\n## Real\n', 'a.md');
    expect(n.sections.map((s) => s.title)).toEqual(['Real']);
  });

  it('quotes nothing from a section that may hold a secret, wherever in it that stands', () => {
    const n = parseNote(
      [
        '## Server world',
        'Runs at home.',
        'Password: hunter2',
        '## Build levels',
        'Clone https://me:hunter2@example.com/x.git',
        '## Signing',
        '-----BEGIN RSA ' + 'PRIVATE KEY-----',
        'MIIEpAIBAAKCAQEA',
        '## Credentials',
        'moor / hunter2',
        '### Staging',
        'fog / hunter2',
        '## Plain',
        'Nothing to hide.',
      ].join('\n'),
      'HANDOFF.md',
    );
    expect(n.sections.map((s) => s.begins)).toEqual(['', '', '', '', '', 'Nothing to hide.']);
    expect(JSON.stringify(n)).not.toMatch(/hunter2|MIIE/);
  });
});

describe('a draft', () => {
  beforeEach(() => {
    put('HANDOFF.md', '# Handoff\n\n## Locked decisions\n\nNo guns.\n\n## Still open\n\nThe gate sticks.\n');
    put('PLAN.md', '# Plan\n\n## Performance matrix\n\n72 frames a second.\n\n## Weather\n\nFog.\n');
    put('DESIGN.md', '# Game design\n\n## Core loop\n\nWalk, listen, leave.\n\n## Enemies\n\nOne hound.\n');
  });

  it('links the sections about its topic, with the file, the line, the day and how they begin', () => {
    const found = notes();
    const budgets = docText('budgets', null, found);
    expect(budgets).toContain(
      '- [Performance matrix](../../PLAN.md#performance-matrix), line 3\n  > 72 frames a second.',
    );
    expect(budgets).toMatch(/### \[Plan\]\(\.\.\/\.\.\/PLAN\.md\) \(PLAN\.md, last changed \d{4}-\d\d-\d\d\)/);
    expect(budgets).not.toMatch(/Weather|hound|No guns/);
    expect(docText('vision', null, found)).toContain('DESIGN.md#core-loop');
    expect(docText('characters', null, found)).toContain('> One hound.');
    expect(docText('decisions', null, found)).toContain('> No guns.');
    expect(docText('known-issues', null, found)).toContain('> The gate sticks.');
    // Nothing of it counts as decided here.
    expect(budgets).toMatch(/status: draft[\s\S]*## Settled\n\nNothing yet\.\n$/);
  });

  it('says so when no heading is about its topic, and where to look then', () => {
    const text = docText('art-style', null, notes());
    expect(text).toContain("No heading in this project's own notes names this");
    expect(text).toContain('[PLAN.md](../../PLAN.md)');
    expect(docText('art-style', null, [])).not.toContain('Read these first');
  });

  it('never opens a file that is denied, and names none of it', () => {
    put('Private/World.md', '# The end\n\n## World\n\nIt was a dream.\n');
    const asked: string[] = [];
    const found = notes((abs) => {
      asked.push(path.basename(abs));
      return abs.includes('Private') || abs.endsWith('PLAN.md');
    });
    expect(asked).toContain('World.md');
    const all = [docText('world', null, found), docText('budgets', null, found), sourcesText(found)].join('\n');
    expect(all).not.toMatch(/dream|The end|Private|72 frames|PLAN\.md/);
  });

  it('changes none of the notes, and leaves out the drafts that are there', () => {
    const before = readFileSync(path.join(dir, 'PLAN.md'), 'utf8');
    put('docs/game/world.md', '# World\n');
    expect(notes().map((n) => n.path)).toEqual(['DESIGN.md', 'HANDOFF.md', 'PLAN.md']);
    expect(readFileSync(path.join(dir, 'PLAN.md'), 'utf8')).toBe(before);
  });

  it('keeps a link whole when the name of a file has signs of its own', () => {
    put('Notes/World (old) #2.md', '# Old\n\n## Places\n');
    expect(docText('world', null, notes())).toContain('](../../Notes/World%20%28old%29%20%232.md#places)');
  });

  it('stays short beside long notes, and says how much more there is', () => {
    put('WORLD.md', `# World\n\n${Array.from({ length: 40 }, (_, i) => `## Level ${i}\n\nWords.\n`).join('\n')}`);
    const [world] = relatedNotes('world', notes());
    expect(world).toMatchObject({ more: 34 });
    expect(world!.sections).toHaveLength(6);
    expect(docText('world', null, notes())).toContain('- 34 more sections in that file');
    expect(sourcesText(notes())).toContain('  - 28 more');
  });

  it('names the same words under two names once', () => {
    for (const f of ['AGENTS.md', 'CLAUDE.md']) put(f, '# Rules\n\n## Modules\n\nTwo of them.\n');
    expect(relatedNotes('architecture', notes()).map((x) => x.note.path)).toEqual(['AGENTS.md']);
  });
});
