// How plans stand, in words: one sentence over them all, and one for each of a plan's limits.
import type { PlanUsage, PlanWindow } from '../../electron/shared/types';
import { resetWords } from '../words';

/** "34% used. Starts again Monday at 9:00 AM". */
export function windowWords(w: PlanWindow, now?: number): string {
  const back = resetWords(w.resetsAt, now).replace(/^resets/, 'Starts again');
  return `${Math.round(w.usedPercent)}% used${back ? `. ${back}` : ''}`;
}

/** "Claude has plenty left. ChatGPT is almost used up until 7:58 PM." By each plan's fullest limit. */
export function plansSentence(
  all: readonly { name: string; plan: PlanUsage | null | undefined }[],
  now?: number,
): string {
  const said = all.flatMap(({ name, plan }) => {
    const full = plan?.available ? [...plan.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0] : undefined;
    if (!full) return [];
    const back = resetWords(full.resetsAt, now).replace(/^resets (at )?/, '');
    const until = back ? ` until ${back}` : '';
    if (full.usedPercent >= 100) return [`${name} is used up${until}.`];
    if (full.usedPercent >= 90) return [`${name} is almost used up${until}.`];
    if (full.usedPercent >= 70) return [`${name} has some left.`];
    return [`${name} has plenty left.`];
  });
  if (said.length) return said.join(' ');
  return all.some((a) => a.plan === undefined)
    ? 'Asking your AIs how much is left.'
    : 'None of your AIs says how much of a plan is left.';
}
