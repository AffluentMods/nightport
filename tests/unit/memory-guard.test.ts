import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEMORY_TOOL, touchesMemory } from '../../electron/chat/memory-guard';

const root = path.resolve('/Users/me/Nightport');
const memory = [path.join(root, 'memory', 'about-me.md'), path.join(root, 'memory', 'rules.md')];
const cwd = path.resolve('/work/repo');

describe('what counts as changing my memory', () => {
  it("Nightport's own update_memory, by either name", () => {
    expect(touchesMemory(MEMORY_TOOL, {}, memory, cwd)).toBe(true);
    expect(touchesMemory('update_memory', {}, memory, cwd)).toBe(true);
    // Even with no memory files given, so Auto can never answer it yes.
    expect(touchesMemory(MEMORY_TOOL, {}, [], cwd)).toBe(true);
    expect(touchesMemory('update_memory', {}, [], cwd)).toBe(true);
  });

  it('a file tool on about-me or rules, however the path is written', () => {
    expect(touchesMemory('Edit', { file_path: memory[1] }, memory, cwd)).toBe(true);
    expect(touchesMemory('Write', { file_path: path.relative(cwd, memory[0]!) }, memory, cwd)).toBe(true);
    expect(touchesMemory('write_file', { path: memory[1] }, memory, cwd)).toBe(true);
    expect(touchesMemory('Patch', { changes: [{ path: memory[0], kind: 'update' }] }, memory, cwd)).toBe(true);
    if (process.platform === 'win32')
      expect(touchesMemory('Edit', { file_path: memory[1]!.toUpperCase() }, memory, cwd)).toBe(true);
  });

  it('a command that names one', () => {
    expect(touchesMemory('Bash', { command: `echo "- x" >> ${memory[1]}` }, memory, cwd)).toBe(true);
    expect(touchesMemory('Bash', { command: 'cat >> ../Nightport/memory/rules.md' }, memory, cwd)).toBe(true);
  });

  it('nothing else: other files, notes.md, reading tools, no memory files given', () => {
    expect(touchesMemory('Edit', { file_path: path.join(cwd, 'rules.md') }, memory, cwd)).toBe(false);
    expect(touchesMemory('Write', { file_path: path.join(root, 'memory', 'notes.md') }, memory, cwd)).toBe(false);
    expect(touchesMemory('Bash', { command: 'npm test' }, memory, cwd)).toBe(false);
    expect(touchesMemory('Edit', { file_path: memory[1] }, [], cwd)).toBe(false);
  });
});
