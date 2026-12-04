import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isEditableRel, readForEdit, saveNote } from '../../electron/vault/editing';
import { memoryEditTool } from '../../electron/memory/tools';
import { ensureMemoryFiles } from '../../electron/vault/memory';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'np-edit-'));
  ensureMemoryFiles(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (rel: string) => readFileSync(path.join(root, ...rel.split('/')), 'utf8');

describe('editing my notes in Nightport', () => {
  it("my memory, skills, library and chat notes are editable; Nightport's own notes are not", () => {
    expect(isEditableRel('memory/about-me.md')).toBe(true);
    expect(isEditableRel('memory/rules.md')).toBe(true);
    expect(isEditableRel('skills/weekly/SKILL.md')).toBe(true);
    expect(isEditableRel('library/ideas.md')).toBe(true);
    expect(isEditableRel('chats/2026-11-20 Fix (12)/notes.md')).toBe(true);
    expect(isEditableRel('memory/notes.md')).toBe(false);
    expect(isEditableRel('chats/2026-11-20 Fix (12)/2026-11-20 Fix (12).md')).toBe(false);
    expect(isEditableRel('projects/ZestSSH.md')).toBe(false);
    expect(isEditableRel('../outside.md')).toBe(false);
    expect(() => saveNote(root, 'projects/x.md', 'no')).toThrow();
  });

  it('saving keeps the version before in .history', () => {
    const before = readForEdit(root, 'memory/about-me.md');
    saveNote(root, 'memory/about-me.md', 'I build apps.\n');
    expect(read('memory/about-me.md')).toBe('I build apps.\n');
    const kept = readdirSync(path.join(root, '.history', 'memory'));
    expect(kept).toHaveLength(1);
    expect(readFileSync(path.join(root, '.history', 'memory', kept[0]!), 'utf8')).toBe(before);
  });
});

describe('any chat changing my memory and skills', () => {
  it('update_memory replaces or appends, keeping the properties', () => {
    saveNote(root, 'memory/rules.md', '---\ntitle: Rules\n---\nNo em dashes.\n');
    expect(memoryEditTool(root, 'update_memory', { file: 'rules', text: 'Short answers.', mode: 'append' })).toContain(
      'Saved',
    );
    expect(read('memory/rules.md')).toBe('---\ntitle: Rules\n---\nNo em dashes.\n\nShort answers.\n');
    memoryEditTool(root, 'update_memory', { file: 'rules', text: 'Only this.' });
    expect(read('memory/rules.md')).toBe('---\ntitle: Rules\n---\nOnly this.\n');
    expect(memoryEditTool(root, 'update_memory', { file: 'secrets', text: 'x' })).toContain('file must be');
  });

  it('save_skill makes a skill, then rewrites it', () => {
    expect(
      memoryEditTool(root, 'save_skill', {
        name: 'fork-check',
        description: 'Check my forks',
        instructions: '1. List forks.',
      }),
    ).toContain('skills/fork-check/SKILL.md');
    expect(read('skills/fork-check/SKILL.md')).toContain('1. List forks.');
    memoryEditTool(root, 'save_skill', {
      name: 'fork-check',
      description: 'Check my forks monthly',
      instructions: '1. New steps.',
    });
    expect(read('skills/fork-check/SKILL.md')).toContain('Check my forks monthly');
    expect(read('skills/fork-check/SKILL.md')).not.toContain('List forks');
    expect(existsSync(path.join(root, '.history', 'skills', 'fork-check'))).toBe(true);
    expect(memoryEditTool(root, 'save_skill', { name: 'Bad Name', description: 'x', instructions: 'y' })).toContain(
      'Not saved',
    );
  });
});
