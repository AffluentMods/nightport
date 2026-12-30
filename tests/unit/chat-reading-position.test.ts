import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HistoryItem } from '../../electron/shared/types';
import {
  type AnchorElementLike,
  OWN_SEND_TOP_INSET,
  type ScrollContainerLike,
  armOwnSendPosition,
  cancelOwnSendPosition,
  captureLatestSeen,
  captureViewportAnchor,
  clearReadingPosition,
  computeRestoredScrollTop,
  findAnchorElement,
  getReadingPosition,
  hasNewActivitySince,
  initialReachForSavedPosition,
  isNewerTranscriptItem,
  isOwnUserMessage,
  lastOwnUserMessageId,
  resetChatReadingPositions,
  resolveOwnSendPosition,
  resolveReadingTarget,
  saveReadingSpot,
  shouldMarkNewOnRestore,
  stepReadingRestore,
} from '../../src/components/chatReadingPosition';
import { REATTACH_GAP } from '../../src/components/useSmartScroll';

function msg(
  id: number,
  text: string,
  overrides: Partial<Extract<HistoryItem, { type: 'message' }>> = {},
): Extract<HistoryItem, { type: 'message' }> {
  return {
    type: 'message',
    id,
    ord: id,
    author: 'affluent',
    model: null,
    kind: 'text',
    text,
    providerMessageId: null,
    createdAt: '2026-12-28 16:00:00',
    ...overrides,
  };
}

function tool(id: number, ord = id): Extract<HistoryItem, { type: 'tool' }> {
  return {
    type: 'tool',
    id,
    ord,
    provider: 'claude',
    toolUseId: `tu-${id}`,
    tool: 'Bash',
    input: { command: 'echo ok' },
    decision: 'auto',
    result: 'ok',
    ok: true,
    createdAt: '2026-12-28 16:00:00',
  };
}

function fakeScrollBox(
  rows: { kind: 'message' | 'tool'; id: number; top: number; height: number }[],
  viewHeight = 400,
) {
  let scrollTop = 0;
  const totalHeight = rows.reduce((max, r) => Math.max(max, r.top + r.height), viewHeight);
  const children: AnchorElementLike[] = rows.map((r) => ({
    dataset: r.kind === 'message' ? { mid: String(r.id) } : { tids: String(r.id) },
    getBoundingClientRect: () => ({
      top: 100 + r.top - scrollTop,
      bottom: 100 + r.top + r.height - scrollTop,
      height: r.height,
    }),
  }));

  const container: ScrollContainerLike = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = v;
    },
    scrollHeight: totalHeight,
    clientHeight: viewHeight,
    children,
    getBoundingClientRect: () => ({ top: 100, bottom: 100 + viewHeight, height: viewHeight }),
    querySelector: <T = AnchorElementLike>(selector: string): T | null => {
      const mid = /\[data-mid="(\d+)"\]/.exec(selector)?.[1];
      if (mid) return (children.find((c) => c.dataset.mid === mid) ?? null) as T | null;
      const tid = /\[data-tids~="(\d+)"\]/.exec(selector)?.[1];
      if (tid) return (children.find((c) => (c.dataset.tids ?? '').split(/\s+/).includes(tid)) ?? null) as T | null;
      return null;
    },
  };
  return {
    container,
    setScrollTop: (v: number) => {
      scrollTop = v;
    },
    getScrollTop: () => scrollTop,
  };
}

beforeEach(() => {
  resetChatReadingPositions();
});

afterEach(() => {
  resetChatReadingPositions();
});

