import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changesHumanRules, HUMAN_RULES_REFUSAL, inHumanRules, readsOnly } from '../../electron/chat/human-rules-guard';
import { createCardFile, saveCardFile } from '../../electron/cards/write';
import type { BrainCardProps } from '../../electron/shared/types';

// A project's 00_Human_Rules folder: every model reads it, none changes it.

const cwd = path.resolve('C:/code/harbor-game');

describe('which paths are in the folder', () => {
  it('any path with the folder as one of its parts, whatever the case or slash', () => {
    expect(inHumanRules('00_Human_Rules/vision.md')).toBe(true);
    expect(inHumanRules('.nightport-vault\\00_human_rules\\tokens.md')).toBe(true);
    expect(inHumanRules('C:/code/harbor-game/.nightport-vault/00_HUMAN_RULES')).toBe(true);
    // Windows opens these as the same folder.
    expect(inHumanRules('vault/00_Human_Rules./vision.md')).toBe(true);
    expect(inHumanRules('vault/00_Human_Rules /vision.md')).toBe(true);
  });

  it('not a folder that only looks like it, and not the machine side of the vault', () => {
    expect(inHumanRules('vault/00_Human_Rules_old/vision.md')).toBe(false);
    expect(inHumanRules('vault/my_00_Human_Rules/vision.md')).toBe(false);
    expect(inHumanRules('vault/10_Architecture/loop.md')).toBe(false);
    expect(inHumanRules('docs/00_Human_Rules.md')).toBe(false);
  });
});

describe('which steps would change it', () => {
  const inside = '.nightport-vault/00_Human_Rules/vision.md';

  it("each model's file tools on a path inside", () => {
    expect(changesHumanRules('Write', { file_path: inside, content: 'x' }, cwd)).toBe(true);
    expect(
      changesHumanRules('Edit', { file_path: path.join(cwd, inside), old_string: 'a', new_string: 'b' }, cwd),
    ).toBe(true);
    expect(changesHumanRules('MultiEdit', { file_path: inside, edits: [] }, cwd)).toBe(true);
    expect(changesHumanRules('NotebookEdit', { notebook_path: '00_Human_Rules/n.ipynb' }, cwd)).toBe(true);
    expect(changesHumanRules('write_file', { path: inside }, cwd)).toBe(true);
    expect(changesHumanRules('replace', { file_path: inside }, cwd)).toBe(true);
    expect(
      changesHumanRules(
        'Patch',
        {
          changes: [
            { path: 'src/a.ts', kind: 'update' },
            { path: inside, kind: 'delete' },
          ],
        },
        cwd,
      ),
    ).toBe(true);
    // A tool server's file tool, by its arguments.
    expect(changesHumanRules('mcp__files__write_file', { path: inside }, cwd)).toBe(true);
    expect(changesHumanRules('mcp__files__move_file', { source: 'a.md', destination: inside }, cwd)).toBe(true);
  });

  it('a path that climbs back into the folder', () => {
    expect(changesHumanRules('Write', { file_path: 'src/../.nightport-vault/00_Human_Rules/vision.md' }, cwd)).toBe(
      true,
    );
  });

  it('reading is never a change', () => {
    expect(changesHumanRules('Read', { file_path: inside }, cwd)).toBe(false);
    expect(changesHumanRules('Grep', { pattern: 'vision', path: '.nightport-vault/00_Human_Rules' }, cwd)).toBe(false);
    expect(changesHumanRules('Glob', { pattern: '**/*.md', path: '.nightport-vault/00_Human_Rules' }, cwd)).toBe(false);
    expect(changesHumanRules('read_file', { path: inside }, cwd)).toBe(false);
    expect(changesHumanRules('mcp__files__read_file', { path: inside }, cwd)).toBe(false);
    expect(changesHumanRules('mcp__files__list_directory', { path: '.nightport-vault/00_Human_Rules' }, cwd)).toBe(
      false,
    );
  });

  it('writes anywhere else are not its business', () => {
    expect(changesHumanRules('Write', { file_path: '.nightport-vault/10_Architecture/loop.md' }, cwd)).toBe(false);
    expect(changesHumanRules('Edit', { file_path: 'src/main.ts' }, cwd)).toBe(false);
    expect(changesHumanRules('Bash', { command: 'npm test' }, cwd)).toBe(false);
    expect(changesHumanRules('Write', {}, cwd)).toBe(false);
    expect(changesHumanRules('Write', null, cwd)).toBe(false);
  });

  it('a command that names the folder is a change unless it is one plain read', () => {
    const cmd = (command: string | string[]) => changesHumanRules('Bash', { command }, cwd);
    expect(cmd('cat .nightport-vault/00_Human_Rules/vision.md')).toBe(false);
    expect(cmd('Get-Content .nightport-vault\\00_Human_Rules\\vision.md')).toBe(false);
    expect(cmd('ls 00_Human_Rules')).toBe(false);
    expect(cmd('rg tokens 00_human_rules')).toBe(false);

    expect(cmd('echo x > .nightport-vault/00_Human_Rules/vision.md')).toBe(true);
    expect(cmd('echo x >> 00_HUMAN_RULES/vision.md')).toBe(true);
    expect(cmd('rm -rf 00_Human_Rules')).toBe(true);
    expect(cmd('Remove-Item 00_Human_Rules\\vision.md')).toBe(true);
    expect(cmd('mv 00_Human_Rules old')).toBe(true);
    expect(cmd('git checkout -- 00_Human_Rules')).toBe(true);
    expect(cmd('sed -i s/a/b/ 00_Human_Rules/vision.md')).toBe(true);
    expect(cmd("python -c \"open('00_Human_Rules/v.md','w')\"")).toBe(true);
    // A read with something chained after it.
    expect(cmd('cat 00_Human_Rules/vision.md; rm 00_Human_Rules/vision.md')).toBe(true);
    expect(cmd('cat 00_Human_Rules/vision.md | tee 00_Human_Rules/copy.md')).toBe(true);
    expect(cmd('cat 00_Human_Rules/vision.md && del 00_Human_Rules\\vision.md')).toBe(true);
    expect(cmd('cat $(echo 00_Human_Rules/vision.md)')).toBe(true);
    // Codex gives a command as a list.
    expect(cmd(['bash', '-lc', 'echo x > 00_Human_Rules/vision.md'])).toBe(true);
    // Gemini's name for it.
    expect(changesHumanRules('run_command', { CommandLine: 'del 00_Human_Rules\\vision.md' }, cwd)).toBe(true);
  });

  it('readsOnly: one reading command and nothing else', () => {
    expect(readsOnly('type notes.md')).toBe(true);
    expect(readsOnly('head -5 notes.md')).toBe(true);
    expect(readsOnly('')).toBe(false);
    expect(readsOnly('find . -delete')).toBe(false);
    expect(readsOnly('cat a.md\nrm a.md')).toBe(false);
    expect(readsOnly('cat `echo a.md`')).toBe(false);
  });

  it('the refusal tells the model what to do instead', () => {
    expect(HUMAN_RULES_REFUSAL).toContain('read-only for models');
    expect(HUMAN_RULES_REFUSAL).toContain('tell them what you would change');
  });
});

