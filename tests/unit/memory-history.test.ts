import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { saveNote } from '../../electron/vault/editing';
import { MemoryHistory } from '../../electron/vault/memory-history';

const disk = vi.hoisted(() => ({ asked: 0, during: null as (() => void) | null }));
vi.mock('node:fs/promises', async (original) => {
  const fsp = await original<typeof import('node:fs/promises')>();
  return {
    ...fsp,
    readFile: async (...a: Parameters<typeof fsp.readFile>) => {
      const text = await fsp.readFile(...a);
      disk.asked += 1;
      const then = disk.during;
      disk.during = null;
      then?.();
      return text;
    },
  };
});

const log = { warn: () => undefined };

function vault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'np-memhist-'));
  mkdirSync(path.join(root, 'memory'));
  writeFileSync(path.join(root, 'memory', 'rules.md'), '# Rules\n\n- one\n');
  writeFileSync(path.join(root, 'memory', 'about-me.md'), '# About me\n');
  return root;
}

const kept = (root: string) => {
  const dir = path.join(root, '.history', 'memory');
  try {
    return readdirSync(dir)
      .sort()
      .map((n) => ({ name: n, text: readFileSync(path.join(dir, n), 'utf8') }));
  } catch {
    return [];
  }
};

describe('memory history', () => {
  it('keeps the version before a change made outside Nightport (a model, another editor)', () => {
    const root = vault();
    const h = new MemoryHistory(root, log);
    h.start();
    try {
      expect(h.check()).toEqual([]);
      writeFileSync(path.join(root, 'memory', 'rules.md'), '# Rules\n\n- one\n- two\n');
      expect(h.check()).toEqual(['memory/rules.md']);
      expect(kept(root)).toEqual([expect.objectContaining({ text: '# Rules\n\n- one\n' })]);
      expect(kept(root)[0]!.name).toMatch(/^rules\..+\.md$/);
      // Nothing more changed: nothing more kept.
      expect(h.check()).toEqual([]);
      expect(kept(root)).toHaveLength(1);
    } finally {
      h.close();
    }
  });

  it("doesn't keep the same version twice when Nightport's own save already kept it", () => {
    const root = vault();
    const h = new MemoryHistory(root, log);
    h.start();
    try {
      saveNote(root, 'memory/about-me.md', '# About me\n\nShort answers.\n');
      expect(h.check()).toEqual(['memory/about-me.md']);
      expect(kept(root).map((k) => k.text)).toEqual(['# About me\n']);
    } finally {
      h.close();
    }
  });

  it('sees a change by itself, and an older look never undoes what a later one saw', async () => {
    const root = vault();
    const rules = path.join(root, 'memory', 'rules.md');
    const h = new MemoryHistory(root, log);
    h.start();
    try {
      writeFileSync(rules, 'second');
      await vi.waitFor(() => expect(kept(root).map((k) => k.text)).toEqual(['# Rules\n\n- one\n']), 8000);
      expect(disk.asked).toBeGreaterThan(0);
      // Read off this thread, and changed and looked at by somebody else before that text got here.
      const slowly = () => (h as unknown as { checkSlowly(): Promise<void> }).checkSlowly();
      writeFileSync(rules, 'third');
      disk.during = () => {
        writeFileSync(rules, 'fourth');
        expect(h.check()).toEqual(['memory/rules.md']);
      };
      await slowly();
      expect(disk.during).toBeNull();
      const texts = () => kept(root).map((k) => k.text);
      expect(texts().sort()).toEqual(['# Rules\n\n- one\n', 'second']);
      expect(h.check()).toEqual([]);
      // Closed meanwhile: nothing more is written.
      writeFileSync(rules, 'fifth');
      disk.during = () => h.close();
      await slowly();
      expect(texts()).toHaveLength(2);
    } finally {
      h.close();
    }
  });

  it('leaves notes.md alone (Nightport rebuilds it)', () => {
    const root = vault();
    writeFileSync(path.join(root, 'memory', 'notes.md'), 'a');
    const h = new MemoryHistory(root, log);
    h.start();
    try {
      writeFileSync(path.join(root, 'memory', 'notes.md'), 'b');
      expect(h.check()).toEqual([]);
      expect(kept(root)).toEqual([]);
    } finally {
      h.close();
    }
  });
});
