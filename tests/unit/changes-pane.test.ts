import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const git = vi.hoisted(() => ({ status: vi.fn(), diff: vi.fn() }));
vi.mock('../../src/api', () => ({ api: { git }, unwrap: <T>(p: T) => p }));
vi.mock('../../src/recording', () => ({
  useRedactor: () => ({ name: (n: string) => n, path: (p: string) => p, text: (t: string) => t }),
}));
vi.mock('../../src/components/useDraft', () => ({ useDraft: () => ['', () => undefined] }));
vi.mock('../../src/components/ConfirmDialog', () => ({ confirmDialog: vi.fn() }));

import type { Chat, FileDiff, GitStatus, HistoryItem } from '../../electron/shared/types';
import { ChangesPane } from '../../src/components/ChangesPane';
import { calls, draw, words } from '../fakes/page-hooks';

const status = (...paths: string[]) =>
  ({
    branch: 'main',
    base: null,
    commits: [],
    isWorktree: false,
    installHint: null,
    files: paths.map((path) => ({ path, index: ' ', worktree: 'M', untracked: false, origPath: null })),
  }) as unknown as GitStatus;
const lines = (path: string, diff: string) => ({ path, diff }) as FileDiff;

describe('the Changes panel beside a working chat', () => {
  let list = calls<GitStatus>();
  let file = calls<FileDiff>();
  const onError = vi.fn();
  const open = () => {
    const pane = draw(ChangesPane, {
      chat: { id: 1 } as Chat,
      refreshKey: '1',
      busy: true,
      onAskChat: () => undefined,
      items: [] as readonly HistoryItem[],
      onError,
    });
    return {
      ...pane,
      files: () => words(pane.find('changed-files')?.children),
      pick: (path: string) => {
        pane.find((p) => p.testId === `change-code-${path}`)!.onClick!();
        return pane.settle();
      },
      shown: () => (pane.find((p) => 'diff' in p)?.diff as FileDiff | undefined)?.diff ?? null,
      /** Answers one reading of the list. */
      list: (n: number, ...paths: string[]) => {
        list.answer(n, status(...paths));
        return pane.settle();
      },
      lines: (n: number, path: string, diff: string) => {
        file.answer(n, lines(path, diff));
        return pane.settle();
      },
      wait: (ms: number) => {
        vi.advanceTimersByTime(ms);
        return pane.settle();
      },
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', new EventTarget());
    list = calls();
    file = calls();
    git.status.mockReset().mockImplementation(() => list.call());
    git.diff.mockReset().mockImplementation(() => file.call());
    onError.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads the list once at a time, and again after a rest when a step came meanwhile', async () => {
    const pane = open();
    pane.props({ refreshKey: '2' });
    pane.props({ refreshKey: '3' });
    expect(list.count).toBe(1);
    await pane.list(0, 'first.txt');
    expect(pane.files()).toContain('first.txt');
    await pane.wait(2400);
    expect(list.count).toBe(1);
    await pane.wait(200);
    expect(list.count).toBe(2);
    await pane.list(1, 'second.txt');
    expect(pane.files()).toContain('second.txt');
    // No step since: nothing to read.
    await pane.wait(60_000);
    expect(list.count).toBe(2);
  });

  it('rests longer where git takes long', async () => {
    const pane = open();
    await pane.wait(10_000);
    pane.props({ refreshKey: '2' });
    await pane.list(0, 'a.txt');
    await pane.wait(19_000);
    expect(list.count).toBe(1);
    await pane.wait(1100);
    expect(list.count).toBe(2);
  });

  it('shows what a turn left at once, even when a reading from before its end is still under way', async () => {
    const pane = open();
    await pane.list(0, 'a.txt');
    // Quiet: straight away, without the rest.
    pane.props({ refreshKey: 'end 1', busy: false });
    expect(list.count).toBe(2);
    pane.props({ refreshKey: 'step', busy: true });
    pane.props({ refreshKey: 'end 2', busy: false });
    expect(list.count).toBe(2);
    await pane.list(1, 'a.txt');
    expect(list.count).toBe(3);
    await pane.list(2, 'a.txt', 'last.txt');
    expect(pane.files()).toContain('last.txt');
    await pane.wait(60_000);
    expect(list.count).toBe(3);
  });

  it("reads the picked file's lines with each list, and shows only those of the file still picked", async () => {
    const pane = open();
    await pane.list(0, 'a.txt', 'b.txt');
    await pane.pick('a.txt');
    expect(file.count).toBe(1);
    pane.props({ refreshKey: '2' });
    await pane.wait(2600);
    await pane.list(1, 'a.txt', 'b.txt');
    // The first answer is still to come: one at a time, and then once more.
    expect(file.count).toBe(1);
    await pane.lines(0, 'a.txt', '+old');
    expect(pane.shown()).toBe('+old');
    await pane.wait(5300);
    expect(file.count).toBe(2);
    await pane.lines(1, 'a.txt', '+new');
    expect(pane.shown()).toBe('+new');
    // Another list, another read of a.txt, and then I pick b.txt: a.txt's lines stay away from it.
    pane.props({ refreshKey: '3' });
    await pane.wait(5000);
    await pane.list(2, 'a.txt', 'b.txt');
    expect(file.count).toBe(3);
    await pane.pick('b.txt');
    expect(git.diff).toHaveBeenLastCalledWith({ chatId: 1, path: 'b.txt' });
    await pane.lines(2, 'a.txt', '+late');
    expect(pane.shown()).toBeNull();
    await pane.lines(3, 'b.txt', '+b');
    expect(pane.shown()).toBe('+b');
  });

  it('says what each file does now in the words of the answer, and else what Git counted', async () => {
    const pane = open();
    pane.props({
      busy: false,
      items: [
        { type: 'tool', id: 1, tool: 'Edit', input: { file_path: 'a.txt' }, ok: true, decision: 'auto' },
        {
          type: 'message',
          id: 2,
          author: 'claude',
          text: 'Roses come first now.\n\n- `a.txt`: lists the roses first.',
        },
      ] as unknown as HistoryItem[],
    });
    await pane.list(0, 'a.txt', 'b.txt');
    const card = (path: string) => words(pane.find(`change-${path}`)?.children);
    expect(words(pane.find('changes-title')?.children)).toBe('2 files changed');
    expect(words(pane.find('changes-overall')?.children)).toBe('Roses come first now.');
    expect(card('a.txt')).toContain('Lists the roses first.');
    expect(card('b.txt')).toContain('Changed.');
  });

  it('puts the code away again on a second press, and reads the list when I come back to the window', async () => {
    const pane = open();
    await pane.list(0, 'a.txt');
    await pane.pick('a.txt');
    await pane.lines(0, 'a.txt', '+rose');
    expect(pane.shown()).toBe('+rose');
    await pane.pick('a.txt');
    expect(pane.shown()).toBeNull();
    window.dispatchEvent(new Event('focus'));
    await pane.wait(2600);
    expect(list.count).toBe(2);
  });

  it('shows the first 30 of many files, and the rest on a press', async () => {
    const pane = open();
    await pane.list(0, ...Array.from({ length: 400 }, (_, i) => `f${i}.txt`));
    expect([pane.find('change-f29.txt') !== null, pane.find('change-f30.txt')]).toEqual([true, null]);
    pane.find((p) => p.testId === 'changes-all')!.onClick!();
    await pane.settle();
    expect(pane.find('change-f399.txt')).not.toBeNull();
  });

  it('never shows the list of a chat that was left', async () => {
    const pane = open();
    pane.props({ chat: { id: 2 } as Chat });
    expect(git.status.mock.calls).toEqual([[{ chatId: 1 }], [{ chatId: 2 }]]);
    await pane.list(1, 'mine.txt');
    await pane.list(0, 'other.txt');
    expect(pane.files()).toContain('mine.txt');
    expect(pane.files()).not.toContain('other.txt');
  });

  it('says once that git failed while it goes on failing, and again after it worked in between', async () => {
    const pane = open();
    for (const n of [0, 1, 2]) {
      list.fail(n, 'git status failed');
      await pane.settle();
      pane.props({ refreshKey: `step ${n}` });
      await pane.wait(3000);
      expect(list.count).toBe(n + 2);
    }
    expect(onError.mock.calls).toEqual([['git status failed']]);
    await pane.list(3, 'a.txt');
    pane.props({ refreshKey: 'end', busy: false });
    list.fail(4, 'git status failed');
    await pane.settle();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('says nothing any more once it is closed: the folder may have gone with the chat', async () => {
    const pane = open();
    await pane.list(0, 'a.txt');
    await pane.pick('a.txt');
    pane.props({ refreshKey: 'end', busy: false });
    expect([list.count, file.count]).toEqual([2, 1]);
    pane.close();
    list.fail(1, 'git status failed');
    file.fail(0, 'git diff failed');
    await pane.settle();
    expect(onError).not.toHaveBeenCalled();
  });
});
