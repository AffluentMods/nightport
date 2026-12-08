import { describe, expect, it } from 'vitest';
import type { Chat, HistoryItem, PlanUsage } from '../../electron/shared/types';
import {
  busyText,
  fullWindow,
  fullestText,
  inWords,
  planLine,
  unavailableText,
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
  it('says how long until a reset in words', () => {
    expect(inWords(5 * 60_000)).toBe('in 5 minutes');
    expect(inWords(150 * 60_000)).toBe('in 2 hours 30 minutes');
    expect(inWords(60 * 60_000)).toBe('in 1 hour');
    expect(inWords(72 * 3600_000)).toBe('in 3 days');
  });

  it('puts every window in one line, and names the fullest', () => {
    expect(planLine(plan([42, 12]), NOW)).toBe(
      '5-hour window 42% (resets in 2 hours 30 minutes), Weekly, all models 12% (resets in 3 days)',
    );
    expect(fullestText(plan([42, 80]))).toBe('80% (Weekly, all models)');
    expect(planLine({ ...plan([]), available: false })).toBeNull();
    expect(fullWindow(plan([100, 50]))?.label).toBe('5-hour window');
    expect(fullWindow(plan([99, 50]))).toBeNull();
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

  it('answers unavailable at 100%, with when it resets', () => {
    const full = plan([100, 60]);
    const t = unavailableText(chat(9, 'Work', 'claude'), 'Claude (Work)', { window: full.windows[0]! }, NOW);
    expect(t).toMatch(
      /^Chat 9 \("Work"\) is unavailable: Claude \(Work\) usage is at 100% \(5-hour window, resets in \d+ hours?( \d+ minutes?)?\)\. Nothing was sent\. Ask another model instead\.$/,
    );
    expect(unavailableText(chat(9, 'Work'), 'Gemini', { error: "You've hit your usage limit." })).toBe(
      'Chat 9 ("Work") is unavailable: Gemini is out of usage (You\'ve hit your usage limit.). Nothing was sent. Ask another model instead.',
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
