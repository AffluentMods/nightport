/**
 * Times from SQLite's datetime('now') are UTC with no zone ("2026-11-16 19:42:20"). Shows them in
 * words when recent and as a local date and time otherwise.
 */
export function formatWhen(sqliteUtc: string, now = Date.now()): string {
  const t = Date.parse(`${sqliteUtc.replace(' ', 'T')}Z`);
  if (Number.isNaN(t)) return sqliteUtc;
  const minutes = Math.floor((now - t) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
