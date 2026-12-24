import { describe, expect, it } from 'vitest';
import {
  OUTCOMES_KEPT,
  interruptedOutcome,
  outcomeOf,
  plainError,
  retryText,
  threadEnd,
  turnTexts,
  withOutcome,
  type TurnFacts,
} from '../../electron/chat/assistant-outcome';
import type { AssistantDid, HistoryItem } from '../../electron/shared/types';

// Every question to the assistant ends in exactly one thing the person can see. Never silence.

const NOW = 1_800_000_000_000;
const row = (text: string, extra: Partial<AssistantDid> = {}): AssistantDid => ({
  id: 1,
  at: NOW,
  turn: 1,
  text,
  ...extra,
});
const facts = (over: Partial<TurnFacts> = {}): TurnFacts => ({
  run: 'run-a',
  turn: 1,
  attempt: 1,
  question: 'make a chat for the harbor game',
  stopped: false,
  reply: '',
  errors: [],
  did: [],
  waitingCards: 0,
  declined: false,
  ...over,
});

describe('how a turn ends', () => {
  it('an answer: succeeded, with the reply marked as being in the thread', () => {
    const o = outcomeOf(facts({ reply: 'Done. The chat is called Harbor engine.\n\nAnything else?' }), NOW)!;
    expect(o).toMatchObject({
      id: 'run-a:1:1',
      turn: 1,
      attempt: 1,
      status: 'succeeded',
      hasReply: true,
      question: 'make a chat for the harbor game',
      at: NOW,
    });
    expect(o.summary).toBe('Done. The chat is called Harbor engine. Anything else?');
    expect(o.next).toBeUndefined();
  });

  it('an answer after doing something offers that thing as the next step', () => {
    const open = { kind: 'chat' as const, chatId: 7, projectId: 2 };
    const o = outcomeOf(facts({ reply: 'Made it.', did: [row('Made a chat', { open })] }), NOW)!;
    expect(o.status).toBe('succeeded');
    expect(o.next).toEqual(open);
  });

  it('work done but no words from the model: still a visible confirmation', () => {
    const o = outcomeOf(
      facts({ did: [row('looked at the chats', { quiet: true }), row('made a chat'), row('changed 2 settings')] }),
      NOW,
    )!;
    expect(o).toMatchObject({ status: 'succeeded', hasReply: false, summary: 'Made a chat, then changed 2 settings.' });
  });

  it('nothing at all is a failure that says so, with Retry', () => {
    const o = outcomeOf(facts({ did: [row('looked at the chats', { quiet: true })] }), NOW)!;
    expect(o).toMatchObject({
      status: 'failed',
      code: 'no_answer',
      summary: 'It finished without an answer. Nothing was changed.',
      next: { kind: 'retry' },
      hasReply: false,
    });
  });

  it('a provider error: failed in plain words, the raw text kept as detail, and what was already done', () => {
    const o = outcomeOf(
      facts({
        reply: 'Let me set that up',
        errors: ['Claude Code stopped: 429 rate limit exceeded for this account'],
        did: [row('made a chat')],
      }),
      NOW,
    )!;
    expect(o).toMatchObject({ status: 'failed', code: 'usage_limit', next: { kind: 'retry' } });
    expect(o.summary).toBe('The model is out of usage or too busy right now. Before that: Made a chat.');
    expect(o.detail).toBe('Claude Code stopped: 429 rate limit exceeded for this account');
  });

  it('an error with nothing done says nothing was changed', () => {
    const o = outcomeOf(facts({ errors: ['fetch failed: ECONNREFUSED 127.0.0.1:11434'] }), NOW)!;
    expect(o.summary).toBe("Couldn't reach the model. Check the connection. Nothing was changed.");
    expect(o.code).toBe('network');
  });

  it('Stop: cancelled, whatever else happened, and it says what had been done', () => {
    expect(outcomeOf(facts({ stopped: true, reply: 'I was about to' }), NOW)).toMatchObject({
      status: 'cancelled',
      code: 'stopped',
      summary: 'Stopped. Nothing was changed.',
      next: { kind: 'retry' },
    });
    expect(outcomeOf(facts({ stopped: true, did: [row('made a chat')], errors: ['Interrupted'] }), NOW)).toMatchObject({
      status: 'cancelled',
      summary: 'Stopped. Before that: Made a chat.',
    });
  });

  it('while a card waits there is no ending yet; answered, the turn gets one', () => {
    expect(outcomeOf(facts({ reply: 'I put a card up for you.', waitingCards: 1 }), NOW)).toBeNull();
    expect(outcomeOf(facts({ waitingCards: 1 }), NOW)).toBeNull();
    // An error or a stop ends it even with a card up.
    expect(outcomeOf(facts({ waitingCards: 1, errors: ['boom'] }), NOW)!.status).toBe('failed');
    expect(outcomeOf(facts({ waitingCards: 1, stopped: true }), NOW)!.status).toBe('cancelled');
  });

  it('a no on the card, with nothing said after: denied', () => {
    expect(
      outcomeOf(facts({ declined: true, did: [row('Left your settings as they were', { quiet: true })] }), NOW),
    ).toMatchObject({ status: 'denied', code: 'declined', summary: 'You said no, so nothing was changed.' });
    // With a reply after the no, the reply is the ending.
    expect(outcomeOf(facts({ declined: true, reply: 'Left as it was.' }), NOW)!.status).toBe('succeeded');
  });

  it('a step that failed, with no reply: failed, its output as the next step when it has one', () => {
    const open = { kind: 'output' as const, output: 'npm ERR! code E404' };
    const o = outcomeOf(
      facts({
        did: [
          row('made a chat'),
          row('Ran the command: it failed (exit code 1)', { tone: 'no', detail: 'npx -y nope', open }),
        ],
      }),
      NOW,
    )!;
    expect(o).toMatchObject({ status: 'failed', code: 'step_failed', detail: 'npx -y nope', next: open });
    expect(o.summary).toBe('Ran the command: it failed (exit code 1). Before that: Made a chat.');
    const plain = outcomeOf(facts({ did: [row("Couldn't change a setting", { tone: 'no' })] }), NOW)!;
    expect(plain.next).toEqual({ kind: 'retry' });
  });

  it('every combination of facts gives an ending or a waiting card, never neither', () => {
    const flags = [false, true];
    for (const stopped of flags)
      for (const reply of ['', 'ok'])
        for (const errors of [[], ['x']])
          for (const did of [[], [row('made a chat')], [row('failed', { tone: 'no' })], [row('read', { quiet: true })]])
            for (const waitingCards of [0, 1])
              for (const declined of flags) {
                const o = outcomeOf(facts({ stopped, reply, errors, did, waitingCards, declined }), NOW);
                if (o === null) expect(waitingCards).toBe(1);
                else {
                  expect(o.summary.length).toBeGreaterThan(0);
                  expect(['succeeded', 'denied', 'cancelled', 'failed', 'interrupted']).toContain(o.status);
                  if (o.status === 'failed' || o.status === 'cancelled') expect(o.next).toBeDefined();
                }
              }
  });

  it('keeps long text short: one line of summary, a capped detail', () => {
    const o = outcomeOf(facts({ reply: `${'word '.repeat(200)}` }), NOW)!;
    expect(o.summary.length).toBeLessThanOrEqual(240);
    expect(o.summary.endsWith('...')).toBe(true);
    const e = outcomeOf(facts({ errors: ['x'.repeat(20_000)] }), NOW)!;
    expect(e.detail!.length).toBe(8000);
  });
});

