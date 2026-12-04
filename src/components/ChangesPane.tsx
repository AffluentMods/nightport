import { useCallback, useEffect, useState } from 'react';
import type { Chat, FileDiff, GitFile, GitStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { DiffView } from './DiffView';
import { Icon } from './Icon';
import { confirmDialog } from './ConfirmDialog';

interface Props {
  chat: Chat;
  /** Changes whenever the chat may have touched files (a turn finished, a tool ran). */
  refreshKey: string;
  busy: boolean;
  onAskChat(text: string): void;
  onError(message: string): void;
}

const LABELS: Record<string, string> = {
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  '?': 'New',
  U: 'Conflict',
};

function fileLabel(f: GitFile): string {
  const code = f.untracked ? '?' : f.index !== ' ' ? f.index : f.worktree;
  return LABELS[code] ?? code;
}

const isStaged = (f: GitFile) => !f.untracked && f.index !== ' ' && f.index !== '?';

export function ChangesPane({ chat, refreshKey, busy, onAskChat, onError }: Props) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [message, setMessage] = useState('');
  const [all, setAll] = useState(true);
  const [working, setWorking] = useState(false);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const load = useCallback(async () => {
    try {
      const s = await unwrap(api.git.status({ chatId: chat.id }));
      setStatus(s);
      if (selected && !s.files.some((f) => f.path === selected)) {
        setSelected(null);
        setDiff(null);
      }
    } catch (e) {
      report(e);
    }
  }, [chat.id, selected, report]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!selected) return;
    unwrap(api.git.diff({ chatId: chat.id, path: selected }))
      .then(setDiff)
      .catch(report);
  }, [chat.id, selected, refreshKey, status, report]);

  const act = async (fn: () => Promise<unknown>) => {
    setWorking(true);
    try {
      await fn();
      await load();
    } catch (e) {
      report(e);
    } finally {
      setWorking(false);
    }
  };

  const discard = async (f: GitFile) => {
    const ok = await confirmDialog({
      title: f.untracked ? `Delete the new file ${f.path}?` : `Throw away all changes to ${f.path}?`,
      body: "This can't be undone.",
      confirm: f.untracked ? 'Delete file' : 'Throw away changes',
      danger: true,
    });
    if (ok) void act(() => unwrap(api.git.discard({ chatId: chat.id, path: f.path })));
  };

  const commit = () =>
    act(async () => {
      await unwrap(api.git.commit({ chatId: chat.id, message, all }));
      setMessage('');
    });

  const draft = () =>
    act(async () => {
      setMessage(await unwrap(api.git.draftMessage({ chatId: chat.id })));
    });

  const merge = async () => {
    if (!status?.base) return;
    const ok = await confirmDialog({
      title: `Merge into ${status.base}?`,
      body: 'Fast-forward only. Nothing is pushed.',
      lists: [{ label: 'Commits', items: status.commits.map((c) => `${c.sha.slice(0, 7)} ${c.subject}`) }],
      confirm: `Merge into ${status.base}`,
    });
    if (ok) void act(() => unwrap(api.git.mergeBack({ chatId: chat.id })));
  };

  if (!status) return <aside className="changes" data-testid="changes-pane" />;

  return (
    <aside className="changes" data-testid="changes-pane">
      <div className="changes-head">
        <div>
          <div className="branch-name">
            <Icon name="branch" size={14} />
            <span className="label mono">{status.branch}</span>
          </div>
          {status.base && (
            <div className="muted small-label" data-testid="branch-info">
              from {status.base}: {status.ahead} ahead, {status.behind} behind
            </div>
          )}
        </div>
        <button type="button" className="ghost small" onClick={() => void load()} disabled={working}>
          <Icon name="refresh" size={13} />
          Refresh
        </button>
      </div>

      {status.installHint && (
        <div className="hint-box">
          No dependencies installed in this folder.
          <button
            type="button"
            className="ghost small"
            onClick={() => onAskChat(`Run \`${status.installHint}\` in this folder to install dependencies.`)}
          >
            Ask the chat to run {status.installHint}
          </button>
        </div>
      )}

      <div className="section-title">
        <span>
          Changed files <span className="count">{status.files.length}</span>
        </span>
      </div>
      <ul className="file-list" data-testid="changed-files">
        {status.files.map((f) => (
          <li key={f.path} className={selected === f.path ? 'selected' : ''}>
            <button
              type="button"
              className="row-main"
              onClick={() => setSelected(f.path)}
              title={f.origPath ? `${f.origPath} -> ${f.path}` : f.path}
            >
              <span className={`file-status s-${f.untracked ? 'new' : f.index !== ' ' ? f.index : f.worktree}`}>
                {fileLabel(f)}
              </span>
              <span className="label mono">{f.path}</span>
              {f.added === null || f.removed === null ? (
                <span className="line-counts binary" title="Binary file">
                  bin
                </span>
              ) : f.added !== undefined ? (
                <span
                  className="line-counts"
                  title={`${f.added} line${f.added === 1 ? '' : 's'} added, ${f.removed ?? 0} removed`}
                  data-testid={`line-counts-${f.path}`}
                >
                  {f.added > 0 && <span className="plus">+{f.added}</span>}
                  {(f.removed ?? 0) > 0 && <span className="minus">-{f.removed}</span>}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="ghost small"
              disabled={working}
              onClick={() =>
                void act(() => unwrap(api.git.stage({ chatId: chat.id, paths: [f.path], stage: !isStaged(f) })))
              }
            >
              {isStaged(f) ? 'Unstage' : 'Stage'}
            </button>
            <button type="button" className="ghost small danger" disabled={working || busy} onClick={() => discard(f)}>
              Discard
            </button>
          </li>
        ))}
        {status.files.length === 0 && <li className="hint">Nothing changed.</li>}
      </ul>

      {diff && selected && <DiffView diff={diff} />}

      {status.files.length > 0 && (
        <div className="commit-box">
          <textarea
            value={message}
            rows={3}
            placeholder="Commit message"
            aria-label="Commit message"
            data-testid="commit-message"
            onChange={(e) => setMessage(e.target.value)}
          />
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Stage everything first
          </label>
          <div className="row-actions">
            <button
              type="button"
              className="secondary"
              disabled={working || busy}
              onClick={() => void draft()}
              data-testid="draft-message"
            >
              Draft with Claude
            </button>
            <button
              type="button"
              disabled={working || busy || !message.trim()}
              onClick={() => void commit()}
              data-testid="commit"
            >
              Commit
            </button>
          </div>
          <div className="muted small-label">Git hooks are skipped for commits made here.</div>
        </div>
      )}

      {status.isWorktree && status.base && (
        <div className="merge-box">
          <div className="section-title">
            <span>
              Commits to merge <span className="count">{status.commits.length}</span>
            </span>
          </div>
          <ul className="file-list commit-list">
            {status.commits.map((c) => (
              <li key={c.sha}>
                <span className="mono muted">{c.sha.slice(0, 7)}</span>
                <span className="label">{c.subject}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={working || busy || status.commits.length === 0}
            onClick={merge}
            data-testid="merge-back"
          >
            <Icon name="branch" size={14} />
            Merge into {status.base}
          </button>
        </div>
      )}
    </aside>
  );
}
