// A SKILL.md as the Skills page edits it: its name and description (the front matter models read to
// decide whether it applies) and its instructions (the rest). Other front matter lines are kept as
// they are. Plus a line diff, to show what a model's draft would change. Pure: unit-tested.

export interface SkillDoc {
  name: string;
  description: string;
  /** Everything after the front matter, as written. */
  body: string;
  /** Front matter lines other than name and description, kept in their order. */
  extra: string[];
}

/** A front matter value: "quoted" (JSON), 'quoted', or plain. */
function unquote(v: string): string {
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return t.slice(1, -1);
    }
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

export function parseSkill(text: string): SkillDoc {
  const src = text.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { name: '', description: '', body: src, extra: [] };
  let name = '';
  let description = '';
  const extra: string[] = [];
  const lines = m[1]!.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const kv = /^(name|description)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      extra.push(line);
      continue;
    }
    let value = kv[2]!;
    // A YAML block (description: > or |) runs on the indented lines after it.
    if (/^[>|][-+]?\s*$/.test(value.trim())) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) block.push(lines[++i]!.trim());
      value = block.join(value.trim().startsWith('>') ? ' ' : '\n');
    } else value = unquote(value);
    if (kv[1] === 'name') name = value;
    else description = value;
  }
  return { name, description, body: src.slice(m[0].length).replace(/^\n+/, ''), extra };
}

export function serializeSkill(doc: SkillDoc): string {
  const front = [
    '---',
    `name: ${doc.name}`,
    `description: ${JSON.stringify(doc.description.replace(/\s+/g, ' ').trim())}`,
    ...doc.extra,
    '---',
  ];
  return `${front.join('\n')}\n\n${doc.body.replace(/^\n+/, '').replace(/\s+$/, '')}\n`;
}

export type DiffLine = { op: 'same' | 'add' | 'del'; text: string };

/** The longest a diff gets worked out line by line; past it the two are shown whole. */
const DIFF_CELLS = 4_000_000;

/** What changed between two texts, line by line (a longest common subsequence). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  if (a.length * b.length > DIFF_CELLS)
    return [...a.map((text) => ({ op: 'del' as const, text })), ...b.map((text) => ({ op: 'add' as const, text }))];
  const n = a.length;
  const m = b.length;
  // lcs[i][j]: the longest common run of a[i..] and b[j..], in one flat array.
  const lcs = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * (m + 1) + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * (m + 1) + j + 1]! + 1
          : Math.max(lcs[(i + 1) * (m + 1) + j]!, lcs[i * (m + 1) + j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[(i + 1) * (m + 1) + j]! >= lcs[i * (m + 1) + j + 1]!) out.push({ op: 'del', text: a[i++]! });
    else out.push({ op: 'add', text: b[j++]! });
  }
  while (i < n) out.push({ op: 'del', text: a[i++]! });
  while (j < m) out.push({ op: 'add', text: b[j++]! });
  return out;
}

/** How many lines a diff adds and takes away. */
export function diffCounts(d: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of d) {
    if (l.op === 'add') added++;
    else if (l.op === 'del') removed++;
  }
  return { added, removed };
}
