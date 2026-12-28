import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, HistoryItem, PlanUsage } from '../../electron/shared/types';
import {
  busyText,
  fullWindow,
  fullestText,
  inWords,
  planForModel,
  planKey,
  planLine,
  failedText,
  usablePlan,
  usageText,
  workingOn,
} from '../../electron/chat/crew-usage';
import { relayText } from '../../electron/chat/crew';

// What a chat hears about another chat: busy (and on what, with its model's usage) or out of usage,
// in message_chat's answer and list_chats; and the usage tool's numbers.

const NOW = Date.parse('2026-12-07T12:00:00Z');
const chat = (id: number, title: string, provider: Chat['provider'] = 'codex') =>
  ({ id, title, provider, claudeAccount: null }) as Chat;
const plan = (pcts: number[]): PlanUsage => ({
  available: true,
  plan: 'plus',
  windows: pcts.map((p, i) => ({
    id: `w${i}`,
    label: i === 0 ? '5-hour window' : 'Weekly, all models',
    usedPercent: p,
    resetsAt: new Date(NOW + (i === 0 ? 2.5 : 72) * 3600_000).toISOString(),
  })),
  note: null,
  checkedAt: NOW,
});
const msg = (id: number, author: string, text: string, held = false) =>
  ({ type: 'message', id, author, kind: 'text', text, held, createdAt: '' }) as unknown as HistoryItem;

describe('crew usage words', () => {
  // The readings below are from NOW; the clock is held there so their windows haven't reset yet.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says how long until a reset in words', () => {
    expect(inWords(5 * 60_000)).toBe('in 5 minutes');
    expect(inWords(150 * 60_000)).toBe('in 2 hours 30 minutes');
    expect(inWords(60 * 60_000)).toBe('in 1 hour');
    expect(inWords(72 * 3600_000)).toBe('in 3 days');
  });

  it("tells one account's plan from another's, for Claude and for Codex", () => {
    const on = (provider: Chat['provider'], claudeAccount: string | null, codexAccount: string | null) =>
      planKey({ provider, claudeAccount, codexAccount });
    expect(on('codex', null, 'work')).not.toBe(on('codex', null, null));
    expect(on('claude', 'work', null)).not.toBe(on('claude', null, null));
    expect(on('codex', null, null)).not.toBe(on('claude', null, null));
    // What the chat kept from another AI says nothing.
    expect(on('gemini', 'work', 'work')).toBe(on('gemini', null, null));
    expect(on('codex', 'work', null)).toBe(on('codex', null, null));
  });

  it('puts every window in one line, and names the fullest', () => {
    expect(planLine(plan([42, 12]), NOW)).toBe(
      '5-hour window 42% (resets in 2 hours 30 minutes), Weekly, all models 12% (resets in 3 days)',
    );
    expect(fullestText(plan([42, 80]))).toBe('80% (Weekly, all models)');
    expect(planLine({ ...plan([]), available: false })).toBeNull();
    expect(fullWindow(plan([100, 50]), NOW)?.label).toBe('5-hour window');
    expect(fullWindow(plan([99, 50]), NOW)).toBeNull();
  });

  it('a window whose reset time has passed is no longer full, and says when it reset', () => {
    // 7 minutes after the 5-hour window's reset: the kept reading still says 100%.
    const later = NOW + 2.5 * 3600_000 + 7 * 60_000;
    expect(fullWindow(plan([100, 50]), later)).toBeNull();
    expect(fullWindow(plan([50, 100]), later)?.label).toBe('Weekly, all models');
    expect(planLine(plan([100, 50]), later)).toBe(
      '5-hour window reset 7 minutes ago (not read since), Weekly, all models 50% (resets in 3 days)',
    );
    expect(fullestText(plan([100, 50]), later)).toBe('50% (Weekly, all models)');
  });

  it('a used-up reading over 30 s old is read again before a chat hears "out of usage"', async () => {
    const at = (p: PlanUsage, checkedAt: number): PlanUsage => ({ ...p, checkedAt });
    const asked: boolean[] = [];
    const reader = (kept: PlanUsage, fresh: PlanUsage | null) => (f: boolean) => {
      asked.push(f);
      return Promise.resolve(f ? fresh : kept);
    };
    // A free reset 7 minutes ago: the kept reading (8 minutes old) says 100%, the fresh one 3%.
    const reset = await usablePlan(reader(at(plan([100, 50]), NOW - 8 * 60_000), plan([3, 50])), () => NOW);
    expect(fullWindow(reset, NOW)).toBeNull();
    expect(asked).toEqual([false, true]);
    // A reading 10 s old, or one with room left, isn't asked again.
    asked.length = 0;
    await usablePlan(reader(at(plan([100, 50]), NOW - 10_000), plan([3, 50])), () => NOW);
    await usablePlan(reader(at(plan([60, 50]), NOW - 8 * 60_000), plan([3, 50])), () => NOW);
    expect(asked).toEqual([false, false]);
    // No fresh reading in time: the kept one stands.
    const kept = await usablePlan(reader(at(plan([100, 50]), NOW - 8 * 60_000), null), () => NOW);
    expect(fullWindow(kept, NOW)?.label).toBe('5-hour window');
  });

  it("says what a busy chat is working on: the start of its last message, a relay's sender", () => {
    expect(workingOn([msg(1, 'affluent', 'Fix the login\nthen the tests'), msg(2, 'codex', 'On it')])).toBe(
      '"Fix the login then the tests"',
    );
    const relay = relayText(chat(7, 'Pricing', 'claude'), 'Review the uploader please');
    expect(workingOn([msg(3, 'affluent', relay)])).toBe('a message from chat 7: "Review the uploader please"');
    expect(workingOn([msg(4, 'affluent', 'x'.repeat(300))])).toHaveLength(142);
    // A held message (the chat is paused) isn't what it's working on.
    expect(workingOn([msg(5, 'affluent', 'held one', true)])).toBeNull();
  });

  it('answers busy with what it is doing and its usage, and that nothing was sent', () => {
    const t = busyText(chat(12, 'Reviews'), 'Codex', '"Fix the login"', plan([42, 12]));
    expect(t).toBe(
      'Chat 12 ("Reviews", Codex) is busy, working on "Fix the login". Codex usage: 42% (5-hour window). ' +
        "Nothing was sent. Ask again when it's done (list_chats shows when it's idle), or ask another chat.",
    );
    expect(busyText(chat(12, 'Reviews'), 'Codex', null, null)).toContain(
      'is busy, working on a turn. Nothing was sent.',
    );
  });

  it('says why a sent message got no answer, and what a usage limit means', () => {
    expect(failedText(chat(9, 'Work'), 'Gemini', "You've hit Gemini's usage limit.\n Wait for it to reset.")).toBe(
      `Sent to chat 9 ("Work"), but Gemini couldn't answer: You've hit Gemini's usage limit. Wait for it to reset. ` +
        'Its plan limit is reached for now: ask another model, or try this one again after it resets.',
    );
    expect(failedText(chat(9, 'Work'), 'Codex', 'Not signed in.')).toBe(
      `Sent to chat 9 ("Work"), but Codex couldn't answer: Not signed in.`,
    );
  });

  it('gives the usage tool numbers only', () => {
    const t = usageText({
      chat: chat(3, 'Main', 'claude'),
      model: 'Claude (Personal)',
      own: { inputTokens: 120_000, outputTokens: 4_500, costUsd: 1.234, contextUsed: 50_000, contextMax: 200_000 },
      plans: [
        { model: 'Claude (Personal)', plan: plan([34, 12]) },
        { model: 'Gemini', plan: { ...plan([]), available: false, note: 'No plan.' } },
      ],
      periods: [
        {
          key: 'today',
          since: NOW,
          rows: [
            {
              provider: 'claude',
              messages: 4,
              inputTokens: 1000,
              outputTokens: 200,
              costUsd: 0,
              spentUsd: 0,
              exact: false,
            },
          ],
          total: { messages: 4, inputTokens: 1000, outputTokens: 200, costUsd: 0, spentUsd: 0 },
        },
        {
          key: 'week',
          since: NOW,
          rows: [],
          total: { messages: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, spentUsd: 0 },
        },
      ],
      now: NOW,
    });
    expect(t).toContain(
      'This chat (3, Claude (Personal)): 120,000 tokens in, 4,500 out, about $1.23 at API prices; context 50,000 of 200,000 tokens (25% full).',
    );
    expect(t).toContain('- Claude (Personal): 5-hour window 34% (resets in 2 hours 30 minutes)');
    expect(t).toContain('- Gemini: No plan.');
    expect(t).toContain('- Today: Claude 1,200 (4)');
    expect(t).toContain('- Last 7 days: nothing yet');
  });
});

