import { Fragment, useState } from 'react';
import type { FileDiff } from '../../electron/shared/types';
import { Icon } from './Icon';

export interface DiffRow {
  kind: 'hunk' | 'add' | 'del' | 'ctx' | 'meta';
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface DiffComment {
  id: string;
  path: string;
  line: number;
  side: 'old' | 'new';
  code: string;
  body: string;
}

/** Comments as they were kept; anything else is none. */
export function readComments(json: string): DiffComment[] {
  try {
    const list = JSON.parse(json || '[]') as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (c: Partial<DiffComment> | null): c is DiffComment =>
        typeof c?.id === 'string' &&
        typeof c.path === 'string' &&
        typeof c.line === 'number' &&
        typeof c.code === 'string' &&
        typeof c.body === 'string',
    );
  } catch {
    return [];
  }
}

const MODE_KEY = 'nightport.diffMode';

/** Formats batched inline review comments into a single clean message for the chat. */
export function formatDiffComments(comments: readonly DiffComment[]): string {
  if (comments.length === 0) return '';
  const lines = ['Please address these review comments on the changed files:'];
  for (const c of comments) {
    const snippet = c.code.trim().slice(0, 120);
    // A removed line's number is the old file's: said, so nobody looks for it in the new one.
    const about = [c.side === 'old' ? 'a removed line' : '', snippet ? `\`${snippet.replace(/`/g, "'")}\`` : ''];
    const which = about.filter(Boolean).join(': ');
    lines.push(`- \`${c.path}:${c.line}\`${which ? ` (${which})` : ''}: ${c.body}`);
  }
  return lines.join('\n');
}

/** Parses `git diff` unified output into rows with old and new line numbers. */
export function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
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

/** Pairs adjacent deletions and additions for side-by-side display. */
export function pairSideBySide(rows: readonly DiffRow[]): Array<{ left: DiffRow | null; right: DiffRow | null }> {
  const out: Array<{ left: DiffRow | null; right: DiffRow | null }> = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i]!;
    if (r.kind === 'hunk' || r.kind === 'meta' || r.kind === 'ctx') {
      out.push({ left: r, right: r });
      i++;
      continue;
    }
    const dels: DiffRow[] = [];
    const adds: DiffRow[] = [];
    while (i < rows.length && rows[i]!.kind === 'del') dels.push(rows[i++]!);
    while (i < rows.length && rows[i]!.kind === 'add') adds.push(rows[i++]!);
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      out.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return out;
}

interface Props {
  diff: FileDiff;
  path?: string;
  /** Existing comments for this file (or across files; filtered by `path`). */
  comments?: readonly DiffComment[];
  onSaveComment?(comment: DiffComment): void;
  onDeleteComment?(id: string): void;
  /** There is room for old and new next to each other: shown so until I choose. */
  wide?: boolean;
}

