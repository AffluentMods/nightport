// What a chat is told about another chat's state and the models' usage: in message_chat's answer
// when the other chat is busy or out of usage, in list_chats, and in the usage tool. Numbers and
// titles only, never message text beyond the one line saying what a busy chat is working on.
// No Electron imports.
import type { Chat, ChatUsage, HistoryItem, PlanUsage, PlanWindow, UsagePeriod } from '../shared/types';
import { PROVIDER_NAMES } from '../shared/types';
import { isUsageLimit } from '../shared/trouble';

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

/** The model family a window is limited to ("fable", "opus"), or null for a window on all models. */
function windowFamily(w: PlanWindow): string | null {
  const m = /^(?:seven_day_|model_)(.+)$/.exec(w.id);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * The plan as it bears on a chat with this model: a window limited to one model (Weekly, Fable)
 * counts only for a chat on that model. A chat on the account's default model (null) is judged by
 * the windows on all models, as which model the default is isn't known here.
 */
/** Whose plan a chat runs on: its AI's, and which of my accounts for Claude and Codex. */
export const planKey = (c: Pick<Chat, 'provider' | 'claudeAccount' | 'codexAccount'>): string =>
  `${c.provider}:${(c.provider === 'codex' ? c.codexAccount : c.provider === 'claude' ? c.claudeAccount : null) ?? ''}`;

export function planForModel(plan: PlanUsage | null, model: string | null): PlanUsage | null {
  if (!plan) return plan;
  const mine = model?.toLowerCase() ?? '';
  const windows = plan.windows.filter((w) => {
    const family = windowFamily(w);
    return family === null || (mine !== '' && mine.includes(family));
  });
  return windows.length === plan.windows.length ? plan : { ...plan, windows };
}

/** "5 minutes ago", "2 hours ago". */
export const agoWords = (ms: number) => inWords(ms).replace(/^in (.*)$/, '$1 ago');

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

/** My go-ahead at the head of a relayed message (go-ahead.ts): the task comes after it. */
const GO_AHEAD_BLOCK =
  /^\[[^\]\n]* go-ahead, checked by Nightport: [^\]\n]*\]\n[\s\S]*?\n\[end of [^\]\n]* go-ahead\]\s*/;

/** Which chats a turn's text came from, when it's several messages read together. */
export function batchSenders(text: string): number[] | null {
  const m = /^\d+ messages from other chats waited here [^\n]*? marked \[([0-9a-f]{6})\]/.exec(text);
  if (!m) return null;
  const heads = text.matchAll(
    new RegExp(`^\\[${m[1]}\\] Message \\d+ of \\d+\\. From the .*?\\(chat (\\d+)\\), sent `, 'gm'),
  );
  return [...new Set([...heads].map((h) => Number(h[1])))];
}

/** The chats the answer to a turn's text goes back to by itself: those that asked, not those that only told it something. */
export function answerReaches(text: string): number[] {
  const tag = /^\d+ messages from other chats waited here [^\n]*? marked \[([0-9a-f]{6})\]/.exec(text)?.[1];
  const lines = text.split('\n');
  const heads = tag
    ? lines.filter((l) => l.startsWith(`[${tag}] Message `)).map((l) => l.replace(/^.*? of \d+\. /, ''))
    : lines.slice(0, 1);
  const ids = heads.flatMap((l) => {
    const m = /^From the .*?" \(chat (\d+)\), sent (.*)$/.exec(l);
    return m && !/, marked read later|, its answer to you/.test(m[2]!) ? [Number(m[1])] : [];
  });
  return [...new Set(ids)];
}

/** One line on what a busy chat is working on: the start of the last message it was given. */
export function workingOn(items: HistoryItem[]): string | null {
  const last = items.filter((i) => i.type === 'message' && i.author === 'affluent' && !i.held).at(-1);
  if (!last || last.type !== 'message') return null;
  const several = batchSenders(last.text);
  if (several?.length)
    return several.length === 1 ? `messages from chat ${several[0]}` : `messages from chats ${several.join(', ')}`;
  const relay = RELAY_HEAD.exec(last.text);
  if (relay && /^[^\n]*, its answer to you/.test(last.text)) return `an answer from chat ${relay[1]}`;
  const body = (relay ? last.text.slice(relay[0].length).replace(GO_AHEAD_BLOCK, '') : last.text)
    .replace(/\s+/g, ' ')
    .trim();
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

/**
 * message_chat's answer when the message went but the other chat's turn failed. A usage reading is
 * never a reason not to send: plans have several limits (per model, weekly, 5-hour) and a reading
 * can be about another one, so the message is always tried and only a real failure is reported.
 */
export function failedText(target: Chat, model: string, error: string): string {
  const why = error.replace(/\s+/g, ' ').trim().slice(0, 200);
  return (
    `Sent to chat ${target.id} ("${target.title}"), but ${model} couldn't answer: ${why}` +
    (isUsageLimit(error)
      ? ' Its plan limit is reached for now: ask another model, or try this one again after it resets.'
      : '')
  );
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
