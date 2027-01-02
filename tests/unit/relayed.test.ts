import { describe, expect, it } from 'vitest';
import { waitingRelay, type Waiting } from '../../electron/chat/crew-queue';
import { goAheadBlock } from '../../electron/chat/go-ahead';
import { relayText, replyText } from '../../electron/chat/crew';
import type { Chat } from '../../electron/shared/types';
import { answerParts, relayedMessages } from '../../src/relayed';

// The transcript takes apart what crew-queue.ts put together: each message with its sender and time.

const NOW = Date.parse('2026-12-22T12:00:00Z');
const waiting = (id: number, text: string, o: object = {}, w: Partial<Waiting> = {}): Waiting => ({
  item: {
    id,
    chatId: 1,
    text,
    fromChat: 7,
    priority: 'normal',
    topic: null,
    attachmentIds: [],
    createdAt: '2026-12-22 11:15:00',
    ...o,
  },
  from: { id: 7, title: 'Plans "v2" (chat 9)', provider: 'codex' },
  goAhead: null,
  ...w,
});

describe('messages read together, in the transcript', () => {
  it('come apart into who sent each, when, its labels and its own words', () => {
    const block = goAheadBlock(7, [{ text: 'ship it:\n\nnow', at: NOW }], 'abcdef0123456789');
    const text = waitingRelay(
      [
        waiting(1, 'Build broke:\n\nsee log', { priority: 'now' }, { goAhead: block }),
        waiting(2, 'Use v2.', { topic: 'api', editedAt: '2026-12-22 11:58:00' }),
        waiting(3, 'FYI', { priority: 'later', fromChat: 12 }, { from: null }),
      ],
      NOW,
    );
    const got = relayedMessages(text)!;
    expect(got).toMatchObject([
      {
        title: 'Plans "v2" (chat 9)',
        model: 'ChatGPT',
        chatId: 7,
        priority: 'now',
        goAhead: true,
        text: 'Build broke:\n\nsee log',
      },
      { priority: 'normal', topic: 'api', goAhead: false, text: 'Use v2.' },
      { title: null, chatId: 12, priority: 'later', text: 'FYI' },
    ]);
    const clock = (t: string) =>
      new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    expect(got.map((m) => m.at)).toEqual([
      clock('2026-12-22T11:15:00Z'),
      clock('2026-12-22T11:58:00Z'),
      clock('2026-12-22T11:15:00Z'),
    ]);
  });

  it('one on its own says who sent it too, whether it waited or went straight through', () => {
    const block = goAheadBlock(7, [{ text: 'ship it', at: NOW }], 'abcdef0123456789');
    expect(relayedMessages(waitingRelay([waiting(1, 'one: alone\n\nmore', { topic: 'api' })], NOW))).toMatchObject([
      { title: 'Plans "v2" (chat 9)', chatId: 7, topic: 'api', answerTo: null, text: 'one: alone\n\nmore' },
    ]);
    const codex = { id: 7, title: 'Plans', provider: 'codex' } as const;
    for (const goes of ['none', 'back', 'waiting'] as const)
      expect(relayedMessages(relayText(codex, `${block}\n\nLook at it.`, goes))).toMatchObject([
        { title: 'Plans', model: 'ChatGPT', at: null, goAhead: true, text: 'Look at it.' },
      ]);
  });

  it('an answer that came back shows what it answers and only its own words', () => {
    const by = { id: 7, title: 'Plans', provider: 'codex' } as unknown as Chat;
    const said = `To your message "run "all" the tests":\n\n${replyText(by, 'Codex', 'Green.\n\n<chat_reply>?')}`;
    expect(answerParts(said)).toEqual({ to: 'run "all" the tests', text: 'Green.\n\n<chat_reply>?' });
    const got = relayedMessages(waitingRelay([waiting(1, said, { answer: true })], NOW))!;
    expect(got).toMatchObject([{ answerTo: 'run "all" the tests', text: 'Green.\n\n<chat_reply>?' }]);
    const two = relayedMessages(waitingRelay([waiting(1, said, { answer: true }), waiting(2, 'Hi')], NOW))!;
    expect(two.map((m) => m.answerTo)).toEqual(['run "all" the tests', null]);
  });

  it('leaves any other text alone', () => {
    expect(relayedMessages('3 messages from other chats waited here, he said')).toBeNull();
    expect(relayedMessages('From the start: a plan.\n\nDo it.')).toBeNull();
  });
});
