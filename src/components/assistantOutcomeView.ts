// Pure view helpers for AssistantBar outcomes and contextual guardrails.
// No React or Electron imports so other products built on the same core can reuse it directly.
import type { AssistantDid, AssistantOutcome, AssistantOutcomeStatus } from '../../electron/shared/types';

export type OutcomeTone = 'ok' | 'warn' | 'err' | 'muted';

export function outcomeTone(status: AssistantOutcomeStatus): OutcomeTone {
  switch (status) {
    case 'succeeded':
      return 'ok';
    case 'interrupted':
      return 'warn';
    case 'failed':
      return 'err';
    case 'denied':
    case 'cancelled':
      return 'muted';
  }
}

export function outcomeHeading(outcome: AssistantOutcome): string {
  switch (outcome.status) {
    case 'succeeded':
      return 'Done';
    case 'denied':
      return 'Not changed';
    case 'cancelled':
      return 'Stopped';
    case 'interrupted':
      return 'Interrupted';
    case 'failed':
      return 'Could not finish';
  }
}

/**
 * Whether to render a dedicated outcome bubble for a turn.
 * Failures, cancellations, denials, and interrupted turns always render so a turn never stalls silently.
 * Succeeded turns render when the model wrote no prose reply or when there is a next-action chip not
 * already shown on a DidRow for the same turn.
 */
export function shouldShowOutcomeCard(outcome: AssistantOutcome, didForTurn: readonly AssistantDid[]): boolean {
  if (outcome.status !== 'succeeded') return true;
  if (!outcome.hasReply) return true;
  if (!outcome.next) return false;
  if (outcome.next.kind === 'retry' || outcome.next.kind === 'answer-card') return true;
  const openKind = outcome.next.kind;
  return !didForTurn.some((row) => !row.quiet && row.open?.kind === openKind);
}

/**
 * Contextual 1-line guardrail notice shown ONLY when a safety boundary was actually triggered in this turn.
 * Replaces the permanent "Can't do" wall with just-in-time feedback.
 */
export function detectGuardrailNotice(
  outcome: AssistantOutcome | undefined,
  didForTurn: readonly AssistantDid[],
  replyText: string,
): string | null {
  if (outcome?.status === 'denied' || outcome?.code === 'declined') {
    return 'Nothing changed. Settings and setup commands only run after you accept them.';
  }
  const combined = [replyText, ...didForTurn.map((d) => `${d.text} ${d.detail ?? ''}`)].join('\n').toLowerCase();
  if (/\b(can't|cannot)\s+(delete|archive)\b/.test(combined)) {
    return 'The assistant cannot delete or archive items. Use the sidebar menu directly.';
  }
  if (/\b(see or type your keys|isn't a setting you can change|safety rule)\b/.test(combined)) {
    return 'Keys and safety rules stay under your direct control in Settings.';
  }
  return null;
}

/** Clean, secret-free diagnostic text placed on the clipboard when the user clicks Copy error. */
export function formatOutcomeErrorCopy(outcome: AssistantOutcome): string {
  const lines = [`Status: ${outcome.status}`];
  if (outcome.code) lines.push(`Code: ${outcome.code}`);
  if (outcome.attempt > 1) lines.push(`Attempt: ${outcome.attempt}`);
  lines.push(`Summary: ${outcome.summary}`);
  if (outcome.detail) {
    lines.push('', 'Detail:', outcome.detail);
  }
  return lines.join('\n');
}

/** Whether Retry should be offered for an outcome, even when it also carries a navigation next action. */
export function canRetryOutcome(outcome: AssistantOutcome): boolean {
  if (outcome.status === 'succeeded') return false;
  return (
    outcome.next?.kind === 'retry' ||
    outcome.status === 'failed' ||
    outcome.status === 'cancelled' ||
    outcome.status === 'interrupted'
  );
}

/** Outcomes that were not matched to a turn slot (e.g. failed before a user message was stored). */
export function collectUnmatchedOutcomes(
  outcomes: readonly AssistantOutcome[],
  renderedIds: ReadonlySet<string>,
): AssistantOutcome[] {
  return outcomes.filter((o) => !renderedIds.has(o.id));
}

/** Whether the top-bar button should call out an unresolved failed or interrupted outcome. */
export function unresolvedOutcomeAttention(outcomes: readonly AssistantOutcome[]): 'interrupted' | 'failed' | null {
  if (outcomes.length === 0) return null;
  const latest = outcomes[outcomes.length - 1]!;
  if (latest.status === 'interrupted') return 'interrupted';
  if (latest.status === 'failed') return 'failed';
  return null;
}