describe('chat reading position session store (in-memory only)', () => {
  it('stores only numeric IDs, offsets and latest-seen metadata in memory with zero Web Storage writes and resets cleanly', () => {
    const seen = captureLatestSeen([msg(40, 'Secret prompt text'), msg(42, 'Another secret')], 0, 0);
    saveReadingSpot(7, { kind: 'message', id: 42, offsetPx: -18.5, ord: 42 }, 640, { seen, hadUnread: false });
    const saved = getReadingPosition(7);
    expect(saved).toEqual({
      mode: 'spot',
      anchor: { kind: 'message', id: 42, offsetPx: -18.5, ord: 42 },
      fallbackScrollTop: 640,
      seen: { last: { kind: 'message', id: 42, ord: 42 }, pendingCount: 0, draftLength: 0 },
      hadUnread: false,
    });
    // Never stores message text or touches localStorage/sessionStorage (runs in pure Node without Web Storage).
    expect(JSON.stringify(saved)).not.toContain('Secret');
    expect(JSON.stringify(saved)).not.toContain('text');
    expect('localStorage' in globalThis).toBe(false);

    clearReadingPosition(7);
    expect(getReadingPosition(7)).toBeNull();

    armOwnSendPosition(9, 100);
    expect(getReadingPosition(9)?.mode).toBe('own-send');
    resetChatReadingPositions();
    expect(getReadingPosition(9)).toBeNull();
  });

  it('bounds memory usage with LRU eviction across many chats', () => {
    for (let i = 1; i <= 510; i++) {
      saveReadingSpot(i, { kind: 'message', id: i, offsetPx: 0, ord: i }, i * 10);
    }
    expect(getReadingPosition(1)).toBeNull();
    expect(getReadingPosition(10)).toBeNull();
    expect(getReadingPosition(11)).not.toBeNull();
    expect(getReadingPosition(510)).not.toBeNull();
  });
});

describe('own-user message discrimination', () => {
  it('distinguishes actual user sends from relayed messages, huddle prompts, system messages and tools', () => {
    const items: HistoryItem[] = [
      msg(1, 'Please check the shader budget.'),
      msg(2, 'Looking at it now.', { author: 'claude' }),
      tool(3, 3),
      msg(4, 'From the Codex chat "NightPort" (chat 22), sent on its own:\n\nTask 22 status?'),
      msg(
        5,
        '2 messages from other chats waited here (the user lets the chats in a folder message each other). Each starts with a line marked [abcdef].\n\n[abcdef] Message 1 of 2. From the Claude chat "Lead" (chat 18), sent Dec 28, 4:00 PM (just now):\n\nHi',
      ),
      msg(6, 'From Nightport (management) → Round 1\n\nthe user\'s topic:\n"""\nUI\n"""'),
      msg(7, 'From Nightport: the game checks you waited for have ended.\n\nPassed.'),
      msg(8, '[From Nightport: your job on the team]\nBuild it.'),
      msg(9, 'Second opinion text', { author: 'codex', kind: 'review' }),
      msg(10, 'Something failed', { author: 'app', kind: 'error' }),
    ];

    expect(items.filter(isOwnUserMessage).map((i) => i.id)).toEqual([1]);
    expect(lastOwnUserMessageId(items)).toBe(1);
  });
});

describe('resolving saved spots, own-send anchors, paging and unavailable fallbacks', () => {
  it('prioritizes explicit focusMessageId over saved positions while supplying initialReach for saved spots', () => {
    saveReadingSpot(5, { kind: 'message', id: 120, offsetPx: -20, ord: 120 }, 1000);
    expect(initialReachForSavedPosition(getReadingPosition(5), undefined)).toBe(120);
    expect(initialReachForSavedPosition(getReadingPosition(5), 999)).toBe(999);

    const token = armOwnSendPosition(6, 50);
    expect(initialReachForSavedPosition(getReadingPosition(6), undefined)).toBeNull();
    resolveOwnSendPosition(6, token, 55);
    expect(initialReachForSavedPosition(getReadingPosition(6), undefined)).toBe(55);
  });

  it('resolves quick-switch own sends even when relayed spam floods the chat before return', () => {
    const token = armOwnSendPosition(10, 20);
    const items: HistoryItem[] = [
      msg(20, 'Earlier question'),
      msg(21, 'My quick-switch question'),
      msg(22, 'Answer from assistant', { author: 'claude' }),
      msg(23, 'From the Codex chat "Helper" (chat 22), sent on its own:\n\nSpam update 1'),
      msg(24, 'From Nightport: the game checks you waited for have ended.\n\nSpam update 2'),
      msg(25, 'From the Claude chat "Lead" (chat 18), sent on its own:\n\nSpam update 3'),
    ];
    const saved = getReadingPosition(10)!;
    expect(resolveReadingTarget(saved, items, { hasEarlier: false, canLoadMore: true })).toEqual({
      status: 'found',
      kind: 'message',
      id: 21,
      offsetPx: OWN_SEND_TOP_INSET,
      exact: true,
    });

    // Cancelling an older token does not clear a newer send.
    const newerToken = armOwnSendPosition(10, 21);
    cancelOwnSendPosition(10, token);
    expect(getReadingPosition(10)).toMatchObject({ mode: 'own-send', token: newerToken });
    cancelOwnSendPosition(10, newerToken);
    expect(getReadingPosition(10)).toBeNull();
  });

  it('requests paging for long history when an anchor is older than the loaded tail', () => {
    saveReadingSpot(11, { kind: 'message', id: 15, offsetPx: -8, ord: 15 }, 400);
    const tail = [msg(200, 'Recent A'), msg(201, 'Recent B')];
    expect(resolveReadingTarget(getReadingPosition(11)!, tail, { hasEarlier: true, canLoadMore: true })).toEqual({
      status: 'load-to',
      kind: 'message',
      id: 15,
    });

    // Unresolved quick-switch own-send pushed past tail by spam requests load-more.
    armOwnSendPosition(12, 10);
    const spamTail = [
      msg(200, 'From the Codex chat "Lead" (chat 22), sent on its own:\n\nFlood 1'),
      msg(201, 'From the Codex chat "Lead" (chat 22), sent on its own:\n\nFlood 2'),
    ];
    expect(resolveReadingTarget(getReadingPosition(12)!, spamTail, { hasEarlier: true, canLoadMore: true })).toEqual({
      status: 'load-more',
    });
  });

  it('falls back cleanly to nearest surviving neighbor when an anchor message is deleted or rewound', () => {
    saveReadingSpot(13, { kind: 'message', id: 50, offsetPx: -12, ord: 50 }, 900);
    const items = [msg(40, 'Before'), msg(48, 'Just before'), msg(60, 'After')];
    expect(resolveReadingTarget(getReadingPosition(13)!, items, { hasEarlier: false, canLoadMore: false })).toEqual({
      status: 'found',
      kind: 'message',
      id: 48,
      offsetPx: 0,
      exact: false,
    });

    // Empty transcript returns none cleanly.
    expect(resolveReadingTarget(getReadingPosition(13)!, [], { hasEarlier: false, canLoadMore: false })).toEqual({
      status: 'none',
    });
  });
});

