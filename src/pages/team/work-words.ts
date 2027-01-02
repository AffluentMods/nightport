// The words of a team at work: how far it is, and where each part stands. Counts, never percentages.
import type { TeamTask } from '../../../electron/shared/types';
import { clip, plainLine } from './talk-words';

/** How many parts there are, and how many the lead took as done. */
export function partsOf(tasks: readonly TeamTask[]): { done: number; all: number } {
  const all = tasks.filter((t) => t.state !== 'dropped');
  return { done: all.filter((t) => t.state === 'done').length, all: all.length };
}

/** "Skylark. 2 of 5 parts done, 1 needs you, 1 is stuck." */
export function workSub(project: string, tasks: readonly TeamTask[], needs: number): string {
  const { done, all } = partsOf(tasks);
  const stuck = tasks.filter((t) => t.state === 'stuck').length;
  const words = [
    all ? `${done} of ${all} ${all === 1 ? 'part' : 'parts'} done` : 'No parts yet',
    needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you` : null,
    stuck ? `${stuck} ${stuck === 1 ? 'is' : 'are'} stuck` : null,
  ].filter(Boolean);
  return `${project}. ${words.join(', ')}.`;
}

/** Under a part's name: who has it and where it stands. `who` and `lead` are null for nobody. */
export function partWords(t: TeamTask, who: string | null, lead: string | null): string {
  // A builder starts such a report with STUCK, which the words here say already.
  const report = t.report
    ? plainLine(t.report.split(/\r?\n/).find((l) => l.trim()) ?? '').replace(/^STUCK\b[\s:.,]*/, '')
    : '';
  switch (t.state) {
    case 'doing':
      return who ? `${who} works on it` : 'Being built';
    case 'check':
      return `${who ?? 'Its builder'} is done. ${lead ?? 'The lead'} checks it next`;
    case 'stuck':
      return `${who ?? 'Its builder'} got stuck${report ? `: ${clip(report, 140)}` : ''}`;
    case 'done':
      return [who, lead ? `Checked by ${lead}` : 'Done'].filter(Boolean).join('. ');
    case 'dropped':
      return 'Left out';
    case 'waiting':
      return t.holds ? `Waits: ${t.holds}` : who ? `Next for ${who}` : 'Next, for whoever is free';
  }
}
