import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { Schedules, nextRun, parseCadence, runMessage } from '../../electron/chat/schedules';
import { cadenceWords } from '../../electron/shared/schedule-words';
import { Reminders } from '../../electron/chat/reminders';
import { scheduleArgs } from '../../electron/chat/crew';

// Local times throughout: schedules run at my wall-clock time.
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);

describe('when a schedule runs next', () => {
  it('daily: today if the time is still ahead, else tomorrow', () => {
    const c = { every: 'day' as const, hour: 9, minute: 30 };
    expect(nextRun(c, at(2026, 12, 3, 8, 0))).toEqual(at(2026, 12, 3, 9, 30));
    expect(nextRun(c, at(2026, 12, 3, 9, 30))).toEqual(at(2026, 12, 4, 9, 30));
  });

  it('on weekdays: Friday is followed by Monday', () => {
    const c = { every: 'workday' as const, hour: 8, minute: 0 };
    // 3 Dec 2026 is a Thursday.
    expect(nextRun(c, at(2026, 12, 3, 7))).toEqual(at(2026, 12, 3, 8, 0));
    expect(nextRun(c, at(2026, 12, 3, 8))).toEqual(at(2026, 12, 4, 8, 0));
    expect(nextRun(c, at(2026, 12, 4, 8))).toEqual(at(2026, 12, 7, 8, 0));
    expect(nextRun(c, at(2026, 12, 5, 7))).toEqual(at(2026, 12, 7, 8, 0));
  });

  it('weekly: the next such weekday', () => {
    // 3 Dec 2026 is a Thursday.
    const mon = { every: 'week' as const, hour: 8, minute: 0, weekday: 1 };
    expect(nextRun(mon, at(2026, 12, 3, 12))).toEqual(at(2026, 12, 7, 8, 0));
    const thu = { every: 'week' as const, hour: 8, minute: 0, weekday: 4 };
    expect(nextRun(thu, at(2026, 12, 3, 7))).toEqual(at(2026, 12, 3, 8, 0));
    expect(nextRun(thu, at(2026, 12, 3, 9))).toEqual(at(2026, 12, 10, 8, 0));
  });

  it('monthly: on that day, across the year end, 28 at most', () => {
    const c = { every: 'month' as const, hour: 9, minute: 0, day: 1 };
    expect(nextRun(c, at(2026, 12, 3))).toEqual(at(2027, 1, 1, 9, 0));
    expect(nextRun({ ...c, day: 31 }, at(2027, 2, 1))).toEqual(at(2027, 2, 28, 9, 0));
  });

  it('says it in words', () => {
    expect(cadenceWords({ every: 'month', hour: 9, minute: 0, day: 1 })).toBe('Every month on the 1st at 9:00 AM');
    expect(cadenceWords({ every: 'week', hour: 17, minute: 15, weekday: 5 })).toBe('Every Friday at 5:15 PM');
    expect(cadenceWords({ every: 'day', hour: 7, minute: 5 })).toBe('Every day at 7:05 AM');
  });
});

describe('schedules', () => {
  let db: DatabaseSync;
  let chatId: number;
  beforeEach(() => {
    db = openDatabase(':memory:');
    const store = new Store(db);
    const p = store.addProject('C:\\code\\forks', 'forks');
    chatId = store.createChat(p.id, 'Fork check', 'claude').id;
  });
  afterEach(() => db.close());

  it('is due once its time passes, and a run moves it to the next time (no burst after a long gap)', () => {
    const s = new Schedules(db);
    const made = s.create(
      {
        name: 'Fork check',
        prompt: 'Look at my forks.',
        chatId,
        cadence: { every: 'month', hour: 9, minute: 0, day: 1 },
      },
      at(2026, 12, 3),
    );
    expect(s.due(at(2026, 12, 31))).toEqual([]);
    expect(s.due(at(2027, 1, 1, 9, 1)).map((x) => x.id)).toEqual([made.id]);
    // Nightport was closed for three months: one run now, then the next first of the month.
    const after = s.ran(made.id, at(2027, 4, 15, 10));
    expect(new Date(after.nextRunAt)).toEqual(at(2027, 5, 1, 9, 0));
    expect(s.due(at(2027, 4, 15, 11))).toEqual([]);
  });

  it('paused, it never runs; back on, it counts from then', () => {
    const s = new Schedules(db);
    const made = s.create(
      { name: 'n', prompt: 'p', chatId, cadence: { every: 'day', hour: 9, minute: 0 } },
      at(2026, 12, 3),
    );
    s.update(made.id, { enabled: false });
    expect(s.due(at(2026, 12, 20))).toEqual([]);
    const back = s.update(made.id, { enabled: true }, at(2026, 12, 20, 12));
    expect(new Date(back.nextRunAt)).toEqual(at(2026, 12, 21, 9, 0));
  });

  it("each run's message names the schedule and points at the last run", () => {
    const s = new Schedules(db);
    const made = s.create({
      name: 'Fork check',
      prompt: 'Look at my forks.',
      chatId,
      cadence: { every: 'day', hour: 9, minute: 0 },
    });
    expect(runMessage(made)).toContain('Scheduled run of "Fork check"');
    expect(runMessage(made)).toContain('Look at my forks.');
    const ran = s.ran(made.id);
    expect(runMessage(ran)).toContain("say what's new since");
  });
});

