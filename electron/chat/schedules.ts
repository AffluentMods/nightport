// Schedules: a chat Nightport sends my instructions into on a cadence. "Every month, look at the
// repos I've forked and tell me if anything new needs me." Each run is a message in the same chat, so
// the model sees what it found last time. Runs while Nightport is open; one missed while it was
// closed runs once when it opens (never a burst). I start each schedule, and can pause, run now,
// change or delete it. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { Schedule, ScheduleCadence } from '../shared/types';
import { fromSqlUtc } from '../vault/markdown';

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

/** The next time a cadence fires after `after`, in local time. */
export function nextRun(c: ScheduleCadence, after: Date): Date {
  const at = new Date(after);
  at.setSeconds(0, 0);
  const atTime = (d: Date) => {
    const x = new Date(d);
    x.setHours(c.hour, c.minute, 0, 0);
    return x;
  };
  if (c.every === 'day') {
    const today = atTime(at);
    return today > after ? today : atTime(new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1));
  }
  if (c.every === 'week') {
    const want = c.weekday ?? 1;
    for (let i = 0; i <= 7; i++) {
      const d = atTime(new Date(at.getFullYear(), at.getMonth(), at.getDate() + i));
      if (d.getDay() === want && d > after) return d;
    }
  }
  // Monthly: on day 1 to 28, so every month has it.
  const day = Math.min(28, Math.max(1, c.day ?? 1));
  for (let i = 0; i <= 2; i++) {
    const d = atTime(new Date(at.getFullYear(), at.getMonth() + i, day));
    if (d > after) return d;
  }
  return atTime(new Date(at.getFullYear(), at.getMonth() + 1, day));
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** "Every month on the 1st at 9:00 AM". */
export function cadenceWords(c: ScheduleCadence): string {
  const time = new Date(2000, 0, 1, c.hour, c.minute).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (c.every === 'day') return `Every day at ${time}`;
  if (c.every === 'week') return `Every ${WEEKDAYS[c.weekday ?? 1]} at ${time}`;
  return `Every month on the ${ordinal(Math.min(28, Math.max(1, c.day ?? 1)))} at ${time}`;
}

interface Row {
  id: number;
  name: string;
  prompt: string;
  chat_id: number;
  cadence: string;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string;
}

const toSchedule = (r: Row): Schedule => ({
  id: r.id,
  name: r.name,
  prompt: r.prompt,
  chatId: r.chat_id,
  cadence: JSON.parse(r.cadence) as ScheduleCadence,
  enabled: r.enabled === 1,
  lastRunAt: r.last_run_at ? fromSqlUtc(r.last_run_at).getTime() : null,
  nextRunAt: fromSqlUtc(r.next_run_at).getTime(),
});

export class Schedules {
  constructor(private readonly db: DatabaseSync) {}

  list(): Schedule[] {
    return (
      this.db
        .prepare(
          `SELECT s.* FROM schedules s JOIN chats c ON c.id = s.chat_id WHERE c.archived_at IS NULL ORDER BY s.id`,
        )
        .all() as unknown as Row[]
    ).map(toSchedule);
  }

  get(id: number): Schedule | null {
    const r = this.db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Row | undefined;
    return r ? toSchedule(r) : null;
  }

  create(s: { name: string; prompt: string; chatId: number; cadence: ScheduleCadence }, now = new Date()): Schedule {
    const r = this.db
      .prepare('INSERT INTO schedules (name, prompt, chat_id, cadence, next_run_at) VALUES (?, ?, ?, ?, ?) RETURNING *')
      .get(s.name, s.prompt, s.chatId, JSON.stringify(s.cadence), sqlTime(nextRun(s.cadence, now))) as unknown as Row;
    return toSchedule(r);
  }

  update(
    id: number,
    p: { name?: string; prompt?: string; cadence?: ScheduleCadence; enabled?: boolean },
    now = new Date(),
  ): Schedule {
    const cur = this.get(id);
    if (!cur) throw new Error('That schedule no longer exists.');
    const cadence = p.cadence ?? cur.cadence;
    const enabled = p.enabled ?? cur.enabled;
    // A new cadence, or turning it back on, counts from now: nothing piled up while it was paused.
    const next =
      p.cadence || (p.enabled && !cur.enabled) ? sqlTime(nextRun(cadence, now)) : sqlTime(new Date(cur.nextRunAt));
    const r = this.db
      .prepare(
        'UPDATE schedules SET name = ?, prompt = ?, cadence = ?, enabled = ?, next_run_at = ? WHERE id = ? RETURNING *',
      )
      .get(
        p.name ?? cur.name,
        p.prompt ?? cur.prompt,
        JSON.stringify(cadence),
        enabled ? 1 : 0,
        next,
        id,
      ) as unknown as Row;
    return toSchedule(r);
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
  }

  /** The schedules due now (enabled, next run passed). */
  due(now = new Date()): Schedule[] {
    return this.list().filter((s) => s.enabled && s.nextRunAt <= now.getTime());
  }

  /** A run happened (or was started by me): the next one is the cadence's next time after now. */
  ran(id: number, now = new Date()): Schedule {
    const cur = this.get(id);
    if (!cur) throw new Error('That schedule no longer exists.');
    const r = this.db
      .prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ? WHERE id = ? RETURNING *')
      .get(sqlTime(now), sqlTime(nextRun(cur.cadence, now)), id) as unknown as Row;
    return toSchedule(r);
  }
}

/** What the chat gets on each run: the instructions, with when and that it's a scheduled run. */
export function runMessage(s: Schedule, now = new Date()): string {
  const when = now.toLocaleString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const last = s.lastRunAt
    ? ` The last run was ${new Date(s.lastRunAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}; what you found then is above in this chat, so say what's new since.`
    : '';
  return `Scheduled run of "${s.name}" (${cadenceWords(s.cadence).toLowerCase()}), ${when}.${last}\n\n${s.prompt}`;
}
