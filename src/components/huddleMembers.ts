/** Splits huddle members into active (online) and dropped out-of-usage (offline) groups, preserving order. */
export function partitionHuddleMembers<T extends { id: number }>(
  members: readonly T[],
  out?: Record<number, string>,
): { online: T[]; offline: T[] } {
  const online: T[] = [];
  const offline: T[] = [];
  for (const m of members) {
    if (out?.[m.id]) offline.push(m);
    else online.push(m);
  }
  return { online, offline };
}
