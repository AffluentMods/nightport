import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '../../electron/shared/types';
import type { VerifyRun } from '../../electron/shared/verification';
import { ago, aiName, folderWords, lastUsed, mediaWords, ownChecksWords, shipsAs } from '../../src/pages/project/words';

const NOW = Date.UTC(2026, 11, 31, 12);
const MIN = 60_000;

describe('the words of the project pages', () => {
  it('says how long ago something was', () => {
    const at = (ms: number) => ago(NOW - ms, NOW);
    expect([at(10_000), at(MIN), at(3 * MIN), at(60 * MIN), at(26 * 60 * MIN), at(5 * 24 * 60 * MIN)]).toEqual([
      'just now',
      '1 minute ago',
      '3 minutes ago',
      '1 hour ago',
      'yesterday',
      '5 days ago',
    ]);
  });

  it("reads the database's times as UTC", () => {
    expect(lastUsed({ activeAt: '2026-12-31 11:57:00' })).toBe(NOW - 3 * MIN);
    expect(lastUsed({ activeAt: null })).toBeNull();
  });

  it('calls the AIs by the names people know', () => {
    expect(aiName({ provider: 'codex' } as Chat)).toBe('ChatGPT');
    expect(aiName({ provider: 'api' } as Chat, 'Mistral')).toBe('Mistral');
  });

  it('says what is odd about a folder, and nothing about an ordinary one', () => {
    const is = { projectId: 1, state: 'here' as const, git: false, cloud: false, empty: false };
    expect(folderWords(is)).toBeNull();
    expect(folderWords({ ...is, cloud: true })?.title).toContain('cloud drive');
    // Gone counts for more than where it was.
    expect(folderWords({ ...is, cloud: true, state: 'gone' })?.title).toContain("isn't there");
  });

  it('counts the media by kind', () => {
    expect(mediaWords([{ kind: 'audio' }, { kind: 'image' }, { kind: 'image' }])).toBe('2 pictures, 1 sound');
    expect(mediaWords([])).toBe('Pictures, sounds and models');
  });

  it('goes to the stores as what I chose, else as what it was set up as', () => {
    expect(shipsAs('game', ['mobile'])).toBe('game');
    expect(shipsAs(null, ['mobile-game'])).toBe('mobile');
    expect(shipsAs(null, ['vr'])).toBe('game');
    expect(shipsAs('web', ['web'])).toBeNull();
  });

  it('never says all passed when a check failed or did not run', () => {
    const run = (...states: string[]) =>
      [
        {
          startedAt: NOW - 60 * MIN,
          checks: states.map((state, i) => ({
            id: `c${i}`,
            kind: 'test',
            title: `Check ${i}`,
            state,
            startedAt: NOW - 60 * MIN,
          })),
        },
      ] as unknown as VerifyRun[];
    expect(ownChecksWords([], NOW)).toContain('None has run yet');
    expect(ownChecksWords(run('passed', 'passed'), NOW)).toContain('All passed 1 hour ago');
    expect(ownChecksWords(run('passed', 'failed'), NOW)).toBe('Check 1 found problems 1 hour ago');
    expect(ownChecksWords(run('passed', 'skipped'), NOW)).not.toContain('All passed');
  });
});

describe('what a chat opens with beside it', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.resetModules();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('shows the changes once, also when React asks twice for the same opening', async () => {
    const side = await import('../../src/chat-side');
    side.openBeside(7, 'changes');
    expect([side.besideChat(7, 1), side.besideChat(7, 1)]).toEqual(['changes', 'changes']);
    await new Promise((r) => setTimeout(r, 5));
    expect(side.besideChat(7, 1)).toBeNull();
  });

  it('shows a phone in the chats of a project that asked for it, until I closed it', async () => {
    const side = await import('../../src/chat-side');
    side.setPhoneBeside(1, true);
    expect([side.besideChat(7, 1), side.besideChat(8, 2), side.besideChat(9, null)]).toEqual(['device', null, null]);
    await new Promise((r) => setTimeout(r, 5));
    expect(side.besideChat(7, 1)).toBeNull();
    side.setPhoneBeside(1, false);
    expect(side.besideChat(10, 1)).toBeNull();
  });
});
