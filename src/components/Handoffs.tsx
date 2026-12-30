import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Chat, Handoff, ProviderId, TierEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { lineDiff } from '../diff';
import { formatWhen } from '../format';
import { confirmDiscard } from './ConfirmDialog';
import { Icon, MODEL_NAMES, ModelTag, type ModelId } from './Icon';
import { Select } from './Select';

// Approved handoffs (Phase 10.4): a model proposes, and only I send, as my own message.

const report = (onError: (m: string) => void) => (e: unknown) => onError(e instanceof Error ? e.message : String(e));

/** The editor's state: what I'll send, and whether I've vouched for the model's lines. */
/** What I changed in a draft I haven't sent yet, kept while I look at another page. */
const rewritten = new Map<string, string>();

export function useReview(draft: string, key?: string) {
  const [text, setTextNow] = useState(() => (key && rewritten.get(key)) || draft);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setTextNow((key && rewritten.get(key)) || draft);
    setConfirmed(false);
  }, [draft, key]);
  const setText = (next: string) => {
    setTextNow(next);
    if (!key) return;
    if (next.trim() && next !== draft) rewritten.set(key, next);
    else rewritten.delete(key);
  };
  const edited = text.trim() !== draft.trim();
  return { text, setText, confirmed, setConfirmed, edited, ready: Boolean(text.trim()) && (edited || confirmed) };
}

/**
 * The review editor, shared by handoffs and second opinions: the full draft in an editor, every line
 * the model wrote marked until I edit or confirm it, a diff of my changes, and Send as me.
 */
export function ReviewEditor({
  author,
  draft,
  review,
  target,
  sending,
  onSend,
  children,
}: {
  author: ModelId;
  draft: string;
  review: ReturnType<typeof useReview>;
  /** Where it goes, in words ("Claude: Fix the uploader"), or null until picked. */
  target: string | null;
  sending: boolean;
  onSend(): void;
  /** Extra actions beside Send (Reject, Cancel). */
  children?: ReactNode;
}) {
  const { text, setText, confirmed, setConfirmed, edited, ready } = review;
  const lines = useMemo(() => lineDiff(draft, text), [draft, text]);
  const name = MODEL_NAMES[author];
  const vouch = `This will be sent to ${target ?? 'the chat you pick'} as your message. You are vouching for every line.`;
  return (
    <div className="review-editor">
      {!edited && !confirmed && (
        <div className="hint-box review-hint" role="status" data-testid="review-unconfirmed">
          Everything below was written by {name}. Edit it, or read it and confirm it, before you send it as yours.
        </div>
      )}
      <textarea
        className="text-input review-text"
        rows={14}
        value={text}
        spellCheck={false}
        aria-label="What you'll send"
        onChange={(e) => setText(e.target.value)}
        data-testid="review-text"
      />
      <label className="check">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          data-testid="review-confirm"
        />
        I've read every line, and I vouch for what {name} wrote
      </label>
      <div className="review-diff" aria-label="What changes from the draft" data-testid="review-diff">
        {lines.map((l, i) => (
          <div
            key={i}
            className={`diff-line ${l.kind === 'same' ? (confirmed ? 'mine' : 'model') : l.kind}`}
            data-kind={l.kind === 'same' ? (confirmed ? 'mine' : 'model') : l.kind}
          >
            <span className="diff-mark" aria-hidden="true">
              {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ''}
            </span>
            <span className="diff-who">
              {l.kind === 'same' ? (confirmed ? 'you' : name) : l.kind === 'add' ? 'you' : 'removed'}
            </span>
            <span className="diff-text">{l.text || ' '}</span>
          </div>
        ))}
      </div>
      <div className="row-actions review-actions">
        <button
          type="button"
          disabled={!ready || !target || sending}
          onClick={onSend}
          aria-describedby="review-vouch"
          data-testid="review-send"
        >
          <Icon name="send" size={14} />
          Send as me
        </button>
        {children}
      </div>
      <p className="review-vouch" id="review-vouch" data-testid="review-vouch">
        {vouch}
      </p>
    </div>
  );
}

/** The Handoffs page: drafts waiting for me, then the ones I decided. */
/**
 * Work a model wants to pass on to a stronger one, waiting for my yes. It sits in Needs you: it is
 * one more thing that waits on me. Shows nothing at all when there has never been one.
 */
