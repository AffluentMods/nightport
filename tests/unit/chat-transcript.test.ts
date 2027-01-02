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
        canRewind: true,
        providerName: 'Claude',
        chatProvider: 'claude',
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
    // Who answers is said above the answer, in its own color.
    expect(html).toMatch(/Hello there.*who-claude[^>]*>Claude<.*General Kenobi/s);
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
        canRewind: true,
        providerName: 'Claude',
        chatProvider: 'claude',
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

  it('calls the free AI Private AI under its answer, as the message box does, with the model in the tip', () => {
    const answer = { ...msg(11, 11, 'claude', 'Hi'), author: 'ollama', model: 'gemma4:e2b' } as HistoryItem;
    const html = renderToStaticMarkup(
      createElement(SettledTranscript, {
        items: [msg(10, 10, 'affluent', 'Hello'), answer],
        busy: false,
        hasDraft: false,
        hasEarlier: false,
        paused: false,
        canRewind: false,
        providerName: 'Private AI',
        chatProvider: 'ollama',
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
    expect(html.match(/>Private AI</g)).toHaveLength(2);
    expect(html).toContain('title="gemma4:e2b"');
    expect(html).not.toMatch(/Ollama|>gemma4/);
  });

  const shown = (items: HistoryItem[], more: Partial<Parameters<typeof SettledTranscript>[0]>) =>
    renderToStaticMarkup(
      createElement(SettledTranscript, {
        items,
        busy: false,
        hasDraft: false,
        hasEarlier: false,
        paused: false,
        canRewind: false,
        providerName: 'Claude',
        chatProvider: 'claude',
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
        ...more,
      }),
    );

  it('leaves out only the error that the card below says in full', () => {
    const error = (id: number): HistoryItem =>
      ({ ...msg(id, id, 'claude', `limit ${id}`), author: 'app', kind: 'error' }) as HistoryItem;
    const items = [msg(1, 1, 'affluent', 'one'), error(2), msg(3, 3, 'affluent', 'two'), error(4)];
    const html = shown(items, { saidBelow: 4 });
    expect(html).toContain('limit 2');
    expect(html).not.toContain('limit 4');
    expect(shown(items, {})).toContain('limit 4');
  });

  it("names an answer over a key by the chat's model, never by the kind of server it came from", () => {
    // An OpenAI-compatible server's answers are stored under 'codex', whoever the model is.
    const answer = (id: number, model: string) =>
      ({ ...msg(id, id, 'claude', `answer ${id}`), author: 'codex', model }) as HistoryItem;
    const html = shown(
      [msg(1, 1, 'affluent', 'a'), answer(2, 'mistral-large'), msg(3, 3, 'affluent', 'b'), answer(4, 'qwen3')],
      {
        chatProvider: 'api',
        providerName: 'Harbor model',
        chatProfile: {
          id: 'p',
          name: 'Harbor model',
          connectionId: 'c',
          model: 'qwen3',
          icon: 'leaf',
          color: '#c8cbd6',
          effort: null,
        } as never,
      },
    );
    const names = [...html.matchAll(/data-testid="answer-name">([^<]*)</g)].map((m) => m[1]);
    expect(names).toEqual(['mistral-large', 'Harbor model']);
  });
});
