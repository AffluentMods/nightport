import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
vi.mock('../../src/workAccount', () => ({ useIsClaudeWork: () => false }));

import type { HistoryItem } from '../../electron/shared/types';
import { computeLaterCounts, SettledTranscript, StreamingDraft } from '../../src/components/ChatTranscript';

function msg(id: number, ord: number, author: 'affluent' | 'claude', text: string): HistoryItem {
  return {
    type: 'message',
    id,
    ord,
    author,
    model: author === 'claude' ? 'claude-sonnet-4-6' : null,
    kind: 'text',
    text,
    providerMessageId: null,
    createdAt: '2026-12-13 12:00:00',
  };
}

describe('ChatTranscript', () => {
  it('computes strictly higher ord counts in O(N), including tied ord values', () => {
    const items: HistoryItem[] = [
      msg(1, 1, 'affluent', 'first'),
      msg(2, 2, 'claude', 'second-a'),
      msg(3, 2, 'claude', 'second-b'),
      msg(4, 3, 'affluent', 'third'),
    ];
    expect(Array.from(computeLaterCounts(items))).toEqual([3, 1, 1, 0]);
    expect(Array.from(computeLaterCounts([]))).toEqual([]);
  });

  it('memoizes SettledTranscript and StreamingDraft independently', () => {
    const memoSymbol = Symbol.for('react.memo');
    expect((SettledTranscript as unknown as { $$typeof: symbol }).$$typeof).toBe(memoSymbol);
    expect((StreamingDraft as unknown as { $$typeof: symbol }).$$typeof).toBe(memoSymbol);
  });

  it('renders StreamingDraft only when text is non-empty', () => {
    expect(renderToStaticMarkup(createElement(StreamingDraft, { text: '' }))).toBe('');
    const html = renderToStaticMarkup(createElement(StreamingDraft, { text: 'Streaming reply chunk' }));
    expect(html).toContain('data-testid="draft"');
    expect(html).toContain('Streaming reply chunk');
  });

  it('renders SettledTranscript with retry button in footer and Show earlier when hasEarlier is true', () => {
    const items: HistoryItem[] = [msg(10, 10, 'affluent', 'Hello there'), msg(11, 11, 'claude', 'General Kenobi')];
    const html = renderToStaticMarkup(
      createElement(SettledTranscript, {
        items,
        busy: false,
        hasDraft: false,
        hasEarlier: true,
        paused: false,
        claude: true,
        providerName: 'Claude',
        chatProfile: null,
        retryInFooter: true,
        shown: 60,
        showAll: false,
        earlierRef: createRef<HTMLDivElement>(),
        onShowEarlier: vi.fn(),
        onRetry: vi.fn(),
        onEditMessage: vi.fn(),
        onRewindMessage: vi.fn(),
        onOpenFile: vi.fn(),
        onChangeRoute: vi.fn(),
        onReviewOpinion: vi.fn(),
      }),
    );
    expect(html).toContain('data-testid="show-earlier"');
    expect(html).toContain('Hello there');
    expect(html).toContain('General Kenobi');
    expect(html).toContain('data-testid="retry"');
  });

  it('hides the trailing ReplyFooter while a draft is active (hasDraft = true)', () => {
    const items: HistoryItem[] = [msg(10, 10, 'affluent', 'Hi'), msg(11, 11, 'claude', 'Part one')];
    const html = renderToStaticMarkup(
      createElement(SettledTranscript, {
        items,
        busy: true,
        hasDraft: true,
        hasEarlier: false,
        paused: false,
        claude: true,
        providerName: 'Claude',
        chatProfile: null,
        retryInFooter: false,
        shown: 60,
        showAll: false,
        earlierRef: createRef<HTMLDivElement>(),
        onShowEarlier: vi.fn(),
        onRetry: vi.fn(),
        onEditMessage: vi.fn(),
        onRewindMessage: vi.fn(),
        onOpenFile: vi.fn(),
        onChangeRoute: vi.fn(),
        onReviewOpinion: vi.fn(),
      }),
    );
    expect(html).toContain('Part one');
    expect(html).not.toContain('data-testid="copy-reply"');
  });
});
