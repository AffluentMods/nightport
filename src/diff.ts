// A line diff between a model's draft and my text, for the review screen. Longest common
// subsequence over lines; small enough for drafts up to 60,000 characters.

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** Above this many line pairs, show the whole draft as removed and my text as added. */
const MAX_CELLS = 4_000_000;

export function lineDiff(before: string, after: string): DiffLine[] {
  const x = before.replace(/\r\n/g, '\n').split('\n');
  const y = after.replace(/\r\n/g, '\n').split('\n');
  // The unchanged start and end need no search.
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const same = (lines: string[]) => lines.map((text) => ({ kind: 'same' as const, text }));
  return [
    ...same(x.slice(0, start)),
    ...middle(x.slice(start, x.length - end), y.slice(start, y.length - end)),
    ...same(x.slice(x.length - end)),
  ];
}

function middle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_CELLS)
    return [...a.map((text) => ({ kind: 'del' as const, text })), ...b.map((text) => ({ kind: 'add' as const, text }))];
  // lcs[i][j]: the longest common run of a[i..] and b[j..].
  const lcs: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ kind: 'del', text: a[i++]! });
    else out.push({ kind: 'add', text: b[j++]! });
  }
  while (i < a.length) out.push({ kind: 'del', text: a[i++]! });
  while (j < b.length) out.push({ kind: 'add', text: b[j++]! });
  return out;
}

/** This many unchanged lines stand around each change. */
const AROUND = 3;

/** Two versions of a file as `git diff` writes them, for DiffView. Null: the file is not there. '' when no line differs. */
export function unifiedDiff(before: string | null, after: string | null): string {
  const open = (text: string | null) => (text ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '');
  const [was, now] = [open(before), open(after)];
  const all = (text: string, kind: 'add' | 'del'): DiffLine[] =>
    text ? text.split('\n').map((line) => ({ kind, text: line })) : [];
  const lines = !was ? all(now, 'add') : !now ? all(was, 'del') : lineDiff(was, now);
  const near = new Set<number>();
  lines.forEach((l, n) => {
    if (l.kind !== 'same') for (let i = n - AROUND; i <= n + AROUND; i++) near.add(i);
  });
  const out: string[] = [];
  let [oldNo, newNo] = [1, 1];
  for (let n = 0; n < lines.length; ) {
    if (!near.has(n)) {
      oldNo++;
      newNo++;
      n++;
      continue;
    }
    const part: string[] = [];
    const [oldFrom, newFrom] = [oldNo, newNo];
    for (; n < lines.length && near.has(n); n++) {
      const l = lines[n]!;
      if (l.kind !== 'add') oldNo++;
      if (l.kind !== 'del') newNo++;
      part.push(`${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`);
    }
    // A side without lines counts from 0, as Git does.
    const range = (from: number, to: number) => `${to > from ? from : from - 1},${to - from}`;
    out.push(`@@ -${range(oldFrom, oldNo)} +${range(newFrom, newNo)} @@`, ...part);
  }
  return out.join('\n');
}
