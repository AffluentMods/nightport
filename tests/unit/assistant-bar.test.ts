import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AssistantDid, AssistantOutcome } from '../../electron/shared/types';
import {
  canRetryOutcome,
  collectUnmatchedOutcomes,
  detectGuardrailNotice,
  formatOutcomeErrorCopy,
  outcomeHeading,
  outcomeTone,
  shouldShowOutcomeCard,
  unresolvedOutcomeAttention,
} from '../../src/components/assistantOutcomeView';

const makeOutcome = (overrides: Partial<AssistantOutcome> = {}): AssistantOutcome => ({
  id: 'run1:1:1',
  turn: 1,
  attempt: 1,
  status: 'succeeded',
  summary: 'Done.',
  question: 'Set up a folder',
  hasReply: true,
  at: 1_700_000_000_000,
  ...overrides,
});

describe('AssistantBar outcome view helpers', () => {
  it('maps statuses to restrained tones and plain headings', () => {
    expect(outcomeTone('succeeded')).toBe('ok');
    expect(outcomeTone('failed')).toBe('err');
    expect(outcomeTone('interrupted')).toBe('warn');
    expect(outcomeTone('cancelled')).toBe('muted');
    expect(outcomeTone('denied')).toBe('muted');

    expect(outcomeHeading(makeOutcome({ status: 'succeeded' }))).toBe('Done');
    expect(outcomeHeading(makeOutcome({ status: 'failed' }))).toBe('Could not finish');
    expect(outcomeHeading(makeOutcome({ status: 'interrupted' }))).toBe('Interrupted');
    expect(outcomeHeading(makeOutcome({ status: 'cancelled' }))).toBe('Stopped');
    expect(outcomeHeading(makeOutcome({ status: 'denied' }))).toBe('Not changed');
  });

  it('always renders non-succeeded outcomes and tool-only or next-action succeeded outcomes', () => {
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'failed' }), [])).toBe(true);
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'cancelled' }), [])).toBe(true);
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'interrupted' }), [])).toBe(true);
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'denied' }), [])).toBe(true);

    // Succeeded without prose reply MUST render a confirmation card so it never looks silent.
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'succeeded', hasReply: false }), [])).toBe(true);
    // Succeeded with prose reply and no extra next action stays quiet (reply bubble confirms it).
    expect(shouldShowOutcomeCard(makeOutcome({ status: 'succeeded', hasReply: true }), [])).toBe(false);
    // Succeeded with next-action chip not already covered by a DidRow renders the card.
    expect(
      shouldShowOutcomeCard(
        makeOutcome({
          status: 'succeeded',
          hasReply: true,
          next: { kind: 'page', page: 'reminders', label: 'Open Reminders' },
        }),
        [],
      ),
    ).toBe(true);
    // When a DidRow already shows the same open kind, do not duplicate it.
    const did: AssistantDid[] = [
      { id: 1, at: 1, turn: 1, text: 'Opened chat', open: { kind: 'chat', chatId: 2, projectId: 1 } },
    ];
    expect(
      shouldShowOutcomeCard(
        makeOutcome({ status: 'succeeded', hasReply: true, next: { kind: 'chat', chatId: 2, projectId: 1 } }),
        did,
      ),
    ).toBe(false);
  });

  it('shows a 1-line contextual guardrail only when a boundary was actually triggered', () => {
    expect(detectGuardrailNotice(makeOutcome({ status: 'succeeded' }), [], 'Created the Harbor folder.')).toBeNull();
    expect(
      detectGuardrailNotice(makeOutcome({ status: 'succeeded' }), [], "I can't delete anything. Right-click it."),
    ).toContain('cannot delete or archive');
    expect(detectGuardrailNotice(makeOutcome({ status: 'succeeded' }), [], "I can't see or type your keys.")).toContain(
      'Keys and safety rules',
    );
    expect(detectGuardrailNotice(makeOutcome({ status: 'denied', code: 'declined' }), [], '')).toContain(
      'Nothing changed',
    );
  });

  it('formats a clean error copy payload and detects unresolved attention state', () => {
    const failed = makeOutcome({
      status: 'failed',
      code: 'usage_limit',
      attempt: 2,
      summary: 'The model is out of usage right now.',
      detail: 'HTTP 429 rate limit exceeded',
    });
    const text = formatOutcomeErrorCopy(failed);
    expect(text).toContain('Status: failed');
    expect(text).toContain('Code: usage_limit');
    expect(text).toContain('Attempt: 2');
    expect(text).toContain('Summary: The model is out of usage right now.');
    expect(text).toContain('HTTP 429 rate limit exceeded');

    expect(unresolvedOutcomeAttention([])).toBeNull();
    expect(unresolvedOutcomeAttention([makeOutcome({ status: 'succeeded' })])).toBeNull();
    expect(unresolvedOutcomeAttention([failed])).toBe('failed');
    expect(unresolvedOutcomeAttention([failed, makeOutcome({ status: 'succeeded' })])).toBeNull();
    expect(unresolvedOutcomeAttention([makeOutcome({ status: 'interrupted', turn: 0 })])).toBe('interrupted');
  });

  it('offers Retry on retryable failures even when a navigation next action is present', () => {
    const partialFail = makeOutcome({
      status: 'failed',
      code: 'step_failed',
      next: { kind: 'chat', chatId: 12, projectId: 1 },
    });
    expect(canRetryOutcome(partialFail)).toBe(true);
    expect(canRetryOutcome(makeOutcome({ status: 'cancelled' }))).toBe(true);
    expect(canRetryOutcome(makeOutcome({ status: 'interrupted', turn: 0 }))).toBe(true);
    expect(canRetryOutcome(makeOutcome({ status: 'succeeded' }))).toBe(false);
    expect(canRetryOutcome(makeOutcome({ status: 'denied' }))).toBe(false);
    expect(canRetryOutcome(makeOutcome({ status: 'denied', next: { kind: 'retry' } }))).toBe(true);
  });

  it('retains unmatched outcomes when a send fails before any user message is stored', () => {
    const failedEarly = makeOutcome({ id: 'run1:1:1', turn: 1, status: 'failed', code: 'provider_error' });
    const rendered = new Set<string>();
    // Existing scratch chat with 0 user messages in snap.items -> renderedIds is empty -> unmatched still renders.
    expect(collectUnmatchedOutcomes([failedEarly], rendered)).toEqual([failedEarly]);

    // Once matched to a turn slot, it is not duplicated.
    rendered.add(failedEarly.id);
    expect(collectUnmatchedOutcomes([failedEarly], rendered)).toEqual([]);
  });

  it('keeps AssistantBar free of the old permanent capability wall, awaits clipboard writes, and uses valid CSS tokens', () => {
    const tsx = readFileSync(path.join(process.cwd(), 'src/components/AssistantBar.tsx'), 'utf8');
    expect(tsx).not.toContain('assistant-limits');
    expect(tsx).not.toContain('asst-limits');
    expect(tsx).toContain('await navigator.clipboard.writeText(payload)');
    expect(tsx).toContain("setCopyState('failed')");

    const css = readFileSync(path.join(process.cwd(), 'src/components/assistant-bar.css'), 'utf8');
    const styles = readFileSync(path.join(process.cwd(), 'src/styles.css'), 'utf8');
    const defined = new Set([...styles.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    for (const token of used) {
      expect(defined.has(token), `Undefined CSS token ${token}`).toBe(true);
    }
    expect(css).not.toMatch(/transition:\s*all\b/i);
  });
});
