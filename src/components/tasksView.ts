// What the Tasks page says and in which order, apart from how it is drawn (tests/unit/tasks-view.test.ts).
import type { FinishedTask, QueuedMessage, RunningTask, RunningTurn, TasksSnapshot } from '../../electron/shared/types';
import { activityWords, formatDuration } from '../words';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "18 tool uses"; nothing before the first. */
export const toolCount = (n: number | null | undefined) => (n ? count(n, 'tool use') : '');

/** Chats with a turn or a task running: those that need me first (a question, or silent), then the longest at it. */
export function workingChats(s: TasksSnapshot): number[] {
  const waits = new Set(
    s.turns.filter((t) => t.activity.kind === 'waiting' || t.activity.kind === 'quiet').map((t) => t.chatId),
  );
  const since = new Map<number, number>();
  for (const x of [...s.turns, ...s.tasks]) since.set(x.chatId, Math.min(since.get(x.chatId) ?? Infinity, x.startedAt));
  return [...since]
    .sort(([a, at], [b, bt]) => Number(waits.has(b)) - Number(waits.has(a)) || at - bt)
    .map(([id]) => id);
}

/** Chats whose last turn today ended with an error, and that have not worked since. */
export function troubled(s: TasksSnapshot): FinishedTask[] {
  const seen = new Set(s.turns.map((t) => t.chatId));
  return s.finished.filter((f) => {
    if (f.kind !== 'turn' || seen.has(f.chatId)) return false;
    seen.add(f.chatId);
    return f.outcome === 'error';
  });
}

/** The page's first sentence. */
export function tasksLede(s: TasksSnapshot): string {
  const waiting = s.turns.filter((t) => t.activity.kind === 'waiting').length;
  const quiet = s.turns.filter((t) => t.activity.kind === 'quiet').length;
  const working = s.turns.length - waiting - quiet;
  const parts: string[] = [];
  if (waiting) parts.push(waiting === 1 ? '1 chat needs your OK' : `${waiting} chats need your OK`);
  if (quiet) parts.push(quiet === 1 ? '1 chat gives no sign any more' : `${quiet} chats give no sign any more`);
  if (working) parts.push(working === 1 ? '1 chat is working' : `${working} chats are working`);
  if (s.tasks.length) parts.push(s.tasks.length === 1 ? '1 task is running' : `${s.tasks.length} tasks are running`);
  if (!parts.length) return 'Nothing is running right now.';
  const last = parts.pop()!;
  return `${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}

/** What Stop everything ends: each chat's turn, and the background tasks of chats without one. */
export function stopsOf(s: TasksSnapshot): { chatId: number; taskId?: string }[] {
  const turns = new Set(s.turns.map((t) => t.chatId));
  const own = (t: RunningTask) => t.background || !turns.has(t.chatId);
  return [
    ...s.turns.map((t) => ({ chatId: t.chatId })),
    ...s.tasks.filter(own).map((t) => ({ chatId: t.chatId, taskId: t.taskId })),
  ];
}

/** Why a waiting message hasn't gone yet. */
export function waitWords(q: QueuedMessage, busy: boolean, model: string): string {
  if (q.held) return 'Open for editing. It goes when you are done with it.';
  if (busy) return `Goes when ${model} has finished what it is on.`;
  return 'Waits for you: the last answer was stopped or ended with an error.';
}

/** What it is on and for how long: "Step 3 of 4: checking that it works, 40 seconds". */
export function nowWords(t: RunningTurn, now: number, show: (text: string) => string = (x) => x): string {
  const time = formatDuration(now - t.startedAt);
  if (t.activity.kind === 'waiting') return `Waits for your answer, ${formatDuration(now - t.activitySince)}`;
  if (t.activity.kind === 'quiet') return activityWords(t.activity, now);
  if (!t.step) return `${activityWords(t.activity)}, ${time}`;
  const text = show(t.step.text).trim();
  // Its own words go on in the sentence; a name or an abbreviation keeps its capitals.
  const on = /^[A-Z][a-z]/.test(text) && !/^I\b/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
  return `Step ${t.step.at} of ${t.step.of}: ${on}, ${time}`;
}

/** What Stop everything stops, in a sentence. */
export function stopAllWords(s: TasksSnapshot): string {
  const chats = workingChats(s).length;
  const alone = s.tasks.filter((t) => t.background).length;
  const first = chats === 1 ? '1 chat is at work. It stops now' : `${chats} chats are at work. They stop now`;
  const tasks = alone ? `, with ${count(alone, 'command or helper', 'commands and helpers')} in the background` : '';
  const done = chats === 1 ? 'what it has done so far stays' : 'what they have done so far stays';
  return `${first}${tasks}, and ${done}. Messages that wait stay waiting.`;
}

/** The plan of an AI ran out: waiting or another AI helps, trying again at once does not. */
export const isUsedUp = (reason: string | undefined): boolean =>
  /usage limit|plan is used up|out of (?:credits|usage)|quota/i.test(reason ?? '');

const spent = (f: FinishedTask) =>
  f.endedAt - f.startedAt < 1000 ? 'less than a second' : formatDuration(f.endedAt - f.startedAt);

/** How it ended: "Gemini, answered in 20 seconds", "Claude stopped: the Android tools are missing". */
export function endWords(f: FinishedTask, who: string, reason?: string): string {
  if (f.outcome === 'error') return `${who || 'It'} stopped: ${reason || `an error after ${spent(f)}`}`;
  if (f.outcome === 'stopped') return `${who ? `${who}, stopped` : 'Stopped'} after ${spent(f)}`;
  return who ? `${who}, answered in ${spent(f)}` : `Done in ${spent(f)}`;
}
