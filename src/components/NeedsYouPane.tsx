import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useDraft } from './useDraft';
import { SetupProposals } from './SetupProposals';
import type {
  AnsweredCard,
  Deliverable,
  DeliverableStatus,
  HuddleSummary,
  PendingCards,
  PermissionRequest,
} from '../../electron/shared/types';
import { redactToolInput } from '../../electron/shared/find-text';
import type { Redactor } from '../../electron/shared/recording';
import { api, unwrap } from '../api';
import { useNewest } from '../newest';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';
import { HandoffsSection } from './Handoffs';
import { useModelName } from './ChatMark';
import { Icon, ModelTag } from './Icon';
import { findBeforeAfterPair, type BeforeAfterPair } from './beforeAfter';
import { rowAfterKey } from './focus-moves';
import { MarkupLightbox } from './MarkupLightbox';
import { PermissionCard } from './PermissionCard';
import { ToolDetails, toolSummary } from './ToolCard';
import { createBusyDebouncer, needsYouTotal } from './needsYouLogic';
import './project-profiles.css';
import './needs-you.css';

// Needs you: everything waiting on me across all chats, in one list, with the chosen one open beside it.
//  - Requests: every chat's waiting permission cards. Each gets its own answer (never batched), with
//    the chat's own card rules (a memory or huddle card never offers "remember").
//  - Reviews: what chats handed in with submit_for_review. Approve records my OK and tells the chat;
//    Ask for changes sends my note to that chat as my message. Approve is not Allow: it never answers a
//    tool card, uploads, publishes or merges.
//  - Huddles whose rounds are over: I end them for the write-up, or keep talking.
//  - Decided: what I answered, and every review I gave a verdict on.

type Item =
  | { key: string; kind: 'ask'; chat: PendingCards; request: PermissionRequest }
  | { key: string; kind: 'huddle'; h: HuddleSummary }
  | { key: string; kind: 'handoffs' }
  | { key: string; kind: 'review'; d: Deliverable }
  | { key: string; kind: 'answered'; a: AnsweredCard };

/** A card that took the last one's place can't be pressed for this long: a double click answers one. */
const SETTLE_MS = 450;
/** Decided shows this many until I ask for all. */
const DECIDED_SHOWN = 60;

/** From this width on, the list stands beside what is open. */
const WIDE_PX = 800;

/** What a request is about, in a line: the command itself, or the tool and its file. */
function askLine(r: Redactor, request: PermissionRequest): string {
  const about = toolSummary(request.tool, redactToolInput(r, request.input)).replace(/\s+/g, ' ').trim();
  if (about && (request.tool === 'Bash' || request.tool === 'PowerShell')) return about.slice(0, 200);
  const tool = request.tool.replace(/^mcp__(.+?)__(.+)$/, '$2').replace(/_/g, ' ');
  return about ? `${tool}: ${about.slice(0, 200)}` : tool;
}