describe('errors in plain words', () => {
  it('names the usual causes', () => {
    expect(plainError('HTTP 401 Unauthorized: invalid api key').code).toBe('not_signed_in');
    expect(plainError('You have hit your usage limit').code).toBe('usage_limit');
    expect(plainError('request timed out after 120s').code).toBe('timeout');
    expect(plainError('spawn codex ENOENT').code).toBe('not_installed');
    expect(plainError('getaddrinfo ENOTFOUND api.example.com').code).toBe('network');
    expect(plainError('something odd happened')).toEqual({
      summary: 'The model stopped with an error before it finished.',
      code: 'provider_error',
    });
  });
});

describe('a question the app closed on', () => {
  it('is reported once at the next start as interrupted, with Retry, and is never run by itself', () => {
    const o = interruptedOutcome({ run: 'run-a', turn: 3, attempt: 1, question: 'add the tracker plugin' }, NOW);
    expect(o).toMatchObject({
      id: 'run-a:3:1',
      turn: 0,
      status: 'interrupted',
      code: 'app_closed',
      question: 'add the tracker plugin',
      next: { kind: 'retry' },
      hasReply: false,
    });
    expect(o.summary).toContain('Nightport closed before this finished');
  });
});

describe('the list of endings', () => {
  it('holds one per turn, the newest attempt replacing the older, oldest turns dropped', () => {
    const first = outcomeOf(facts({ errors: ['x'] }), NOW)!;
    const second = outcomeOf(facts({ attempt: 2, reply: 'worked this time' }), NOW + 1)!;
    expect(withOutcome([first], second)).toEqual([second]);
    let list = [first];
    for (let turn = 2; turn <= OUTCOMES_KEPT + 5; turn++)
      list = withOutcome(list, outcomeOf(facts({ turn, reply: 'ok' }), NOW)!);
    expect(list).toHaveLength(OUTCOMES_KEPT);
    expect(list[0]!.turn).toBe(6);
    expect(list[list.length - 1]!.turn).toBe(OUTCOMES_KEPT + 5);
  });
});

