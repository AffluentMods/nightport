// © 2026 Affluent Labs LLC. All rights reserved.
import { describe, expect, it } from 'vitest';
import { WatchActivity } from '../../electron/graph/watch';

describe('watch activity', () => {
  it('records inspection targets without retaining source content or search terms', () => {
    const w = new WatchActivity(() => 10);
    w.record(2, 'reader', 3, 'mcp__vault__read_note', { path: 'notes/a', content: 'private' });
    w.record(2, 'reader', 3, 'search_vault', { query: 'private' });
    w.record(2, 'reader', 3, 'Write', { path: 'ignored' });
    expect(w.recent().map((e) => e.target)).toEqual(['notes/a', 'c:2']);
    expect(JSON.stringify(w.recent())).not.toContain('private');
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
