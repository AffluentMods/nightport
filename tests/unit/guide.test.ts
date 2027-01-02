// The guide is what people and Ask Nightport go by: it must name real places and labels, and be findable.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_PAGES, assistantHelp, parseAssistantCall } from '../../electron/chat/assistant';
import { GUIDE, GUIDE_TOPICS, searchGuide } from '../../electron/shared/guide';
import { SETTINGS_ANCHORS } from '../../src/settings/catalog';

const sources = (dir: string): string =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.(tsx?|html)$/.test(f.name))
    .map((f) => readFileSync(path.join(f.parentPath, f.name), 'utf8'))
    .join('\n');

describe('the guide', () => {
  it('has one id per topic, steps in each, and no long dashes', () => {
    expect(new Set(GUIDE_TOPICS.map((t) => t.id)).size).toBe(GUIDE_TOPICS.length);
    for (const t of GUIDE_TOPICS) expect(t.steps.length, t.id).toBeGreaterThan(0);
    expect(JSON.stringify(GUIDE)).not.toMatch(/[\u2012-\u2015]/);
    for (const t of GUIDE_TOPICS)
      for (const s of [t.what, ...t.steps, ...(t.notes ?? [])])
        expect(s.split('**').length % 2, `${t.id}: ${s}`).toBe(1);
  });

  it('goes only to settings that exist', () => {
    const src = sources('src');
    for (const t of GUIDE_TOPICS)
      if (t.go && 'settings' in t.go) {
        expect(SETTINGS_ANCHORS, t.id).toHaveProperty(t.go.settings);
        expect(src, `${t.id}: an element with id ${t.go.settings}`).toMatch(
          new RegExp(`(id="${t.go.settings}"|id: '${t.go.settings}'|id=\\{\`settings-)`),
        );
      }
  });

  it('names buttons and pages as the screen has them', () => {
    // Line breaks inside a JSX label don't show, and & and ' are &amp; and &apos; in some places.
    const src = (sources('src') + sources('electron'))
      .replace(/\s+/g, ' ')
      .replaceAll('&amp;', '&')
      .replaceAll('&apos;', "'");
    // Keys, things of the browser's or GitHub's, and labels put together from parts.
    const other =
      /^(Ctrl\+|Alt\+|Shift\+|Enter$|Esc$|@$|\/|\[$|Up$|Developer mode$|Load unpacked$|Merge into$|Send$|Start$)/;
    const missing = GUIDE_TOPICS.flatMap((t) =>
      [t.what, ...t.steps, ...(t.notes ?? [])].flatMap((s) =>
        [...s.matchAll(/\*\*([^*]+)\*\*/g)]
          .map((m) => m[1]!)
          .filter((l) => !other.test(l) && !src.replace(electronGuide, '').includes(l))
          .map((l) => `${t.id}: ${l}`),
      ),
    );
    expect(missing).toEqual([]);
  });

  // The words of 2.0. What the app no longer says would send somebody looking for a button that is gone.
  it('uses no name from before 2.0 as the name of a button', () => {
    const gone =
      /\*\*(Allow|Deny|Ask first|Accept edits|Plan only|Second opinion|Compact|Effort|Team|Huddle|Compare|Broadcast|Start chat|Edit profile)\*\*|beside \*\*New chat\*\*|this PC|on the PC|Codex/;
    const found = GUIDE_TOPICS.flatMap((t) =>
      // The size of everything is called Compact in Look and text.
      t.id === 'look' ? [] : [t.title, t.what, ...t.steps, ...(t.notes ?? [])].filter((s) => gone.test(s)),
    );
    expect(found).toEqual([]);
  });

  it('finds the right topic from plain questions', () => {
    const first = (q: string) => searchGuide(q)[0]?.id;
    expect(first('How do I pair my phone?')).toBe('phone');
    expect(first('connect claude')).toBe('connect-ai');
    expect(first('how can I use an openrouter key')).toBe('api-keys');
    expect(first('use a free ai')).toBe('free-ai');
    expect(first('How do I undo a change?')).toMatch(/changes|edit-retry/);
    expect(first('make a skill')).toBe('skills');
    expect(first('what is a huddle')).toMatch(/huddle|which-one/);
    expect(first('remind me every day')).toBe('reminders');
    expect(first('dark theme')).toBe('look');
    expect(first('github pull request')).toBe('pull-request');
    expect(first('mcp server')).toBe('tool-servers');
    expect(first('stop everything that is running')).toBe('tasks');
    expect(first('what is waiting for me')).toBe('needs-you');
    expect(first('set up my project for web and backend')).toBe('workspace');
    expect(first('convert my game into a studio')).toBe('game-studio');
    expect(first('update the knowledge packs only')).toBe('workspace-upgrade');
    expect(first('roll back the workspace upgrade')).toBe('workspace-rollback');
    expect(first('run the lint and type check of my project')).toBe('project-checks');
    expect(first('bring back a chat I archived')).toBe('bring-back');
    expect(first('make a backup')).toBe('backup');
    expect(first('read the built-in guides')).toBe('guides');
    expect(first('how do I use two accounts')).toBe('connect-ai');
    expect(searchGuide('')).toEqual([]);
    expect(searchGuide('zzqx')).toEqual([]);
  });

  it('is what Ask Nightport answers from, and it can open every topic', () => {
    expect(parseAssistantCall({ action: 'help', query: ' pair a phone ' })).toEqual({
      action: 'help',
      query: 'pair a phone',
    });
    const text = assistantHelp('pair a phone');
    expect(text).toContain('Use your chats from your phone (topic phone)');
    expect(text).toContain('Show the code');
    expect(text).not.toContain('**');
    // Nothing found, or nothing asked: every topic, so it can pick one.
    for (const q of ['', 'zzqx']) for (const t of GUIDE_TOPICS) expect(assistantHelp(q)).toContain(`- ${t.id}: `);
    for (const t of GUIDE_TOPICS)
      expect(parseAssistantCall({ action: 'open', topic: t.id })).toEqual({
        action: 'open',
        chat: null,
        page: `guide:${t.id}`,
      });
    expect(() => parseAssistantCall({ action: 'open', topic: 'nope' })).toThrow(/no help topic/);
    expect(ASSISTANT_PAGES).toContain('help');
  });
});

/** The guide's own text, which must not count as the screen. */
const electronGuide = readFileSync('electron/shared/guide.ts', 'utf8').replace(/\s+/g, ' ').replaceAll('&amp;', '&');
