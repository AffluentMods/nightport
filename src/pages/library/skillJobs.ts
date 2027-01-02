// Which job a skill is for, for the chips on the Skills page. Pure, so it is unit-tested.
import type { SkillCardUse } from '../../../electron/shared/types';

export type JobId = 'plan' | 'build' | 'test' | 'design' | 'write' | 'ship' | 'research' | 'games' | 'mine' | 'claude';

export const JOBS: readonly { id: JobId; title: string; note: string }[] = [
  { id: 'plan', title: 'Plan', note: 'Before the work starts.' },
  { id: 'build', title: 'Build', note: 'Writing and fixing.' },
  { id: 'test', title: 'Test', note: 'Finding what is wrong.' },
  { id: 'design', title: 'Design', note: 'How it looks and works.' },
  { id: 'write', title: 'Write', note: 'The words people read.' },
  { id: 'ship', title: 'Ship', note: 'Getting it out.' },
  { id: 'research', title: 'Research', note: 'Finding out, and teaching your AIs.' },
  { id: 'games', title: 'Games', note: 'Suggested only in a game project.' },
  { id: 'mine', title: 'Mine', note: 'Made by you, in your skills folder.' },
  { id: 'claude', title: 'From Claude Code', note: "Claude Code's own on this computer, for every AI here." },
];

const BY_GROUP: Record<SkillCardUse['group'], JobId> = {
  Yours: 'mine',
  Plan: 'plan',
  Build: 'build',
  Check: 'test',
  Design: 'design',
  Ship: 'ship',
  Research: 'research',
  Games: 'games',
  'Claude Code': 'claude',
};
/** The ones about words, whatever else they belong to. */
const WRITING = new Set(['clear-wording', 'release-notes', 'docs-in-sync', 'handoff']);

export const jobOf = (s: Pick<SkillCardUse, 'name' | 'group' | 'source'>): JobId =>
  s.source !== 'nightport'
    ? BY_GROUP[s.group]
    : WRITING.has(s.name)
      ? 'write'
      : s.name === 'write-tests'
        ? 'test'
        : BY_GROUP[s.group];

/** The jobs that have a skill, in their order, each with how many. */
export function jobsOf(cards: readonly SkillCardUse[]): { id: JobId; title: string; note: string; count: number }[] {
  const n = new Map<JobId, number>();
  for (const c of cards) n.set(jobOf(c), (n.get(jobOf(c)) ?? 0) + 1);
  return JOBS.flatMap((j) => (n.has(j.id) ? [{ ...j, count: n.get(j.id)! }] : []));
}