describe('a schedule a chat or the assistant asks for', () => {
  let db: DatabaseSync;
  let chatId: number;
  beforeEach(() => {
    db = openDatabase(':memory:');
    const store = new Store(db);
    chatId = store.createChat(store.addProject('C:\repo', 'repo').id, 'Docks', 'claude').id;
  });
  afterEach(() => db.close());

  it('waits switched off, never comes due, and runs only once I accept it', () => {
    const s = new Schedules(db);
    const cadence = { every: 'day' as const, hour: 9, minute: 0 };
    const asked = s.request(
      { name: 'Daily check', prompt: 'Look.', chatId, cadence, by: 'assistant' },
      at(2026, 12, 3, 8),
    );
    expect(asked).toMatchObject({ waiting: true, enabled: false, requestedBy: 'assistant' });
    // Long past its time, it still isn't due, and it can't be switched on without an accept.
    expect(s.due(at(2027, 1, 1))).toEqual([]);
    expect(() => s.update(asked.id, { enabled: true })).toThrow(/Accept it first/);
    const on = s.accept(asked.id, at(2026, 12, 3, 10));
    expect(on).toMatchObject({ waiting: false, enabled: true });
    // Its first run is the next time after the accept, not one that already passed.
    expect(on.nextRunAt).toBe(at(2026, 12, 4, 9, 0).getTime());
    expect(s.due(at(2026, 12, 4, 9, 1)).map((x) => x.id)).toEqual([asked.id]);
    expect(() => s.accept(asked.id)).toThrow(/gone/);
  });

  it('a chat has one schedule at most, waiting or not, and one I made myself is not a request', () => {
    const s = new Schedules(db);
    const cadence = { every: 'week' as const, hour: 9, minute: 0, weekday: 1 };
    const asked = s.request({ name: 'first', prompt: 'x', chatId, cadence, by: 'chat' });
    expect(() => s.request({ name: 'again', prompt: 'x', chatId, cadence, by: 'chat' })).toThrow(
      /waiting for an answer/,
    );
    s.accept(asked.id);
    expect(() => s.request({ name: 'again', prompt: 'x', chatId, cadence, by: 'assistant' })).toThrow(
      /already has a schedule/,
    );
    s.remove(asked.id);
    const mine = s.create({ name: 'mine', prompt: 'x', chatId, cadence });
    expect(mine).toMatchObject({ waiting: false, enabled: true, requestedBy: null });
  });

  it('reads a cadence from what a model wrote, and says what is wrong', () => {
    expect(parseCadence({ every: 'Day', time: '9:00' })).toEqual({ every: 'day', hour: 9, minute: 0 });
    expect(parseCadence({ every: 'week', time: '14:30', weekday: 'Monday' })).toEqual({
      every: 'week',
      hour: 14,
      minute: 30,
      weekday: 1,
    });
    expect(parseCadence({ every: 'month', hour: 8, day: 15 })).toEqual({ every: 'month', hour: 8, minute: 0, day: 15 });
    expect(parseCadence({ every: 'workday', time: '8:00' })).toEqual({ every: 'workday', hour: 8, minute: 0 });
    expect(() => parseCadence({ every: 'hour', time: '9:00' })).toThrow(/day, workday, week or month/);
    expect(() => parseCadence({ every: 'day', time: '25:00' })).toThrow(/time of day/);
    expect(() => parseCadence({ every: 'day', time: 'nine' })).toThrow(/9:00 or 14:30/);
    expect(() => parseCadence({ every: 'week', time: '9:00', weekday: 'someday' })).toThrow(/day name/);
    expect(() => parseCadence({ every: 'month', time: '9:00', day: 31 })).toThrow(/1 to 28/);
    expect(
      scheduleArgs({ name: ' Weekly  report ', text: 'Report.', every: 'week', time: '9:00', weekday: 'friday' }),
    ).toEqual({
      name: 'Weekly report',
      text: 'Report.',
      cadence: { every: 'week', hour: 9, minute: 0, weekday: 5 },
    });
    expect(() => scheduleArgs({ text: 'x', every: 'day', time: '9:00' })).toThrow(/name must be/);
  });

  it('every reminder waiting is listed with its chat, soonest first, and one I stop is gone', () => {
    const r = new Reminders(db);
    const now = new Date('2026-12-07T12:00:00Z');
    const late = r.add(chatId, 'later', 90, now);
    const soon = r.add(chatId, 'sooner', 10, now);
    expect(r.all().map((x) => [x.text, x.chatTitle])).toEqual([
      ['sooner', 'Docks'],
      ['later', 'Docks'],
    ]);
    r.remove(soon.id);
    expect(r.all().map((x) => x.id)).toEqual([late.id]);
  });
});
