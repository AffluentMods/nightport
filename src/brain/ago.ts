// How long ago something happened, said the way the Brain says it. Pure, so it is unit-tested.

/**
 * How long ago: "12m ago", "3h ago", "2d ago", or a date. `short` is the Brain's lists: "now" within
 * the hour, then "3h", "2d", or a date.
 */
export function agoWords(t: number, now = Date.now(), short = false): string {
  if (!t) return '';
  const m = Math.max(0, (now - t) / 60_000);
  if (m >= 60 * 24 * 45) return new Date(t).toLocaleDateString();
  if (short) {
    if (m < 60) return 'now';
    return m < 60 * 24 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
  }
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}