describe('a limit on one model', () => {
  const withFable = (fable: number): PlanUsage =>
    ({
      available: true,
      plan: 'max',
      windows: [
        { id: 'five_hour', label: '5-hour window', usedPercent: 10, resetsAt: new Date(NOW + 3600_000).toISOString() },
        { id: 'seven_day', label: 'Weekly, all models', usedPercent: 40, resetsAt: new Date(NOW + 9e7).toISOString() },
        { id: 'model_Fable', label: 'Weekly, Fable', usedPercent: fable, resetsAt: new Date(NOW + 5e6).toISOString() },
        { id: 'seven_day_opus', label: 'Weekly, Opus', usedPercent: 20, resetsAt: new Date(NOW + 9e7).toISOString() },
      ],
      note: null,
      checkedAt: NOW,
    }) as PlanUsage;

  it('makes a chat on that model unavailable, and no other', () => {
    expect(fullWindow(planForModel(withFable(100), 'claude-fable-5-2'), NOW)?.label).toBe('Weekly, Fable');
    expect(fullWindow(planForModel(withFable(100), 'fable'), NOW)?.label).toBe('Weekly, Fable');
    expect(fullWindow(planForModel(withFable(100), 'opus'), NOW)).toBeNull();
    expect(fullWindow(planForModel(withFable(100), null), NOW)).toBeNull();
    expect(fullestText(planForModel(withFable(100), 'opus'), NOW)).toBe('40% (Weekly, all models)');
    expect(planForModel(withFable(100), 'opus')!.windows.map((w) => w.id)).toEqual([
      'five_hour',
      'seven_day',
      'seven_day_opus',
    ]);
  });

  it('a window on all models still counts for every chat', () => {
    const p = withFable(0);
    p.windows[1]!.usedPercent = 100;
    expect(fullWindow(planForModel(p, 'opus'), NOW)?.label).toBe('Weekly, all models');
    expect(fullWindow(planForModel(p, null), NOW)?.label).toBe('Weekly, all models');
  });
});
