// How one question to the assistant ended. Every turn ends in exactly one outcome the person can
// see: it answered, it was told no, it was stopped, it failed, or the app closed under it. A turn
// never just goes quiet. This file only decides; it reads no files and knows no product names, so
// another app built on the same core can use it as it is. No Electron imports.
import type { AssistantDid, AssistantOutcome, AssistantOutcomeStatus, HistoryItem } from '../shared/types';

/** What is known about a turn once the model has gone idle. */
export interface TurnFacts {
  /** One run of the scratch chat: a new one after Start over or a restart. */
  run: string;
  turn: number;
  attempt: number;
  question: string;
  /** The person pressed Stop. */
  stopped: boolean;
  /** What the model wrote back, all of it. */
  reply: string;
  /** Errors the app put in the thread during the turn (the provider failed, a sign-in ran out). */
  errors: readonly string[];
  /** What it did this turn, row by row. */
  did: readonly AssistantDid[];
  /** Cards of this turn still waiting for an answer. */
  waitingCards: number;
  /** The person said no to a card of this turn. */
  declined: boolean;
}

const SUMMARY_MAX = 240;
const DETAIL_MAX = 8000;
/** How many outcomes are kept: the latest attempt of each of the last turns. */
export const OUTCOMES_KEPT = 20;

const oneLine = (text: string, max = SUMMARY_MAX) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line;
};

/** A row worth showing: not just looking something up. */
const shown = (did: readonly AssistantDid[]) => did.filter((d) => !d.quiet);

/** "Made a chat, then changed 2 settings": what was done, for a sentence. */
function doneWords(rows: readonly AssistantDid[]): string {
  const ok = rows.filter((d) => d.tone !== 'no').map((d) => d.text.trim());
  if (!ok.length) return '';
  const first = ok.slice(0, 3);
  const more = ok.length - first.length;
  return `${first.join(', then ')}${more > 0 ? `, and ${more} more` : ''}`.replace(/^./, (c) => c.toUpperCase());
}

/**
 * A provider's error in plain words, with a short code. The raw text stays available as the
 * outcome's detail; this is the sentence above it.
 */