describe('the cards writer', () => {
  let dir: string;
  const props: BrainCardProps = {
    type: 'rule-card',
    domain: 'vision',
    status: 'active',
    lastVerified: null,
    reviewCycleDays: null,
  };
  const deps = () => ({ roots: () => [{ scope: 'harbor-game', dir, label: 'harbor-game' }], denied: () => false });

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'np-human-rules-'));
    mkdirSync(path.join(dir, '00_Human_Rules'), { recursive: true });
    mkdirSync(path.join(dir, '10_Architecture'), { recursive: true });
    writeFileSync(
      path.join(dir, '00_Human_Rules', 'vision.md'),
      '---\ntype: rule-card\n---\n# Vision\n\nCalm, small, finished.\n',
    );
    writeFileSync(path.join(dir, '10_Architecture', 'loop.md'), '---\ntype: note\n---\n# Loop\n\nTick.\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses a model saving or making a card in the folder, and leaves the file as it was', () => {
    const file = path.join(dir, '00_Human_Rules', 'vision.md');
    const before = readFileSync(file, 'utf8');
    expect(() =>
      saveCardFile(
        deps() as never,
        { scope: 'harbor-game', path: '00_Human_Rules/vision.md' },
        props,
        'Loud and big.',
        'model',
      ),
    ).toThrow(/read-only for models/);
    expect(() =>
      saveCardFile(deps() as never, { scope: 'harbor-game', path: '00_human_rules/vision.md' }, props, 'x', 'model'),
    ).toThrow(/read-only for models/);
    expect(() =>
      createCardFile(
        deps() as never,
        { scope: 'harbor-game', folder: '00_Human_Rules', title: 'New rule', props, body: 'x' },
        'model',
      ),
    ).toThrow(/read-only for models/);
    expect(() =>
      createCardFile(
        deps() as never,
        { scope: 'harbor-game', folder: '00_Human_Rules/locks', title: 'New rule', props, body: 'x' },
        'model',
      ),
    ).toThrow(/read-only for models/);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('the person still edits it, and a model still writes elsewhere', () => {
    saveCardFile(
      deps() as never,
      { scope: 'harbor-game', path: '00_Human_Rules/vision.md' },
      props,
      'Calm, small, shipped.',
    );
    expect(readFileSync(path.join(dir, '00_Human_Rules', 'vision.md'), 'utf8')).toContain('Calm, small, shipped.');
    saveCardFile(
      deps() as never,
      { scope: 'harbor-game', path: '10_Architecture/loop.md' },
      { ...props, type: 'note' },
      'Tock.',
      'model',
    );
    expect(readFileSync(path.join(dir, '10_Architecture', 'loop.md'), 'utf8')).toContain('Tock.');
  });
});
