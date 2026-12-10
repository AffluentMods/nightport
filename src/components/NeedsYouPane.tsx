import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Deliverable, DeliverableStatus, PendingCards } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { HandoffsSection } from './Handoffs';
import { BrandMark, Icon, MODEL_NAMES, ModelTag } from './Icon';
import { MarkupLightbox } from './MarkupLightbox';
import { PermissionCard } from './PermissionCard';

// Needs you: everything waiting on me across all chats, grouped by the answer it needs.
//  - Go-aheads: every chat's waiting permission cards. Each gets its own answer (never batched), with
//    the chat's own card rules (a memory or huddle card never offers "remember").
//  - To review: what chats handed in with submit_for_review. Approve records my OK and tells the chat;
//    Ask for changes sends my note to that chat as my message. Approve is not Allow: it never answers a
//    tool card, uploads, publishes or merges.

type Filter = 'pending' | 'changes_asked' | 'approved' | 'all';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'pending', label: 'To review' },
  { id: 'changes_asked', label: 'Changes asked' },
  { id: 'approved', label: 'Approved' },
  { id: 'all', label: 'Everything' },
];

const KIND_LABEL: Record<Deliverable['kind'], string> = {
  design_doc: 'Design doc',
  build: 'Build',
  asset: 'Asset',
};

const STATUS_LABEL: Record<DeliverableStatus, string> = {
  pending: 'To review',
  approved: 'Approved',
  changes_asked: 'Changes asked',
};

