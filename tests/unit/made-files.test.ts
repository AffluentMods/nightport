import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isWritten, madeEntries, stepFiles, writtenPaths } from '../../electron/chat/made-files';
import type { HistoryItem } from '../../electron/shared/types';

let n = 0;
const tool = (name: string, input: unknown, ok: boolean | null = true) =>
  ({ type: 'tool', id: ++n, ord: n, tool: name, input, ok }) as unknown as HistoryItem;

describe('files a chat made', () => {
  it("reads Claude's and Gemini's writes and edits, and Codex's patches (not its deletes)", () => {
    expect(stepFiles('Write', { file_path: 'a.md' })).toEqual(['a.md']);
    expect(stepFiles('NotebookEdit', { notebook_path: 'n.ipynb' })).toEqual(['n.ipynb']);
    expect(
      stepFiles('Patch', {
        changes: [
          { path: 'x.ts', kind: 'update' },
          { path: 'gone.ts', kind: 'delete' },
        ],
      }),
    ).toEqual(['x.ts']);
    expect(stepFiles('Read', { file_path: 'a.md' })).toEqual([]);
    expect(stepFiles('Bash', { command: 'echo hi > a.md' })).toEqual([]);
  });

  it('lists finished writes once, newest first, made absolute against the working folder', () => {
    const cwd = path.resolve('/work/repo');
    const items = [
      tool('Write', { file_path: 'old.md' }),
      tool('Edit', { file_path: 'failed.md' }, false),
      tool('Edit', { file_path: path.join(cwd, 'OLD.md') }),
      tool('Write', { file_path: path.resolve('/elsewhere/resume.html') }),
    ];
    const written = writtenPaths(items, cwd);
    expect(written[0]).toBe(path.resolve('/elsewhere/resume.html'));
    expect(written).toHaveLength(process.platform === 'win32' ? 2 : 3);
    expect(written.some((f) => f.endsWith('failed.md'))).toBe(false);
    expect(isWritten(written, path.resolve('/elsewhere/resume.html'))).toBe(true);
    expect(isWritten(written, path.resolve('/elsewhere/other.html'))).toBe(false);
  });

  it("lists the ones still there, leaving out the chat folder's own lists", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'np-made-'));
    const artifacts = path.join(root, 'chat', 'artifacts');
    mkdirSync(artifacts, { recursive: true });
    mkdirSync(path.join(root, 'other'));
    const inChat = path.join(artifacts, 'a.md');
    const outside = path.join(root, 'other', 'resume.html');
    writeFileSync(inChat, 'a');
    writeFileSync(outside, '<p>hi</p>');
    const entries = madeEntries([outside, inChat, path.join(root, 'gone.txt')], [artifacts]);
    expect(entries.map((e) => e.path)).toEqual([outside]);
    expect(entries[0]).toMatchObject({ name: 'resume.html', size: 9 });
  });
});
