// Which evidence belongs to which task, and the few words a row has room for.
import { type ProofPoint, type ProofView, proofWords } from '../../electron/shared/proof';
import type { Team } from '../../electron/shared/types';

/**
 * The evidence of a task on a team's list, or null. Only its own: the project, the team and the number all have to be
 * the same. An earlier team's list counted from 1 too, often with the same titles and builders, so nothing else counts.
 */
export function proofOfTask(
  proofs: readonly ProofView[],
  team: Pick<Team, 'id' | 'projectId'>,
  n: number,
): ProofView | null {
  const mine = proofs.filter((v) => v.projectId === team.projectId && v.teamId === team.id && v.task === n);
  return mine.sort((a, b) => b.startedAt - a.startedAt || b.id - a.id)[0] ?? null;
}

/** What a chat that is at work still has to show, newest first. */
export const proofsOfChat = (proofs: readonly ProofView[], chatId: number): ProofView[] =>
  proofs
    .filter((v) => v.chatId === chatId && v.endedAt === null)
    .sort((a, b) => b.startedAt - a.startedAt || b.id - a.id);

/** "Evidence: 2 of 4 shown". */
export function evidenceWords(v: Pick<ProofView, 'points' | 'verdict' | 'seen'>): string {
  const words = proofWords(v).split(/[.,]/)[0]!;
  return `Evidence: ${words.charAt(0).toLowerCase()}${words.slice(1)}`;
}

/** What else is known about a point: the file it came from, and what was asked of it. */
export function proofFacts(p: Pick<ProofPoint, 'file' | 'fps' | 'checks'>, path: (s: string) => string): string[] {
  return [
    p.file ? `From ${path(p.file)}` : '',
    p.fps ? `Has to hold ${p.fps} frames a second` : '',
    p.checks.length ? `Checks asked for: ${p.checks.join(', ')}` : '',
  ].filter(Boolean);
}
