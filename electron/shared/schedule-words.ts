// When, in plain words: "every weekday at 8, sum up yesterday" or "tomorrow at 9:00, check the build". Read here,
// on this PC, by fixed rules: no model is asked, and what it understood is shown before anything is saved.
import type { ScheduleCadence } from './types';

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** "Every month on the 1st at 9:00 AM". */
export function cadenceWords(c: ScheduleCadence): string {
  const time = new Date(2000, 0, 1, c.hour, c.minute).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (c.every === 'day') return `Every day at ${time}`;
  if (c.every === 'workday') return `Every weekday at ${time}`;
  if (c.every === 'week') return `Every ${WEEKDAYS[c.weekday ?? 1]} at ${time}`;
  return `Every month on the ${ordinal(Math.min(28, Math.max(1, c.day ?? 1)))} at ${time}`;
}

/** What was read: a job that repeats, a reminder that goes once, or neither, with why in a sentence. */
export type ReadWhen =
  | { kind: 'repeat'; cadence: ScheduleCadence; task: string; name: string }
  | { kind: 'once'; at: number; task: string }
  | { kind: 'unclear'; why: string };

/** The furthest ahead a reminder I set myself can be. */
export const MAX_AHEAD_DAYS = 60;

const DAYS = 'sunday|monday|tuesday|wednesday|thursday|friday|saturday';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45,
}; // prettier-ignore

interface Clock {
  hour: number;
  minute: number;
  /** Written without am or pm, and could be either. */
  loose: boolean;
}

/** The time of day in words that say one, with what is left once it is taken out. */
function takeClock(text: string): { clock: Clock | null; rest: string } {
  const cut = (m: RegExpExecArray) => `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}`;
  // "9am", "at 9:30 pm", "at 14:30", "at noon"; a bare "at 9" only where nothing it could count follows.
  const named = /\b(?:at\s+)?(noon|midday|midnight)\b/i.exec(text);
  if (named)
    return { clock: { hour: /midnight/i.test(named[1]!) ? 0 : 12, minute: 0, loose: false }, rest: cut(named) };
  const m =
    /(?:\bat\s+|@\s*)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/i.exec(text) ??
    /(?:\bat\s+|@\s*)?\b(\d{1,2}):(\d{2})\b(?!:)/i.exec(text) ??
    /(?:\bat\s+|@\s*)(\d{1,2})(?=\s*(?:[,.;!?]|$|(?:every|each|on|today|tonight|tomorrow|to|then|and|in the)\b))/i.exec(
      text,
    );
  if (!m) return { clock: null, rest: text };
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase()[0];
  if (hour > (half ? 12 : 23) || minute > 59 || (half && hour === 0)) return { clock: null, rest: text };
  if (half) hour = (hour % 12) + (half === 'p' ? 12 : 0);
  return { clock: { hour, minute, loose: !half && hour >= 1 && hour <= 12 && !m[1]!.startsWith('0') }, rest: cut(m) };
}

/** The task without the words about when: no stray commas, no "remind me to". */
function tidy(rest: string): string {
  const t = rest
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*,)+/g, ',')
    .replace(/^[\s,.;:-]+/, '')
    .replace(/^(?:and|then|please)\s+/i, '')
    .replace(/^(?:please\s+)?remind me(?:\s*,\s*|\s+)?(?:to\s+|that\s+)?/i, '')
    .replace(/^[\s,.;:-]+/, '')
    .replace(/^(?:to|and|then)\s+/i, '')
    .replace(/[\s,;:-]+$/, '')
    .trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
}

/** A short name for a schedule: its task's first words. */
function nameOf(task: string): string {
  const first = task.split(/[.;\n]/)[0]!.trim();
  const words = first.split(' ');
  let name = '';
  for (const w of words) {
    if ((name + ' ' + w).trim().length > 44) break;
    name = `${name} ${w}`.trim();
  }
  return (name || first.slice(0, 44)).replace(/[\s,]+$/, '').replace(/\s+(?:and|the|a|an|to|of|in|for|with)$/i, '');
}