describe('DOM viewport anchor capture and exact offset restore', () => {
  it('captures the topmost visible anchor with binary search and restores exact pixel offset after layout shifts and new spam', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      kind: (i % 5 === 0 ? 'tool' : 'message') as 'message' | 'tool',
      id: i + 1,
      top: i * 100,
      height: 90,
    }));
    const box = fakeScrollBox(rows, 400);
    // Scroll to 1235px -> row index 12 (id=13, top=1200, bottom=1290) is topmost visible with offsetPx = -35.
    box.setScrollTop(1235);
    const ords = new Map(rows.map((r) => [`${r.kind === 'tool' ? 't' : 'm'}:${r.id}`, r.id]));
    const captured = captureViewportAnchor(box.container, ords);
    expect(captured).toEqual({ kind: 'message', id: 13, offsetPx: -35, ord: 13 });

    // Simulate returning when: (1) an earlier message grew by +180px (layout shift above anchor),
    // and (2) 25 new spam messages were appended below!
    const shiftedRows = [
      ...rows.map((r, i) => ({
        ...r,
        top: i >= 5 ? r.top + 180 : r.top,
        height: i === 4 ? r.height + 180 : r.height,
      })),
      ...Array.from({ length: 25 }, (_, j) => ({
        kind: 'message' as const,
        id: 100 + j,
        top: 40 * 100 + 180 + j * 100,
        height: 90,
      })),
    ];
    const returned = fakeScrollBox(shiftedRows, 400);
    returned.setScrollTop(0);
    const anchorEl = findAnchorElement<AnchorElementLike>(returned.container, captured!.kind, captured!.id);
    expect(anchorEl).not.toBeNull();
    const restoredTop = computeRestoredScrollTop(returned.container, anchorEl!, captured!.offsetPx);
    // Anchor 13 is now at top=1380 -> scrollTop = 1380 - (-35) = 1415 keeps anchor 13 at exact -35px offset!
    expect(restoredTop).toBe(1415);
    returned.setScrollTop(restoredTop);
    expect(anchorEl!.getBoundingClientRect().top - returned.container.getBoundingClientRect().top).toBe(-35);
  });
});

