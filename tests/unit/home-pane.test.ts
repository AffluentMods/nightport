import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type {
  CityWorkChat,
  Deliverable,
  Handoff,
  HuddleSummary,
  NoteItem,
  PendingCards,
} from '../../electron/shared/types';

vi.mock('../../src/api', () => ({
  api: {},
  unwrap: async (p: Promise<unknown>) => p,
}));

import { buildHomeNeeds, homeAgo, homeGreeting, homeSummaryParts, homeWaitingFor } from '../../src/components/HomePane';

const ROOT = path.resolve(__dirname, '..', '..');

describe('HomePane helpers', () => {
  it('picks a plain greeting by hour of day', () => {
    expect(homeGreeting(2)).toBe('Up late');
    expect(homeGreeting(9)).toBe('Good morning');
    expect(homeGreeting(14)).toBe('Good afternoon');
    expect(homeGreeting(21)).toBe('Good evening');
  });

  it('formats relative active and waiting durations plainly', () => {
    const now = Date.UTC(2026, 11, 10, 18, 0, 0);
    expect(homeAgo(now - 20_000, now)).toBe('just now');
    expect(homeAgo(now - 20 * 60_000, now)).toBe('20 minutes ago');
    expect(homeAgo(now - 26 * 3_600_000, now)).toBe('yesterday');

    expect(homeWaitingFor(null, now)).toBe('waiting');
    expect(homeWaitingFor(now - 15_000, now)).toBe('waiting just now');
    expect(homeWaitingFor(now - 12 * 60_000, now)).toBe('waiting 12 minutes');
    expect(homeWaitingFor(now - 2 * 3_600_000, now)).toBe('waiting 2 hours');
  });

  it('builds one clear status sentence for waiting, working, idle, and empty states', () => {
    expect(homeSummaryParts({ asking: 3, working: 2, chatCount: 8, projectCount: 3 })).toEqual({
      needLink: '3 things need your answer.',
      tail: '2 chats are working.',
    });
    expect(homeSummaryParts({ asking: 1, working: 0, chatCount: 4, projectCount: 2 })).toEqual({
      needLink: '1 thing needs your answer.',
      tail: '',
    });
    expect(homeSummaryParts({ asking: 0, working: 2, chatCount: 5, projectCount: 2 })).toEqual({
      needLink: null,
      tail: '2 chats are working. Nothing needs you right now.',
    });
    expect(homeSummaryParts({ asking: 0, working: 0, chatCount: 6, projectCount: 2 })).toEqual({
      needLink: null,
      tail: 'Nothing is running. Write what you want, and it begins.',
    });
    expect(homeSummaryParts({ asking: 0, working: 0, chatCount: 0, projectCount: 0 })).toEqual({
      needLink: null,
      tail: 'Nothing is running. Write what you want, and it begins.',
    });
  });

  it('collects waiting items in priority order, deduplicates permission chats, and caps preview while keeping total', () => {
    const now = Date.UTC(2026, 11, 10, 18, 0, 0);
    const chat1: CityWorkChat = {
      id: 1,
      projectId: 10,
      title: 'Runner',
      provider: 'codex',
      model: null,
      profileId: null,
      createdAt: now - 3_600_000,
      lastAt: now - 12 * 60_000,
      words: 200,
      messages: 4,
      tokens: 1000,
      starred: false,
      groupId: null,
      role: null,
      memories: 0,
    };
    const chat2: CityWorkChat = { ...chat1, id: 2, title: 'Skylark', provider: 'claude', projectId: 11 };

    const cards: PendingCards[] = [
      {
        chatId: 1,
        chatTitle: 'Runner',
        projectId: 10,
        projectName: 'harbor-game',
        provider: 'codex',
        claudeAccount: null,
        profileId: null,
        cwd: '/tmp/harbor-game',
        permissionMode: 'default',
        askedAt: { r1: 1 },
        pending: [
          {
            requestId: 'r1',
            toolUseId: 'tu1',
            tool: 'Bash',
            title: 'npm test',
            input: { command: 'npm test' },
            canRemember: true,
          },
        ],
      },
    ];
    const handoffs: Handoff[] = [
      {
        id: 5,
        chatId: 2,
        chatTitle: 'Skylark',
        projectId: 11,
        proposer: 'gemini',
        fromTier: 1,
        targetTier: 3,
        targetProvider: 'claude',
        sourceMessageId: null,
        questionMessageId: null,
        summary: 'Build the offline cache',
        draft: 'draft',
        redacted: false,
        status: 'draft',
        targetChatId: null,
        finalText: null,
        sentMessageId: null,
        confirmed: false,
        createdAt: '2026-12-10 17:00:00',
        decidedAt: null,
      },
    ];
    const deliverables: Deliverable[] = [
      {
        id: 9,
        projectId: 10,
        projectName: 'harbor-game',
        chatId: 1,
        chatTitle: 'Runner',
        provider: 'codex',
        kind: 'build',
        title: 'First playable build',
        summary: 'Local check passed',
        files: [],
        commitSha: null,
        branch: null,
        checks: null,
        status: 'pending',
        reviewerNote: null,
        createdAt: '2026-12-10 16:30:00',
        updatedAt: '2026-12-10 16:30:00',
      },
    ];
    const notes: NoteItem[] = [
      {
        id: 7,
        projectId: 11,
        projectName: 'skylark-weather',
        text: 'Forecasts are kept for 6 hours',
        source: 'Skylark',
        status: 'pending',
        createdAt: '2026-12-10 15:00:00',
      },
      {
        id: 8,
        projectId: 11,
        projectName: 'skylark-weather',
        text: 'Second pending note',
        source: 'Skylark',
        status: 'pending',
        createdAt: '2026-12-10 14:00:00',
      },
    ];

    const out = buildHomeNeeds({
      cards,
      deliverables,
      handoffs,
      notes,
      // chat 1 is already represented by cards (should not duplicate), chat 2 is a live waiting chat.
      waitingChatIds: new Set([1, 2]),
      chatsById: new Map([
        [1, chat1],
        [2, chat2],
      ]),
      projectName: (id) => (id === 10 ? 'harbor-game' : 'skylark-weather'),
      aiName: () => 'ChatGPT',
      maxItems: 4,
    });

    expect(out.total).toBe(6);
    expect(out.items).toHaveLength(4);
    expect(out.items[0]).toMatchObject({
      title: 'ChatGPT wants to run a command',
      detail: 'npm test. Runner, in harbor-game',
      target: { kind: 'chat', chatId: 1 },
    });
    expect(out.items[1]).toMatchObject({
      title: 'Skylark is waiting for your OK',
      target: { kind: 'chat', chatId: 2 },
    });
    expect(out.items[2]).toMatchObject({
      title: 'Skylark asks for a stronger model',
      target: { kind: 'approvals' },
    });
    expect(out.items[3]).toMatchObject({
      title: 'Build to review: First playable build',
      target: { kind: 'approvals' },
    });
  });

  it('lists a huddle that waits for me, in its own project and in all of them', () => {
    const huddle = { id: 3, folderId: 0, chatId: 1, topic: 'Offline cache', ready: true } as HuddleSummary;
    const needs = (projectId: number | null) =>
      buildHomeNeeds({
        cards: [],
        deliverables: [],
        handoffs: [],
        notes: [],
        huddles: [huddle],
        huddleProject: () => 11,
        waitingChatIds: new Set(),
        chatsById: new Map(),
        projectName: () => '',
        aiName: () => '',
        projectId,
      }).items.map((i) => i.key);
    expect(needs(null)).toEqual(['huddle-3']);
    expect(needs(11)).toEqual(['huddle-3']);
    expect(needs(10)).toEqual([]);
  });

  it('uses only defined CSS tokens from src/styles.css with no hard-coded colors or em/en dashes', () => {
    const styles = readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
    const defined = new Set<string>();
    for (const m of styles.matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]!);

    const homeCss = readFileSync(path.join(ROOT, 'src', 'components', 'home.css'), 'utf8');
    const homeTsx = readFileSync(path.join(ROOT, 'src', 'components', 'HomePane.tsx'), 'utf8');

    for (const m of homeCss.matchAll(/var\((--[a-z0-9-]+)\)/gi)) {
      expect(defined.has(m[1]!), `Undefined CSS variable ${m[1]} in home.css`).toBe(true);
    }
    expect(homeCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(homeCss).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch)\(/i);
    expect(homeCss).not.toMatch(/[\u2013\u2014]/);
    expect(homeTsx).not.toMatch(/[\u2013\u2014]/);
  });
});
