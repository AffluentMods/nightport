// What the Tasks page says and in which order, apart from how it is drawn (tests/unit/tasks-view.test.ts).
import type { FinishedTask, QueuedMessage, RunningTask, TasksSnapshot } from '../../electron/shared/types';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "18 tool uses"; nothing before the first. */
export const toolCount = (n: number | null | undefined) => (n ? count(n, 'tool use') : '');

/** Chats with a turn or a task running: those that wait for me first, then the longest at it. */
export function workingChats(s: TasksSnapshot): number[] {
  const waits = new Set(s.turns.filter((t) => t.activity.kind === 'waiting').map((t) => t.chatId));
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
  const working = s.turns.length - waiting;
  const parts: string[] = [];
  if (waiting) parts.push(waiting === 1 ? '1 chat needs your OK' : `${waiting} chats need your OK`);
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