export function HandoffsSection({ onOpen, onError }: { onOpen(id: number): void; onError(message: string): void }) {
  const [list, setList] = useState<Handoff[]>([]);
  const load = useCallback(() => {
    unwrap(api.handoffs.list({})).then(setList).catch(report(onError));
  }, [onError]);
  useEffect(() => {
    load();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'handoffs') load();
    });
  }, [load]);
  // Project names for the cards' badges.
  const [projects, setProjects] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    unwrap(api.projects.list())
      .then((l) => setProjects(new Map(l.map((p) => [p.id, p.name]))))
      .catch(() => undefined);
  }, []);
  const dismiss = (id: number) => void unwrap(api.handoffs.reject({ id })).then(load).catch(report(onError));
  const waiting = list.filter((h) => h.status === 'draft');
  const decided = list.filter((h) => h.status !== 'draft').slice(0, 30);
  if (!waiting.length && !decided.length) return null;
  return (
    <>
      <h2>
        Work to pass on <span className="count">{waiting.length}</span>
      </h2>
      <p className="small-label">
        A model thinks this job needs a stronger one. Read what it wrote, change it if you like, and send it as your own
        message, or turn it down. Nothing moves until you do.
      </p>
      <ul className="notes needs-list" data-testid="handoffs-waiting">
        {waiting.length === 0 && <li className="muted">Nothing is waiting to be passed on.</li>}
        {waiting.map((h) => (
          <HandoffRow key={h.id} h={h} project={projects.get(h.projectId)} onOpen={onOpen} onDismiss={dismiss} />
        ))}
      </ul>
      {decided.length > 0 && (
        <details className="handoffs-decided">
          <summary>
            Earlier ones <span className="count">{decided.length}</span>
          </summary>
          <ul className="notes needs-list" data-testid="handoffs-decided">
            {decided.map((h) => (
              <HandoffRow key={h.id} h={h} project={projects.get(h.projectId)} onOpen={onOpen} onDismiss={dismiss} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The same list on a page of its own (the command palette still opens it). */
export function HandoffsPane({ onOpen, onError }: { onOpen(id: number): void; onError(message: string): void }) {
  return (
    <section className="settings" data-testid="handoffs-pane">
      <div className="page">
        <h1>Work to pass on</h1>
        <HandoffsSection onOpen={onOpen} onError={onError} />
      </div>
    </section>
  );
}

const STATUS: Record<Handoff['status'], string> = {
  draft: 'Waiting',
  sent: 'Sent',
  rejected: 'Turned down',
  expired: 'Expired',
};

function HandoffRow({
  h,
  project,
  onOpen,
  onDismiss,
}: {
  h: Handoff;
  project?: string;
  onOpen(id: number): void;
  onDismiss?(id: number): void;
}) {
  const rec = useRedactor();
  const to = h.targetProvider ? MODEL_NAMES[h.targetProvider] : 'a stronger model';
  return (
    <li className="handoff-card" data-testid={`handoff-${h.id}`}>
      {/* Who passes it to whom, where, and when, at a glance. */}
      <div className="handoff-route">
        <span className="handoff-pill" data-testid={`handoff-route-${h.id}`}>
          {MODEL_NAMES[h.proposer]} <span aria-label="to">&rarr;</span>{' '}
          {h.targetProvider ? MODEL_NAMES[h.targetProvider] : 'Stronger model'}
        </span>
        {project && <span className="handoff-project">{rec.name(project)}</span>}
        <time className="handoff-when">{formatWhen(h.createdAt)}</time>
      </div>
      <div className="handoff-head">
        <strong className="handoff-summary">{rec.text(h.summary)}</strong>
        {/* A waiting one is under "waiting" already: only an earlier one says how it ended. */}
        {h.status !== 'draft' && <span className={`badge handoff-status ${h.status}`}>{STATUS[h.status]}</span>}
      </div>
      <div className="small-label handoff-meta">
        <ModelTag provider={h.proposer} /> in "{rec.name(h.chatTitle)}" wants {to} to take this,{' '}
        {formatWhen(h.createdAt).toLowerCase()}
      </div>
      <div className="row-actions">
        {/* Sending goes through the review: the text goes out as my own message, so I read and vouch for
            it there (and can edit it). Dismiss turns it down here. */}
        <button
          type="button"
          className={h.status === 'draft' ? '' : 'secondary'}
          onClick={() => onOpen(h.id)}
          data-testid={`review-handoff-${h.id}`}
        >
          {h.status === 'draft' ? 'Review and send' : 'Open'}
        </button>
        {h.status === 'draft' && onDismiss && (
          <button
            type="button"
            className="secondary"
            onClick={() => onDismiss(h.id)}
            data-testid={`dismiss-handoff-${h.id}`}
          >
            Dismiss
          </button>
        )}
      </div>
    </li>
  );
}

/** The review screen for one handoff: pick the chat, edit or confirm, Send as me, or Reject. */
export function HandoffReview({
  id,
  onOpenChat,
  onChanged,
  onError,
}: {
  id: number;
  onOpenChat(projectId: number, chatId: number, messageId?: number): void;
  onChanged(): void;
  onError(message: string): void;
}) {
  const [data, setData] = useState<{ handoff: Handoff; question: string | null; targets: Chat[] } | null>(null);
  const [tierMap, setTierMap] = useState<TierEntry[]>([]);
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);
  const fail = report(onError);
  const rec = useRedactor();
  useEffect(() => {
    unwrap(api.handoffs.get({ id }))
      .then((d) => {
        setData(d);
        setTarget(d.targets[0] ? `chat:${d.targets[0].id}` : '');
      })
      .catch(fail);
    unwrap(api.tiers.list()).then(setTierMap).catch(fail);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const review = useReview(data?.handoff.draft ?? '', data ? `handoff:${id}` : undefined);
  if (!data) return null;
  const h = data.handoff;
  const newModels = tierMap.filter((t) => t.tier === h.targetTier && t.enabled).map((t) => t.provider as ProviderId);
  const targetLabel = target.startsWith('chat:')
    ? (() => {
        const c = data.targets.find((t) => `chat:${t.id}` === target);
        return c ? `${MODEL_NAMES[c.provider]} in "${rec.name(c.title)}"` : null;
      })()
    : target.startsWith('new:')
      ? `a new ${MODEL_NAMES[target.slice(4) as ProviderId]} chat`
      : null;

  const send = () => {
    setSending(true);
    const where = target.startsWith('chat:')
      ? { targetChatId: Number(target.slice(5)) }
      : { newChatProvider: target.slice(4) as ProviderId };
    unwrap(api.handoffs.send({ id, text: review.text, confirmed: review.confirmed, ...where }))
      .then((r) => {
        rewritten.delete(`handoff:${id}`);
        onChanged();
        onOpenChat(h.projectId, r.chatId);
      })
      .catch(fail)
      .finally(() => setSending(false));
  };
  const reject = () =>
    unwrap(api.handoffs.reject({ id }))
      .then((r) => {
        setData({ ...data, handoff: r });
        onChanged();
      })
      .catch(fail);

  return (
    <section className="settings" data-testid="handoff-review">
      <div className="page">
        <h1>{rec.text(h.summary)}</h1>
        <p className="page-intro">
          <ModelTag provider={h.proposer} /> proposed this in "{rec.name(h.chatTitle)}",{' '}
          {formatWhen(h.createdAt).toLowerCase()}, for Tier {h.targetTier}
          {h.targetProvider ? ` (${MODEL_NAMES[h.targetProvider]})` : ''}.{' '}
          <button
            type="button"
            className="link"
            onClick={() => onOpenChat(h.projectId, h.chatId, h.sourceMessageId ?? undefined)}
            data-testid="handoff-source"
          >
            Open where it came from
          </button>
        </p>
        {h.redacted && (
          <p className="muted small-label">Something that looked like a secret was taken out of this draft.</p>
        )}
        {h.status !== 'draft' ? (
          <div className="hint-box" data-testid="handoff-decided">
            {h.status === 'sent' ? (
              <span>
                Sent {formatWhen(h.decidedAt ?? h.createdAt).toLowerCase()}.{' '}
                {h.targetChatId && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => onOpenChat(h.projectId, h.targetChatId!, h.sentMessageId ?? undefined)}
                  >
                    Open the chat it went to
                  </button>
                )}
              </span>
            ) : (
              <span>
                {STATUS[h.status]} {formatWhen(h.decidedAt ?? h.createdAt).toLowerCase()}. Nothing was sent.
              </span>
            )}
          </div>
        ) : (
          <>
            <label className="field">
              <span>Send to</span>
              <Select value={target} onChange={(e) => setTarget(e.target.value)} data-testid="handoff-target">
                {data.targets.map((c) => (
                  <option key={c.id} value={`chat:${c.id}`}>
                    {MODEL_NAMES[c.provider]}: {rec.name(c.title)}
                  </option>
                ))}
                {newModels.map((p) => (
                  <option key={p} value={`new:${p}`}>
                    A new {MODEL_NAMES[p]} chat
                  </option>
                ))}
              </Select>
            </label>
            {h.fromTier === 1 && data.question && (
              <div className="handoff-shortcut">
                <div className="small-label">
                  {MODEL_NAMES[h.proposer]}'s summary: <em>{rec.text(h.summary)}</em>
                </div>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => review.setText(data.question!)}
                  data-testid="handoff-original"
                >
                  Send my original question to Tier {h.targetTier} instead
                </button>
              </div>
            )}
            <ReviewEditor
              author={h.proposer}
              draft={h.draft}
              review={review}
              target={targetLabel}
              sending={sending}
              onSend={send}
            >
              <button type="button" className="secondary danger" onClick={reject} data-testid="handoff-reject">
                Reject
              </button>
            </ReviewEditor>
          </>
        )}
      </div>
    </section>
  );
}

/** In the chat a draft came from: what's waiting, with a link to review it. */
export function HandoffBanner({ chatId, onOpen }: { chatId: number; onOpen(id: number): void }) {
  const rec = useRedactor();
  const [drafts, setDrafts] = useState<Handoff[]>([]);
  useEffect(() => {
    const load = () =>
      void unwrap(api.handoffs.list({ chatId, status: 'draft' }))
        .then(setDrafts)
        .catch(() => setDrafts([]));
    load();
    return api.chats.onEvent(({ chatId: id, event }) => {
      if (id === chatId && event.kind === 'handoffs') load();
    });
  }, [chatId]);
  if (!drafts.length) return null;
  return (
    <div className="handoff-banner" role="status" data-testid="handoff-banner">
      {drafts.map((h) => (
        <div key={h.id} className="handoff-banner-row">
          <Icon name="handoff" size={14} />
          <span>
            <ModelTag provider={h.proposer} /> proposed a handoff to Tier {h.targetTier}:{' '}
            <strong>{rec.text(h.summary)}</strong>{' '}
            <span className="muted">{formatWhen(h.createdAt).toLowerCase()}</span>
          </span>
          {h.sourceMessageId && (
            <button
              type="button"
              className="ghost small"
              onClick={() =>
                document.querySelector(`[data-mid="${h.sourceMessageId}"]`)?.scrollIntoView({ block: 'center' })
              }
            >
              Show
            </button>
          )}
          <button type="button" className="small" onClick={() => onOpen(h.id)} data-testid={`banner-review-${h.id}`}>
            Review
          </button>
        </div>
      ))}
    </div>
  );
}

/** "Send to" on a second opinion: the same review editor, sending into this chat as my message. */
export function SecondOpinionReview({
  reviewer,
  draft,
  target,
  onSend,
  onClose,
}: {
  reviewer: ModelId;
  draft: string;
  target: string;
  onSend(text: string): Promise<void>;
  onClose(): void;
}) {
  const review = useReview(draft);
  const [sending, setSending] = useState(false);
  const leave = () => {
    if (sending) return;
    if (!review.edited) onClose();
    else void confirmDiscard('your changes').then((ok) => ok && onClose());
  };
  return (
    <div className="palette-backdrop" onMouseDown={leave}>
      <div
        className="palette review-dialog"
        role="dialog"
        aria-label="Send a second opinion"
        onMouseDown={(e) => e.stopPropagation()}
        data-testid="opinion-review"
      >
        <h2>Send {MODEL_NAMES[reviewer]}'s second opinion</h2>
        <ReviewEditor
          author={reviewer}
          draft={draft}
          review={review}
          target={target}
          sending={sending}
          onSend={() => {
            setSending(true);
            void onSend(review.text).finally(() => setSending(false));
          }}
        >
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </ReviewEditor>
      </div>
    </div>
  );
}
