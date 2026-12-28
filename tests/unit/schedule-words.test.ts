import { describe, expect, it } from 'vitest';
import { cadenceWords, dayAndTime, readWhen } from '../../electron/shared/schedule-words';

// Friday, December 25, 2026, 10:00 in the morning, local time.
const NOW = new Date(2026, 11, 25, 10, 0);
const read = (s: string) => readWhen(s, NOW);
const at = (mo: number, d: number, h: number, m = 0, y = 2026) => new Date(y, mo - 1, d, h, m).getTime();

describe('a line that repeats', () => {
  it.each([
    ['every Monday at 9:00, build Skylark and tell me what broke', { every: 'week', weekday: 1, hour: 9, minute: 0 }],
    ['Every weekday at 08:00, summarise what changed yesterday', { every: 'workday', hour: 8, minute: 0 }],
    ['Every night at 02:00, run all tests', { every: 'day', hour: 2, minute: 0 }],
    ['every night at 11 run the tests', { every: 'day', hour: 23, minute: 0 }],
    ['every morning, check the build', { every: 'day', hour: 9, minute: 0 }],
    ['check the build every day at 5pm', { every: 'day', hour: 17, minute: 0 }],
    ['write the report on Fridays at 4', { every: 'week', weekday: 5, hour: 16, minute: 0 }],
    ['every month on the 15th at 8:30, tidy the backlog', { every: 'month', day: 15, hour: 8, minute: 30 }],
    ['monthly, check for new versions', { every: 'month', day: 1, hour: 9, minute: 0 }],
    ['every week at noon, sum up', { every: 'week', weekday: 1, hour: 12, minute: 0 }],
    ['every Monday at 9 in the morning, sum up', { every: 'week', weekday: 1, hour: 9, minute: 0 }],
  ])('%s', (line, cadence) => {
    expect(read(line)).toMatchObject({ kind: 'repeat', cadence });
  });

  it('keeps the job without the words about when, and names it', () => {
    expect(read('every Monday at 9:00, build Skylark and tell me what broke')).toMatchObject({
      task: 'Build Skylark and tell me what broke',
      name: 'Build Skylark and tell me what broke',
    });
    expect(read('check the build every day at 5pm')).toMatchObject({ task: 'Check the build' });
    const long = read('every day at 9:00, look at the repository and tell me what changed since yesterday. Be short.');
    expect(long).toMatchObject({ name: 'Look at the repository and tell me what' });
  });

  it('says what it cannot do instead of guessing', () => {
    for (const s of ['every hour, check', 'every 10 minutes, check', 'every other day, check', 'every weekend, check'])
      expect(read(s)).toMatchObject({ kind: 'unclear', why: expect.stringContaining('every weekday') });
    expect(read('every Monday and Thursday at 9:00, check')).toMatchObject({
      kind: 'unclear',
      why: expect.stringContaining('one day'),
    });
    expect(read('every month on the 31st, check')).toMatchObject({ kind: 'unclear' });
    expect(read('every Monday at 9:00')).toMatchObject({ kind: 'unclear', why: expect.stringContaining('what to do') });
  });
});

describe('a line that goes once', () => {
  it.each([
    ['Today at 14:30, check if the Android build finished', at(12, 25, 14, 30)],
    ['today at 3, call it done', at(12, 25, 15)],
    ['tomorrow at 9:00 look at the logs', at(12, 26, 9)],
    ['tomorrow morning, look at the logs', at(12, 26, 9)],
    ['tonight at 8, run the tests', at(12, 25, 20)],
    ['in 20 minutes check the build', at(12, 25, 10, 20)],
    ['check the build in half an hour', at(12, 25, 10, 30)],
    ['in two hours, check the build', at(12, 25, 12)],
    ['in 3 days, check the review', at(12, 28, 10)],
    ['on Monday at 9:15, check the review', at(12, 28, 9, 15)],
    ['on Friday at 9:00, check the review', at(1, 1, 9, 0, 2027)],
    ['on January 5 at 9:00, check the review', at(1, 5, 9, 0, 2027)],
    ['at 9:00, check the review', at(12, 26, 9)],
    ['at 6pm, check the review', at(12, 25, 18)],
  ])('%s', (line, when) => {
    const r = read(line);
    expect(r.kind).toBe('once');
    expect(new Date((r as { at: number }).at).toString()).toBe(new Date(when).toString());
  });

  it('keeps what to do', () => {
    expect(read('remind me tomorrow at 9:00 to look at the logs')).toMatchObject({ task: 'Look at the logs' });
    expect(read('Remind me to look at 3 files in 20 minutes')).toMatchObject({ task: 'Look at 3 files' });
  });

  it('says what is wrong with a time it cannot use', () => {
    expect(read('today at 9:00am, check')).toMatchObject({ kind: 'unclear', why: 'That time has already passed.' });
    expect(read('look at 3 files')).toMatchObject({ kind: 'unclear', why: expect.stringContaining('Say when') });
    expect(read('check the build')).toMatchObject({ kind: 'unclear', why: expect.stringContaining('Say when') });
    expect(read('in 90 days, check')).toMatchObject({ kind: 'unclear', why: expect.stringContaining('60 days') });
    expect(read('  ')).toEqual({ kind: 'unclear', why: '' });
  });
});

it('writes times in whole words', () => {
  expect(cadenceWords({ every: 'workday', hour: 8, minute: 0 })).toBe('Every weekday at 8:00 AM');
  expect(dayAndTime(at(12, 25, 14, 30), NOW.getTime())).toBe('Today at 2:30 PM');
  expect(dayAndTime(at(12, 26, 0, 5), NOW.getTime())).toBe('Tomorrow at 12:05 AM');
  expect(dayAndTime(at(12, 28, 9), NOW.getTime())).toBe('Mon, Dec 28 at 9:00 AM');
});
