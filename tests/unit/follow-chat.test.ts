import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEventEnvelope, ChatSnapshot, HistoryItem, QueuedMessage, UiEvent } from '../../electron/shared/types';
import { DraftCoalescer } from '../../electron/chat/draft-coalescer';

// How a page follows a chat (its state, then what happens after it), and what Quick Ask makes of it.
const bridge = vi.hoisted(() => ({
  listeners: new Set<(e: ChatEventEnvelope) => void>(),
  answer: null as null | { resolve(s: unknown): void; reject(e: unknown): void },
}));
vi.mock('../../src/api', () => ({
  unwrap: <T>(p: T) => p,
  api: {
    chats: {
      onEvent: (l: (e: ChatEventEnvelope) => void) => {
        bridge.listeners.add(l);
        return () => bridge.listeners.delete(l);
      },
      snapshot: () => new Promise((resolve, reject) => (bridge.answer = { resolve, reject })),
    },
  },
}));

import { followChat } from '../../src/chat/follow';
import { quickReply } from '../../src/chat/quickReply';
import { applyEvent } from '../../src/chat/useChat';

const message = (ord: number, author: string, text: string, more: object = {}): HistoryItem =>
  ({ type: 'message', id: ord, ord, author, kind: 'text', text, createdAt: '', ...more }) as HistoryItem;
const state = (more: Partial<ChatSnapshot> = {}): ChatSnapshot =>
  ({
    chat: { id: 1, title: 'A chat' },
    items: [],
    busy: false,
    draft: '',
    pending: [],
    queue: [],
    ...more,
  }) as ChatSnapshot;
const tell = (event: UiEvent, seq?: number, chatId = 1) => {
  for (const l of bridge.listeners) l({ chatId, event, ...(seq === undefined ? {} : { seq }) });
};
const settled = () => new Promise((r) => setTimeout(r));

describe('following a chat', () => {
  let shown: ChatSnapshot | null;
  let notices: string[];
  let failed: unknown;
  let off: () => void;
  beforeEach(() => {
    bridge.listeners.clear();
    shown = null;
    notices = [];
    failed = null;
    off = followChat(
      { chatId: 1 },
      {
        state: (s) => (shown = s),
        event: (e) => {
          if (e.kind === 'notice') notices.push(e.text);
          else shown = shown && applyEvent(shown, e);
        },
        failed: (e) => (failed = e),
      },
    );
  });

  it('adds live text once: what the state holds already is passed over, before it came and after', async () => {
    tell({ kind: 'draft', text: 'The sky ' }, 1);
    tell({ kind: 'draft', text: 'is blue' }, 2);
    tell({ kind: 'draft', text: ' today' }, 3);
    tell({ kind: 'draft', text: 'Of another chat' }, 4, 2);
    bridge.answer!.resolve(state({ busy: true, draft: 'The sky is blue', seq: 2 }));
    await settled();
    expect(shown!.draft).toBe('The sky is blue today');
    // A phone's events come on a line of their own, so an old one may arrive late.
    tell({ kind: 'draft', text: 'is blue' }, 2);
    tell({ kind: 'draft', text: '.' }, 5);
    expect(shown!.draft).toBe('The sky is blue today.');
  });

  it('keeps an end that came while the state was on its way, and a status line from before it', async () => {
    tell({ kind: 'notice', text: 'Answered by another model.' }, 1);
    tell({ kind: 'busy', busy: false }, 9);
    bridge.answer!.resolve(state({ busy: true, draft: 'Half', seq: 8 }));
    await settled();
    expect(shown!.busy).toBe(false);
    expect(notices).toEqual(['Answered by another model.']);
  });

  it("drops the last turn's status line when the state is of the next turn already", async () => {
    tell({ kind: 'notice', text: 'It stopped at its length limit.' }, 1);
    tell({ kind: 'busy', busy: false }, 2);
    tell({ kind: 'busy', busy: true }, 3);
    tell({ kind: 'notice', text: 'Of the new turn.' }, 4);
    bridge.answer!.resolve(state({ busy: true, seq: 3 }));
    await settled();
    expect(notices).toEqual(['Of the new turn.']);
  });

  it('says when the state cannot be read, and hears nothing once it is let go', async () => {
    bridge.answer!.reject(new Error('gone'));
    await settled();
    expect(failed).toEqual(new Error('gone'));
    off();
    expect(bridge.listeners.size).toBe(0);
  });
});

describe('the number a state carries', () => {
  it('is that of its last live text, which is sent before the state is read', () => {
    const sent: [string, number][] = [];
    const c = new DraftCoalescer((_, e, __, seq) => sent.push([e.kind === 'draft' ? e.text : e.kind, seq]));
    c.push(2, { kind: 'busy', busy: true });
    c.push(1, { kind: 'draft', text: 'The sky' });
    c.push(1, { kind: 'draft', text: ' is blue' });
    expect(c.mark(1)).toBe(2);
    expect(sent).toEqual([
      ['busy', 1],
      ['The sky is blue', 2],
    ]);
    c.push(1, { kind: 'draft', text: ' today' });
    c.push(1, { kind: 'busy', busy: false });
    expect(sent.at(-1)).toEqual(['busy', 4]);
    c.dispose();
  });
});

