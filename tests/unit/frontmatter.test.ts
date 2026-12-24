import { describe, expect, it } from 'vitest';
import { metaPills, splitFrontMatter } from '../../src/frontmatter';

describe("a note's front matter", () => {
  it('splits key: value lines and lists from the body', () => {
    const f = splitFrontMatter(
      '---\nid: card-12\ntype: rule\ndomain: security\nstatus: active\nreview_cycle_days: 30\ntags: [keys, "vault"]\n---\n\n# Keep keys out of logs\n\nNever print a key.',
    );
    expect(f).toEqual({
      meta: {
        id: 'card-12',
        type: 'rule',
        domain: 'security',
        status: 'active',
        review_cycle_days: '30',
        tags: ['keys', 'vault'],
      },
      body: '# Keep keys out of logs\n\nNever print a key.',
    });
  });

  it('reads "- item" lists under a key', () => {
    expect(splitFrontMatter('---\ntags:\n  - a\n  - b\n---\nBody')?.meta.tags).toEqual(['a', 'b']);
  });

  it('leaves text that only opens with a rule alone', () => {
    expect(splitFrontMatter('---\nThis is a paragraph between rules.\n---\nMore')).toBeNull();
    expect(splitFrontMatter('Hello\n---\nid: x\n---')).toBeNull();
  });
});

describe('front matter labels', () => {
  it('shows every key, the main three first, so a reply that opens with front matter hides nothing', () => {
    const f = splitFrontMatter('---\ntitle: HUD plan\nowner: tiny-keeps\nstatus: draft\n---\n# HUD\n');
    const m = metaPills(f!.meta);
    expect(m.pills).toEqual([
      { key: 'status', value: 'draft', main: true },
      { key: 'title', value: 'HUD plan', main: false },
      { key: 'owner', value: 'tiny-keeps', main: false },
    ]);
    expect(m.more).toBe(0);
  });

  it('counts the rest past eight other keys, and keeps tags apart', () => {
    const meta: Record<string, string | string[]> = { tags: ['a', 'b'] };
    for (let i = 1; i <= 10; i++) meta[`k${i}`] = `v${i}`;
    const m = metaPills(meta);
    expect(m.pills).toHaveLength(8);
    expect(m.more).toBe(2);
    expect(m.tags).toEqual(['a', 'b']);
  });
});
