import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitOps } from '../../electron/git-ops';
import { Worktrees } from '../../electron/chat/worktrees';
import type { Logger } from '../../electron/log';
import type { Chat, SavePoint } from '../../electron/shared/types';
import type { Store } from '../../electron/store/repo';

// A message waits for the checkpoint before it, and for its chat's copy while that is being put back.

const chat = { id: 4, provider: 'codex', worktreePath: 'C:/copy', branch: 'nightport/x-4', baseBranch: 'main' } as Chat;

function setUp() {
  const said: string[] = [];
  const kept: { finish(): void; fail(e: Error): void }[] = [];
  let putBack: () => void = () => undefined;
  const git = {
    turnPoint: () =>
      new Promise<SavePoint | null>((resolve, reject) => {
        kept.push({ finish: () => resolve(null), fail: reject });
      }),
    currentBranch: async () => chat.branch,
    filesSince: async () => [],
    anythingStaged: async () => false,
    restorePoint: () => new Promise<void>((resolve) => (putBack = resolve)),
  } as unknown as GitOps;
  const log = { warn: () => undefined, info: () => undefined } as unknown as Logger;
  const worktrees = new Worktrees({} as Store, git, 'C:/copies', log);
  let sent = 0;
  const begin = (c: Chat = chat) => {
    const first = worktrees.beforeTurn(c, 8, (t) => said.push(t));
    void first?.then(() => sent++);
    return first;
  };
  return { worktrees, begin, kept, said, sent: () => sent, putBack: () => putBack() };
}

const soon = () => vi.advanceTimersByTimeAsync(1);
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the checkpoint before a message', () => {
  it('is there before the message goes out', async () => {
    const t = setUp();
    t.begin();
    await soon();
    expect(t.sent()).toBe(0);
    t.kept[0]!.finish();
    await soon();
    expect(t.sent()).toBe(1);
    expect(t.said).toEqual([]);
  });

  it('holds up a message five seconds at most, says so once, and is not tried again', async () => {
    const t = setUp();
    t.begin();
    await vi.advanceTimersByTimeAsync(4900);
    expect(t.sent()).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(t.sent()).toBe(1);
    expect(t.said).toEqual([expect.stringContaining('takes too long')]);
    expect(t.begin()).toBeUndefined();
    expect(t.kept).toHaveLength(1);
  });

  it('never keeps a message back when git fails, and says why', async () => {
    const t = setUp();
    t.begin();
    await soon();
    t.kept[0]!.fail(new Error('no space left'));
    await soon();
    expect(t.sent()).toBe(1);
    expect(t.said).toEqual([expect.stringContaining('no space left')]);
  });

  it('is not for Claude, which keeps its own, nor for a chat in the folder itself', () => {
    const t = setUp();
    expect(t.begin({ ...chat, provider: 'claude' } as Chat)).toBeUndefined();
    expect(t.begin({ ...chat, worktreePath: null } as Chat)).toBeUndefined();
  });
});

describe('putting a copy back', () => {
  it("holds the chat's next message, whoever answers it, until it is over", async () => {
    const t = setUp();
    const claude = { ...chat, provider: 'claude' } as Chat;
    const done = t.worktrees.restorePoint(claude, 1);
    t.begin(claude);
    await soon();
    expect(t.sent()).toBe(0);
    t.putBack();
    await done;
    await soon();
    expect(t.sent()).toBe(1);
    expect(t.begin(claude)).toBeUndefined();
  });
});
