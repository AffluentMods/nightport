// What a new schedule's form holds, worked out from one sentence. Pure, so it is unit-tested.
import { dayAndTime } from '../../../electron/shared/schedule-words';
import type { ScheduleCadence } from '../../../electron/shared/types';

/** Sent on the window when a reminder was set: the Schedules page reads its list again. */
export const REMINDERS_CHANGED = 'nightport:reminders-changed';

/** One click puts it in the box, to change or add. */
export const EXAMPLES: { label: string; line: string }[] = [
  {
    label: 'Morning summary',
    line: 'Every weekday at 9:00 AM, tell me in a few lines what changed since yesterday, what is unfinished and what looks broken',
  },
  {
    label: 'Nightly tests',
    line: 'Every night at 11:00 PM, run the tests and the linter, and tell me only what fails, with the file and line',
  },
  { label: 'Check a build in 20 minutes', line: 'In 20 minutes, check whether the build passed' },
];

export const FIRST_CADENCE: ScheduleCadence = { every: 'week', hour: 9, minute: 0, day: 1, weekday: 1 };

const plain = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/** The project a sentence names. The longest name first, so "Harbor Game" beats "Harbor". */
export function projectNamed<P extends { name: string }>(text: string, projects: readonly P[]): P | undefined {
  const said = plain(text);
  return [...projects]
    .sort((a, b) => b.name.length - a.name.length)
    .find((p) => plain(p.name).trim() && said.includes(plain(p.name)));
}

export type ScheduleProvider = 'claude' | 'codex' | 'gemini';
export type ScheduleMode = 'default' | 'auto' | 'plan';

/**
 * What its chat may do. Only Claude can be held to reading; for the others the switch isn't there, so what I chose for
 * Claude doesn't follow along.
 */
export const modeFor = (provider: ScheduleProvider, changes: boolean, whenOn: 'default' | 'auto'): ScheduleMode =>
  provider === 'claude' && !changes ? 'plan' : whenOn;

/** What a date and time box holds: local, to the minute. */
export const localValue = (t: number): string => {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** "in 12 minutes", "in 3 hours", "due now". */
export function inWords(at: number, now: number): string {
  const min = Math.round((at - now) / 60_000);
  if (min <= 0) return 'due now';
  if (min < 60) return `in ${min} ${min === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(min / 60);
  return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

/** "Tomorrow", "Mon, Jan 4": the schedule's own line says at what time. Said here too on the day it is another one. */
export function nextWords(at: number, c: Pick<ScheduleCadence, 'hour' | 'minute'>, now: number): string {
  const d = new Date(at);
  const words = dayAndTime(at, now);
  return d.getHours() === c.hour && d.getMinutes() === c.minute ? words.replace(/ at [^ ]+ [AP]M$/, '') : words;
}
