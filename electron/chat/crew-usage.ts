// What a chat is told about another chat's state and the models' usage: in message_chat's answer
// when the other chat is busy or out of usage, in list_chats, and in the usage tool. Numbers and
// titles only, never message text beyond the one line saying what a busy chat is working on.
// No Electron imports.
import type { Chat, ChatUsage, HistoryItem, PlanUsage, PlanWindow, UsagePeriod } from '../shared/types';
import { PROVIDER_NAMES } from '../shared/types';

/** "in 2 hours 10 minutes", "in 4 days", "in 5 minutes". */
export function inWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `in ${min} minute${min === 1 ? '' : 's'}`;
  const h = Math.floor(min / 60);
  if (h < 24) {
    const m = min % 60;
    return `in ${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minute${m === 1 ? '' : 's'}` : ''}`;
  }
  const d = Math.round(h / 24);
  return `in ${d} day${d === 1 ? '' : 's'}`;
}

const resetTime = (w: PlanWindow) => (w.resetsAt ? Date.parse(w.resetsAt) : NaN);

const resets = (w: PlanWindow, now: number) => {
  const t = resetTime(w);
  return Number.isFinite(t) && t > now ? ` (resets ${inWords(t - now)})` : '';
};

/**
 * A window whose reset time has passed since the reading: what it said no longer holds. Nightport
 * keeps a reading for minutes, so without this a model that reset 7 minutes ago still read 100%.
 */
export const lapsed = (w: PlanWindow, now = Date.now()): boolean => {
  const t = resetTime(w);
  return Number.isFinite(t) && t <= now;
};

/** "5 minutes ago", "2 hours ago". */
const agoWords = (ms: number) => inWords(ms).replace(/^in (.*)$/, '$1 ago');

/** A plan's windows in one line: "5-hour window 42% (resets in 3 hours), Weekly, all models 12% (...)". */
export function planLine(plan: PlanUsage | null, now = Date.now()): string | null {
  if (!plan?.available || !plan.windows.length) return null;
  return plan.windows
    .map((w) =>
      lapsed(w, now)
        ? `${w.label} reset ${agoWords(now - resetTime(w))} (not read since)`
        : `${w.label} ${Math.round(w.usedPercent)}%${resets(w, now)}`,
    )
    .join(', ');
}

/** The window that is used up, if any; one whose reset time has passed isn't. */
export const fullWindow = (plan: PlanUsage | null, now = Date.now()): PlanWindow | null =>
  plan?.available ? (plan.windows.find((w) => w.usedPercent >= 100 && !lapsed(w, now)) ?? null) : null;

/** How old a reading that says "used up" may be before it's taken again. */
export const FULL_READING_MAX_AGE_MS = 30_000;

/**
 * The reading to judge a model by before a chat is told it's out of usage: the kept one, unless it
 * says a window is used up and it's more than 30 s old; then a fresh one. Limits can reset early
 * (a free reset, one for everyone) and a kept reading can't know. If no fresh reading comes, the
 * kept one stands.
 */
export async function usablePlan(
  read: (fresh: boolean) => Promise<PlanUsage | null>,
  now: () => number = Date.now,
): Promise<PlanUsage | null> {
  const plan = await read(false);
  if (!plan || !fullWindow(plan, now()) || now() - plan.checkedAt <= FULL_READING_MAX_AGE_MS) return plan;
  return (await read(true)) ?? plan;
}

/** The window closest to its limit, as "42% (5-hour window)"; windows that have reset since don't count. */
export function fullestText(plan: PlanUsage | null, now = Date.now()): string | null {
  if (!plan?.available) return null;
  const live = plan.windows.filter((w) => !lapsed(w, now));
  if (!live.length) return null;
  const w = live.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
  return `${Math.round(w.usedPercent)}% (${w.label})`;
}

/** The chat's model as the others see it: "Claude (Work)", "Codex". */
export const modelName = (c: Chat, accountName: (id: string | null) => string) =>
  c.provider === 'claude' ? `Claude (${accountName(c.claudeAccount)})` : (PROVIDER_NAMES[c.provider] ?? c.provider);

const RELAY_HEAD = /^From the .{1,80} chat ".*" \(chat (\d+)\), sent on its own[^\n]*\n+/;

/** One line on what a busy chat is working on: the start of the last message it was given. */
export function workingOn(items: HistoryItem[]): string | null {
  const last = items.filter((i) => i.type === 'message' && i.author === 'affluent' && !i.held).at(-1);
  if (!last || last.type !== 'message') return null;
  const relay = RELAY_HEAD.exec(last.text);
  const body = (relay ? last.text.slice(relay[0].length) : last.text).replace(/\s+/g, ' ').trim();
  if (!body) return null;
  const line = body.length > 140 ? `${body.slice(0, 137)}...` : body;
  return relay ? `a message from chat ${relay[1]}: "${line}"` : `"${line}"`;
}

/** message_chat's answer when the other chat is mid-turn: nothing was sent. */
export function busyText(target: Chat, model: string, doing: string | null, plan: PlanUsage | null): string {
  const usage = fullestText(plan);
  return (
    `Chat ${target.id} ("${target.title}", ${model}) is busy, working on ${doing ?? 'a turn'}. ` +
    `${usage ? `${model} usage: ${usage}. ` : ''}` +
    "Nothing was sent. Ask again when it's done (list_chats shows when it's idle), or ask another chat."
  );
}

/** message_chat's answer when the other chat's model is out of usage: nothing was sent. */
export function unavailableText(
  target: Chat,
  model: string,
  why: { window: PlanWindow } | { error: string },
  now = Date.now(),
): string {
  const reason =
    'window' in why
      ? `${model} usage is at 100% (${why.window.label}${resets(why.window, now).replace(' (', ', ').replace(/\)$/, '')})`
      : `${model} is out of usage (${why.error.slice(0, 160)})`;
  return `Chat ${target.id} ("${target.title}") is unavailable: ${reason}. Nothing was sent. Ask another model instead.`;
}

const n = (x: number) => Math.round(x).toLocaleString('en-US');

/** The usage tool's answer. */
export function usageText(o: {
  chat: Chat;
  model: string;
  own: ChatUsage;
  plans: { model: string; plan: PlanUsage | null }[];
  periods: UsagePeriod[];
  now?: number;
}): string {
  const now = o.now ?? Date.now();
  const ctx =
    o.own.contextUsed !== null && o.own.contextMax
      ? `; context ${n(o.own.contextUsed)} of ${n(o.own.contextMax)} tokens (${Math.round((o.own.contextUsed / o.own.contextMax) * 100)}% full)`
      : '';
  const lines = [
    `This chat (${o.chat.id}, ${o.model}): ${n(o.own.inputTokens)} tokens in, ${n(o.own.outputTokens)} out, ` +
      `about $${o.own.costUsd.toFixed(2)} at API prices${ctx}.`,
    '',
    'Plan limits:',
    ...o.plans.map((p) => `- ${p.model}: ${planLine(p.plan, now) ?? p.plan?.note ?? 'not reported'}`),
    '',
    'Every model in Nightport (tokens in + out, turns):',
  ];
  const label = { today: 'Today', week: 'Last 7 days', month: 'This month' } as const;
  for (const p of o.periods) {
    const rows = p.rows.map(
      (r) =>
        `${PROVIDER_NAMES[r.provider as Chat['provider']] ?? r.provider} ${n(r.inputTokens + r.outputTokens)} (${r.messages})`,
    );
    lines.push(`- ${label[p.key]}: ${rows.length ? rows.join(', ') : 'nothing yet'}`);
  }
  lines.push(
    '',
    'Percentages are how much of each plan window is used; 100% means that model is unavailable until it resets.',
  );
  return lines.join('\n');
}
