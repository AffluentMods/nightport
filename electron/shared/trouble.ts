// When a chat's last turn ended badly: a plan that is used up, with when it is back, or anything else.
import type { PlanUsage, ProviderId } from './types';

/**
 * A turn's error that means the plan's limit is reached: Claude Code's usage limit, Codex's, Gemini's
 * plan limit, or an API's rate limit or empty balance. Waiting a minute won't fix these.
 */
export function isUsageLimit(error: string): boolean {
  return /usage limit|limit (is )?reached|hit your (usage )?limit|out of (usage|credits?)|quota|rate.?limit|too many requests|\b429\b|credit balance|insufficient.?(credit|funds|quota)/i.test(
    error,
  );
}

/** The AIs that run on a plan of mine: only their limit is a plan that is used up. */
const PLANS: readonly ProviderId[] = ['claude', 'codex', 'gemini'];

/** Whether this error of this AI says that my plan is used up. */
export const isPlanUsedUp = (provider: ProviderId, error: string): boolean =>
  PLANS.includes(provider) && isUsageLimit(error);

/** When every window that is used up now has reset; null when none is, or when it isn't known. */
export function planBackAt(plan: PlanUsage | null, now = Date.now()): number | null {
  if (!plan?.available) return null;
  let back: number | null = null;
  for (const w of plan.windows) {
    if (w.usedPercent < 99) continue;
    const at = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
    // Used up with no time given: any time named from the others would be a guess.
    if (!Number.isFinite(at)) return null;
    if (at > now) back = Math.max(back ?? 0, at);
  }
  return back;
}

/** How the message that carries a chat on begins; what it is known by among the chat's reminders. */
const GO_ON = 'Your plan is back. Carry on with what you were doing when it ran out.';
export const isGoOn = (text: string): boolean => text.startsWith(GO_ON);

/** What the chat gets once its plan is back, with my last message in case it never arrived. */
export function goOnText(lastWords: string | null): string {
  const said = lastWords?.trim().slice(0, 1200);
  return `${GO_ON}${said ? ` My last message, in case it didn't reach you:\n\n${said}` : ''}`;
}
