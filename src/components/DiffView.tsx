import type { FileDiff } from '../../electron/shared/types';

interface Row {
  kind: 'hunk' | 'add' | 'del' | 'ctx' | 'meta';
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

/** Parses `git diff` unified output into rows with old and new line numbers. */
export function parseUnifiedDiff(diff: string): Row[] {
  const rows: Row[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const line of diff.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', oldNo: null, newNo: null, text: line });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('+')) rows.push({ kind: 'add', oldNo: null, newNo: newNo++, text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: line.slice(1) });
    else if (line.startsWith(' ')) rows.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: line.slice(1) });
    else if (line.startsWith('\\')) rows.push({ kind: 'meta', oldNo: null, newNo: null, text: line });
  }
  return rows;
}

export function DiffView({ diff }: { diff: FileDiff }) {
  if (diff.tooLarge) return <p className="muted">This diff is too large to show here.</p>;
  if (diff.binary) return <p className="muted">Binary file.</p>;
  const rows = parseUnifiedDiff(diff.diff);
  if (rows.length === 0) return <p className="muted">No changes in this file.</p>;
  return (
    <div className="diff-view" data-testid="diff-view">
      <table>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={`dl ${r.kind}`}>
              <td className="ln">{r.oldNo ?? ''}</td>
              <td className="ln">{r.newNo ?? ''}</td>
              <td className="code">
                {r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '}
                {r.text}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