export function plainError(message: string): { summary: string; code: string } {
  const m = message.toLowerCase();
  if (/usage limit|rate.?limit|quota|too many requests|\b429\b|out of (usage|credits)|overloaded|\b529\b/.test(m))
    return { summary: 'The model is out of usage or too busy right now.', code: 'usage_limit' };
  if (/not signed in|sign in|log ?in|unauthori[sz]ed|\b401\b|\b403\b|api key|credential|expired token/.test(m))
    return { summary: "The model isn't signed in, or its key was refused.", code: 'not_signed_in' };
  if (/enotfound|econnrefused|econnreset|etimedout|network|fetch failed|socket|offline|dns/.test(m))
    return { summary: "Couldn't reach the model. Check the connection.", code: 'network' };
  if (/timed? ?out|deadline/.test(m)) return { summary: 'The model took too long and was cut off.', code: 'timeout' };
  if (/enoent|not found on path|isn't installed|is not installed|not installed/.test(m))
    return { summary: "The model's program isn't installed, or couldn't be started.", code: 'not_installed' };
  return { summary: 'The model stopped with an error before it finished.', code: 'provider_error' };
}

const outcome = (
  f: TurnFacts,
  now: number,
  status: AssistantOutcomeStatus,
  rest: Pick<AssistantOutcome, 'summary'> & Partial<Pick<AssistantOutcome, 'detail' | 'code' | 'next'>>,
): AssistantOutcome => ({
  id: `${f.run}:${f.turn}:${f.attempt}`,
  turn: f.turn,
  attempt: f.attempt,
  status,
  question: oneLine(f.question, 500),
  hasReply: f.reply.trim().length > 0,
  at: now,
  ...rest,
  ...(rest.detail ? { detail: rest.detail.slice(0, DETAIL_MAX) } : {}),
});

/**
 * The outcome of a turn that has gone idle, or null while a card of it still waits for an answer
 * (the card is what the person sees then). First match wins: an error, a stop, a waiting card, an
 * answer, a step that failed, something done, a no, and last of all nothing, which is a failure
 * too and says so.
 */
export function outcomeOf(f: TurnFacts, now: number): AssistantOutcome | null {
  const rows = shown(f.did);
  const done = doneWords(rows);
  if (f.errors.length && !f.stopped) {
    const plain = plainError(f.errors.join('\n'));
    return outcome(f, now, 'failed', {
      summary: `${plain.summary}${done ? ` Before that: ${done}.` : ' Nothing was changed.'}`,
      detail: f.errors.join('\n\n'),
      code: plain.code,
      next: { kind: 'retry' },
    });
  }
  if (f.stopped)
    return outcome(f, now, 'cancelled', {
      summary: `Stopped.${done ? ` Before that: ${done}.` : ' Nothing was changed.'}`,
      code: 'stopped',
      next: { kind: 'retry' },
    });
  if (f.waitingCards > 0) return null;
  const lastOpen = [...rows].reverse().find((d) => d.open)?.open;
  if (f.reply.trim())
    return outcome(f, now, 'succeeded', {
      summary: oneLine(f.reply),
      ...(lastOpen ? { next: lastOpen } : {}),
    });
  const failedRow = [...rows].reverse().find((d) => d.tone === 'no');
  if (failedRow)
    return outcome(f, now, 'failed', {
      summary: `${failedRow.text.trim()}.${done ? ` Before that: ${done}.` : ''}`,
      ...(failedRow.detail ? { detail: failedRow.detail } : {}),
      code: 'step_failed',
      next: failedRow.open ?? { kind: 'retry' },
    });
  if (done)
    return outcome(f, now, 'succeeded', {
      summary: `${done}.`,
      ...(lastOpen ? { next: lastOpen } : {}),
    });
  if (f.declined)
    return outcome(f, now, 'denied', { summary: 'You said no, so nothing was changed.', code: 'declined' });
  return outcome(f, now, 'failed', {
    summary: 'It finished without an answer. Nothing was changed.',
    code: 'no_answer',
    next: { kind: 'retry' },
  });
}

/**
 * Where a turn starts in a thread: the `ord` of its last item so far. Never an id: messages and tool
 * steps are counted apart, so an id of one says nothing about the other, and a reply could look
 * older than the question it answers.
 */
export const threadEnd = (items: readonly HistoryItem[]): number => items.reduce((max, i) => Math.max(max, i.ord), 0);

/** What a turn wrote back, and the errors put in the thread during it: messages after `afterOrd`. */
export function turnTexts(items: readonly HistoryItem[], afterOrd: number): { reply: string[]; errors: string[] } {
  const reply: string[] = [];
  const errors: string[] = [];
  for (const i of items) {
    if (i.type !== 'message' || i.ord <= afterOrd) continue;
    if (i.author === 'app' && i.kind === 'error') errors.push(i.text);
    else if (i.author !== 'app' && i.author !== 'affluent' && i.kind === 'text') reply.push(i.text);
  }
  return { reply, errors };
}

/** A question the app closed on: found at the next start, shown once, never run again by itself. */
export function interruptedOutcome(
  pending: { run: string; turn: number; attempt: number; question: string },
  now: number,
): AssistantOutcome {
  return {
    id: `${pending.run}:${pending.turn}:${pending.attempt}`,
    // Turn 0: before anything asked in this run.
    turn: 0,
    attempt: pending.attempt,
    status: 'interrupted',
    summary: 'Nightport closed before this finished. Anything it had already done stays done; nothing else ran.',
    code: 'app_closed',
    next: { kind: 'retry' },
    question: oneLine(pending.question, 500),
    hasReply: false,
    at: now,
  };
}

/** The list with this outcome in: it replaces an earlier one of the same turn, and the oldest go. */
export function withOutcome(list: readonly AssistantOutcome[], o: AssistantOutcome): AssistantOutcome[] {
  return [...list.filter((x) => x.turn !== o.turn), o].sort((a, b) => a.turn - b.turn).slice(-OUTCOMES_KEPT);
}

/**
 * What a retry asks: the same question, with what the earlier attempt already did, so the model
 * checks before doing any of it again. Every change still goes through its own card.
 */
export function retryText(question: string, did: readonly AssistantDid[]): string {
  const done = shown(did)
    .filter((d) => d.tone !== 'no')
    .map((d) => `- ${d.text.trim()}${d.detail ? ` (${oneLine(d.detail, 200)})` : ''}`);
  if (!done.length) return question;
  return (
    `${question}\n\n` +
    '(This is a second try at the same request. The first try already did the following; ' +
    `check what is there before doing any of it again:\n${done.join('\n')})`
  );
}