describe("Quick Ask's answer", () => {
  const old = [message(1, 'affluent', 'First?'), message(2, 'claude', 'An old answer.')];
  const asked = [...old, message(3, 'affluent', 'Second?')];
  const mine = { messageId: 3, queued: null, held: false };
  const waits = { messageId: null, queued: 7, held: false };
  const none = (note: string, busy = false) => ({ text: '', error: null, note, busy });

  it('is what came after my question, and never an answer to an older one', () => {
    expect(quickReply(state({ items: asked, busy: true }), mine)).toEqual(none('Thinking...', true));
    expect(quickReply(state({ items: asked }), mine)).toEqual(none('It ended without an answer.'));
    const answered = state({ items: [...asked, message(4, 'claude', 'Let me look.')], busy: true });
    expect(quickReply(answered, mine).text).toBe('Let me look.');
    expect(quickReply({ ...answered, draft: 'It is' }, mine).text).toBe('It is');
  });

  it('stays when the next message goes into the chat, whose live text and requests are its own', () => {
    const items = [...asked, message(4, 'claude', 'Mine.'), message(5, 'affluent', 'Third?')];
    const s = state({ items, busy: true, draft: 'To the third', pending: [{} as never] });
    expect(quickReply(s, mine)).toEqual({ text: 'Mine.', error: null, note: null, busy: false });
    expect(quickReply(s, { ...mine, messageId: 5 })).toMatchObject({ text: 'To the third', busy: true });
    // Nothing had come yet when the next one went.
    expect(quickReply({ ...s, items: items.filter((m) => m.id !== 4) }, mine)).toEqual(
      none('It ended without an answer.'),
    );
  });

  it('is found when my question is further back than what was read, or was edited and sent again', () => {
    expect(quickReply(state({ items: [message(80, 'claude', 'Done.')] }), mine).text).toBe('Done.');
    const edited = [...old, message(6, 'affluent', 'Second, better?'), message(7, 'claude', 'Better.')];
    expect(quickReply(state({ items: edited }), mine).text).toBe('Better.');
    expect(quickReply(state({ items: old }), mine)).toEqual(none('Your question is no longer in this chat.'));
    // It was the chat's first message, so nothing older is left there.
    const again = [message(6, 'affluent', 'Second?')];
    expect(quickReply(state({ items: again, busy: true }), mine)).toEqual(none('Thinking...', true));
    expect(quickReply(state({ items: [...again, message(7, 'claude', 'Now.')] }), mine).text).toBe('Now.');
  });

  it('says why there is none: it failed, the chat is paused or at work, or it asks me something', () => {
    const error = message(4, 'app', 'Sign in to Claude first.', { kind: 'error' });
    expect(quickReply(state({ items: [...asked, error] }), mine)).toEqual({
      text: '',
      error: 'Sign in to Claude first.',
      note: null,
      busy: false,
    });
    // Half an answer, then the failure: both. An answer after a failure stands alone.
    const half = [...asked, message(4, 'claude', 'Half.'), message(5, 'app', 'It closed.', { kind: 'error' })];
    expect(quickReply(state({ items: half }), mine)).toMatchObject({ text: 'Half.', error: 'It closed.', note: null });
    expect(quickReply(state({ items: [...asked, error, message(5, 'claude', 'Now.')] }), mine).error).toBeNull();
    const held = state({ items: [...old, message(3, 'affluent', 'Second?', { held: true })] });
    expect(quickReply(held, mine)).toMatchObject({ text: '', note: expect.stringContaining('paused') });
    const asks = state({ items: asked, busy: true, pending: [{} as never] });
    expect(quickReply(asks, mine).note).toContain('needs your answer');
  });

  it('is the one answer to all I wrote while the chat was paused, which goes to the model as one message', () => {
    const paused = { ...mine, held: true };
    const wrote = [...asked, message(4, 'affluent', 'And this?')];
    expect(quickReply(state({ items: wrote, busy: true }), paused)).toEqual(none('Thinking...', true));
    const answered = [...wrote, message(5, 'claude', 'Both.')];
    expect(quickReply(state({ items: answered }), paused).text).toBe('Both.');
    // What I ask after that is another question, with its own answer.
    const later = [...answered, message(6, 'affluent', 'Third?'), message(7, 'claude', 'Third.')];
    expect(quickReply(state({ items: later }), paused).text).toBe('Both.');
  });

  it('waits while my question is in the queue, and is never what the chat says to something else', () => {
    const waiting = state({ items: old, busy: true, draft: 'To the first', queue: [{ id: 7 } as QueuedMessage] });
    expect(quickReply(waiting, waits)).toMatchObject({ text: '', note: expect.stringContaining('something else') });
    expect(quickReply({ ...waiting, busy: false }, waits).note).toContain('was stopped');
    // It can't go in by itself while the chat waits for me.
    expect(quickReply({ ...waiting, pending: [{} as never] }, waits).note).toContain('needs your answer to something');
    // Out of the queue: on its way in, until it is known what became of it.
    expect(quickReply({ ...waiting, queue: [] }, waits)).toEqual(none('Thinking...'));
    expect(quickReply({ ...waiting, queue: [] }, { ...waits, queued: null }).note).toContain('removed or moved');
  });
});
