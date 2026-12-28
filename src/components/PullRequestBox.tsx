// The chat's pull request, at the end of the Changes panel: opening one, how its checks and reviews stand,
// and sending what failed or was asked for back to the chat. GitHub is asked through gh (electron/pull-requests.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Chat, GitStatus, PrCheck, PrComment, PullRequest, PullRequestView } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { useDraft } from './useDraft';
import './pull-request.css';

interface Props {
  chat: Chat;
  status: GitStatus;
  busy: boolean;
  refreshKey: string;
  onAskChat(text: string): void;
  onError(message: string): void;
}

/** While checks run, GitHub is asked again this often. */
const WATCH_MS = 30_000;

const STATE: Record<PullRequest['state'], { words: string; badge: string }> = {
  open: { words: 'Open', badge: 'done' },
  draft: { words: 'Draft', badge: '' },
  merged: { words: 'Merged', badge: 'working' },
  closed: { words: 'Closed', badge: 'error' },
};

const REVIEW: Record<NonNullable<PullRequest['review']>, string> = {
  approved: 'Approved',
  changes: 'Changes asked for',
  needed: 'Waiting for a review',
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How the checks stand, in words: what failed first. */
export function checksInWords(checks: PrCheck[]): string {
  const n = (state: PrCheck['state']) => checks.filter((c) => c.state === state).length;
  if (!checks.length) return 'No checks';
  if (n('passed') === checks.length)
    return checks.length === 1 ? 'The check passed' : `All ${checks.length} checks passed`;
  const parts = [
    n('failed') && `${n('failed')} failed`,
    n('running') && `${n('running')} running`,
    n('passed') && `${n('passed')} passed`,
  ];
  return `Checks: ${parts.filter(Boolean).join(', ')}`;
}

const sentKey = (chatId: number) => `nightport:pr-sent:${chatId}`;

function readSent(chatId: number): Set<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(sentKey(chatId)) ?? '[]');
    return new Set(Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Picked to begin with: what the chat hasn't had yet, from people who may write to the repository. */
export function pickedAtFirst(pr: PullRequest, sent: ReadonlySet<string>): string[] {
  return [
    ...pr.checks.filter((c) => c.state === 'failed'),
    ...pr.comments.filter((c) => c.insider && !c.outdated),
  ].flatMap((x) => (sent.has(x.id) ? [] : [x.id]));
}

export function PullRequestBox({ chat, status, busy, refreshKey, onAskChat, onError }: Props) {
  const [view, setView] = useState<PullRequestView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [working, setWorking] = useState<'open' | 'push' | 'draft' | 'send' | null>(null);
  const [form, setForm] = useState(false);
  const [title, setTitle] = useDraft(`nightport:draft:pr-title:${chat.id}`);
  const [body, setBody] = useDraft(`nightport:draft:pr-body:${chat.id}`);
  const [asDraft, setAsDraft] = useState(false);
  const [sent, setSent] = useState(() => readSent(chat.id));
  /** What I ticked or unticked myself; the rest follows pickedAtFirst. */
  const [mine, setMine] = useState<Record<string, boolean>>({});
  const here = useRef(true);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const load = useCallback(async () => {
    try {
      const v = await unwrap(api.git.pullRequest({ chatId: chat.id }));
      if (!here.current) return;
      setView(v);
      setFailed(null);
    } catch (e) {
      if (here.current) setFailed(e instanceof Error ? e.message : String(e));
    }
  }, [chat.id]);

  // Asked when the panel opens, and after a turn that moved the branch: not at every file a chat writes.
  const tip = `${status.branch}:${status.commits[0]?.sha ?? ''}`;
  useEffect(() => {
    here.current = true;
    if (!busy) void load();
    return () => {
      here.current = false;
    };
  }, [load, tip, busy, busy ? '' : refreshKey]);

  const pr = view?.kind === 'ready' ? view.pr : null;
  const live = pr?.state === 'open' || pr?.state === 'draft';
  const running = live && pr.checks.some((c) => c.state === 'running');
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      if (!document.hidden) void load();
    }, WATCH_MS);
    return () => window.clearInterval(t);
  }, [running, load]);

  if (!view)
    return failed ? (
      <section className="pr-box" data-testid="pull-request">
        <Head onRefresh={() => void load()} />
        <p className="pr-note">{failed}</p>
      </section>
    ) : null;
  if (view.kind === 'no-github' || view.kind === 'no-branch') return null;
  if (view.kind !== 'ready')
    return (
      <section className="pr-box" data-testid="pull-request">
        <Head onRefresh={() => void load()} />
        <p className="pr-note">
          {view.kind === 'missing' ? (
            <>
              Nightport opens pull requests with GitHub's own program, <code>gh</code>.{' '}
              <a href="https://cli.github.com" target="_blank" rel="noreferrer">
                Get it from GitHub
              </a>
              , sign in with <code>gh auth login</code>, then refresh.
            </>
          ) : (
            <>
              Sign in to GitHub first: run <code>gh auth login</code> in a terminal, then refresh.
            </>
          )}
        </p>
      </section>
    );

  const act = async (what: NonNullable<typeof working>, fn: () => Promise<unknown>) => {
    setWorking(what);
    try {
      await fn();
    } catch (e) {
      report(e);
    } finally {
      if (here.current) setWorking(null);
    }
  };
  const publicWords = view.isPrivate ? 'private' : 'public';
  const uncommitted = status.files.length;
  const nothingYet = status.base !== null && status.commits.length === 0;
  const whileBusy = 'Wait until the chat has finished its turn';

  const openForm = () => {
    if (!title.trim()) setTitle(status.commits.length === 1 ? status.commits[0]!.subject : chat.title);
    if (!body.trim() && status.commits.length > 1)
      setBody(
        [...status.commits]
          .reverse()
          .map((c) => `- ${c.subject}`)
          .join('\n'),
      );
    setForm(true);
  };

  const open = async () => {
    const ok = await confirmDialog({
      title: `Open a pull request in ${view.repo}?`,
      body:
        `This pushes ${view.branch} to ${view.head} and asks to merge it into ${view.base}. ` +
        (view.isPrivate && view.headPrivate
          ? 'The repository is private.'
          : 'The repository is public: anyone can read the code and this text.'),
      lists: status.commits.length ? [{ label: 'Commits', items: status.commits.map((c) => c.subject) }] : undefined,
      confirm: 'Push and open pull request',
    });
    if (!ok) return;
    await act('open', async () => {
      await unwrap(
        api.git.openPullRequest({ chatId: chat.id, repo: view.repo, title: title.trim(), body, draft: asDraft }),
      );
      setForm(false);
      setTitle('');
      setBody('');
      await load();
    });
  };

  const push = async () => {
    const ok = await confirmDialog({
      title: `Push ${view.branch} to ${view.head}?`,
      body: `The new commits go into the pull request${view.isPrivate ? '' : ', where anyone can read them'}.`,
      confirm: 'Push commits',
    });
    if (ok)
      await act('push', async () => {
        await unwrap(api.git.pushBranch({ chatId: chat.id, repo: view.repo }));
        await load();
      });
  };

  const canOpen = !view.isMain && !live && (!pr || view.unpushed);
  const first = new Set(pr ? pickedAtFirst(pr, sent) : []);
  const isPicked = (id: string) => mine[id] ?? first.has(id);
  const toggle = (id: string) => setMine((m) => ({ ...m, [id]: !isPicked(id) }));
  const bad = live ? pr.checks.filter((c) => c.state === 'failed') : [];
  const comments = live ? pr.comments : [];
  const checks = bad.map((c) => c.id).filter(isPicked);
  const said = comments.map((c) => c.id).filter(isPicked);
  const picked = checks.length + said.length;

  const send = () =>
    act('send', async () => {
      const text = await unwrap(api.git.pullRequestFeedback({ chatId: chat.id, checks, comments: said }));
      onAskChat(text);
      const now = new Set([...sent, ...checks, ...said]);
      setSent(now);
      setMine({});
      try {
        localStorage.setItem(sentKey(chat.id), JSON.stringify([...now].slice(-500)));
      } catch {
        // Full storage: they are only ticked again next time.
      }
    });

  return (
    <section className="pr-box" data-testid="pull-request" aria-label="Pull request">
      <Head onRefresh={() => void load()} state={pr ? STATE[pr.state] : undefined} />
      {failed && <p className="pr-note">{failed}</p>}

      {pr && (
        <div className="pr-top">
          <a className="pr-title" href={pr.url} target="_blank" rel="noreferrer" data-testid="pr-link">
            {pr.title} <span className="pr-number">#{pr.number}</span>
          </a>
          <p className="pr-note" data-testid="pr-summary">
            {[`Into ${pr.base}`, live && checksInWords(pr.checks), live && pr.review && REVIEW[pr.review]]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      )}

      {live && pr.conflicts && (
        <div className="hint-box">
          This branch conflicts with {pr.base}.
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            title={busy ? whileBusy : undefined}
            onClick={() =>
              onAskChat(
                `The pull request conflicts with ${pr.base}. Fetch, merge the remote's ${pr.base} into this branch, resolve the conflicts so both changes keep working, run the tests and commit. I push it myself.`,
              )
            }
          >
            Ask the chat to resolve it
          </button>
        </div>
      )}

      {bad.length > 0 && (
        <ul className="pr-items" aria-label="Failed checks">
          {bad.map((c) => (
            <li key={c.id}>
              <label>
                <input type="checkbox" checked={isPicked(c.id)} onChange={() => toggle(c.id)} />
                <span className="pr-item">
                  <span className="pr-who">
                    <span className="pr-failed">Failed</span> {c.name}
                    {sent.has(c.id) && <span className="pr-sent">Sent to the chat</span>}
                  </span>
                  {c.detail && <span className="pr-said">{c.detail}</span>}
                </span>
              </label>
              {c.url && <Out href={c.url} what={`${c.name} on GitHub`} />}
            </li>
          ))}
        </ul>
      )}

      {comments.length > 0 && (
        <ul className="pr-items" aria-label="Comments" data-testid="pr-comments">
          {comments.map((c) => (
            <li key={c.id}>
              <label>
                <input type="checkbox" checked={isPicked(c.id)} onChange={() => toggle(c.id)} />
                <Said comment={c} sent={sent.has(c.id)} />
              </label>
              {c.url && <Out href={c.url} what={`${c.author}'s comment on GitHub`} />}
            </li>
          ))}
        </ul>
      )}

      {(bad.length > 0 || comments.length > 0) && (
        <button
          type="button"
          className="pr-main"
          disabled={!picked || busy || working !== null}
          title={busy ? whileBusy : !picked ? 'Tick a check or a comment first' : undefined}
          onClick={() => void send()}
          data-testid="pr-send"
        >
          {working === 'send'
            ? 'Getting the logs'
            : picked
              ? `Send ${count(picked, 'item')} to the chat`
              : 'Send to the chat'}
        </button>
      )}

      {live && view.unpushed && !isRemote && (
        <button
          type="button"
          className="secondary pr-main"
          disabled={busy || working !== null}
          title={busy ? whileBusy : undefined}
          onClick={() => void push()}
          data-testid="pr-push"
        >
          {working === 'push' ? 'Pushing' : 'Push new commits'}
        </button>
      )}

      {view.isMain && !pr && (
        <p className="pr-note">
          {view.branch} is the main branch. Start a chat in its own worktree, or ask this one to make a branch, to open
          a pull request.
        </p>
      )}
      {canOpen && isRemote && <p className="pr-note">Open the pull request from Nightport on your computer.</p>}
      {canOpen && !isRemote && !form && (
        <button
          type="button"
          className="secondary pr-main"
          disabled={nothingYet}
          title={nothingYet ? 'Commit something here first' : undefined}
          onClick={openForm}
          data-testid="pr-new"
        >
          {pr ? 'Open another pull request' : 'Open a pull request'}
        </button>
      )}
      {canOpen && !isRemote && form && (
        <form
          className="pr-form"
          onSubmit={(e) => {
            e.preventDefault();
            void open();
          }}
        >
          <label className="pr-field">
            <span>Title</span>
            <input
              className="text-input"
              value={title}
              maxLength={250}
              onChange={(e) => setTitle(e.target.value)}
              data-testid="pr-title"
            />
          </label>
          <label className="pr-field">
            <span>Description</span>
            <textarea
              rows={5}
              value={body}
              maxLength={20_000}
              onChange={(e) => setBody(e.target.value)}
              data-testid="pr-body"
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={asDraft} onChange={(e) => setAsDraft(e.target.checked)} /> Open it as a
            draft
          </label>
          <p className="pr-note" data-testid="pr-target">
            Goes to {view.repo} ({publicWords}), into {view.base}.
            {uncommitted > 0 && ` ${count(uncommitted, 'changed file')} not committed yet will be left out.`}
          </p>
          <div className="row-actions">
            <button
              type="submit"
              disabled={!title.trim() || busy || working !== null}
              title={busy ? whileBusy : !title.trim() ? 'Write a title first' : undefined}
              data-testid="pr-open"
            >
              {working === 'open' ? 'Opening' : 'Open pull request'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={working !== null}
              onClick={() =>
                void act('draft', async () => {
                  const d = await unwrap(api.git.draftPullRequest({ chatId: chat.id }));
                  setTitle(d.title);
                  setBody(d.body);
                })
              }
              data-testid="pr-draft"
            >
              {working === 'draft' ? 'Drafting' : 'Draft with Claude'}
            </button>
            <button type="button" className="ghost" onClick={() => setForm(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Head({ onRefresh, state }: { onRefresh(): void; state?: { words: string; badge: string } }) {
  return (
    <div className="pr-head">
      <h3>Pull request</h3>
      {state && (
        <span className={`badge ${state.badge}`} data-testid="pr-state">
          {state.words}
        </span>
      )}
      <button type="button" className="ghost small" onClick={onRefresh} aria-label="Refresh the pull request">
        <Icon name="refresh" size={13} />
        Refresh
      </button>
    </div>
  );
}

function Out({ href, what }: { href: string; what: string }) {
  return (
    <a
      className="pr-out"
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${what}`}
      title={`Open ${what}`}
    >
      <Icon name="external" size={13} />
    </a>
  );
}

function Said({ comment: c, sent }: { comment: PrComment; sent: boolean }) {
  return (
    <span className="pr-item">
      <span className="pr-who">
        {c.author}
        {!c.insider && <span className="pr-sent">Not a collaborator</span>}
        {c.asksChanges && <span className="pr-failed">Asked for changes</span>}
        {sent && <span className="pr-sent">Sent to the chat</span>}
      </span>
      {c.path && (
        <span className="pr-where mono">
          {c.path}
          {c.line ? `:${c.line}` : ''}
          {c.outdated ? ' (older version)' : ''}
        </span>
      )}
      {c.body && <span className="pr-said">{c.body}</span>}
    </span>
  );
}
