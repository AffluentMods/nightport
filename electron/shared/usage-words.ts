// A chat's usage in words: the desktop's ring and the phone's say the same. No Node imports: the page
// reads it too.
import { PROVIDER_NAMES, type ChatUsage, type PlanWindow, type ProviderId } from './types';

/** "Max", "Team", "Plus": the plan's name as its maker writes it. */
export const planWord = (p: string) => p[0]!.toUpperCase() + p.slice(1);

/** As Claude's panel names them: "Session · 5 hours", "Weekly · all models", "Weekly · Fable". */
export function windowTitle(w: PlanWindow, provider: ProviderId): string {
  if (w.id === 'five_hour') return 'Session · 5 hours';
  if (w.id === 'seven_day') return provider === 'claude' ? 'Weekly · all models' : 'Weekly';
  return w.label.replace(/,\s*/, ' · ');
}

/** Where room is short: "Session", "Weekly", or the window's own label. */
export const windowShort = (w: PlanWindow) =>
  w.id === 'five_hour' ? 'Session' : w.id === 'seven_day' ? 'Weekly' : w.label;

/**
 * The two that count for every chat: the session's and the week's. Per-model ones stay in the details.
 * A plan with neither (Codex's and Gemini's can be of another length) has what it has instead.
 */
export function mainWindows(windows: readonly PlanWindow[]): PlanWindow[] {
  const two = windows.filter((w) => w.id === 'five_hour' || w.id === 'seven_day');
  return (two.length ? two : windows.filter((w) => w.id.startsWith('window_'))).slice(0, 2);
}

/** What a chat's spend means, by who answers and how they're paid. `pc`: this PC, as its reader calls it. */
export function costWords(
  provider: ProviderId,
  usage: Pick<ChatUsage, 'costUsd'>,
  credential: string | null,
  pc = 'this computer',
): string {
  const dollars = `$${usage.costUsd.toFixed(usage.costUsd < 1 ? 3 : 2)}`;
  switch (provider) {
    case 'claude':
      return credential === 'none' || credential === 'oauth'
        ? `About ${dollars} at API prices. Your Claude plan covers it.`
        : `About ${dollars}, as Claude Code estimates it.`;
    case 'claude-api':
      return `${dollars}, as the Anthropic API reported it.`;
    case 'ollama':
      return `Free: it runs on ${pc}.`;
    case 'api':
      return "Its connection doesn't report what this cost.";
    default:
      return `Covered by your ${PROVIDER_NAMES[provider]} plan.`;
  }
}
