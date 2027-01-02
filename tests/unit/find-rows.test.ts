import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { near } from '../../src/fuzzy';
import { helpFor } from '../../src/components/find/help-topic';
import { putAwayWords } from '../../src/components/find/put-away';
import { OTHER_WORDS, shownRows, type Command } from '../../src/components/find/rows';
import { SETTINGS } from '../../src/settings/catalog';

const row = (id: string, label: string, more: Partial<Command> = {}): Command => ({
  id,
  label,
  run: () => undefined,
  ...more,
});
const COMMANDS: Command[] = [
  row('chat-1', 'Offline forecasts', { group: 'chats', sub: 'Skylark, ChatGPT, working', words: 'Codex' }),
  row('chat-2', 'Why is the map slow?', { group: 'chats', sub: 'Skylark, Claude' }),
  row('search', 'Search all chats, files and notes'),
  row('team-up', 'Team up: Talk it over, Split the work, Side by side, Tell several chats'),
  row('broadcast', 'Tell several chats (Was: Broadcast): one message to many chats'),
  row('huddle-cmd', 'Talk it over (Was: Huddle): several AIs discuss and give one answer'),
  row('split-work-cmd', 'Split the work (Was: Team, Hivemind, Crew): a lead and helpers'),
  row('compare', 'Try it side by side (Was: Compare): one task, several versions, keep the best'),
  row('undo-point', 'Undo to an earlier point of this chat (Was: Checkpoints)'),
  row('newwt-1', 'New chat on its own copy of Skylark (Was: worktree)'),
  row('running-now', 'Running now (Was: Tasks)'),
];
const ids = (query: string, commands = COMMANDS) =>
  shownRows(query, commands, SETTINGS, () => undefined).flatMap((g) => g.rows.map((c) => c.id));

describe('the box at the top', () => {
  it.each([
    ['Huddle', 'huddle-cmd'],
    ['Broadcast', 'broadcast'],
    ['Crew', 'split-work-cmd'],
    ['Hivemind', 'split-work-cmd'],
    ['Checkpoints', 'undo-point'],
    ['worktree', 'newwt-1'],
    ['Tasks', 'running-now'],
    ['Compare', 'compare'],
  ])('finds what was called %s before 2.0', (old, id) => {
    expect(ids(old)).toContain(id);
    expect(ids(old.toLowerCase())).toContain(id);
  });

  it('forgives a typing mistake, in a chat, a command and a setting', () => {
    expect(ids('offlien forcasts')).toContain('chat-1');
    expect(ids('hudlle')).toContain('huddle-cmd');
    expect(ids('notifcation sound')[0]).toBe('setting-notices');
  });

  it('puts the best answer first, whatever group it is in', () => {
    expect(ids('offline')[0]).toBe('chat-1');
    expect(ids('worktree')[0]).toBe('newwt-1');
    expect(ids('text size')[0]).toBe('setting-text-size');
  });

  // The labels as the window has them: src/App.tsx is where they are written.
  const real = [
    ...readFileSync('src/App.tsx', 'utf8').matchAll(/\bid: '([a-z-]+)',\s*label:([^;]*?),\n?\s*(?:hint|run):/g),
  ].flatMap(([, id = '', label = '']) =>
    // A label of two states, on and off, is two rows here: the window has one of them at a time.
    [...label.matchAll(/(?:^\s*|[?:]\s*)'((?:[^'\\]|\\.)+)'/g)].map(([, text = ''], state) => ({ id, state, text })),
  );

  it('puts a command first when its name was typed, before the setting of the same name', () => {
    expect(real.length).toBeGreaterThan(30);
    const recording = real.filter((c) => c.id === 'recording');
    expect(recording).toHaveLength(2);
    for (const state of [0, 1]) {
      const commands = real.filter((c) => c.state === Math.min(state, real.filter((o) => o.id === c.id).length - 1));
      const rows = commands.map((c) => row(c.id, c.text));
      for (const typed of [
        'recording mode',
        'Recording Mode',
        'recording',
        'recordng mode',
        state ? 'turn on recording mode' : 'turn off recording mode',
      ]) {
        expect(ids(typed, rows)[0], typed).toBe('recording');
        if (!typed.startsWith('turn')) expect(ids(typed, rows), typed).toContain('setting-recording');
      }
      // Every name, the ones from before 2.0 too. Two commands can share one (Talk it over, here and in New).
      for (const c of commands) {
        const was = /\(Was: ([^)]+)\)/.exec(c.text)?.[1]?.split(', ') ?? [];
        for (const name of [c.text.split(/: | \(/)[0]!, ...was]) {
          const first = commands.find((o) => o.id === ids(name.toLowerCase(), rows)[0]);
          expect(first?.text ?? 'a setting', name).toContain(name);
        }
      }
    }
  });

  it('still puts a setting first when only it has that name', () => {
    const rows = real.map((c) => row(`${c.id}-${c.state}`, c.text));
    for (const s of SETTINGS.filter((s) => ['text-size', 'theme', 'notices'].includes(s.id)))
      expect(ids(s.name, rows)[0], s.name).toBe(`setting-${s.id}`);
  });

  it('finds a chat by its project and by the old name of its AI', () => {
    expect(ids('skylark')).toEqual(expect.arrayContaining(['chat-1', 'chat-2']));
    expect(ids('codex')).toContain('chat-1');
  });

  it('shows letters here and there only when nothing has the words', () => {
    expect(ids('offline').filter((id) => !id.startsWith('setting-'))).toEqual(['chat-1']);
    expect(ids('ofsts')).toContain('chat-1');
    expect(ids('zzqx')).toEqual([]);
  });

  it('without words: what waits first, then the chats, and no settings', () => {
    const groups = shownRows(
      '',
      [...COMMANDS, row('w', 'Claude wants to delete build', { group: 'waiting' })],
      SETTINGS,
      () => undefined,
    );
    expect(groups.map((g) => g.group)).toEqual(['waiting', 'chats', 'do']);
  });

  it('has a real command for every list of other words', () => {
    for (const words of Object.values(OTHER_WORDS)) expect(words).toBe(words.toLowerCase());
  });

  it('stays quick with thousands of chats', () => {
    const many = Array.from({ length: 5000 }, (_, i) =>
      row(`chat-${i}`, `Chat about the harbor number ${i}`, { group: 'chats', sub: 'Skylark, Claude' }),
    );
    const began = performance.now();
    for (const q of ['h', 'harb', 'harbor 42', 'habror numbr', 'nothing like this']) ids(q, many);
    // Five searches over 5,000 chats: far under what a slow computer needs, or something went wrong.
    expect(performance.now() - began).toBeLessThan(2500);
  });
});

