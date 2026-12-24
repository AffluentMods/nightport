import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraft } from './useDraft';
import { SetupProposals } from './SetupProposals';
import type { Deliverable, DeliverableStatus, HuddleSummary, PendingCards } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useNewest } from '../newest';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';
import { HandoffsSection } from './Handoffs';
import { Icon, MODEL_NAMES, ModelTag } from './Icon';
import { findBeforeAfterPair, type BeforeAfterPair } from './beforeAfter';
import { MarkupLightbox } from './MarkupLightbox';
import { PermissionCard } from './PermissionCard';
import { createBusyDebouncer, needsYouTotal } from './needsYouLogic';
import './project-profiles.css';

// Needs you: everything waiting on me across all chats, grouped by the answer it needs.
//  - Go-aheads: every chat's waiting permission cards. Each gets its own answer (never batched), with
//    the chat's own card rules (a memory or huddle card never offers "remember").
//  - To review: what chats handed in with submit_for_review. Approve records my OK and tells the chat;
//    Ask for changes sends my note to that chat as my message. Approve is not Allow: it never answers a
//    tool card, uploads, publishes or merges.
//  - Huddles whose rounds are over: I end them for the write-up, or keep talking.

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
  handoffProjectIds = [],
  huddles = [],
  onOpenHuddle,
}: {
  /** The huddles waiting for me (their rounds are over). */
  huddles?: HuddleSummary[];
  onOpenHuddle?(h: HuddleSummary): void;
  /** Opens one piece of work a model wants to pass on, to read and decide. */
  onOpenHandoff?(id: number): void;
  /** How many of those wait for me (they count as waiting here too). */
  handoffsWaiting?: number;
  /** The projects of the handoffs waiting, so the summary counts their projects too. */
  handoffProjectIds?: number[];
  onOpenChat(projectId: number, chatId: number): void;
  /** Something was decided or answered here: the sidebar count follows. */
  onChanged(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [items, setItems] = useState<Deliverable[]>([]);
  /** What has answered: "All caught up" is said only once both have. */
  const [read, setRead] = useState({ cards: false, items: false });
  const [setupCount, setSetupCount] = useState(0);
  const [filter, setFilter] = useState<Filter>('pending');
  const [showArchive, setShowArchive] = useState(false);

  const loadCards = useCallback(() => {
    unwrap(api.deliverables.pendingCards())
      .then((c) => {
        setCards(c);
        setRead((r) => (r.cards ? r : { ...r, cards: true }));
      })
      .catch(report(onError));
  }, [onError]);
  const loadItems = useCallback(() => {
    unwrap(api.deliverables.list({}))
      .then((i) => {
        setItems(i);
        setRead((r) => (r.items ? r : { ...r, items: true }));
      })
      .catch(report(onError));
  }, [onError]);

  const busyDebouncerRef = useRef<{ trigger(): void; cancel(): void } | null>(null);
  useEffect(() => {
    const debouncer = createBusyDebouncer(loadCards, 250);
    busyDebouncerRef.current = debouncer;
    loadCards();
    loadItems();
    const unsub = api.chats.onEvent(({ event }) => {
      if (event.kind === 'permission' || event.kind === 'permission-resolved') {
        debouncer.cancel();
        loadCards();
      } else if (event.kind === 'busy') {
        debouncer.trigger();
      }
      if (event.kind === 'deliverables') loadItems();
    });
    return () => {
      unsub();
      debouncer.cancel();
    };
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
    a: { allow: boolean; message?: string; remember?: boolean; always?: boolean; server?: 'once' | 'always' },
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

  const total = needsYouTotal({
    goAheads: goAheads.length,
    deliverablesWaiting: waiting.length,
    handoffsWaiting,
    setupProposals: setupCount,
    huddlesWaiting: huddles.length,
  });
  const projectsWaiting = new Set([
    ...goAheads.map((g) => g.chat.projectId),
    ...waiting.map((d) => d.projectId),
    ...handoffProjectIds,
  ]).size;
  const approvedCount = items.filter((d) => d.status === 'approved').length;
  const changesCount = items.filter((d) => d.status === 'changes_asked').length;
  const hasHistory = items.length > 0;
  const showColumns = total > 0 || hasHistory || showArchive;

  return (
    <section className="settings needs-you" data-testid="needs-you-pane">
      <div className="page">
        <h1>Needs you</h1>
        {total === 0 && !(read.cards && read.items) ? null : total === 0 ? (
          <div className={`needs-allclear ${!showColumns ? 'is-calm' : ''}`} data-testid="needs-you-clear">
            <span className="needs-check-circle" aria-hidden="true">
              <Icon name="check" size={20} />
            </span>
            <div>
              <strong>All caught up</strong>
              <span data-testid="needs-you-summary">
                No tool calls, setup cards, or reviews are waiting on you. Anything that needs your OK appears here, one
                card each.
              </span>
            </div>
          </div>
        ) : (
          <p className="page-intro" data-testid="needs-you-summary">
            {total} waiting
            {projectsWaiting > 0 ? `, across ${projectsWaiting} project${projectsWaiting === 1 ? '' : 's'}` : ''}.
          </p>
        )}

        {/* Setup another AI proposed (propose_setup): only shows while one waits. */}
        <SetupProposals onError={onError} onCountChange={setSetupCount} />

        {/* Nothing waits, but earlier handoffs stay reachable (it shows nothing if there never was one). */}
        {total === 0 && onOpenHandoff && <HandoffsSection onOpen={onOpenHandoff} onError={onError} />}

        {/* Calm empty state: when nothing waits and no past reviews exist, skip empty columns and zero tabs. */}
        {!showColumns ? (
          <div className="needs-archive-bar" data-testid="needs-archive-bar">
            <span>
              Past decisions ({approvedCount} approved, {changesCount} changes asked)
            </span>
            <button
              type="button"
              className="ghost small"
              onClick={() => setShowArchive(true)}
              data-testid="needs-show-archive"
            >
              Show archive
            </button>
          </div>
        ) : (
          <div className={`needs-cols ${total === 0 ? 'is-history-only' : ''}`}>
            {total > 0 && (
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
                        <strong className="needs-title">{r.name(chat.chatTitle)}</strong>
                        <span className="small-label">{r.name(chat.projectName)}</span>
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

                {huddles.length > 0 && onOpenHuddle && (
                  <>
                    <h2>
                      Huddles <span className="count">{huddles.length}</span>
                    </h2>
                    <p className="small-label">
                      They are done talking. End one for its final write-up, or keep talking.
                    </p>
                    <ul className="notes needs-list" data-testid="needs-huddles">
                      {huddles.map((h) => (
                        <li key={h.id}>
                          <div className="needs-head">
                            <Icon name="opinion" size={15} />
                            <strong className="needs-title">{r.name(h.topic.replace(/\s+/g, ' ').trim())}</strong>
                            <button
                              type="button"
                              className="secondary needs-open"
                              onClick={() => onOpenHuddle(h)}
                              data-testid={`needs-huddle-open-${h.id}`}
                            >
                              Open huddle
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {/* Work a model wants to pass on waits on me too: before the reviews, which can run long. */}
                {onOpenHandoff && <HandoffsSection onOpen={onOpenHandoff} onError={onError} />}
              </div>
            )}
            <div className="needs-col">
              <h2>
                {total === 0 ? 'Past decisions' : 'To review'} <span className="count">{waiting.length}</span>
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
                      <h3>{r.name(g.name)}</h3>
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
        )}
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
  const r = useRedactor();
  const [image, setImage] = useState<string | null>(null);
  // What I started to write back stays, and shows open again, when I come back to this page (useDraft.ts).
  const [note, setNote] = useDraft(`nightport:draft:deliverable:${d.id}`);
  const [asking, setAsking] = useState(() => Boolean(note));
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
  const newest = useNewest();
  const open = async (file: string) => {
    const still = newest();
    try {
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(file)) {
        const preview = await unwrap(api.chatFiles.preview({ chatId: d.chatId, path: file }));
        if (!still()) return;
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
        <ModelTag provider={d.provider} /> in "{r.name(d.chatTitle)}"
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
              {r.name(d.branch)}
            </span>
          </>
        )}{' '}
        · {formatWhen(d.createdAt).toLowerCase()}
      </div>
      {d.summary && <div className="note-text">{d.summary}</div>}
      {d.files.length > 0 && (
        <div className="needs-files" data-testid="deliverable-files">
          {d.files.map((f) => (
            <button key={f} type="button" className="chip-button" title={r.path(f)} onClick={() => open(f)}>
              <Icon name="file" size={12} />
              {baseName(f)}
            </button>
          ))}
        </div>
      )}
      {(() => {
        const pair = findBeforeAfterPair(d);
        return pair ? <BeforeAfterBlock chatId={d.chatId} pair={pair} onImage={setImage} /> : null;
      })()}
      {d.checks && <PlaytestBlock d={d} onImage={setImage} />}
      {image && (
        <MarkupLightbox
          src={image}
          title={d.title}
          pending={d.status === 'pending'}
          close={() => {
            newest();
            setImage(null);
          }}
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
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setAsking(false);
                setNote('');
              }}
            >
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

/** Side-by-side or slider Before/After visual review when two or more screenshots are attached. */
function BeforeAfterBlock({
  chatId,
  pair,
  onImage,
}: {
  chatId: number;
  pair: BeforeAfterPair;
  onImage(src: string): void;
}) {
  const [beforeSrc, setBeforeSrc] = useState<string | null>(null);
  const [afterSrc, setAfterSrc] = useState<string | null>(null);
  const [mode, setMode] = useState<'side' | 'slider'>('side');
  const [split, setSplit] = useState(50);

  useEffect(() => {
    let live = true;
    setBeforeSrc(null);
    setAfterSrc(null);
    Promise.all([
      unwrap(api.chatFiles.preview({ chatId, path: pair.beforePath })),
      unwrap(api.chatFiles.preview({ chatId, path: pair.afterPath })),
    ])
      .then(([b, a]) => {
        if (!live) return;
        if (b.kind === 'image') setBeforeSrc(b.dataUrl);
        if (a.kind === 'image') setAfterSrc(a.dataUrl);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [chatId, pair.beforePath, pair.afterPath]);

  if (!beforeSrc || !afterSrc) return null;

  return (
    <div className="ba-block" data-testid="deliverable-before-after">
      <div className="ba-head">
        <span className="small-label">
          {pair.ordered ? 'Visual check (Before / After)' : 'Two pictures to compare'}
        </span>
        <div className="seg" role="group" aria-label="Comparison view">
          <button
            type="button"
            className={mode === 'side' ? 'on' : ''}
            aria-pressed={mode === 'side'}
            onClick={() => setMode('side')}
            data-testid="compare-mode-side"
          >
            Side by side
          </button>
          <button
            type="button"
            className={mode === 'slider' ? 'on' : ''}
            aria-pressed={mode === 'slider'}
            onClick={() => setMode('slider')}
            data-testid="compare-mode-slider"
          >
            Slider
          </button>
        </div>
      </div>

      {mode === 'side' ? (
        <div className="ba-side" data-testid="compare-side-view">
          <div className="ba-pane">
            <span className="ba-pane-label">{pair.beforeLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${pair.beforeLabel}`}
              onClick={() => onImage(beforeSrc)}
            >
              <img src={beforeSrc} alt={pair.beforeLabel} />
            </button>
          </div>
          <div className="ba-pane">
            <span className="ba-pane-label">{pair.afterLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${pair.afterLabel}`}
              onClick={() => onImage(afterSrc)}
            >
              <img src={afterSrc} alt={pair.afterLabel} />
            </button>
          </div>
        </div>
      ) : (
        <div className="ba-slider-wrap" data-testid="compare-slider-view">
          <div className="ba-stage">
            <img src={beforeSrc} alt={pair.beforeLabel} />
            <div className="ba-after-layer" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
              <img src={afterSrc} alt={pair.afterLabel} />
            </div>
            <div className="ba-divider" style={{ left: `${split}%` }} aria-hidden="true" />
          </div>
          <div className="ba-controls">
            <span>{pair.ordered ? 'Before' : 'First'}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label={pair.ordered ? 'Before and after split' : 'Split between the two pictures'}
              onChange={(e) => setSplit(Number(e.target.value))}
              data-testid="compare-slider-range"
            />
            <span>{pair.ordered ? 'After' : 'Second'}</span>
          </div>
        </div>
      )}

      <p className="ba-note">
        Approving records your OK on this deliverable only. It never allows a tool, merges, or uploads a build.
      </p>
    </div>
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
