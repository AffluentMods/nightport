// When an archived chat was put away, in words. No React.
const dateOf = (sqlTime: string) => new Date(/[TZ]/.test(sqlTime) ? sqlTime : `${sqlTime.replace(' ', 'T')}Z`);

/** "today", "yesterday", "3 days ago", "in November", "in November 2025". */
export function putAwayWords(sqlTime: string, now: Date): string {
  const at = dateOf(sqlTime);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  const days = day(now) - day(at);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  const year = at.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return `in ${at.toLocaleDateString(undefined, { month: 'long', year })}`;
}

export const exactDay = (sqlTime: string): string =>
  dateOf(sqlTime).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
