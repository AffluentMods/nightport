import { describe, expect, it } from 'vitest';
import { parseInput } from '../../electron/ipc/contract';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { DESKTOP_ONLY, PHONE_CHANNELS } from '../../electron/remote/wire';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';
import {
  SUBJECT_ORDER,
  evidenceMark,
  freshnessMark,
  guides,
  sourceOf,
  subjectTitle,
  topicTitle,
  trustWords,
} from '../../src/brain/knowledge-words';

const CHANNELS = ['knowledge:map', 'knowledge:topics', 'knowledge:search', 'knowledge:read'] as const;

describe('the Knowledge page: what the window may ask', () => {
  it('names a project, a kind of work, a topic, words or ids', () => {
    expect(parseInput('knowledge:map', { projectId: null }).success).toBe(true);
    expect(parseInput('knowledge:map', { projectId: 4 }).success).toBe(true);
    expect(parseInput('knowledge:topics', { projectId: 4, workspace: 'web', topic: 'ui', offset: 25 }).success).toBe(
      true,
    );
    const r = parseInput('knowledge:search', { projectId: null, query: '  touch targets ' });
    expect(r.success && (r.data as { query: string }).query).toBe('touch targets');
    for (const ref of ['web/ui/a-b', 'web/ui/a-b#decision', 'web/ui/a-b#decision@120', 'web/ui/a-b@12000'])
      expect(parseInput('knowledge:read', { projectId: 1, ids: [ref] }).success, ref).toBe(true);
  });

  it("can't let itself in: who may see what is no part of the question", () => {
    expect(parseInput('knowledge:map', { projectId: 1, allowRoblox: true }).success).toBe(false);
    expect(parseInput('knowledge:map', {}).success).toBe(false);
    expect(parseInput('knowledge:search', { projectId: 1, query: 'x', workspaces: ['roblox'] }).success).toBe(false);
    expect(parseInput('knowledge:read', { projectId: 1, ids: ['web/ui/x'], allowRoblox: true }).success).toBe(false);
  });

  it.each([
    ['knowledge:topics', { projectId: 1, workspace: 'windows' }],
    ['knowledge:topics', { projectId: 1, workspace: '../web' }],
    ['knowledge:topics', { projectId: 1, workspace: 'web', topic: 'ui/..' }],
    ['knowledge:topics', { projectId: 1, workspace: 'web', offset: -1 }],
    ['knowledge:search', { projectId: 1, query: '   ' }],
    ['knowledge:search', { projectId: 1, query: 'x'.repeat(501) }],
    ['knowledge:search', { projectId: 1, query: 'x', limit: 11 }],
    ['knowledge:read', { projectId: 1, ids: [] }],
    ['knowledge:read', { projectId: 1, ids: ['a/b/c', 'a/b/d', 'a/b/e', 'a/b/f', 'a/b/g'] }],
    ['knowledge:read', { projectId: 1, ids: ['../../secrets.txt'] }],
  ] as const)('%s refuses %j', (channel, input) => {
    expect(parseInput(channel, input).success).toBe(false);
  });

  it('is only for the window on this computer', () => {
    for (const c of CHANNELS) {
      expect(DESKTOP_ONLY.has(c), c).toBe(true);
      expect(PHONE_CHANNELS.has(c), c).toBe(false);
    }
  });
});

describe('the Knowledge page: its words', () => {
  it('names topics as people write them', () => {
    expect(topicTitle('ui')).toBe('UI');
    expect(topicTitle('data-pipelines')).toBe('Data pipelines');
    expect(topicTitle('cli-ux')).toBe('CLI UX');
    expect([guides(1), guides(0), guides(12)]).toEqual(['1 guide', '0 guides', '12 guides']);
  });

  it('warns about what was not checked or was checked long ago', () => {
    expect(evidenceMark('draft').careful).toBe(true);
    expect(evidenceMark('source')).toEqual({ text: 'From its sources, not run', careful: false });
    expect(evidenceMark('tested')).toEqual({ text: 'Example was run', careful: false });
    expect(freshnessMark('current', '2026-03-01')).toEqual({ text: 'Checked March 2026', careful: false });
    expect(freshnessMark('aging', '2026-03-01')).toEqual({ text: 'Checked March 2026, getting old', careful: true });
    expect(freshnessMark('stale', '2024-12-31').text).toBe('Checked December 2024, over a year ago');
    // A day that is still to come counts as none.
    expect(freshnessMark('unreviewed', '2099-01-01')).toEqual({ text: 'No check date', careful: true });
  });

  it('has a plain name and a place for every kind of work', () => {
    expect([...SUBJECT_ORDER].sort()).toEqual([...WORKSPACE_IDS].sort());
    expect(subjectTitle('backend')).toBe('Online services');
    expect(trustWords({ evidence: 'tested', freshness: 'current', reviewed: '2026-12-31' })).toEqual({
      text: 'Example was run. Checked December 2026',
      careful: false,
    });
  });

  it('finds the address in a source, with or without words around it', () => {
    expect(sourceOf('https://www.example.com/guide/')).toEqual({
      href: 'https://www.example.com/guide/',
      label: 'example.com/guide',
    });
    expect(sourceOf('Focus order: https://example.com/a')).toEqual({
      href: 'https://example.com/a',
      label: 'Focus order',
    });
    expect(sourceOf('https://example.com/a (Focus order)')?.label).toBe('Focus order');
    expect(sourceOf('javascript:alert(1)')).toBeNull();
    expect(sourceOf('http://example.com')).toBeNull();
  });

  it('every source that ships can be opened', () => {
    const all = [...bundledKnowledge().entries.values()];
    expect(all.length).toBeGreaterThan(0);
    for (const e of all) for (const s of e.sources) expect(sourceOf(s), `${e.id}: ${s}`).not.toBeNull();
  });
});