describe('deferred older-page restore race handling', () => {
  it('waits across intermediate rerenders for a deferred older tool snapshot without duplicate fetches or premature fallback', async () => {
    saveReadingSpot(20, { kind: 'tool', id: 15, offsetPx: -14, ord: 15 }, 320);
    const attempt = { pending: getReadingPosition(20), loadsIssued: 0 };
    const tail: HistoryItem[] = [msg(200, 'Recent A'), msg(201, 'Recent B')];
    let items: HistoryItem[] = tail;
    let isLoading = false;
    let loadFailed = false;
    const fetchedTo: { kind: 'message' | 'tool'; id: number }[] = [];
    let resolveDeferred!: (older: HistoryItem[]) => void;

    const loadTo = (req: { kind: 'message' | 'tool'; id: number }) => {
      fetchedTo.push(req);
      isLoading = true;
      void new Promise<HistoryItem[]>((r) => {
        resolveDeferred = r;
      }).then((older) => {
        items = [...older, ...items];
        isLoading = false;
      });
    };

    // Pass 1: triggers exactly one loadTo for the older tool anchor.
    expect(
      stepReadingRestore(attempt, items, { hasEarlier: true, isLoading, loadFailed, loadTo, loadMore: () => {} }),
    ).toEqual({ status: 'load-to', kind: 'tool', id: 15 });
    expect(fetchedTo).toEqual([{ kind: 'tool', id: 15 }]);
    expect(isLoading).toBe(true);

    // Intermediate rerenders (e.g., live streaming draft tokens arriving before snapshot completes):
    // must return 'wait', keep pending intact, and never trigger duplicate fetches or neighbor fallback.
    for (let i = 0; i < 3; i++) {
      expect(
        stepReadingRestore(attempt, items, { hasEarlier: true, isLoading, loadFailed, loadTo, loadMore: () => {} }),
      ).toEqual({ status: 'wait' });
    }
    expect(fetchedTo).toHaveLength(1);
    expect(attempt.pending).not.toBeNull();

    // Deferred snapshot resolves with tool 15 -> lands on exact anchor and offset.
    resolveDeferred([tool(15, 15), msg(16, 'After tool')]);
    await Promise.resolve();
    expect(isLoading).toBe(false);
    expect(
      stepReadingRestore(attempt, items, { hasEarlier: false, isLoading, loadFailed, loadTo, loadMore: () => {} }),
    ).toEqual({ status: 'found', kind: 'tool', id: 15, offsetPx: -14, exact: true });
    expect(fetchedTo).toHaveLength(1);
  });

  it('waits across rerenders for a deferred loadMore on an unresolved quick-switch own send', async () => {
    armOwnSendPosition(21, 10);
    const attempt = { pending: getReadingPosition(21), loadsIssued: 0 };
    let items: HistoryItem[] = [
      msg(200, 'From the Codex chat "Spam" (chat 22), sent on its own:\n\nFlood 1'),
      msg(201, 'From the Codex chat "Spam" (chat 22), sent on its own:\n\nFlood 2'),
    ];
    let isLoading = false;
    let loadMoreCalls = 0;
    let resolvePage!: (older: HistoryItem[]) => void;

    const loadMore = () => {
      loadMoreCalls += 1;
      isLoading = true;
      void new Promise<HistoryItem[]>((r) => {
        resolvePage = r;
      }).then((older) => {
        items = [...older, ...items];
        isLoading = false;
      });
    };

    expect(
      stepReadingRestore(attempt, items, {
        hasEarlier: true,
        isLoading,
        loadFailed: false,
        loadTo: () => {},
        loadMore,
      }),
    ).toEqual({ status: 'load-more' });
    expect(
      stepReadingRestore(attempt, items, {
        hasEarlier: true,
        isLoading,
        loadFailed: false,
        loadTo: () => {},
        loadMore,
      }),
    ).toEqual({ status: 'wait' });
    expect(loadMoreCalls).toBe(1);

    resolvePage([msg(10, 'Earlier'), msg(11, 'My sent prompt before flood')]);
    await Promise.resolve();
    expect(
      stepReadingRestore(attempt, items, {
        hasEarlier: false,
        isLoading,
        loadFailed: false,
        loadTo: () => {},
        loadMore,
      }),
    ).toEqual({ status: 'found', kind: 'message', id: 11, offsetPx: OWN_SEND_TOP_INSET, exact: true });
    expect(loadMoreCalls).toBe(1);
  });

  it('falls back cleanly when a deferred older snapshot rejects and respects user cancellation mid-load', async () => {
    // 1) Rejected snapshot: does not stay stuck waiting and does not loop retries.
    saveReadingSpot(22, { kind: 'tool', id: 15, offsetPx: -10, ord: 15 }, 200);
    const attempt = { pending: getReadingPosition(22), loadsIssued: 0 };
    const tail: HistoryItem[] = [msg(40, 'Surviving neighbor')];
    let isLoading = false;
    let loadFailed = false;
    let calls = 0;
    let rejectDeferred!: (err: Error) => void;

    const loadTo = () => {
      calls += 1;
      isLoading = true;
      void new Promise<void>((_, reject) => {
        rejectDeferred = reject;
      }).catch(() => {
        loadFailed = true;
        isLoading = false;
      });
    };

    expect(
      stepReadingRestore(attempt, tail, { hasEarlier: true, isLoading, loadFailed, loadTo, loadMore: () => {} }),
    ).toEqual({ status: 'load-to', kind: 'tool', id: 15 });
    rejectDeferred(new Error('snapshot failed'));
    await Promise.resolve();
    await Promise.resolve();

    expect(isLoading).toBe(false);
    expect(loadFailed).toBe(true);
    expect(
      stepReadingRestore(attempt, tail, { hasEarlier: true, isLoading, loadFailed, loadTo, loadMore: () => {} }),
    ).toEqual({ status: 'found', kind: 'message', id: 40, offsetPx: 0, exact: false });
    expect(calls).toBe(1);

    // 2) User cancels mid-load (scrolls or clicks Jump to latest): deferred arrival never hijacks scroll.
    saveReadingSpot(23, { kind: 'tool', id: 18, offsetPx: -8, ord: 18 }, 200);
    const cancelled = { pending: getReadingPosition(23), loadsIssued: 0 };
    expect(
      stepReadingRestore(cancelled, tail, {
        hasEarlier: true,
        isLoading: false,
        loadFailed: false,
        loadTo: () => {},
        loadMore: () => {},
      }),
    ).toEqual({ status: 'load-to', kind: 'tool', id: 18 });
    // User interacts before snapshot resolves.
    cancelled.pending = null;
    expect(
      stepReadingRestore(cancelled, [tool(18, 18), ...tail], {
        hasEarlier: false,
        isLoading: false,
        loadFailed: false,
        loadTo: () => {},
        loadMore: () => {},
      }),
    ).toBeNull();
  });
});

