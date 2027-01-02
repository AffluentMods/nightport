import { useEffect, useState } from 'react';
import type { Chat, GitCommit } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { putToSleep } from '../sleep';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

// A chat that works on its own copy (a worktree) says so above the messages, with what can happen to
// that work: look at it, merge it into the branch it came from, or discard it. Only while there is any.

/** Asks before a merge, naming the branch and every commit. */
export function confirmMerge(base: string, commits: readonly GitCommit[]): Promise<boolean> {
  return confirmDialog({
    title: `Merge into ${base}?`,
    body: 'Fast-forward only. Nothing is pushed.',
    lists: [{ label: 'Commits', items: commits.map((c) => `${c.sha.slice(0, 7)} ${c.subject}`) }],
    confirm: `Merge into ${base}`,
  });
}

/** Said on a phone in place of the names of changed files that may hold a key (GitStatus.hiddenChanges). */
export const HIDDEN_CHANGES = "Some changes aren't listed on a phone, because they may hold a key or a sign-in.";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function CopyBar({
  chat,
  base,
  files,
  busy,
  onReview,
  onChanged,
  onError,
}: {
  chat: Chat;
  /** The branch the copy was made from, and merges back into. */
  base: string;
  /** How many files it changed since. */
  files: number;
  busy: boolean;
  onReview(): void;
  onChanged(): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [working, setWorking] = useState(false);
  const [sleptNote, setSleptNote] = useState<string | null>(null);
  useEffect(() => {
    if (busy) setSleptNote(null);
  }, [busy]);
  const act = async (fn: () => Promise<void>) => {
    setWorking(true);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
      onChanged();
    }
  };

  const sleep = () =>
    act(async () => {
      const done = await putToSleep(chat.id);
      if (!done) return;
      const n = done.terminalsClosed;
      setSleptNote(
        n > 0 ? `Asleep: ${count(n, 'terminal')} closed. A message wakes it.` : 'Asleep. A message wakes it.',
      );
    });

  const merge = () =>
    act(async () => {
      const status = await unwrap(api.git.status({ chatId: chat.id }));
      const hidden = status.hiddenChanges === true;
      if (status.files.length > 0 || hidden) {
        // Only commits merge: what isn't committed would stay behind without a word.
        const look = await confirmDialog({
          title: `Commit first, then merge into ${base}`,
          body: [
            status.files.length > 0 &&
              `${status.files.length === 1 ? "1 file isn't" : `${status.files.length} files aren't`} committed yet, and only commits are merged. Changes has the box for it, and can write the message for you.`,
            hidden &&
              `${HIDDEN_CHANGES} They aren't committed yet, and only commits are merged. Review them on your computer first.`,
          ]
            .filter(Boolean)
            .join(' '),
          lists: status.files.length > 0 ? [{ label: 'Not committed', items: status.files.map((f) => f.path) }] : [],
          confirm: 'Show the changes',
        });
        if (look) onReview();
        return;
      }
      if (await confirmMerge(base, status.commits)) await unwrap(api.git.mergeBack({ chatId: chat.id }));
    });

  const discard = () =>
    act(async () => {
      const changed = await unwrap(api.git.copyFiles({ chatId: chat.id }));
      const ok = await confirmDialog({
        title: `Discard everything this chat changed?`,
        body: `Its files go back to how ${base} is now. A checkpoint is saved first, so you can put them back with Undo to an earlier point until this chat is archived.`,
        lists: [
          {
            label: count(changed.length, 'file'),
            items: changed.map((f) => (f.added === null ? f.path : `${f.path} (+${f.added}, -${f.removed ?? 0})`)),
          },
        ],
        confirm: 'Save a checkpoint and discard',
        cancel: 'Keep the changes',
        danger: true,
      });
      if (ok) await unwrap(api.git.discardCopy({ chatId: chat.id }));
    });

  const wait = busy ? 'Wait until the chat has finished its turn' : undefined;
  return (
    <div className="copy-bar" role="group" aria-label="This chat's copy" data-testid="copy-bar">
      <Icon name="branch" size={14} />
      <span className="copy-bar-words">
        Works on its own copy. <strong>{count(files, 'file')} changed</strong>, not in {rec.name(base)} yet.
        {sleptNote && <span className="copy-bar-slept"> · {sleptNote}</span>}
      </span>
      <div className="copy-bar-actions">
        <button
          type="button"
          className="ghost small"
          disabled={busy || working}
          title={wait ?? "Frees memory: closes this chat's model session and terminals. Its files and messages stay."}
          onClick={() => void sleep()}
          data-testid="copy-sleep"
        >
          Sleep copy
        </button>
        <button type="button" className="ghost small" onClick={onReview} data-testid="copy-review">
          Review changes
        </button>
        <button
          type="button"
          className="secondary small"
          disabled={busy || working}
          title={wait}
          onClick={() => void merge()}
          data-testid="copy-merge"
        >
          Merge into {rec.name(base)}
        </button>
        <button
          type="button"
          className="ghost small danger"
          disabled={busy || working}
          title={wait}
          onClick={() => void discard()}
          data-testid="copy-discard"
        >
          Discard changes
        </button>
      </div>
    </div>
  );
}
