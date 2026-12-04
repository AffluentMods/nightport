import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseFrontMatter } from '../../electron/vault/markdown';
import { LinkResolver, countWords, linkTargets, tagsOf, withoutCode } from '../../electron/vault/links';

// The knowledge graph's note links must match Obsidian's: tests/fixtures/obsidian-links/obsidian.json
// is what the real Obsidian's metadata cache said about the vault next to it (resolved and unresolved
// links, and tags), dumped through the DevTools protocol from a scratch profile.

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'obsidian-links');
const VAULT = path.join(FIXTURE, 'vault');
const obsidian = JSON.parse(readFileSync(path.join(FIXTURE, 'obsidian.json'), 'utf8')) as {
  resolved: Record<string, Record<string, number>>;
  unresolved: Record<string, Record<string, number>>;
  tags: Record<string, { body: string[]; fm: string[] | string | null }>;
};
const nonEmpty = (m: Record<string, Record<string, number>>) =>
  Object.fromEntries(Object.entries(m).filter(([, v]) => Object.keys(v).length));

function walk(dir: string, rel = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith('.')) return [];
    const r = rel ? `${rel}/${name}` : name;
    return statSync(path.join(dir, name)).isDirectory() ? walk(path.join(dir, name), r) : [r];
  });
}

function readVault() {
  const files = walk(VAULT);
  const resolver = new LinkResolver(files);
  const resolved: Record<string, Record<string, number>> = {};
  const unresolved: Record<string, Record<string, number>> = {};
  const tags: Record<string, string[]> = {};
  for (const src of files.filter((f) => f.endsWith('.md'))) {
    const { props, body } = parseFrontMatter(readFileSync(path.join(VAULT, src), 'utf8'));
    tags[src] = tagsOf(props, withoutCode(body));
    for (const t of linkTargets(props, body)) {
      const dest = resolver.resolve(t, src);
      const map = dest ? (resolved[src] ??= {}) : (unresolved[src] ??= {});
      const key = dest ?? t.split('#')[0]!.trim();
      map[key] = (map[key] ?? 0) + 1;
    }
  }
  return { resolved, unresolved, tags };
}

describe('links, as Obsidian resolves them', () => {
  it('match Obsidian for every note of the fixture vault, resolved and unresolved, with counts', () => {
    const v = readVault();
    expect(nonEmpty(v.resolved)).toEqual(nonEmpty(obsidian.resolved));
    expect(nonEmpty(v.unresolved)).toEqual(nonEmpty(obsidian.unresolved));
  });

  it('match Obsidian\'s tags (properties and text, not code, not "(#x" or "a#x", not numbers)', () => {
    const v = readVault();
    for (const [file, got] of Object.entries(v.tags)) {
      const o = obsidian.tags[file]!;
      const fm = o.fm === null ? [] : (Array.isArray(o.fm) ? o.fm : [o.fm]).map((t) => `#${t}`);
      expect(got.map((t) => t.toLowerCase()).sort(), file).toEqual(
        [...new Set([...fm, ...o.body].map((t) => t.toLowerCase()))].sort(),
      );
    }
  });

  it('prefers the note in the same folder, then the shortest path', () => {
    const r = new LinkResolver(['zz/f.md', 'folder/f.md', 'x/notes/deep.md', 'y/deep/deep.md', 'c.md', 'folder/c.md']);
    expect(r.resolve('f', 'folder/g.md')).toBe('folder/f.md');
    expect(r.resolve('f', 'a.md')).toBe('zz/f.md');
    expect(r.resolve('deep', 'a.md')).toBe('y/deep/deep.md');
    // A path from the root beats the same folder.
    expect(r.resolve('c', 'folder/d.md')).toBe('c.md');
    expect(r.resolve('./c', 'folder/d.md')).toBe('folder/c.md');
    expect(r.resolve('../../escape', 'folder/d.md')).toBeNull();
    expect(r.resolve('#x', 'folder/d.md')).toBe('folder/d.md');
  });

  it('counts words without the properties', () => {
    expect(countWords('---\ntitle: x y z\n---\nOne two three.\n')).toBe(3);
    expect(countWords("don't stop-me now, 3 times")).toBe(5);
  });
});