export function DiffView({ diff, path, comments = [], onSaveComment, onDeleteComment, wide = false }: Props) {
  const [chosen, setChosen] = useState<string | null>(() => {
    try {
      return localStorage.getItem(MODE_KEY);
    } catch {
      return null;
    }
  });
  const sideBySide = chosen === null ? wide : chosen === 'split';
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  if (diff.tooLarge) return <p className="muted">This diff is too large to show here.</p>;
  if (diff.binary) return <p className="muted">Binary file.</p>;
  const rows = parseUnifiedDiff(diff.diff);
  if (rows.length === 0) return <p className="muted">No changes in this file.</p>;

  const canComment = Boolean(path && onSaveComment);
  const byId = new Map<string, DiffComment>();
  for (const c of comments) {
    if (!path || c.path === path) byId.set(c.id, c);
  }

  const toggleMode = () => {
    const next = !sideBySide;
    const mode = next ? 'split' : 'unified';
    setChosen(mode);
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Ignore storage error.
    }
  };

  const openEditor = (id: string) => {
    if (editingId === id) {
      setEditingId(null);
      setDraft('');
      return;
    }
    setEditingId(id);
    setDraft(byId.get(id)?.body ?? '');
  };

  const commitComment = (id: string, line: number, side: 'old' | 'new', code: string) => {
    const body = draft.trim();
    if (!body) {
      if (byId.has(id)) onDeleteComment?.(id);
    } else if (path && onSaveComment) {
      onSaveComment({ id, path, line, side, code, body });
    }
    setEditingId(null);
    setDraft('');
  };

  const renderCommentRow = (id: string, line: number, side: 'old' | 'new', code: string, colSpan: number) => {
    const saved = byId.get(id);
    const isEditing = editingId === id;
    if (!saved && !isEditing) return null;
    return (
      <tr key={`${id}-note`} className="diff-note-row">
        <td colSpan={colSpan}>
          {isEditing ? (
            <div className="diff-note-editor" data-testid={`diff-comment-editor-${line}`}>
              <div className="diff-note-head">
                <span className="mono small-label">
                  {path}:{line}
                </span>
              </div>
              <textarea
                rows={2}
                value={draft}
                autoFocus
                placeholder="Write feedback for the chat on this line..."
                aria-label={`Review comment on line ${line}`}
                data-testid="diff-comment-input"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setEditingId(null);
                    setDraft('');
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    commitComment(id, line, side, code);
                  }
                }}
              />
              <div className="diff-note-actions">
                <button
                  type="button"
                  className="small"
                  data-testid="diff-comment-save"
                  onClick={() => commitComment(id, line, side, code)}
                >
                  Save comment
                </button>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    setEditingId(null);
                    setDraft('');
                  }}
                >
                  Cancel
                </button>
                {saved && onDeleteComment && (
                  <button
                    type="button"
                    className="ghost small danger"
                    onClick={() => {
                      onDeleteComment(id);
                      setEditingId(null);
                      setDraft('');
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ) : saved ? (
            <div className="diff-note-saved" data-testid={`diff-comment-saved-${line}`}>
              <span className="diff-note-text">
                <strong className="mono">L{line}</strong> {saved.body}
              </span>
              <div className="diff-note-btns">
                <button type="button" className="ghost small" onClick={() => openEditor(id)}>
                  Edit
                </button>
                {onDeleteComment && (
                  <button
                    type="button"
                    className="ghost small danger"
                    aria-label="Remove comment"
                    onClick={() => onDeleteComment(id)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </td>
      </tr>
    );
  };

  const pairs = sideBySide ? pairSideBySide(rows) : null;

  return (
    <div className={`diff-view ${sideBySide ? 'is-split' : ''}`} data-testid="diff-view">
      <div className="diff-toolbar">
        <span className="muted small-label diff-toolbar-hint" title="Click + on any line to leave a review note">
          {canComment ? 'Click + on a line to comment' : 'Diff'}
        </span>
        <button
          type="button"
          className="ghost small"
          onClick={toggleMode}
          data-testid="diff-mode-toggle"
          aria-pressed={sideBySide}
          title={sideBySide ? 'Show the changes in one column' : 'Show the old and the new lines next to each other'}
        >
          Side by side
        </button>
      </div>
      <div className="diff-table-wrap">
        {sideBySide && pairs ? (
          <table className="diff-split-table">
            <colgroup>
              <col className="col-ln" />
              <col />
              <col className="col-ln" />
              {canComment && <col className="col-act" />}
              <col />
            </colgroup>
            <tbody>
              {pairs.map((p, i) => {
                if (p.left?.kind === 'hunk') {
                  return (
                    <tr key={i} className="dl hunk">
                      <td colSpan={canComment ? 5 : 4} className="code">
                        {p.left.text}
                      </td>
                    </tr>
                  );
                }
                const leftDel = p.left?.kind === 'del' && p.left.oldNo !== null ? p.left : null;
                const leftId = path && leftDel ? `${path}:old:${leftDel.oldNo}` : '';
                const rightLineNo = p.right?.newNo ?? null;
                const rightId = path && rightLineNo !== null ? `${path}:new:${rightLineNo}` : '';
                // When paired, right + button comments on new line; when left-only deletion, it comments on old line.
                const primarySide: 'old' | 'new' = p.right && rightLineNo !== null ? 'new' : 'old';
                const primaryLineNo = primarySide === 'new' ? rightLineNo : (leftDel?.oldNo ?? p.left?.oldNo ?? null);
                const primaryId = primarySide === 'new' ? rightId : leftId;
                const primaryTarget = primarySide === 'new' ? p.right : p.left;
                const hasPrimary = Boolean(primaryId && byId.has(primaryId));
                const showSeparateLeftComment = Boolean(leftDel && leftId && leftId !== primaryId);
                return (
                  <Fragment key={i}>
                    <tr className="dl-pair">
                      <td className={`ln ${p.left?.kind === 'del' ? 'del' : ''}`}>{p.left?.oldNo ?? ''}</td>
                      <td className={`code split-left ${p.left?.kind ?? 'empty'}`}>
                        {p.left ? `${p.left.kind === 'del' ? '-' : ' '}${p.left.text}` : ''}
                      </td>
                      <td className={`ln ${p.right?.kind === 'add' ? 'add' : ''}`}>{p.right?.newNo ?? ''}</td>
                      {canComment && (
                        <td className="act">
                          {primaryLineNo !== null && primaryTarget && primaryTarget.kind !== 'meta' && (
                            <button
                              type="button"
                              className={`diff-add-comment ${hasPrimary ? 'has-comment' : ''}`}
                              aria-label={`Comment on ${primarySide === 'old' ? 'removed ' : ''}line ${primaryLineNo}`}
                              data-testid={`diff-comment-btn-${primarySide === 'old' ? 'old-' : ''}${primaryLineNo}`}
                              onClick={() => openEditor(primaryId)}
                            >
                              +
                            </button>
                          )}
                        </td>
                      )}
                      <td className={`code ${p.right?.kind ?? 'empty'}`}>
                        {p.right ? `${p.right.kind === 'add' ? '+' : ' '}${p.right.text}` : ''}
                      </td>
                    </tr>
                    {canComment &&
                      showSeparateLeftComment &&
                      leftDel &&
                      leftDel.oldNo !== null &&
                      renderCommentRow(leftId, leftDel.oldNo, 'old', leftDel.text, canComment ? 5 : 4)}
                    {canComment &&
                      primaryLineNo !== null &&
                      primaryTarget &&
                      renderCommentRow(primaryId, primaryLineNo, primarySide, primaryTarget.text, canComment ? 5 : 4)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table>
            <colgroup>
              <col className="col-ln" />
              <col className="col-ln" />
              {canComment && <col className="col-act" />}
              <col />
            </colgroup>
            <tbody>
              {rows.map((r, i) => {
                if (r.kind === 'hunk') {
                  return (
                    <tr key={i} className="dl hunk">
                      <td colSpan={canComment ? 4 : 3} className="code">
                        {r.text}
                      </td>
                    </tr>
                  );
                }
                const lineNo = r.newNo ?? r.oldNo;
                const side: 'old' | 'new' = r.newNo !== null ? 'new' : 'old';
                const id = path && lineNo !== null ? `${path}:${side}:${lineNo}` : '';
                const has = Boolean(id && byId.has(id));
                return (
                  <Fragment key={i}>
                    <tr className={`dl ${r.kind}`}>
                      <td className="ln">{r.oldNo ?? ''}</td>
                      <td className="ln">{r.newNo ?? ''}</td>
                      {canComment && (
                        <td className="act">
                          {lineNo !== null && r.kind !== 'meta' && (
                            <button
                              type="button"
                              className={`diff-add-comment ${has ? 'has-comment' : ''}`}
                              aria-label={`Comment on ${side === 'old' ? 'removed ' : ''}line ${lineNo}`}
                              data-testid={`diff-comment-btn-${side === 'old' ? 'old-' : ''}${lineNo}`}
                              onClick={() => openEditor(id)}
                            >
                              +
                            </button>
                          )}
                        </td>
                      )}
                      <td className="code">
                        {r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '}
                        {r.text}
                      </td>
                    </tr>
                    {canComment && lineNo !== null && renderCommentRow(id, lineNo, side, r.text, canComment ? 4 : 3)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
