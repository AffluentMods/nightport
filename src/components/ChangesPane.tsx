import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { filtersOffNote } from '../../electron/shared/filters-off';
import type { Chat, FileDiff, GitFile, GitStatus, HistoryItem } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { Rested } from '../rested';
import { changeDraft, useDraft } from './useDraft';
import { DiffView, formatDiffComments, readComments, type DiffComment } from './DiffView';
import { Icon } from './Icon';
import { confirmDialog } from './ConfirmDialog';
import { confirmMerge, HIDDEN_CHANGES } from './CopyBar';
import { LoadFailed } from './LoadFailed';
import { confirmTurnOn, isNoHistory, NoHistory, type NoHistoryCode } from './NoHistory';
import { PullRequestBox } from './PullRequestBox';
import {
  baseName,
  changeKind,
  changeSentences,
  noteFrom,
  overallSentence,
  plainSentence,
  type ChangeKind,
} from '../changeWords';
import { Button, Card, Fold, Tag, type TagTone } from '../ui';
import type { AnswerCopies } from './changes/answerCopies';
import { CopiesChanges } from './changes/CopiesChanges';
import { KeepDialog } from './changes/KeepDialog';
import './changes/changes.css';

interface Props {
  chat: Chat;
  /** Changes whenever the chat may have touched files (a turn finished, a tool ran). */
  refreshKey: string;
  busy: boolean;
  onAskChat(text: string): Promise<boolean> | boolean | void;
  onError(message: string): void;
  /** What the chat says: where each file's sentence comes from. */
  items?: readonly HistoryItem[];
  projectName?: string;
  onClose?(): void;
  /** Opens "Undo to an earlier point". */
  onUndo?(): void;
  /** In a folder without Git: what the last answer changed, and its undo. */
  copies?: AnswerCopies | null;
  onUndoAnswer?(): void;
}

const NO_ITEMS: readonly HistoryItem[] = [];
/** This many files stand as cards at once; the rest come on a press. */
const FIRST_CARDS = 30;
/** From this width on, old and new lines stand side by side unless I chose otherwise. */
const SIDE_BY_SIDE = 1100;
const TONES: Record<ChangeKind, TagTone> = {
  New: 'ok',
  Changed: 'neutral',
  Renamed: 'neutral',
  Deleted: 'danger',
  'Needs a choice': 'warn',
};

/** The list is read again at most this often beside a working chat, and less often where that takes long. */
const REST_MS = 2500;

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