describe('a retry', () => {
  it('asks the same thing when the first try did nothing', () => {
    expect(retryText('add the tracker plugin', [row('looked at plugins', { quiet: true })])).toBe(
      'add the tracker plugin',
    );
    expect(retryText('add the tracker plugin', [row("Couldn't reach it", { tone: 'no' })])).toBe(
      'add the tracker plugin',
    );
  });

  it('tells the model what the first try already did, so nothing is done twice unseen', () => {
    const text = retryText('make a chat and turn on the phone app', [
      row('made a chat', { detail: 'Harbor engine' }),
      row('Ran the command: it failed', { tone: 'no' }),
    ]);
    expect(text.startsWith('make a chat and turn on the phone app')).toBe(true);
    expect(text).toContain('second try at the same request');
    expect(text).toContain('- made a chat (Harbor engine)');
    expect(text).not.toContain('it failed');
    expect(text).toContain('check what is there before doing any of it again');
  });
});

describe('where a turn starts in the thread', () => {
  const msg = (id: number, ord: number, author: 'affluent' | 'claude' | 'app', text: string, kind = 'text') =>
    ({
      type: 'message',
      id,
      ord,
      author,
      model: null,
      kind,
      text,
      providerMessageId: null,
      createdAt: '',
    }) as HistoryItem;
  const tool = (id: number, ord: number) =>
    ({
      type: 'tool',
      id,
      ord,
      provider: 'claude',
      toolUseId: null,
      tool: 'nightport_do',
      input: {},
      decision: 'auto',
      result: null,
      ok: true,
      createdAt: '',
    }) as HistoryItem;

  it('goes by order in the thread, not ids: tool steps are counted apart from messages', () => {
    // A long-used app: tool step ids are far past message ids. The question's turn started after
    // ord 3; the reply's id (41) is lower than the tool step's (9000), and it is still the reply.
    const before = [msg(40, 1, 'affluent', 'first'), tool(9000, 2), msg(39, 3, 'claude', 'old answer')];
    const start = threadEnd(before);
    expect(start).toBe(3);
    const after = [
      ...before,
      msg(41, 4, 'affluent', 'can it make sound effects?'),
      tool(9001, 5),
      msg(42, 6, 'claude', 'Yes, it can.'),
      msg(43, 7, 'app', 'Usage limit reached.', 'error'),
    ];
    expect(turnTexts(after, start)).toEqual({ reply: ['Yes, it can.'], errors: ['Usage limit reached.'] });
  });

  it('an empty thread starts at 0, and nothing before the start counts', () => {
    expect(threadEnd([])).toBe(0);
    expect(turnTexts([msg(1, 1, 'claude', 'old answer')], 1)).toEqual({ reply: [], errors: [] });
  });
});