const NO_TASK = 'Say what to do as well, for example "every Monday at 9:00, tell me what changed".';

/** Reads when and what from a line I typed. `now` is only for tests. */
export function readWhen(line: string, now = new Date()): ReadWhen {
  const text = line.trim().replace(/\s+/g, ' ');
  if (!text) return { kind: 'unclear', why: '' };

  if (
    /\b(?:every|each)\s+(?:\d+|other|two|three|few|hour|minute|half|weekend|year|quarter)\b|\b(?:hourly|yearly|biweekly)\b/i.test(
      text,
    )
  )
    return {
      kind: 'unclear',
      why: 'A schedule can repeat every day, every weekday, every week or every month. Pick one of those.',
    };

  // The part of the day decides a time that could be either, and stands for one when none is given.
  const part = /\b(?:every|each|this|tomorrow|in the|on \w+|today|tonight)?\s*(morning|afternoon|evening|night|tonight|nightly)\b/i
    .exec(text)?.[1]?.toLowerCase(); // prettier-ignore
  const usual = part === 'morning' ? 9 : part === 'afternoon' ? 14 : part === 'evening' ? 18 : part ? 23 : 9;
  const settle = (c: Clock | null): { hour: number; minute: number } => {
    if (!c) return { hour: usual, minute: 0 };
    if (!c.loose) return c;
    if (part === 'morning') return { hour: c.hour % 12, minute: c.minute };
    if (part === 'afternoon' || part === 'evening') return { hour: (c.hour % 12) + 12, minute: c.minute };
    // At night, 7 to 11 is before midnight and 12 to 6 after it.
    if (part) return { hour: c.hour === 12 ? 0 : c.hour >= 7 ? c.hour + 12 : c.hour, minute: c.minute };
    // Nobody means 3 in the morning by "at 3".
    return { hour: c.hour <= 6 ? c.hour + 12 : c.hour, minute: c.minute };
  };

  const REPEATS: [RegExp, (m: RegExpExecArray) => Omit<ScheduleCadence, 'hour' | 'minute'>][] = [
    [/\b(?:on\s+)?(?:every|each)\s+(?:weekday|workday|work day)\b|\bon (?:weekdays|workdays)\b|^weekdays\b/i, () => ({ every: 'workday' })],
    [
      new RegExp(`\\b(?:on\\s+)?(?:every|each)\\s+(${DAYS})\\b|\\bon (${DAYS})s\\b|^(${DAYS})s\\b`, 'i'),
      (m) => ({ every: 'week', weekday: WEEKDAYS.findIndex((d) => d.toLowerCase() === (m[1] ?? m[2] ?? m[3])!.toLowerCase()) }),
    ],
    [
      /\b(?:(?:every|each) month|monthly)(?:\s+on)?(?:\s+the)?(?:\s+(\d{1,2})(?:st|nd|rd|th))?\b|\bon the (\d{1,2})(?:st|nd|rd|th) of (?:every|each) month\b/i,
      (m) => ({ every: 'month', day: Number(m[1] ?? m[2] ?? 1) }),
    ],
    [/\b(?:every|each) week\b|^weekly\b/i, () => ({ every: 'week', weekday: 1 })],
    [/\b(?:every|each) (?:day|morning|afternoon|evening|night)\b|^(?:daily|nightly)\b/i, () => ({ every: 'day' })],
  ]; // prettier-ignore
  for (const [re, make] of REPEATS) {
    const m = re.exec(text);
    if (!m) continue;
    const rest = `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}`;
    // "every Monday and Thursday": one schedule holds one day.
    if (new RegExp(`^\\s*,\\s*(?:,|and|&)\\s*(?:every |on )?(?:${DAYS})\\b`, 'i').test(rest))
      return { kind: 'unclear', why: 'One schedule holds one day of the week. Add one for each day.' };
    const base = make(m);
    if (base.every === 'month' && (base.day! < 1 || base.day! > 28))
      return { kind: 'unclear', why: 'Pick a day from the 1st to the 28th, so every month has it.' };
    const { clock, rest: left } = takeClock(rest);
    const task = tidy(left.replace(/\bin the (?:morning|afternoon|evening)\b|\bat night\b/i, ' , '));
    if (!task) return { kind: 'unclear', why: NO_TASK };
    const { hour, minute } = settle(clock);
    return { kind: 'repeat', cadence: { ...base, hour, minute }, task, name: nameOf(task) };
  }

  const once = (at: Date, rest: string): ReadWhen => {
    if (at <= now) return { kind: 'unclear', why: 'That time has already passed.' };
    if (at.getTime() - now.getTime() > MAX_AHEAD_DAYS * 86_400_000)
      return { kind: 'unclear', why: `A reminder can be at most ${MAX_AHEAD_DAYS} days ahead.` };
    const task = tidy(rest);
    return task ? { kind: 'once', at: at.getTime(), task } : { kind: 'unclear', why: NO_TASK };
  };

  const inSome =
    /\bin\s+(half an|\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty five)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|weeks?)\b/i.exec(text); // prettier-ignore
  if (inSome) {
    const n = /^half/i.test(inSome[1]!) ? 0.5 : (NUMBERS[inSome[1]!.toLowerCase()] ?? Number(inSome[1]));
    const unit = inSome[2]!.toLowerCase();
    const minutes = n * (unit.startsWith('m') ? 1 : unit.startsWith('h') ? 60 : unit.startsWith('d') ? 1440 : 10_080);
    return once(
      new Date(now.getTime() + minutes * 60_000),
      `${text.slice(0, inSome.index)} , ${text.slice(inSome.index + inSome[0].length)}`,
    );
  }

  const day =
    /\b(today|tonight|tomorrow)(?:\s+(?:morning|afternoon|evening|night))?\b|\bthis (morning|afternoon|evening)\b/i.exec(text) ??
    new RegExp(`\\b(?:on|next|this)\\s+(${DAYS})(?:\\s+(?:morning|afternoon|evening|night))?\\b|^(${DAYS})\\b`, 'i').exec(text) ??
    new RegExp(`\\b(?:on\\s+)?(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i').exec(text); // prettier-ignore
  const { clock, rest } = takeClock(
    day ? `${text.slice(0, day.index)} , ${text.slice(day.index + day[0].length)}` : text,
  );
  if (!day && !clock)
    return { kind: 'unclear', why: 'Say when too: "every Monday at 9:00", "tomorrow at 14:30" or "in 20 minutes".' };
  const { hour, minute } = settle(clock);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
  const word = (day?.[1] ?? day?.[2] ?? '').toLowerCase();
  const weekday = WEEKDAYS.findIndex((d) => d.toLowerCase() === word);
  const month = MONTHS.indexOf(word.slice(0, 3));
  if (word === 'tomorrow') at.setDate(at.getDate() + 1);
  else if (weekday >= 0) {
    at.setDate(at.getDate() + ((weekday - at.getDay() + 7) % 7));
    if (at <= now) at.setDate(at.getDate() + 7);
  } else if (month >= 0 && day?.[2]) {
    at.setMonth(month, Number(day[2]));
    if (at.getDate() !== Number(day[2])) return { kind: 'unclear', why: 'That month has no such day.' };
    if (at <= now) at.setFullYear(at.getFullYear() + 1);
  } else if (word === 'tonight' && at <= now) at.setDate(at.getDate() + 1);
  else if (!day && at <= now) at.setDate(at.getDate() + 1);
  return once(at, rest);
}

/** "Today at 2:30 PM", "Tomorrow at 9:00 AM", "Mon, Jan 4 at 9:00 AM". */
export function dayAndTime(t: number, now = Date.now()): string {
  const d = new Date(t);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(new Date(now))) / 86_400_000);
  const name =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : days === -1
          ? 'Yesterday'
          : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${name} at ${time}`;
}