export function ChangesPane({
  chat,
  refreshKey,
  busy,
  onAskChat,
  onError,
  items = NO_ITEMS,
  projectName,
  onClose,
  onUndo,
  copies,
  onUndoAnswer,
}: Props) {
  const rec = useRedactor();
  const pane = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  const [allCards, setAllCards] = useState(false);
  /** What "Keep these changes?" is asked about. */
  const [keep, setKeep] = useState<{ paths: string[] | null; names: string[] } | null>(null);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  // My notes on lines, kept like the commit message below: through closing the panel or opening another chat.
  const notesKey = `nightport:draft:review:${chat.id}`;
  const [notes] = useDraft(notesKey);
  const comments = useMemo(() => readComments(notes), [notes]);
  const setComments = (change: (was: DiffComment[]) => DiffComment[]) =>
    changeDraft(notesKey, (was) => {
      const next = change(readComments(was));
      return next.length ? JSON.stringify(next) : '';
    });
  const [sendingComments, setSendingComments] = useState(false);
  const saveComment = (comment: DiffComment) =>
    setComments((prev) => [...prev.filter((c) => c.id !== comment.id), comment]);
  const deleteComment = (id: string) => setComments((prev) => prev.filter((c) => c.id !== id));
  const sendComments = async () => {
    if (rec.on || sendingComments) return;
    const submitted = new Map(comments.map((c) => [c.id, c.body]));
    const prompt = formatDiffComments(comments);
    if (!prompt) return;
    setSendingComments(true);
    try {
      const ok = await onAskChat(prompt);
      // Only clear comments whose exact submitted body is unchanged; preserve any added or edited mid-send.
      if (ok !== false) {
        setComments((prev) => prev.filter((c) => submitted.get(c.id) !== c.body));
      }
    } finally {
      setSendingComments(false);
    }
  };
  // The commit message I was writing, through closing the panel or opening another chat (useDraft.ts).
  const [message, setMessage] = useDraft(`nightport:draft:commit:${chat.id}`);
  const [all, setAll] = useState(true);
  /** On a phone: files changed that the list leaves out. Everything at once would take them along. */
  const hidden = status?.hiddenChanges === true;
  const everything = all && !hidden;
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Why this folder has no list of changes at all: not an error, and nothing to try again. */
  const [without, setWithout] = useState<NoHistoryCode | null>(null);
  /** What I had written before a draft took its place. */
  const [mine, setMine] = useState('');
  const messageNow = useRef(message);
  messageNow.current = message;
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  const chatNow = useRef<number | null>(chat.id);
  chatNow.current = chat.id;
  /** Closed, no chat is shown here: git may fail because its folder went with the chat. */
  useEffect(() => {
    chatNow.current = chat.id;
    return () => {
      chatNow.current = null;
    };
  }, [chat.id]);
  const busyNow = useRef(busy);
  busyNow.current = busy;
  /** The last error said, and of which chat: while git goes on failing the same way, it is said once. */
  const said = useRef('');
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  /** The list: one reading at a time, so an answer never covers a newer one. */
  const list = useMemo(
    () =>
      new Rested(async () => {
        try {
          const r = await api.git.status({ chatId: chat.id });
          if (chatNow.current !== chat.id) return;
          if (!r.ok && isNoHistory(r.code)) {
            said.current = '';
            setStatus(null);
            setFailed(false);
            setWithout(r.code);
            return;
          }
          setWithout(null);
          const s = await unwrap(Promise.resolve(r));
          said.current = '';
          setStatus(s);
          setFailed(false);
          const at = selectedNow.current;
          if (at && !s.files.some((f) => f.path === at)) {
            setSelected(null);
            setDiff(null);
          }
        } catch (e) {
          if (chatNow.current !== chat.id) return;
          setFailed(true);
          const what = `${chat.id}: ${String(e)}`;
          if (said.current === what) return;
          said.current = what;
          report(e);
        }
      }, REST_MS),
    [chat.id, report],
  );
  /** Asked for by me: an error is said again. */
  const load = () => {
    said.current = '';
    return list.now();
  };

  // While the chat works, with a rest between two readings; what its turn left shows at once.
  useEffect(() => {
    if (busyNow.current) list.soon();
    else void list.now();
    return () => list.stop();
  }, [list, refreshKey]);

  /** The picked file's lines, read again with each list, one reading at a time too. */
  const lines = useMemo(
    () =>
      selected === null
        ? null
        : new Rested(async () => {
            const here = () => chatNow.current === chat.id && selectedNow.current === selected;
            try {
              const d = await unwrap(api.git.diff({ chatId: chat.id, path: selected }));
              if (here()) setDiff(d);
            } catch (e) {
              if (here()) report(e);
            }
          }, 0),
    [chat.id, selected, report],
  );
  useEffect(() => {
    if (busyNow.current) lines?.soon();
    else void lines?.now();
    return () => lines?.stop();
  }, [lines, status]);

  const files = status?.files;
  const sentences = useMemo(() => changeSentences(items, files?.map((f) => f.path) ?? []), [items, files]);
  const overall = useMemo(() => overallSentence(items), [items]);
  /** What the saved copies know, where Git knows nothing. */
  const fromCopies = without && copies && copies.files.length > 0 && onUndoAnswer ? copies : null;
  const there = status !== null || fromCopies !== null;
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setWide(el.clientWidth >= SIDE_BY_SIDE));
    seen.observe(el);
    return () => seen.disconnect();
  }, [there]);
  // Files change outside of a chat too: read again when I come back to the window.
  useEffect(() => {
    const back = () => list.soon();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [list]);

  /** Shows a file's code, or puts it away again. */
  const select = (path: string) => {
    setSelected(path === selected ? null : path);
    // Never the last file's lines under this one's name.
    setDiff(null);
  };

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
    const name = rec.path(f.path, true);
    const ok = await confirmDialog({
      title: f.untracked ? `Delete the new file ${name}?` : `Throw away all changes to ${name}?`,
      body: "This can't be undone.",
      confirm: f.untracked ? 'Delete file' : 'Throw away changes',
      danger: true,
    });
    if (ok) void act(() => unwrap(api.git.discard({ chatId: chat.id, path: f.path })));
  };

  const commit = () =>
    act(async () => {
      await unwrap(api.git.commit({ chatId: chat.id, message, all: everything }));
      setMessage('');
      setMine('');
    });

  const draft = () =>
    act(async () => {
      const drafted = await unwrap(api.git.draftMessage({ chatId: chat.id }));
      if (messageNow.current.trim()) setMine(messageNow.current);
      setMessage(drafted);
    });

  // Picking files one by one means the commit is those files, not everything.
  const stage = (f: GitFile) =>
    act(async () => {
      await unwrap(api.git.stage({ chatId: chat.id, paths: [f.path], stage: !isStaged(f) }));
      setAll(false);
    });

  const merge = async () => {
    if (!status?.base) return;
    if (await confirmMerge(status.base, status.commits)) void act(() => unwrap(api.git.mergeBack({ chatId: chat.id })));
  };

  const turnOn = async () => {
    if (await confirmTurnOn(without === 'git_none')) void act(() => unwrap(api.git.startHistory({ chatId: chat.id })));
  };

  if (!status)
    return (
      <aside className="changes" ref={pane} aria-label="What changed" data-testid="changes-pane">
        <div className="change-head">
          <h2 data-testid="changes-title">
            {fromCopies
              ? `${fromCopies.files.length} ${fromCopies.files.length === 1 ? 'file' : 'files'} changed`
              : 'What changed'}
          </h2>
          {onClose && (
            <button
              type="button"
              className="change-close"
              aria-label="Close changes"
              onClick={onClose}
              data-testid="changes-close"
            >
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
        {fromCopies && (
          <CopiesChanges
            chatId={chat.id}
            copies={fromCopies}
            items={items}
            wide={wide}
            busy={busy}
            onUndo={onUndoAnswer!}
          />
        )}
        {without && (
          <NoHistory
            code={without}
            beside={fromCopies !== null}
            onTurnOn={isRemote || chat.worktreePath ? undefined : () => void turnOn()}
            working={working}
            waitFor={busy ? 'Wait until the chat has finished its turn' : undefined}
          />
        )}
        {without && !fromCopies && onUndo && (
          <Button icon="undo" disabled={busy} onClick={onUndo} testId="undo-changes">
            Undo changes
          </Button>
        )}
        {failed && <LoadFailed what="the changes" onRetry={() => void load()} />}
        {!without && !failed && <p className="change-overall">Reading what changed...</p>}
      </aside>
    );
  const nothingStaged = !everything && !status.files.some(isStaged);
  const whileBusy = 'Wait until the chat has finished its turn';
  const many = status.files.length;
  const cards = allCards ? status.files : status.files.slice(0, FIRST_CARDS);
  const names = (files: readonly GitFile[]) => files.map((f) => f.path);
  /** A renamed file is its old name too. */
  const pathsOf = (f: GitFile) => (f.origPath ? [f.origPath, f.path] : [f.path]);

  return (
    <aside className="changes" ref={pane} aria-label="What changed" data-testid="changes-pane">
      <div className="change-head">
        <h2 data-testid="changes-title">
          {many === 0 && !hidden ? 'Nothing changed' : many === 1 ? '1 file changed' : `${many} files changed`}
        </h2>
        {onClose && (
          <button
            type="button"
            className="change-close"
            aria-label="Close changes"
            onClick={onClose}
            data-testid="changes-close"
          >
            <Icon name="x" size={16} />
          </button>
        )}
      </div>
      {many > 0 && overall && !busy && (
        <p className="change-overall" data-testid="changes-overall">
          {rec.text(overall)}
        </p>
      )}
      {many === 0 && !hidden && (
        <p className="change-overall" role="status">
          {status.commits.length > 0
            ? 'Everything here is kept.'
            : 'When the AI changes a file, what it does now shows here.'}
        </p>
      )}
      {hidden && (
        <p className="hint" role="note" data-testid="hidden-changes">
          {HIDDEN_CHANGES} Review and commit them on your computer.
        </p>
      )}

      <ul className="change-cards" data-testid="change-cards">
        {cards.map((f) => {
          const kind = changeKind(f);
          const open = selected === f.path;
          const folder = f.path.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
          return (
            <li key={f.path} className="change-card" data-testid={`change-${f.path}`}>
              <Card padded>
                <div className="change-name">
                  <strong>{rec.path(baseName(f.path), true)}</strong>
                  <Tag tone={TONES[kind]}>{kind}</Tag>
                  {folder && <span className="change-folder">in {rec.path(folder, true)}</span>}
                </div>
                <p className="change-says">{rec.text(sentences.get(f.path) ?? plainSentence(f))}</p>
                <div className="change-actions">
                  <Button
                    kind="quiet"
                    size="sm"
                    aria-expanded={open}
                    aria-label={`${open ? 'Hide' : 'Show'} the code of ${rec.path(f.path, true)}`}
                    onClick={() => select(f.path)}
                    testId={`change-code-${f.path}`}
                  >
                    {open ? 'Hide the code' : 'Show the code'}
                  </Button>
                  {many > 1 && (
                    <Button
                      kind="quiet"
                      size="sm"
                      aria-label={`Keep only ${rec.path(f.path, true)}`}
                      disabled={working || busy || kind === 'Needs a choice'}
                      title={busy ? whileBusy : undefined}
                      onClick={() => setKeep({ paths: pathsOf(f), names: [f.path] })}
                      testId={`change-keep-${f.path}`}
                    >
                      Keep
                    </Button>
                  )}
                  <Button
                    kind="quiet"
                    size="sm"
                    aria-label={`Undo ${rec.path(f.path, true)}`}
                    disabled={working || busy}
                    title={busy ? whileBusy : undefined}
                    onClick={() => void discard(f)}
                    testId={`change-undo-${f.path}`}
                  >
                    Undo
                  </Button>
                </div>
                {open &&
                  diff &&
                  (rec.on ? (
                    <p className="change-small" data-testid="diff-recording-hidden">
                      The code is hidden while Recording mode is on.
                    </p>
                  ) : (
                    <DiffView
                      diff={diff}
                      path={f.path}
                      wide={wide}
                      comments={comments}
                      onSaveComment={saveComment}
                      onDeleteComment={deleteComment}
                    />
                  ))}
              </Card>
            </li>
          );
        })}
      </ul>
      {many > cards.length && (
        <Button onClick={() => setAllCards(true)} testId="changes-all">
          Show the other {many - cards.length} files
        </Button>
      )}
      {status.filtersOff && (
        <p className="change-small" data-testid="filters-off">
          {filtersOffNote(status.filtersOff)}
        </p>
      )}

      {comments.length > 0 && !rec.on && (
        <div className="diff-review-bar" data-testid="diff-review-bar">
          <span>
            {comments.length} review {comments.length === 1 ? 'comment' : 'comments'} ready
          </span>
          <div className="row-actions">
            <button
              type="button"
              className="ghost small"
              disabled={sendingComments}
              onClick={() => setComments(() => [])}
            >
              Clear
            </button>
            <button
              type="button"
              className="small"
              disabled={busy || sendingComments}
              title={busy ? whileBusy : 'Send all review comments to this chat'}
              onClick={() => void sendComments()}
              data-testid="send-diff-comments"
            >
              Send {comments.length} {comments.length === 1 ? 'comment' : 'comments'} to chat
            </button>
          </div>
        </div>
      )}

      <div className="change-main">
        {many > 0 && (
          <Button
            kind="main"
            icon="check"
            fullWidth
            disabled={working || busy}
            title={busy ? whileBusy : undefined}
            onClick={() =>
              setKeep({ paths: hidden ? status.files.flatMap(pathsOf) : null, names: names(status.files) })
            }
            testId="keep-changes"
          >
            Keep changes
          </Button>
        )}
        {onUndo && (
          <Button
            icon="undo"
            fullWidth
            disabled={working || busy}
            title={busy ? whileBusy : undefined}
            onClick={onUndo}
            testId="undo-changes"
          >
            Undo changes
          </Button>
        )}
      </div>

      {status.isWorktree && status.base && status.commits.length > 0 && (
        <div className="merge-box">
          <p className="change-small">
            This chat works in a copy of its own. What you kept here is not in {rec.name(status.base)} yet.
          </p>
          <Button
            icon="branch"
            disabled={working || busy || hidden}
            title={
              busy
                ? whileBusy
                : hidden
                  ? 'Review the changes that are not listed here on your computer first'
                  : undefined
            }
            onClick={() => void merge()}
            testId="merge-back"
          >
            Put it into {rec.name(status.base)}
          </Button>
        </div>
      )}

      <Fold summary="For people who know Git" testId="changes-git">
        <div className="change-git">
          <div className="changes-head">
            <div>
              <div className="branch-name">
                <Icon name="branch" size={14} />
                <span className="label mono">{rec.name(status.branch)}</span>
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
              <div className="row-actions">
                {status.isWorktree && (
                  <button
                    type="button"
                    className="secondary small"
                    disabled={working}
                    data-testid="link-worktree-deps"
                    onClick={() =>
                      void act(async () => {
                        const ok = await confirmDialog({
                          title: 'Link shared dependencies from the main checkout?',
                          body: 'This creates a writable folder link into your main project dependency folder (such as node_modules) so you do not have to reinstall. Changes written inside that linked folder affect the main checkout.',
                          confirm: 'Link shared folder',
                          cancel: 'Cancel',
                        });
                        if (!ok) return;
                        const res = await unwrap(api.chats.linkWorktreeDeps({ chatId: chat.id }));
                        if (res.linkedDirs.length === 0) {
                          onError(
                            res.refused
                              ? `Not linked: ${res.refused}. Install the dependencies in this folder instead.`
                              : 'The main project folder has no installed dependencies to link. Install them in this folder instead.',
                          );
                        }
                      })
                    }
                  >
                    Link from main repo
                  </button>
                )}
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => onAskChat(`Run \`${status.installHint}\` in this folder to install dependencies.`)}
                >
                  Ask the chat to run {status.installHint}
                </button>
              </div>
            </div>
          )}

          <div className="section-title">
            <span>
              Changed files <span className="count">{status.files.length}</span>
            </span>
          </div>
          <ul className="file-list" data-testid="changed-files">
            {status.files.map((f) => (
              <li key={f.path}>
                <span className="row-main" title={f.origPath ? `${f.origPath} -> ${f.path}` : f.path}>
                  <span className={`file-status s-${f.untracked ? 'new' : f.index !== ' ' ? f.index : f.worktree}`}>
                    {fileLabel(f)}
                  </span>
                  <span className="label mono">{rec.path(f.path, true)}</span>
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
                </span>
                <button type="button" className="ghost small" disabled={working} onClick={() => void stage(f)}>
                  {isStaged(f) ? 'Unstage' : 'Stage'}
                </button>
                <button
                  type="button"
                  className="ghost small danger"
                  disabled={working || busy}
                  title={busy ? whileBusy : undefined}
                  onClick={() => discard(f)}
                >
                  Discard
                </button>
              </li>
            ))}
            {status.files.length === 0 && !hidden && <li className="hint">Nothing changed.</li>}
          </ul>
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
                <input
                  type="checkbox"
                  checked={everything}
                  disabled={hidden}
                  title={hidden ? 'Stage the files you want one by one: some changes are not listed here' : undefined}
                  onChange={(e) => setAll(e.target.checked)}
                />{' '}
                Stage everything first
              </label>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={working || busy}
                  title={busy ? whileBusy : undefined}
                  onClick={() => void draft()}
                  data-testid="draft-message"
                >
                  Draft with Claude
                </button>
                {mine && mine !== message && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setMessage(mine);
                      setMine('');
                    }}
                    data-testid="draft-undo"
                  >
                    Put back what I wrote
                  </button>
                )}
                <button
                  type="button"
                  disabled={working || busy || !message.trim() || nothingStaged}
                  title={
                    busy
                      ? whileBusy
                      : nothingStaged
                        ? 'Stage a file first, or tick Stage everything first'
                        : !message.trim()
                          ? 'Write a commit message first'
                          : undefined
                  }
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
            </div>
          )}

          <PullRequestBox
            key={chat.id}
            chat={chat}
            status={status}
            busy={busy}
            refreshKey={refreshKey}
            onAskChat={onAskChat}
            onError={onError}
          />
        </div>
      </Fold>

      {keep && (
        <KeepDialog
          chat={chat}
          projectName={projectName}
          paths={keep.paths}
          names={keep.names}
          suggested={noteFrom((keep.names.length === 1 ? sentences.get(keep.names[0]!) : null) ?? overall)}
          onClose={() => setKeep(null)}
          onKept={() => {
            setKeep(null);
            void load();
          }}
        />
      )}
    </aside>
  );
}