const SCOPE_LABEL: Record<AnsweredCard['scope'], string> = {
  once: 'Allowed once',
  chat: 'Allowed for the chat',
  always: 'Always allowed',
};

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
  onSetupCount,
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
  onSetupCount?(count: number): void;
  handoffsWaiting?: number;
  /** The projects of the handoffs waiting, so the summary counts their projects too. */
  handoffProjectIds?: number[];
  onOpenChat(projectId: number, chatId: number): void;
  /** Something was decided or answered here: the sidebar count follows. */
  onChanged(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const modelName = useModelName();
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [items, setItems] = useState<Deliverable[]>([]);
  /** What has answered: "All caught up" is said only once both have. */
  const [read, setRead] = useState({ cards: false, items: false });
  const [setupCount, setSetupCount] = useState(0);
  const updateSetupCount = useCallback(
    (count: number) => {
      setSetupCount(count);
      onSetupCount?.(count);
    },
    [onSetupCount],
  );
  const [answered, setAnswered] = useState<AnsweredCard[]>([]);
  const [earlierHandoffs, setEarlierHandoffs] = useState(0);
  const [tab, setTab] = useState<'waiting' | 'decided'>('waiting');
  const [picked, setPicked] = useState<{ waiting: string | null; decided: string | null }>({
    waiting: null,
    decided: null,
  });
  /** Where the chosen one stood in the list: once it is answered, the one that moved up there opens. */
  const place = useRef(0);
  const [settling, setSettling] = useState(false);
  const [allDecided, setAllDecided] = useState(false);
  const detail = useRef<HTMLDivElement>(null);
  const rowsBox = useRef<HTMLUListElement>(null);
  /** The list beside what is open. Narrower, what is open comes first and the list is under it. */
  const split = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const el = split.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= WIDE_PX);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loadCards = useCallback(() => {
    unwrap(api.deliverables.pendingCards())
      .then((c) => {
        setCards(c);
        setRead((r) => (r.cards ? r : { ...r, cards: true }));
      })
      .catch(report(onError));
    unwrap(api.deliverables.answeredCards()).then(setAnswered).catch(report(onError));
  }, [onError]);
  const loadHandoffs = useCallback(() => {
    unwrap(api.handoffs.list({}))
      .then((l) => setEarlierHandoffs(l.filter((h) => h.status !== 'draft').length))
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
    loadHandoffs();
    const unsub = api.chats.onEvent(({ event }) => {
      if (event.kind === 'permission' || event.kind === 'permission-resolved') {
        debouncer.cancel();
        loadCards();
      } else if (event.kind === 'busy') {
        debouncer.trigger();
      }
      if (event.kind === 'deliverables') loadItems();
      if (event.kind === 'handoffs') loadHandoffs();
    });
    return () => {
      unsub();
      debouncer.cancel();
    };
  }, [loadCards, loadItems, loadHandoffs]);

  const goAheads = useMemo(() => cards.flatMap((c) => c.pending.map((request) => ({ chat: c, request }))), [cards]);
  const waiting = items.filter((d) => d.status === 'pending');

  const answer = (
    chatId: number,
    requestId: string,
    a: {
      allow: boolean;
      message?: string;
      remember?: boolean;
      always?: boolean;
      server?: 'once' | 'always';
      browserSite?: boolean;
    },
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

  const reviewItem = (d: Deliverable): Item => ({ key: `review:${d.id}`, kind: 'review', d });
  const waitingItems: Item[] = [
    ...goAheads.map(
      ({ chat, request }): Item => ({ key: `ask:${chat.chatId}:${request.requestId}`, kind: 'ask', chat, request }),
    ),
    ...(onOpenHuddle ? huddles.map((h): Item => ({ key: `huddle:${h.id}`, kind: 'huddle', h })) : []),
    ...(onOpenHandoff && handoffsWaiting > 0 ? [{ key: 'handoffs', kind: 'handoffs' } as const] : []),
    ...waiting.map(reviewItem),
  ];
  const whenOf = (d: Deliverable) => Date.parse(`${d.updatedAt.replace(' ', 'T')}Z`) || 0;
  const decidedItems: Item[] = [
    ...answered.map((a) => ({
      at: a.at,
      item: { key: `answered:${a.chatId}:${a.request.requestId}`, kind: 'answered', a } as Item,
    })),
    ...items.filter((d) => d.status !== 'pending').map((d) => ({ at: whenOf(d), item: reviewItem(d) })),
  ]
    .sort((x, y) => y.at - x.at)
    .map((x) => x.item);
  if (onOpenHandoff && earlierHandoffs > 0) decidedItems.push({ key: 'handoffs', kind: 'handoffs' });

  const list = tab === 'waiting' ? waitingItems : decidedItems;
  const listShown = tab === 'decided' && !allDecided ? list.slice(0, DECIDED_SHOWN) : list;
  const at = list.findIndex((i) => i.key === picked[tab]);
  const current = at >= 0 ? list[at]! : (list[Math.min(place.current, list.length - 1)] ?? null);
  if (at >= 0) place.current = at;
  // The chosen one stays chosen when something new arrives above it. When it goes (I answered it, or
  // its chat stopped), the next takes its place, and can't be pressed for a moment.
  const currentKey = current?.key ?? null;
  useEffect(() => {
    if (picked[tab] === currentKey) return;
    if (picked[tab] !== null && currentKey) {
      setSettling(true);
      // Its button went away with it: the keyboard goes on from the next one.
      if (document.activeElement === document.body) detail.current?.focus({ preventScroll: true });
    }
    setPicked((p) => ({ ...p, [tab]: currentKey }));
  }, [picked, tab, currentKey]);
  useEffect(() => {
    if (!settling) return;
    const t = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(t);
  }, [settling, currentKey]);

  // From its first drawing on, before the effect above has run.
  const arriving = settling || (picked[tab] !== null && picked[tab] !== currentKey);

  const choose = (key: string) => {
    setSettling(false);
    setPicked((p) => ({ ...p, [tab]: key }));
  };
  const pick = (key: string) => {
    choose(key);
    // One column: what I chose is over the list, maybe out of sight, and the keyboard goes there too.
    if (!wide)
      requestAnimationFrame(() => {
        detail.current?.focus({ preventScroll: true });
        detail.current?.scrollIntoView({ block: 'start' });
      });
  };
  const show = (t: typeof tab) => {
    place.current = 0;
    setTab(t);
  };

  // Approving many at once is for reviews only, and only within one project.
  const bulk = [...new Map(waiting.map((d) => [d.projectId, d.projectName])).entries()]
    .map(([projectId, name]) => ({ projectId, name, list: waiting.filter((d) => d.projectId === projectId) }))
    .filter((g) => g.list.length > 1);

  /** A row of the list: what it is, whose it is, and what it needs. */
  const row = (item: Item) => {
    switch (item.kind) {
      case 'ask':
        return {
          testId: `needs-row-ask-${item.chat.chatId}`,
          title: askLine(r, item.request),
          who: `${r.name(item.chat.chatTitle)}, ${r.name(item.chat.projectName)}`,
          tag: item.request.risk?.label ?? 'Asks to go on',
          tone: item.request.risk ? (item.request.risk.once ? 'error' : 'warn') : '',
          model: <ModelTag provider={item.chat.provider} account={item.chat.claudeAccount} />,
        };
      case 'huddle':
        return {
          testId: `needs-row-huddle-${item.h.id}`,
          title: r.name(item.h.topic.replace(/\s+/g, ' ').trim()),
          who: 'Done talking',
          tag: 'Huddle',
          tone: '',
          model: <Icon name="opinion" size={14} />,
        };
      case 'handoffs':
        return {
          testId: 'needs-row-handoffs',
          title: tab === 'waiting' ? 'Work to pass on to a stronger model' : 'Work passed on earlier',
          who: tab === 'waiting' ? `${handoffsWaiting} to read` : `${earlierHandoffs} decided, the newest first`,
          tag: 'Handoff',
          tone: '',
          model: <Icon name="send" size={14} />,
        };
      case 'review':
        return {
          testId: `needs-row-review-${item.d.id}`,
          title: r.text(item.d.title),
          who: `${r.name(item.d.chatTitle)}, ${r.name(item.d.projectName)}`,
          tag: item.d.status === 'pending' ? KIND_LABEL[item.d.kind] : STATUS_LABEL[item.d.status],
          tone: item.d.status === 'approved' ? 'done' : '',
          model: <ModelTag provider={item.d.provider} />,
        };
      case 'answered':
        return {
          testId: `needs-row-answered-${item.a.chatId}`,
          title: askLine(r, item.a.request),
          who: `${r.name(item.a.chatTitle)}, ${r.name(item.a.projectName)}`,
          tag: item.a.allowed ? SCOPE_LABEL[item.a.scope] : 'Denied',
          tone: item.a.allowed ? 'done' : 'error',
          model: <ModelTag provider={item.a.provider} account={item.a.claudeAccount} />,
        };
    }
  };

  const chatHead = (
    c: Pick<PendingCards, 'chatId' | 'chatTitle' | 'projectId' | 'projectName' | 'provider' | 'claudeAccount'>,
  ) => (
    <div className="needs-head">
      <ModelTag provider={c.provider} account={c.claudeAccount} />
      <strong className="needs-title">{r.name(c.chatTitle)}</strong>
      <span className="small-label">{r.name(c.projectName)}</span>
      <button
        type="button"
        className="secondary needs-open"
        onClick={() => onOpenChat(c.projectId, c.chatId)}
        data-testid="needs-goahead-open"
      >
        Open chat
      </button>
    </div>
  );

  const open = (item: Item) => {
    switch (item.kind) {
      case 'ask':
        return (
          <div className="needs-ask-open" data-testid={`needs-goahead-${item.chat.chatId}`}>
            {chatHead(item.chat)}
            <PermissionCard
              request={item.request}
              providerName={modelName(item.chat)}
              cwd={item.chat.cwd}
              onAnswer={(a) => answer(item.chat.chatId, item.request.requestId, a)}
            />
            <p className="small-label">It waits here until you answer. Other chats go on working.</p>
          </div>
        );
      case 'huddle':
        return (
          <div className="needs-ask-open">
            <h2>{r.name(item.h.topic.replace(/\s+/g, ' ').trim())}</h2>
            <p className="muted">They are done talking. End it for the final write-up, or keep talking.</p>
            <div className="row-actions">
              <button
                type="button"
                onClick={() => onOpenHuddle?.(item.h)}
                data-testid={`needs-huddle-open-${item.h.id}`}
              >
                Open huddle
              </button>
            </div>
          </div>
        );
      case 'handoffs':
        return onOpenHandoff ? <HandoffsSection onOpen={onOpenHandoff} onError={onError} /> : null;
      case 'review':
        return (
          <ul className="notes needs-list" data-testid="needs-reviews">
            <DeliverableCard
              d={item.d}
              onDecided={decided}
              onOpenChat={() => onOpenChat(item.d.projectId, item.d.chatId)}
              onError={onError}
            />
          </ul>
        );
      case 'answered':
        return (
          <div className="needs-ask-open" data-testid="needs-answered">
            {chatHead(item.a)}
            <div className="needs-verdict">
              <span className={`badge ${item.a.allowed ? 'done' : 'error'}`}>
                {item.a.allowed ? SCOPE_LABEL[item.a.scope] : 'Denied'}
              </span>
              {item.a.request.risk && <span className="badge">{item.a.request.risk.label}</span>}
              <span className="small-label">{formatWhen(new Date(item.a.at).toISOString().slice(0, 19))}</span>
            </div>
            <ToolDetails tool={item.a.request.tool} input={redactToolInput(r, item.a.request.input)} />
            {item.a.message && (
              <div className="needs-note">
                <span className="small-label">What you said</span>
                <div className="note-text">{r.text(item.a.message)}</div>
              </div>
            )}
          </div>
        );
    }
  };

  const ready = read.cards && read.items;
  const shownAt = listShown.findIndex((i) => i.key === currentKey);
  const step = (by: number) => {
    const next = listShown[shownAt + by];
    if (next) choose(next.key);
  };
  const toList = () => {
    const open = rowsBox.current?.querySelector<HTMLElement>('[aria-current="true"]');
    open?.scrollIntoView({ block: 'nearest' });
    open?.focus({ preventScroll: true });
  };
  /** The arrow keys go through the list, and open the one they come to. */
  const onRowKeys = (e: KeyboardEvent<HTMLUListElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.needs-row')];
    const to = rowAfterKey(e.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
    choose(listShown[to]!.key);
  };
  const listSide = (
    <div className="needs-side" key="list">
      {listShown.length > 0 && (
        <ul className="needs-rows" ref={rowsBox} onKeyDown={onRowKeys} data-testid="needs-rows">
          {listShown.map((item) => {
            const x = row(item);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className="needs-row"
                  aria-current={item.key === currentKey}
                  onClick={() => pick(item.key)}
                  data-testid={x.testId}
                >
                  <span className={`needs-row-title ${item.kind === 'ask' || item.kind === 'answered' ? 'mono' : ''}`}>
                    {x.title}
                  </span>
                  <span className="needs-row-sub">
                    {x.model}
                    <span className="needs-row-who">{x.who}</span>
                  </span>
                  <span className={`badge ${x.tone}`}>{x.tag}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {listShown.length < list.length && (
        <button type="button" className="ghost small" onClick={() => setAllDecided(true)}>
          Show all {list.length}
        </button>
      )}
      {tab === 'waiting' &&
        bulk.map((g) => (
          <button
            key={g.projectId}
            type="button"
            className="secondary"
            title="Reviews only: it allows no command, and publishes and merges nothing."
            onClick={() => void approveAll(g.list)}
            data-testid={`needs-approve-all-${g.projectId}`}
          >
            <Icon name="check" size={14} />
            Approve all {g.list.length} reviews in {r.name(g.name)}
          </button>
        ))}
    </div>
  );
  const openSide = (
    <div
      className="needs-open-item"
      key="open"
      ref={detail}
      tabIndex={-1}
      role="region"
      aria-label={tab === 'waiting' ? 'The one to decide' : 'What was decided'}
      data-testid="needs-open-item"
    >
      {current ? (
        <fieldset disabled={arriving} key={current.key}>
          {open(current)}
        </fieldset>
      ) : !ready ? null : tab === 'waiting' ? (
        total === 0 && (
          <div className="needs-allclear is-calm" data-testid="needs-you-clear">
            <span className="needs-check-circle" aria-hidden="true">
              <Icon name="check" size={20} />
            </span>
            <div>
              <strong>All caught up</strong>
              <span>
                When a chat wants to run something, hands in work or ends a huddle, it shows up here with its own card.
              </span>
            </div>
          </div>
        )
      ) : (
        <p className="muted" data-testid="needs-decided-empty">
          Nothing decided yet. What you allow, deny or approve is listed here.
        </p>
      )}
    </div>
  );
  return (
    <section className="settings needs-you" data-testid="needs-you-pane">
      <div className="page">
        <h1>Needs you</h1>
        {(total > 0 || ready) && (
          <p className="page-intro" data-testid="needs-you-summary">
            {total > 0
              ? `${total} waiting${projectsWaiting > 0 ? `, across ${projectsWaiting} project${projectsWaiting === 1 ? '' : 's'}` : ''}.`
              : 'Nothing is waiting for you.'}
          </p>
        )}

        {/* Setup another AI proposed (propose_setup): only shows while one waits. */}
        <SetupProposals onError={onError} onCountChange={updateSetupCount} />

        <div className="needs-bar">
          <div className="seg needs-tabs" role="group" aria-label="Show">
            <button
              type="button"
              className={tab === 'waiting' ? 'on' : ''}
              aria-pressed={tab === 'waiting'}
              onClick={() => show('waiting')}
              data-testid="needs-tab-waiting"
            >
              Waiting <span className="muted">{total - setupCount}</span>
            </button>
            <button
              type="button"
              className={tab === 'decided' ? 'on' : ''}
              aria-pressed={tab === 'decided'}
              onClick={() => show('decided')}
              data-testid="needs-tab-decided"
            >
              Decided <span className="muted">{decidedItems.length}</span>
            </button>
          </div>
          {!wide && listShown.length > 1 && (
            <div className="needs-pager" role="group" aria-label="Go through the list" data-testid="needs-pager">
              <button
                type="button"
                className="secondary small icon-only"
                aria-label="Previous one"
                title="Previous one"
                aria-disabled={shownAt <= 0}
                onClick={() => step(-1)}
                data-testid="needs-previous"
              >
                <Icon name="chevronLeft" size={14} />
              </button>
              <span className="needs-pager-at" role="status" data-testid="needs-pager-at">
                {shownAt + 1} of {list.length}
              </span>
              <button
                type="button"
                className="secondary small icon-only"
                aria-label="Next one"
                title="Next one"
                aria-disabled={shownAt >= listShown.length - 1}
                onClick={() => step(1)}
                data-testid="needs-next"
              >
                <Icon name="chevronRight" size={14} />
              </button>
              <button type="button" className="ghost small" onClick={toList} data-testid="needs-to-list">
                Go to the list
              </button>
            </div>
          )}
        </div>

        {/* Beside the list, or over it in a narrow window: what I decide on is what I see first. */}
        <div className={`needs-split ${wide ? 'is-wide' : ''}`} ref={split}>
          {wide ? [listSide, openSide] : [openSide, listSide]}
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
          {r.text(d.title)}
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
      {d.summary && <div className="note-text">{r.text(d.summary)}</div>}
      {d.files.length > 0 && (
        <div className="needs-files" data-testid="deliverable-files">
          {d.files.map((f) => (
            <button key={f} type="button" className="chip-button" title={r.path(f)} onClick={() => open(f)}>
              <Icon name="file" size={12} />
              {baseName(r.path(f))}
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
          title={r.text(d.title)}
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
          <div className="note-text">{r.text(d.reviewerNote)}</div>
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
  const r = useRedactor();
  /** A label with its file's name in it, as the file's own chip shows it. */
  const labelOf = (label: string, file: string) =>
    label.replace(baseName(file), () => baseName(r.path(baseName(file))));
  const beforeLabel = labelOf(pair.beforeLabel, pair.beforePath);
  const afterLabel = labelOf(pair.afterLabel, pair.afterPath);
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
            <span className="ba-pane-label">{beforeLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${beforeLabel}`}
              onClick={() => onImage(beforeSrc)}
            >
              <img className="recording-cover" src={beforeSrc} alt={beforeLabel} />
            </button>
          </div>
          <div className="ba-pane">
            <span className="ba-pane-label">{afterLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${afterLabel}`}
              onClick={() => onImage(afterSrc)}
            >
              <img className="recording-cover" src={afterSrc} alt={afterLabel} />
            </button>
          </div>
        </div>
      ) : (
        <div className="ba-slider-wrap" data-testid="compare-slider-view">
          <div className="ba-stage">
            <img className="recording-cover" src={beforeSrc} alt={beforeLabel} />
            <div className="ba-after-layer" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
              <img className="recording-cover" src={afterSrc} alt={afterLabel} />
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
  const r = useRedactor();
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
            <img
              className="playtest-shot recording-cover"
              src={shot}
              alt="Playtest screenshot"
              data-testid="playtest-shot"
            />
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
                <span>{r.text(x.name)}</span>
                {x.detail && <span className="muted"> ({r.text(x.detail)})</span>}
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
            .map(([k, v]) => r.text(`${k}: ${v}`))
            .join(' · ')}
        </div>
      )}
      {c.firstError && (
        <pre className="playtest-error mono" data-testid="playtest-first-error">
          {r.text(c.firstError)}
        </pre>
      )}
    </div>
  );
}