const report = (onError: (m: string) => void) => (e: unknown) => onError(e instanceof Error ? e.message : String(e));
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function NeedsYouPane({
  onOpenChat,
  onChanged,
  onError,
  onOpenHandoff,
  handoffsWaiting = 0,
}: {
  /** Opens one piece of work a model wants to pass on, to read and decide. */
  onOpenHandoff?(id: number): void;
  /** How many of those wait for me (they count as waiting here too). */
  handoffsWaiting?: number;
  onOpenChat(projectId: number, chatId: number): void;
  /** Something was decided or answered here: the sidebar count follows. */
  onChanged(): void;
  onError(message: string): void;
}) {
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [items, setItems] = useState<Deliverable[]>([]);
  const [filter, setFilter] = useState<Filter>('pending');

  const loadCards = useCallback(() => {
    unwrap(api.deliverables.pendingCards()).then(setCards).catch(report(onError));
  }, [onError]);
  const loadItems = useCallback(() => {
    unwrap(api.deliverables.list({})).then(setItems).catch(report(onError));
  }, [onError]);

  useEffect(() => {
    loadCards();
    loadItems();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'permission' || event.kind === 'permission-resolved' || event.kind === 'busy') loadCards();
      if (event.kind === 'deliverables') loadItems();
    });
  }, [loadCards, loadItems]);

  const goAheads = useMemo(() => cards.flatMap((c) => c.pending.map((request) => ({ chat: c, request }))), [cards]);
  const waiting = items.filter((d) => d.status === 'pending');
  const shown = filter === 'all' ? items : items.filter((d) => d.status === filter);
  // Per project, so Approve all is per project (and only ever for reviews, never for go-aheads).
  const groups = useMemo(() => {
    const m = new Map<number, { name: string; list: Deliverable[] }>();
    for (const d of shown) {
      const g = m.get(d.projectId) ?? { name: d.projectName, list: [] };
      g.list.push(d);
      m.set(d.projectId, g);
    }
    return [...m.entries()];
  }, [shown]);

  const answer = (
    chatId: number,
    requestId: string,
    a: { allow: boolean; message?: string; remember?: boolean; always?: boolean },
  ) =>
    void unwrap(api.chats.answerPermission({ chatId, requestId, ...a }))
      .catch(report(onError))
      .finally(() => {
        loadCards();
        onChanged();
      });

  const decided = () => {
    loadItems();
    onChanged();
  };

  const approveAll = async (list: Deliverable[]) => {
    for (const d of list) {
      try {
        await unwrap(api.deliverables.approve({ id: d.id }));
      } catch (e) {
        report(onError)(e);
      }
    }
    decided();
  };

  const total = goAheads.length + waiting.length + handoffsWaiting;
  const projectsWaiting = new Set([...goAheads.map((g) => g.chat.projectId), ...waiting.map((d) => d.projectId)]).size;

  return (
    <section className="settings needs-you" data-testid="needs-you-pane">
      <div className="page">
        <h1>Needs you</h1>
        {total === 0 ? (
          <div className="needs-allclear" data-testid="needs-you-clear">
            <BrandMark size={40} />
            <div>
              <strong>All clear.</strong>
              <span data-testid="needs-you-summary">
                Nothing is waiting for you. Anything that needs your OK shows up here, one card each.
              </span>
            </div>
          </div>
        ) : (
          <p className="page-intro" data-testid="needs-you-summary">
            {total} waiting, across {projectsWaiting} project{projectsWaiting === 1 ? '' : 's'}.
          </p>
        )}

        {/* Two columns when there is room: what is paused on me on the left, what to review on the right. */}
        <div className="needs-cols">
          <div className="needs-col">
            <h2>
              Go-aheads <span className="count">{goAheads.length}</span>
            </h2>
            <p className="small-label">A tool is paused until you answer. Each request gets its own answer.</p>
            <ul className="notes needs-list" data-testid="needs-goaheads">
              {goAheads.length === 0 && <li className="muted">No tool is waiting for you.</li>}
              {goAheads.map(({ chat, request }) => (
                <li key={`${chat.chatId}:${request.requestId}`} data-testid={`needs-goahead-${chat.chatId}`}>
                  <div className="needs-head">
                    <ModelTag provider={chat.provider} account={chat.claudeAccount} />
                    <strong className="needs-title">{chat.chatTitle}</strong>
                    <span className="small-label">{chat.projectName}</span>
                    <button
                      type="button"
                      className="secondary needs-open"
                      onClick={() => onOpenChat(chat.projectId, chat.chatId)}
                      data-testid="needs-goahead-open"
                    >
                      Open chat
                    </button>
                  </div>
                  <PermissionCard
                    request={request}
                    providerName={MODEL_NAMES[chat.provider]}
                    cwd={chat.cwd}
                    onAnswer={(a) => answer(chat.chatId, request.requestId, a)}
                  />
                </li>
              ))}
            </ul>

            {/* Work a model wants to pass on waits on me too: before the reviews, which can run long. */}
            {onOpenHandoff && <HandoffsSection onOpen={onOpenHandoff} onError={onError} />}
          </div>
          <div className="needs-col">
            <h2>
              To review <span className="count">{waiting.length}</span>
            </h2>
            <p className="small-label">Approving records your OK. It never allows a tool, uploads or publishes.</p>
            <div className="seg needs-filters" role="group" aria-label="Show" data-testid="needs-filters">
              {FILTERS.map((f) => {
                const n = f.id === 'all' ? items.length : items.filter((d) => d.status === f.id).length;
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={filter === f.id ? 'on' : ''}
                    aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    data-testid={`needs-filter-${f.id}`}
                  >
                    {f.label}
                    <span className="muted">{n}</span>
                  </button>
                );
              })}
            </div>
            {groups.length === 0 && (
              <ul className="notes needs-list">
                <li className="muted">{filter === 'pending' ? 'Nothing to review.' : 'None here.'}</li>
              </ul>
            )}
            {groups.map(([projectId, g]) => {
              const pending = g.list.filter((d) => d.status === 'pending');
              return (
                <div key={projectId} className="needs-group" data-testid={`needs-project-${projectId}`}>
                  <div className="needs-group-head">
                    <h3>{g.name}</h3>
                    {pending.length > 1 && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => void approveAll(pending)}
                        data-testid={`needs-approve-all-${projectId}`}
                      >
                        <Icon name="check" size={14} />
                        Approve all {pending.length}
                      </button>
                    )}
                  </div>
                  <ul className="notes needs-list" data-testid="needs-reviews">
                    {g.list.map((d) => (
                      <DeliverableCard
                        key={d.id}
                        d={d}
                        onDecided={decided}
                        onOpenChat={() => onOpenChat(d.projectId, d.chatId)}
                        onError={onError}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function DeliverableCard({
  d,
  onDecided,
  onOpenChat,
  onError,
}: {
  d: Deliverable;
  onDecided(): void;
  onOpenChat(): void;
  onError(message: string): void;
}) {
  const [image, setImage] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    void p
      .then(() => {
        setAsking(false);
        setNote('');
        onDecided();
      })
      .catch(report(onError))
      .finally(() => setBusy(false));
  };
  const open = async (file: string) => {
    try {
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(file)) {
        const preview = await unwrap(api.chatFiles.preview({ chatId: d.chatId, path: file }));
        if (preview.kind === 'image') {
          setImage(preview.dataUrl);
          return;
        }
      }
      await unwrap(api.chatFiles.open({ chatId: d.chatId, path: file }));
    } catch (e) {
      report(onError)(e);
    }
  };
  return (
    <li className={`deliverable ${d.status}`} data-testid={`deliverable-${d.id}`} data-status={d.status}>
      <div className="needs-head">
        <span className="badge">{KIND_LABEL[d.kind]}</span>
        <strong className="needs-title" data-testid="deliverable-title">
          {d.title}
        </strong>
        <span className={`badge deliverable-status ${d.status}`} data-testid="deliverable-status">
          {STATUS_LABEL[d.status]}
        </span>
      </div>
      <div className="small-label needs-meta">
        <ModelTag provider={d.provider} /> in "{d.chatTitle}"
        {d.commitSha && (
          <>
            {' '}
            · commit{' '}
            <span className="mono" data-testid="deliverable-commit">
              {d.commitSha.slice(0, 7)}
            </span>
          </>
        )}
        {d.branch && (
          <>
            {' '}
            · <Icon name="branch" size={12} />{' '}
            <span className="mono" data-testid="deliverable-branch">
              {d.branch}
            </span>
          </>
        )}{' '}
        · {formatWhen(d.createdAt).toLowerCase()}
      </div>
      {d.summary && <div className="note-text">{d.summary}</div>}
      {d.files.length > 0 && (
        <div className="needs-files" data-testid="deliverable-files">
          {d.files.map((f) => (
            <button key={f} type="button" className="chip-button" title={f} onClick={() => open(f)}>
              <Icon name="file" size={12} />
              {baseName(f)}
            </button>
          ))}
        </div>
      )}
      {d.checks && <PlaytestBlock d={d} onImage={setImage} />}
      {image && (
        <MarkupLightbox
          src={image}
          title={d.title}
          pending={d.status === 'pending'}
          close={() => setImage(null)}
          approve={async () => {
            await unwrap(api.deliverables.approve({ id: d.id }));
            onDecided();
          }}
          changes={async (changeNote, png) => {
            await unwrap(api.deliverables.requestChanges({ id: d.id, note: changeNote, png }));
            onDecided();
          }}
        />
      )}
      {d.reviewerNote && (
        <div className="needs-note" data-testid="deliverable-note">
          <span className="small-label">Your note</span>
          <div className="note-text">{d.reviewerNote}</div>
        </div>
      )}
      {asking && (
        <div className="needs-ask">
          <textarea
            className="text-input"
            rows={3}
            autoFocus
            value={note}
            maxLength={20_000}
            placeholder="What should change? This goes to the chat as your message."
            aria-label="What should change"
            onChange={(e) => setNote(e.target.value)}
            data-testid="deliverable-note-input"
          />
        </div>
      )}
      <div className="row-actions">
        {d.status === 'pending' && !asking && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => act(unwrap(api.deliverables.approve({ id: d.id })))}
              data-testid="deliverable-approve"
            >
              <Icon name="check" size={14} />
              Approve
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setAsking(true)}
              data-testid="deliverable-ask"
            >
              Ask for changes
            </button>
          </>
        )}
        {d.status === 'pending' && asking && (
          <>
            <button
              type="button"
              disabled={busy || !note.trim()}
              onClick={() => act(unwrap(api.deliverables.requestChanges({ id: d.id, note })))}
              data-testid="deliverable-send-changes"
            >
              <Icon name="send" size={14} />
              Send to the chat
            </button>
            <button type="button" className="secondary" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </>
        )}
        <button type="button" className="secondary" onClick={onOpenChat} data-testid="deliverable-open-chat">
          Open chat
        </button>
      </div>
    </li>
  );
}

