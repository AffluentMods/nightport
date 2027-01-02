import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
vi.mock('../../src/workAccount', () => ({ useIsClaudeWork: () => false }));

import { waitingRelay } from '../../electron/chat/crew-queue';
import { reminderMessage } from '../../electron/chat/reminders';
import { stillText } from '../../electron/chat/team-words';
import type { HistoryItem } from '../../electron/shared/types';
import { SettledTranscript } from '../../src/components/ChatTranscript';
import { openFrom, toEarlier } from '../../src/nextSteps';
import { sentForMe } from '../../src/relayed';

// The buttons under a question stay until I write something myself: what other chats, reminders and Nightport send
// into the chat answers nothing for me.

let id = 0;
const say = (author: 'affluent' | 'claude', text: string): HistoryItem => ({
  type: 'message',
  id: ++id,
  ord: id,
  author,
  model: null,
  kind: 'text',
  text,
  providerMessageId: null,
  createdAt: '2027-01-01 12:00:00',
});
const ASK = 'Should I delete the old builds and only look at the rest?';
const relay = waitingRelay(
  [7, 8].map((n) => ({
    item: {
      id: n,
      chatId: 1,
      text: 'Nothing here can go.',
      fromChat: n,
      priority: 'normal' as const,
      topic: null,
      attachmentIds: [],
      createdAt: '2027-01-01 12:00:00',
    },
    from: { id: n, title: 'Shop', provider: 'gemini' as const },
    goAhead: null,
  })),
  Date.parse('2027-01-01T12:05:00Z'),
);
const draw = (items: HistoryItem[], more: { busy?: boolean; iAnswered?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(SettledTranscript, {
      items,
      busy: false,
      hasDraft: false,
      hasEarlier: false,
      paused: false,
      canRewind: true,
      providerName: 'Claude',
      chatProvider: 'claude',
      chatProfile: null,
      retryInFooter: false,
      shown: 100,
      showAll: true,
      earlierRef: createRef<HTMLDivElement>(),
      onShowEarlier: vi.fn(),
      onRetry: vi.fn(),
      onEditMessage: vi.fn(),
      onRewindMessage: vi.fn(),
      onOpenFile: vi.fn(),
      onChangeRoute: vi.fn(),
      onReviewOpinion: vi.fn(),
      answerNext: { onSend: vi.fn() },
      ...more,
    }),
  );
const yes = (html: string) => html.split('data-testid="next-yes"').length - 1;

describe('a question I have not answered', () => {
  const mine = [say('affluent', 'Clean up'), say('claude', ASK)];
  const others: [string, string][] = [
    ['messages from other chats', relay],
    ['a reminder', reminderMessage({ mine: false, createdAt: 0, text: 'Look again' } as never)],
    ['a schedule', 'Scheduled run of "Morning" (every day at 9:00 AM).\n\nLook again'],
    ['the team notice', stillText([], '')],
  ];
  it.each(others)('keeps its buttons after %s', (_what, text) => {
    expect(sentForMe(text)).toBe(true);
    const items = [...mine, say('affluent', text), say('claude', 'Noted.')];
    expect(yes(draw(items))).toBe(1);
    expect(yes(draw(items.slice(0, 3), { busy: true }))).toBe(1);
  });
  it('says which question an earlier button answers', () => {
    const html = draw([...mine, say('affluent', relay), say('claude', 'Noted. Shall I tell them?')]);
    expect(yes(html)).toBe(2);
    expect(html).toContain('That answers what you asked earlier');
    expect(toEarlier('Yes, do it.', ASK)).toBe(`Yes, do it.\n\nThat answers what you asked earlier: "${ASK}"`);
  });
  it('asks no more once I wrote something, also while that waits in the queue', () => {
    const wrote = [...mine, say('affluent', 'From now on, ask me first'), say('claude', 'Fine.')];
    expect(openFrom(wrote)).toBe(3);
    expect(yes(draw(wrote))).toBe(0);
    const waits = [...mine, say('affluent', relay), say('claude', 'Noted.')];
    expect(yes(draw(waits, { iAnswered: true }))).toBe(0);
  });
});
