import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const fake = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
vi.mock('../../src/api', () => ({ api: fake.api }));
vi.mock('../../src/remote/bridge', () => ({ isRemote: false }));

import type { AnswerChanges, AnswerFile, HistoryItem } from '../../electron/shared/types';
import {
  type AnswerCopies,
  answerNotes,
  changedWords,
  isPage,
  useAnswerCopies,
} from '../../src/components/changes/answerCopies';
import { parseUnifiedDiff } from '../../src/components/DiffView';
import { unifiedDiff } from '../../src/diff';
import { lastRun } from '../../src/nextSteps';
import { draw } from '../fakes/page-hooks';

const file = (name: string, more: Partial<AnswerFile> = {}): AnswerFile => ({
  file: `C:\\made-up\\${name}`,
  name,
  kind: 'changed',
  stays: null,
  chats: [],
  ...more,
});
const same = (n: string) => n;

describe('the line under an answer', () => {
  let answers: Record<number, AnswerChanges>;
  let kept: Map<string, string>;
  let tell: (m: { chatId: number; messageId: number }) => void;
  beforeEach(() => {
    answers = {};
    kept = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    fake.api.undo = {
      turns: () => undefined,
      answer: async ({ messageId }: { messageId: number }) => ({ ok: true, data: answers[messageId] }),
      onChanged: (l: typeof tell) => {
        tell = l;
        return () => undefined;
      },
    };
  });
  afterEach(() => vi.unstubAllGlobals());
  const ready = (turn: number, ...files: AnswerFile[]): AnswerChanges => ({ state: 'ready', turn, files });
  const shown = async (messageId: number | null, on = true, chatId = 7) => {
    let value: AnswerCopies | null = null;
    const part = draw(() => {
      value = useAnswerCopies(chatId, messageId, on, '');
      return null;
    }, {});
    await part.settle();
    return { now: () => value, settle: part.settle };
  };

  it('stands until Keep, stays away after a start, and comes again when the AI goes on', async () => {
    answers[3] = ready(5, file('a.txt'));
    const part = await shown(3);
    expect(part.now()?.files.map((f) => f.name)).toEqual(['a.txt']);
    part.now()!.keep();
    await part.settle();
    expect(part.now()).toMatchObject({ files: [], justKept: true, none: false });
    // A start later.
    expect((await shown(3)).now()).toBeNull();
    answers[3] = ready(6, file('a.txt'), file('b.txt'));
    expect((await shown(3)).now()?.files).toHaveLength(2);
    // Kept in one chat, not in another.
    answers[3] = ready(5, file('a.txt'));
    expect((await shown(3, true, 8)).now()?.files).toHaveLength(1);
  });

  it('is not there where Git knows, without a change, or while the list is not done; then it comes by itself', async () => {
    answers[3] = ready(5, file('a.txt'));
    expect((await shown(3, false)).now()).toBeNull();
    expect((await shown(null)).now()).toBeNull();
    answers[4] = ready(6);
    expect((await shown(4)).now()).toBeNull();
    answers[5] = { state: 'running', turn: 7, files: [] };
    const part = await shown(5);
    expect(part.now()).toBeNull();
    answers[5] = ready(7, file('c.txt'));
    tell({ chatId: 7, messageId: 5 });
    await part.settle();
    expect(part.now()?.files).toHaveLength(1);
    answers[6] = { state: 'no copies', turn: null, files: [] };
    expect((await shown(6)).now()).toMatchObject({ none: true, files: [] });
  });
});

describe('its words', () => {
  it('count, and say what Undo leaves and what may be from another chat', () => {
    expect([changedWords(1), changedWords(3)]).toEqual(['See what changed in 1 file', 'See what changed in 3 files']);
    expect(answerNotes([file('a.txt')], same, same)).toEqual([]);
    expect(answerNotes([file('film.mp4', { stays: 'big' }), file('b.txt', { chats: ['Garden'] })], same, same)).toEqual(
      [
        "Undo can't take back film.mp4, because it is very large.",
        '"Garden" worked here too: b.txt may be from there.',
      ],
    );
    expect(
      answerNotes(
        ['a', 'b', 'c', 'd'].map((n) => file(n, { stays: 'secret' })),
        same,
        same,
      ),
    ).toEqual(["Undo can't take back a, b, c and 1 more: no saved copy."]);
  });

  it('a page is a page while it is there', () => {
    expect(
      [file('index.html'), file('a/B.HTM'), file('old.html', { kind: 'deleted' }), file('a.txt')].map(isPage),
    ).toEqual([true, true, false, false]);
  });

  it('the last run: what it answers, and whether a step surely wrote a file', () => {
    const items = [
      { type: 'message', id: 4, author: 'affluent', text: 'x' },
      { type: 'tool', id: 9, tool: 'Write', ok: true },
    ] as HistoryItem[];
    expect(lastRun(items)).toMatchObject({ messageId: 4, changes: true, wrote: true });
    expect(lastRun([items[0]!, { ...items[1]!, tool: 'Bash' } as HistoryItem])).toMatchObject({
      changes: true,
      wrote: false,
    });
    expect(lastRun([])).toMatchObject({ messageId: null, wrote: false });
  });
});

describe('the lines of a file without Git', () => {
  it('are what Git itself would say', () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'np-lines-'));
    const many = Array.from({ length: 40 }, (_, n) => `line ${n}`);
    const edit = many.with(3, 'new three').toSpliced(30, 2, 'x', 'y', 'z');
    try {
      for (const [was, now] of [
        [many.join('\n') + '\n', edit.join('\n') + '\n'],
        ['a\nb\n', 'b\nc\n'],
        ['', 'a\nb\n'],
        ['a\nb\n', ''],
      ] as const) {
        fs.writeFileSync(path.join(dir, 'a'), was);
        fs.writeFileSync(path.join(dir, 'b'), now);
        let git = '';
        try {
          execFileSync('git', ['diff', '--no-index', '--no-color', 'a', 'b'], { cwd: dir, encoding: 'utf8' });
        } catch (e) {
          git = (e as { stdout: string }).stdout;
        }
        const rows = (d: string) =>
          parseUnifiedDiff(d).map((r) => [r.kind, r.oldNo, r.newNo, r.kind === 'hunk' ? '' : r.text]);
        expect(rows(unifiedDiff(was, now))).toEqual(rows(git));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('are none when only the line ends differ', () => {
    expect(unifiedDiff('a\r\nb\r\n', 'a\nb')).toBe('');
    expect(unifiedDiff(null, '')).toBe('');
  });
});