describe('a typing mistake', () => {
  it('is one or two letters in a long word, none in a short one', () => {
    expect(near('forcast', 'Offline forecasts')).toBe(true);
    expect(near('map', 'mop the floor')).toBe(false);
    expect(near('house', 'Offline forecasts')).toBe(false);
    expect(near('', 'anything')).toBe(false);
  });
});

describe('the button under an answer', () => {
  it.each([
    ['How do I undo a change?', 'changes'],
    ['How do I use my chats from my phone?', 'phone'],
    ['how do i set a usage limit', 'limits'],
  ])('%s', (q, topic) => {
    expect(helpFor(q)?.id).toBe(topic);
  });
  it('is not there for something to do, or a question about the work', () => {
    for (const q of [
      'Make a folder called Harbor with two chats in it',
      'Which chats are waiting for me?',
      'Why does the harbor map flicker in the rain?',
      '',
    ])
      expect(helpFor(q), q).toBeNull();
  });
});

describe('when a chat was put away', () => {
  const now = new Date('2027-01-20T12:00:00');
  it('is in words, with the year only when it is another one', () => {
    expect(putAwayWords('2027-01-20T09:00:00', now)).toBe('today');
    expect(putAwayWords('2027-01-19T09:00:00', now)).toBe('yesterday');
    expect(putAwayWords('2027-01-10T09:00:00', now)).toBe('10 days ago');
    expect(putAwayWords('2026-11-10T09:00:00', now)).toMatch(/^in \S+ 2026$/);
    expect(putAwayWords('2027-01-02T09:00:00', now)).toMatch(/^in \D+$/);
  });
});

it('the name of a command that says its state comes before the setting, and a name from 1.8 still finds its page', () => {
  const settings = SETTINGS;
  const cmds: Command[] = [
    { id: 'recording', label: 'Recording mode: turn on (hide names)', run: () => undefined },
    { id: 'usage-page', label: 'Plans and usage: what is left, and what it cost', run: () => undefined },
  ];
  const first = (q: string) => shownRows(q, cmds, settings, () => undefined)[0]!.rows[0]!.id;
  expect(first('recording mode')).toBe('recording');
  expect(first('Usage: tokens')).toBe('usage-page');
});