describe('restore New messages pill (markNew) accuracy', () => {
  it('does not show New messages when scrolling up, leaving, and returning with no new activity', () => {
    const items: HistoryItem[] = [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third'), msg(4, 'Latest')];
    const seen = captureLatestSeen(items, 0, 0);
    saveReadingSpot(30, { kind: 'message', id: 2, offsetPx: -10, ord: 2 }, 300, { seen, hadUnread: false });

    const saved = getReadingPosition(30)!;
    // Even though anchor 2 is far above the bottom (gapAfter > REATTACH_GAP), nothing arrived while away.
    expect(
      shouldMarkNewOnRestore(saved, {
        items,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 2, exact: true },
        gapAfter: 600,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
  });

  it('preserves existing unread state when leaving while already unread and returning with no further activity', () => {
    const items: HistoryItem[] = [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Unread arrival', { author: 'claude' })];
    const seen = captureLatestSeen(items, 0, 0);
    saveReadingSpot(31, { kind: 'message', id: 1, offsetPx: 0, ord: 1 }, 100, { seen, hadUnread: true });

    const saved = getReadingPosition(31)!;
    expect(
      shouldMarkNewOnRestore(saved, {
        items,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: 500,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // If layout grew tall enough that the bottom is now already visible, never show unread pill.
    expect(
      shouldMarkNewOnRestore(saved, {
        items,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: REATTACH_GAP,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
  });

  it('flags genuine new arrivals while away (new message, new tool, live draft, or new pending card)', () => {
    const before: HistoryItem[] = [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third')];
    const seen = captureLatestSeen(before, 0, 0);
    saveReadingSpot(32, { kind: 'message', id: 1, offsetPx: -5, ord: 1 }, 200, { seen, hadUnread: false });
    const saved = getReadingPosition(32)!;

    // New message arrived while away.
    expect(
      shouldMarkNewOnRestore(saved, {
        items: [...before, msg(4, 'Reply while away', { author: 'claude' })],
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: 400,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // New tool step arrived while away.
    expect(
      shouldMarkNewOnRestore(saved, {
        items: [...before, tool(9, 4)],
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: 400,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // Live streaming draft started while away.
    expect(
      shouldMarkNewOnRestore(saved, {
        items: before,
        draft: 'Streaming reply...',
        pendingCount: 0,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: 400,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // Pending approval card appeared while away.
    expect(
      shouldMarkNewOnRestore(saved, {
        items: before,
        draft: '',
        pendingCount: 1,
        target: { kind: 'message', id: 1, exact: true },
        gapAfter: 400,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);
  });

  it('avoids false positives on older pagination, transcript rewind/deletion, and layout-only height changes', () => {
    const tail: HistoryItem[] = [msg(50, 'Mid'), msg(51, 'Tail A'), msg(52, 'Tail B')];
    const seen = captureLatestSeen(tail, 1, 0);
    saveReadingSpot(33, { kind: 'message', id: 50, offsetPx: -12, ord: 50 }, 500, { seen, hadUnread: false });
    const saved = getReadingPosition(33)!;

    // 1) Pagination prepends older items (tail stays 52): no false positive.
    const paginated: HistoryItem[] = [msg(1, 'Old 1'), msg(2, 'Old 2'), ...tail];
    expect(
      shouldMarkNewOnRestore(saved, {
        items: paginated,
        draft: '',
        pendingCount: 1,
        target: { kind: 'message', id: 50, exact: true },
        gapAfter: 900,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
    expect(hasNewActivitySince(seen, { items: paginated, draft: '', pendingCount: 1, prevDraft: '' })).toBe(false);

    // 2) Rewind / deletion removes tail items 51-52 (newest ord drops from 52 to 50): no false positive.
    const rewound: HistoryItem[] = [msg(49, 'Before'), msg(50, 'Mid')];
    expect(isNewerTranscriptItem(seen.last, captureLatestSeen(rewound).last)).toBe(false);
    expect(
      shouldMarkNewOnRestore(saved, {
        items: rewound,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 50, exact: true },
        gapAfter: 200,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
    expect(hasNewActivitySince(seen, { items: rewound, draft: '', pendingCount: 0, prevDraft: '' })).toBe(false);

    // 3) Empty transcript after clearing/rewinding everything: no false positive.
    expect(hasNewActivitySince(seen, { items: [], draft: '', pendingCount: 0, prevDraft: '' })).toBe(false);

    // 4) Layout growth alone (gapAfter grows from 300px to 1200px with identical items): no false positive.
    expect(
      shouldMarkNewOnRestore(saved, {
        items: tail,
        draft: '',
        pendingCount: 1,
        target: { kind: 'message', id: 50, exact: true },
        gapAfter: 1200,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
  });

  it('handles last-own-send restores: flags replies/spam after own message without false positives when nothing followed or on rewind', () => {
    const beforeSend: HistoryItem[] = [msg(10, 'Earlier question'), msg(11, 'Earlier answer', { author: 'claude' })];
    const seenAtSend = captureLatestSeen(beforeSend, 0, 0);
    const token = armOwnSendPosition(34, 10, OWN_SEND_TOP_INSET, seenAtSend);
    resolveOwnSendPosition(34, token, 12);
    const saved = getReadingPosition(34)!;

    // 1) No reply arrived after own message 12 (even if message 12 is tall so gapAfter > REATTACH_GAP): false.
    const onlyOwn: HistoryItem[] = [...beforeSend, msg(12, 'My long prompt')];
    expect(
      shouldMarkNewOnRestore(saved, {
        items: onlyOwn,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 12, exact: true },
        gapAfter: 300,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);

    // 2) Replies or relayed spam arrived after own message 12: true!
    const withSpam: HistoryItem[] = [
      ...onlyOwn,
      msg(13, 'Assistant answer', { author: 'claude' }),
      msg(14, 'From the Codex chat "Lead" (chat 22), sent on its own:\n\nSpam update'),
    ];
    expect(
      shouldMarkNewOnRestore(saved, {
        items: withSpam,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 12, exact: true },
        gapAfter: 700,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // 3) Quick-switch unresolved own-send (messageId === null) that resolved to message 12 with spam after it: true!
    armOwnSendPosition(35, 10, OWN_SEND_TOP_INSET, seenAtSend);
    const quickSaved = getReadingPosition(35)!;
    expect(
      shouldMarkNewOnRestore(quickSaved, {
        items: withSpam,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 12, exact: true },
        gapAfter: 700,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(true);

    // 4) Own-send message 12 was deleted/rewound and nothing newer than seenAtSend (11) arrived: false!
    expect(
      shouldMarkNewOnRestore(saved, {
        items: beforeSend,
        draft: '',
        pendingCount: 0,
        target: { kind: 'message', id: 10, exact: false },
        gapAfter: 300,
        reattachGap: REATTACH_GAP,
      }),
    ).toBe(false);
  });
});
