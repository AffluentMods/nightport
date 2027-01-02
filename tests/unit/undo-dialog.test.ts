import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const fake = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
vi.mock('../../src/api', () => ({
  api: fake.api,
  unwrap: async (p: Promise<{ ok: boolean; data?: unknown; error?: string }>) => {
    const r = await p;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
}));
vi.mock('../../src/recording', () => ({
  useRedactor: () => ({ name: (n: string) => n, path: (p: string) => p, text: (t: string) => t }),
}));

import type { Chat, HistoryItem } from '../../electron/shared/types';
import { UndoDialog } from '../../src/components/changes/UndoDialog';
import {
  askWords,
  lastUndo,
  otherCopies,
  pointsOf,
  undoCalls,
  whyNotKept,
  type NotKept,
  type UndoFile,
  type UndoPoint,
  type UndoResult,
} from '../../src/components/changes/undoCalls';
import { calls, draw, words } from '../fakes/page-hooks';

const turn = (n: number, more: Partial<UndoPoint> = {}): UndoPoint => ({
  turn: n,
  messageId: n,
  label: `ask ${n}`,
  at: n * 1000,
  ended: n * 1000 + 500,
  files: 2,
  undoes: null,
  undone: false,
  halfway: false,
  ...more,
});
const file = (name: string, more: Partial<UndoFile> = {}): UndoFile => ({
  file: name,
  name,
  what: 'back',
  does: 'write',
  why: '',
  chats: [],
  ...more,
});
type Props = Record<string, unknown>;
/** The first element with this test id, in its children and its footer. */
const look = (node: unknown, id: string): Props | null => {
  if (Array.isArray(node)) return node.reduce<Props | null>((found, n) => found ?? look(n, id), null);
  const props = (node as { props?: Props } | null)?.props;
  if (!props) return null;
  if (props.testId === id || props['data-testid'] === id) return props;
  return look(props.footer, id) ?? look(props.children, id);
};

describe('points to go back to', () => {
  it('are my own turns that are over, changed a file and still stand', () => {
    const list = [
      turn(6, { ended: null }),
      turn(5, { undoes: 2 }),
      turn(4, { files: 0 }),
      turn(3),
      turn(2, { undone: true }),
      turn(1),
    ];
    expect(pointsOf(list).map((t) => t.turn)).toEqual([3, 1]);
  });

  it('say what is asked, in words', () => {
    expect(askWords(file('a.ts', { what: 'ask', why: 'changed' }))).toBe('You changed a.ts after this.');
    expect(askWords(file('a.ts', { what: 'ask', why: 'other chat', chats: ['Map', 'Docs'] }))).toBe(
      '"Map" and "Docs" worked on a.ts too.',
    );
    expect(whyNotKept('secret')).toContain('Nightport never copies those');
  });

  it('the last undo can be taken back until something else happens to the files', () => {
    const undo = turn(3, { undoes: 2 });
    expect(lastUndo([turn(4, { files: 0 }), undo, turn(2, { undone: true })])).toBe(undo);
    expect(lastUndo([turn(4), undo, turn(2)])).toBeNull();
    expect(lastUndo([{ ...undo, undone: true }, turn(2)])).toBeNull();
    // That one took an undo back.
    expect(lastUndo([turn(4, { undoes: 3 }), { ...undo, undone: true }, turn(2)])).toBeNull();
    // It left some of it, so that can still come back.
    expect(lastUndo([turn(4, { undoes: 3 }), undo, turn(2)])).toBe(undo);
  });

  it("a point of a chat's own copy goes where the store has that message", () => {
    const long = 'make the forecast work with no internet and keep the last one for six hours';
    const copies = [
      { id: 3900, label: `Before "${long.slice(0, 48)}..."` },
      { id: 2950, label: 'Before discarding 2 files' },
      { id: 1900, label: 'Before "ask 2"' },
      { id: 900, label: 'Before "ask 2"' },
      { id: 800, label: 'Before "nothing in the store"' },
    ];
    const turns = [turn(4, { label: long }), turn(2), turn(1, { files: 0 })];
    expect(otherCopies(copies, turns).map((c) => c.id)).toEqual([2950, 900, 800]);
  });

  it('there are none of the store in a build without one', () => {
    delete fake.api.undo;
    expect(undoCalls()).toBeNull();
  });
});

describe('Undo to an earlier point, with the store of saved copies', () => {
  let plans = calls<unknown>();
  const undoTo = vi.fn();
  const bringBack = vi.fn();
  const finish = vi.fn();
  let turns: UndoPoint[] = [];
  let notKept: { name: string; why: NotKept }[] = [];
  let beyond: string[] = [];
  const onDone = vi.fn();
  const open = async (more: { items?: HistoryItem[]; chat?: Partial<Chat>; before?: number } = {}) => {
    const pane = draw(UndoDialog, {
      items: [],
      busy: false,
      ...more,
      chat: { id: 1, provider: 'claude', ...more.chat } as Chat,
      onClose: () => undefined,
      onDone,
    });
    await pane.settle();
    const at = (id: string) => look({ props: pane.find(() => true)! }, id);
    return {
      ...pane,
      at,
      plan: () => pane.find((p) => Array.isArray(p.files) && 'yes' in p),
      click: async (id: string) => {
        (at(id)!.onClick as () => void)();
        await pane.settle();
      },
    };
  };

  beforeEach(() => {
    plans = calls();
    turns = [turn(2), turn(1)];
    notKept = [];
    beyond = [];
    for (const f of [undoTo, bringBack, finish, onDone]) f.mockReset();
    fake.api.undo = {
      turns: async () => ({ ok: true, data: turns }),
      planTo: () => plans.call(),
      beyond: async () => ({ ok: true, data: beyond }),
      notKept: async () => ({ ok: true, data: notKept }),
      undoTo,
      bringBack,
      finish,
    };
  });
  afterEach(() => void delete fake.api.undo);

  it('shows the plan of the point that is picked, also when the one before answers later', async () => {
    const d = await open();
    await d.click('undo-point-turn-1');
    plans.answer(1, { ok: true, data: [file('new.ts')] });
    await d.settle();
    plans.answer(0, { ok: true, data: [file('old.ts')] });
    await d.settle();
    expect((d.plan()!.files as UndoFile[]).map((f) => f.file)).toEqual(['new.ts']);
  });

  it('keeps mine until I say so, and sends only the files that got a yes', async () => {
    const d = await open();
    expect(d.at('undo-go')!.disabled).toBe(true);
    plans.answer(0, {
      ok: true,
      data: [file('a.ts', { what: 'ask', why: 'changed' }), file('b.ts', { what: 'ask', why: 'lost' })],
    });
    await d.settle();
    // Nothing goes back by itself here: there is nothing to do before a yes.
    expect(d.at('undo-go')!.disabled).toBe(true);
    (d.plan()!.onYes as (s: ReadonlySet<string>) => void)(new Set(['a.ts']));
    await d.settle();
    expect(d.at('undo-go')!.disabled).toBe(false);
    undoTo.mockResolvedValue({ ok: true, data: { turn: 9, files: [] } });
    await d.click('undo-go');
    expect(undoTo).toHaveBeenCalledWith({ chatId: 1, turn: 2, also: ['a.ts'] });
  });

  it('names what stayed as it was, and brings the undo back by its own number', async () => {
    const d = await open();
    plans.answer(0, { ok: true, data: [file('a.ts'), file('b.ts')] });
    await d.settle();
    const undone: UndoResult = {
      turn: 9,
      files: [
        { ...file('a.ts'), done: true },
        { ...file('b.ts', { what: 'cannot', why: 'open' }), done: false },
        { ...file('c.ts', { what: 'same' }), done: false },
      ],
    };
    undoTo.mockResolvedValue({ ok: true, data: undone });
    await d.click('undo-go');
    const left = words(d.at('undo-left')!.children);
    expect(left).toContain('1 file stayed as now');
    expect(left).toContain('b.ts');
    expect(left).not.toContain('a.ts');
    expect(left).not.toContain('c.ts');
    expect(left).toContain('another program keeps it to itself');
    bringBack.mockResolvedValue({ ok: true, data: { turn: 10, files: [] } });
    await d.click('undo-bring-back');
    expect(bringBack).toHaveBeenCalledWith({ chatId: 1, undo: 9 });
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('a failed undo says why and stays open', async () => {
    const d = await open();
    plans.answer(0, { ok: true, data: [file('a.ts')] });
    await d.settle();
    undoTo.mockResolvedValue({ ok: false, error: 'The drive is full.' });
    await d.click('undo-go');
    expect(d.at('undo-problem')!.message).toBe('The drive is full.');
    expect(d.at('undo-go')!.disabled).toBe(false);
  });

  it('offers to finish one that was cut off, and says which files have no copy', async () => {
    turns = [turn(3, { undoes: 2, halfway: true }), turn(1)];
    notKept = [{ name: '.env', why: 'secret' }];
    const d = await open();
    await d.settle();
    expect(words(d.at('undo-not-kept')!.children)).toContain('Not in the saved copies: .env, because it may hold');
    finish.mockResolvedValue({ ok: true, data: { turn: 3, files: [] } });
    await d.click('undo-finish');
    expect(finish).toHaveBeenCalledWith({ chatId: 1, undo: 3 });
  });

  const asked = (id: number, second: number): HistoryItem =>
    ({
      type: 'message',
      id,
      author: 'affluent',
      kind: 'text',
      text: `from before ${id}`,
      providerMessageId: `p${id}`,
      createdAt: `1970-01-01 00:00:0${second}`,
    }) as HistoryItem;

  it("keeps the points from before there was a store: a copy's own, and the ones of messages it does not have", async () => {
    fake.api.git = { checkpoints: async () => ({ ok: true, data: [{ id: 1500, label: 'Before discarding 1 file' }] }) };
    const d = await open({ items: [asked(7, 0), asked(2, 2)], chat: { worktreePath: 'C:/made-up' } });
    for (const id of ['turn-2', 'copy-1500', 'turn-1', 'message-7'])
      expect(d.at(`undo-point-${id}`), id).not.toBeNull();
    expect(d.at('undo-point-message-2')).toBeNull();
    // A store that can't be read says why, and the others are still there.
    (fake.api.undo as Record<string, unknown>).turns = async () => ({ ok: false, error: 'No safe place for the key.' });
    const none = await open({ items: [asked(7, 0), asked(2, 2)], chat: { worktreePath: 'C:/made-up' } });
    expect(words(none.at('undo-no-store')!.children)).toBe('No safe place for the key.');
    for (const id of ['copy-1500', 'message-7', 'message-2']) expect(none.at(`undo-point-${id}`), id).not.toBeNull();
  });

  it('opened from a message: the point before it, or the next one after that changed something', async () => {
    turns = [turn(40), ...Array.from({ length: 34 }, (_, i) => turn(39 - i)), turn(3, { files: 0 }), turn(2)];
    expect((await open({ before: 2 })).at('undo-point-turn-2')!.selected).toBe(true);
    expect((await open({ before: 3 })).at('undo-point-turn-6')!.selected).toBe(true);
    const none = await open({ before: 41 });
    expect(none.at('undo-go')!.disabled).toBe(true);
    expect(none.at('undo-point-turn-40')!.selected).toBe(false);
  });

  it('offers to take the last undo back, and asks again about a file I changed since', async () => {
    turns = [turn(3, { undoes: 2, label: 'ask 2' }), turn(2, { undone: true })];
    const d = await open();
    expect(words(d.at('undo-recent')!.children)).toContain('You went back to before "ask 2"');
    const mine = file('a.ts', { what: 'ask', why: 'changed' });
    bringBack.mockResolvedValue({
      ok: true,
      data: {
        turn: 4,
        files: [
          { ...file('b.ts'), done: true },
          { ...mine, done: false },
        ],
      },
    });
    await d.click('undo-recent-back');
    expect(bringBack).toHaveBeenLastCalledWith({ chatId: 1, undo: 3 });
    expect(d.at('undo-also')!.disabled).toBe(true);
    const ask = d.find((p) => Array.isArray(p.files) && 'yes' in p)!;
    expect((ask.files as UndoFile[]).map((f) => f.name)).toEqual(['a.ts']);
    (ask.onYes as (s: ReadonlySet<string>) => void)(new Set(['a.ts']));
    await d.settle();
    bringBack.mockResolvedValue({ ok: true, data: { turn: 5, files: [{ ...mine, done: true }] } });
    await d.click('undo-also');
    expect(bringBack).toHaveBeenLastCalledWith({ chatId: 1, undo: 3, also: ['a.ts'] });
    expect(d.at('undo-also')).toBeNull();
  });

  it('says what no undo can take back', async () => {
    beyond = ["Something was sent or published. Undo can't call it back."];
    const d = await open();
    plans.answer(0, { ok: true, data: [file('a.ts')] });
    await d.settle();
    expect(words(d.at('undo-plan')!.children)).toContain("Undo can't call it back.");
  });
});
