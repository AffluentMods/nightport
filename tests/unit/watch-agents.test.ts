// © 2026 Affluent Labs LLC. All rights reserved.
import { describe, expect, it } from 'vitest';
import { WatchActivity } from '../../electron/graph/watch';

const ROOT = process.platform === 'win32' ? 'C:\\work\\tiny-keeps' : '/work/tiny-keeps';
const IN_ROOT = (rel: string) =>
  process.platform === 'win32' ? `${ROOT}\\${rel.replaceAll('/', '\\')}` : `${ROOT}/${rel}`;

describe('watch activity', () => {
  it('records inspection targets without retaining source content or search terms', () => {
    const w = new WatchActivity(() => 10);
    w.record(2, 'reader', 3, 'mcp__vault__read_note', { path: 'notes/a', content: 'private' });
    w.record(2, 'reader', 3, 'search_vault', { query: 'private' });
    w.record(2, 'reader', 3, 'Write', { file_path: 'src/b.ts', content: 'private' });
    expect(w.recent().map((e) => [e.target, e.kind])).toEqual([
      ['notes/a', 'read'],
      ['c:2', 'read'],
      ['src/b.ts', 'write'],
    ]);
    expect(JSON.stringify(w.recent())).not.toContain('private');
  });

  it('names the Brain nodes a read or a change may be, best first, ending with the chat and its project', () => {
    const w = new WatchActivity(() => 10);
    w.record(5, 'codex', 7, 'Read', { file_path: IN_ROOT('docs/plan.md') }, ROOT);
    w.record(5, 'codex', 7, 'file_change', { changes: [{ path: IN_ROOT('src/hud.ts') }] }, ROOT);
    w.record(5, 'codex', 7, 'graph_node', { nodeId: 'n:Projects/tiny.md' }, ROOT);
    w.record(5, 'codex', 7, 'mcp__vault__read_note', { path: 'Projects/tiny.md' }, ROOT);
    w.record(5, 'codex', 7, 'Read', { file_path: 'C:\\elsewhere\\x.ts' }, ROOT);
    expect(w.recent().map((e) => e.nodes)).toEqual([
      ['d:7:docs/plan.md', 'f:7:docs/plan.md', 'c:5', 'p:7'],
      ['d:7:src/hud.ts', 'f:7:src/hud.ts', 'c:5', 'p:7'],
      ['n:Projects/tiny.md', 'c:5', 'p:7'],
      ['n:Projects/tiny.md', 'c:5', 'p:7'],
      ['c:5', 'p:7'],
    ]);
    expect(w.recent()[1]!.provider).toBe('codex');
  });

  it('evicts by capacity and expires entries at 60 seconds', () => {
    let now = 0;
    const w = new WatchActivity(() => now, 2);
    for (const tool of ['graph_node', 'project_brief', 'script_read', 'Read']) {
      w.record(9, 'reader', 4, tool, { path: tool });
      now++;
    }
    expect(w.recent().map((e) => e.target)).toEqual(['script_read', 'Read']);
    now = 60002;
    expect(w.recent().map((e) => e.target)).toEqual(['Read']);
    now++;
    expect(w.recent()).toEqual([]);
  });
});