/** A build's playtest: the screenshot, every check (failed ones stay listed after approval), the console. */
function PlaytestBlock({ d, onImage }: { d: Deliverable; onImage(src: string): void }) {
  const c = d.checks!;
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    setShot(null);
    if (!c.screenshot) return;
    let live = true;
    unwrap(api.chatFiles.preview({ chatId: d.chatId, path: c.screenshot }))
      .then((p) => {
        if (live && p.kind === 'image') setShot(p.dataUrl);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [d.chatId, c.screenshot]);
  const passed = c.checks.filter((x) => x.passed).length;
  return (
    <div className="playtest" data-testid="deliverable-playtest">
      <div className="playtest-body">
        {shot && (
          <button type="button" className="ghost" aria-label="Annotate screenshot" onClick={() => onImage(shot)}>
            <img className="playtest-shot" src={shot} alt="Playtest screenshot" data-testid="playtest-shot" />
          </button>
        )}
        <div className="playtest-checks">
          <div className="small-label">
            Playtest{c.players !== null ? `, ${c.players} player${c.players === 1 ? '' : 's'}` : ''}
          </div>
          <ul className="check-list" data-testid="playtest-checks">
            {c.checks.map((x, i) => (
              <li
                key={i}
                className={x.passed ? 'pass' : 'fail'}
                data-testid="playtest-check"
                data-passed={x.passed ? 'true' : 'false'}
              >
                <Icon name={x.passed ? 'check' : 'x'} size={13} />
                <span>{x.name}</span>
                {x.detail && <span className="muted"> ({x.detail})</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="small-label" data-testid="playtest-summary">
        {passed} of {c.checks.length} checks
        {c.consoleErrors !== null || c.consoleWarnings !== null
          ? ` · console: ${c.consoleErrors ?? 0} error${c.consoleErrors === 1 ? '' : 's'}, ${c.consoleWarnings ?? 0} warning${c.consoleWarnings === 1 ? '' : 's'}`
          : ''}
      </div>
      {Object.keys(c.tools ?? {}).length > 0 && (
        <div className="small-label mono" data-testid="playtest-tools">
          {Object.entries(c.tools)
            .map(([k, v]) => `${k}: ${v}`)
            .join(' · ')}
        </div>
      )}
      {c.firstError && (
        <pre className="playtest-error mono" data-testid="playtest-first-error">
          {c.firstError}
        </pre>
      )}
    </div>
  );
}
