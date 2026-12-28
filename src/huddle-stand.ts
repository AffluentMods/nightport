// Where a huddle's members stand, read from their own last lines: no model is asked to sum it up.
import type { HuddleEntry, HuddleState } from '../electron/shared/types';

export interface Standing {
  /** Who agrees, of the ones still in it. */
  agree: number[];
  /** Who doesn't, with the one point each of them named. */
  open: { id: number; point: string }[];
  /** Still in it, and no vote of theirs yet. */
  quiet: number[];
  total: number;
}

/** What a reply's DISAGREE line names, or ''. */
export function pointOf(text: string): string {
  const last =
    text
      .trim()
      .split(/\r?\n/)
      .reverse()
      .find((l) => l.trim()) ?? '';
  const m = /^disagree\b\s*[:,.-]?\s*(.*)$/i.exec(last.replace(/[*_`>#]/g, '').trim());
  return m?.[1]?.trim() ?? '';
}

/** Null until somebody has voted (round 1 has no vote), and once it is written up. */
export function standingOf(
  state: Pick<HuddleState, 'members' | 'out' | 'verdicts' | 'entries' | 'concluding'>,
): Standing | null {
  if (state.concluding || state.entries.findLast((e) => e.kind === 'outcome' || e.from === 'affluent')?.kind)
    return null;
  const inIt = state.members.filter((id) => !state.out?.[id]);
  const agree = inIt.filter((id) => state.verdicts[id] === 'agree');
  const against = inIt.filter((id) => state.verdicts[id] === 'disagree');
  if (!agree.length && !against.length) return null;
  return {
    agree,
    open: against.map((id) => ({
      id,
      point: pointOf(state.entries.findLast((e) => e.from === id)?.text ?? ''),
    })),
    quiet: inIt.filter((id) => !state.verdicts[id]),
    total: inIt.length,
  };
}

/** Rounds up to this one fold into a line: the last two that were answered stay open. */
export function foldedUpTo(entries: readonly HuddleEntry[]): number {
  const answered = entries.reduce((n, e) => (typeof e.from === 'number' && e.round > n ? e.round : n), 0);
  return Math.max(0, answered - 2);
}
