import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnsweredCard,
  Chat,
  Deliverable,
  HuddleSummary,
  NoteItem,
  PendingCards,
  PermissionRequest,
  Project,
  RunningTurn,
} from '../../electron/shared/types';
import { redactToolInput } from '../../electron/shared/find-text';
import type { Redactor } from '../../electron/shared/recording';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Button, Card, EmptyState, Fold, LoadingState, Notice, Page, Tag } from '../ui';
import { HandoffsSection } from './Handoffs';
import { createBusyDebouncer, needsYouTotal } from './needsYouLogic';
import { NoteCard } from './needs/NoteCard';
import { KIND_LABEL, ReviewCard, STATUS_LABEL } from './needs/ReviewCard';
import { useAiName } from './needs/useAiName';
import { agoWords, answeredLede, needsLede } from './needs/words';
import { PermissionCard } from './PermissionCard';
import { QuietCard } from './Quiet';
import { SetupProposals } from './SetupProposals';
import { ToolDetails, toolSummary } from './ToolCard';
import { useCardGuard } from './useCardGuard';
import './needs-you.css';

// Needs you: everything that waits for me in any chat, one card under the other, the longest waiting first. So a new
// one comes at the end and nothing I am reading moves.
//  - Questions: every chat's waiting permission cards. Each gets its own answer, never a shared one.
//  - Work handed in: my verdict goes to the chat. It never answers a question.
//  - Talks that are over, notes to remember, work to pass on, and setup an AI proposed.
//  - What I answered earlier, in a fold.

type Item =
  | { key: string; kind: 'ask'; at: number; chat: PendingCards; request: PermissionRequest }
  | { key: string; kind: 'quiet'; at: number; c: Chat; since: number; again: boolean }
  | { key: string; kind: 'talk'; at: number; h: HuddleSummary }
  | { key: string; kind: 'review'; at: number; d: Deliverable }
  | { key: string; kind: 'note'; at: number; n: NoteItem };

type Past =
  | { key: string; kind: 'answered'; at: number; a: AnsweredCard }
  | { key: string; kind: 'review'; at: number; d: Deliverable };

type Answer = Parameters<Parameters<typeof PermissionCard>[0]['onAnswer']>[0];

/** So many cards are drawn at once; the next ones come with a press, or as the first ones are answered. */
const SHOWN = 20;

const SCOPE_LABEL: Record<AnsweredCard['scope'], string> = {
  once: 'Allowed once',
  chat: 'Allowed for the chat',
  always: 'Always allowed',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sqlTime = (s: string) => Date.parse(`${s.replace(' ', 'T')}Z`) || 0;

/** What a request was about, in a line: the command itself, or the tool and its file. */
function askLine(r: Redactor, request: PermissionRequest): string {
  const about = toolSummary(request.tool, redactToolInput(r, request.input)).replace(/\s+/g, ' ').trim();
  if (about && (request.tool === 'Bash' || request.tool === 'PowerShell')) return about.slice(0, 200);
  const tool = request.tool.replace(/^mcp__(.+?)__(.+)$/, '$2').replace(/_/g, ' ');
  return about ? `${tool}: ${about.slice(0, 200)}` : tool;
}

export function NeedsYouPane({
  onOpenChat,
  onChanged,
  onError,
  onOpenHandoff,
  onSetupCount,
  handoffsWaiting = 0,
  huddles = [],
  onOpenHuddle,
  notes = [],
  turns = [],
  chats: chatsById,
  projects = [],
}: {
  /** What runs now: a chat that gives no sign any more waits for me too. */
  turns?: readonly RunningTurn[];
  chats?: ReadonlyMap<number, Chat>;
  projects?: readonly Project[];
  /** The notes an AI wants to remember. */
  notes?: readonly NoteItem[];
  /** The talks waiting for me (their rounds are over). */
  huddles?: HuddleSummary[];
  onOpenHuddle?(h: HuddleSummary): void;
  /** Opens one piece of work a model wants to pass on, to read and decide. */
  onOpenHandoff?(id: number): void;
  /** How many of those wait for me (they count as waiting here too). */
  onSetupCount?(count: number): void;
  handoffsWaiting?: number;
  onOpenChat(projectId: number, chatId: number): void;
  /** Something was decided or answered here: the sidebar count follows. */
  onChanged(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const aiName = useAiName();
  const [cards, setCards] = useState<PendingCards[] | null>(null);
  const [reviews, setReviews] = useState<Deliverable[] | null>(null);
  const [answered, setAnswered] = useState<AnsweredCard[]>([]);
  const [setupCount, setSetupCount] = useState(0);
  const [earlierHandoffs, setEarlierHandoffs] = useState(0);
  const [shown, setShown] = useState(SHOWN);
  const [now, setNow] = useState(Date.now);
  /** Questions that ended without my answer here: said once, so nobody wonders where a card went. */
  const [gone, setGone] = useState(0);
  const answeredHere = useRef(new Set<string>());
  const before = useRef<Set<string> | null>(null);

  const updateSetupCount = useCallback(
    (count: number) => {
      setSetupCount(count);
      onSetupCount?.(count);
    },
    [onSetupCount],
  );

  /** Only the newest answer counts: one asked for earlier can arrive later, with a card that is gone. */
  const asked = useRef(0);
  const loadCards = useCallback(() => {
    const mine = ++asked.current;
    Promise.all([unwrap(api.deliverables.pendingCards()), unwrap(api.deliverables.answeredCards())])
      .then(([pending, past]) => {
        if (asked.current !== mine) return;
        const keys = new Set(pending.flatMap((c) => c.pending.map((p) => `${c.chatId}:${p.requestId}`)));
        const left = [...(before.current ?? [])].filter((k) => !keys.has(k) && !answeredHere.current.has(k));
        before.current = keys;
        if (left.length) setGone((n) => n + left.length);
        setCards(pending);
        setAnswered(past);
        setNow(Date.now());
      })
      .catch((e) => onError(message(e)));
  }, [onError]);
  const loadHandoffs = useCallback(() => {
    unwrap(api.handoffs.list({}))
      .then((l) => setEarlierHandoffs(l.filter((h) => h.status !== 'draft').length))
      .catch((e) => onError(message(e)));
  }, [onError]);
  const loadReviews = useCallback(() => {
    unwrap(api.deliverables.list({}))
      .then(setReviews)
      .catch((e) => onError(message(e)));
  }, [onError]);

  useEffect(() => {
    const debouncer = createBusyDebouncer(loadCards, 250);
    loadCards();
    loadReviews();
    loadHandoffs();
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'permission' || event.kind === 'permission-resolved') {
        debouncer.cancel();
        loadCards();
      } else if (event.kind === 'busy') {
        debouncer.trigger();
      }
      if (event.kind === 'deliverables') loadReviews();
      if (event.kind === 'handoffs') loadHandoffs();
    });
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      off();
      clearInterval(clock);
      debouncer.cancel();
    };
  }, [loadCards, loadReviews, loadHandoffs]);

  const answer = async (chatId: number, requestId: string, a: Answer) => {
    const key = `${chatId}:${requestId}`;
    answeredHere.current.add(key);
    try {
      // By its own id: it can never be the yes to another card that came into its place.
      await unwrap(api.chats.answerPermission({ chatId, requestId, ...a }));
    } catch (e) {
      onError(message(e));
    } finally {
      loadCards();
      onChanged();
    }
  };
  const decided = () => {
    loadReviews();
    onChanged();
  };
  const approveAll = async (list: Deliverable[]) => {
    for (const d of list) await unwrap(api.deliverables.approve({ id: d.id })).catch((e) => onError(message(e)));
    decided();
  };

  const waiting = useMemo(() => (reviews ?? []).filter((d) => d.status === 'pending'), [reviews]);
  const silent = useMemo(
    () =>
      turns.flatMap((t): Item[] => {
        const c = chatsById?.get(t.chatId);
        if (t.activity.kind !== 'quiet' || !c) return [];
        const { since, again } = t.activity;
        return [{ key: `quiet:${c.id}`, kind: 'quiet', at: since, c, since, again }];
      }),
    [turns, chatsById],
  );
  const items = useMemo<Item[]>(
    () => [
      ...(cards ?? [])
        .flatMap((chat) =>
          chat.pending.map(
            (request): Item => ({
              key: `ask:${chat.chatId}:${request.requestId}`,
              kind: 'ask',
              at: chat.askedAt[request.requestId] ?? 0,
              chat,
              request,
            }),
          ),
        )
        .sort((a, b) => a.at - b.at),
      ...silent,
      ...(onOpenHuddle ? huddles.map((h): Item => ({ key: `talk:${h.id}`, kind: 'talk', at: 0, h })) : []),
      ...waiting
        .map((d): Item => ({ key: `review:${d.id}`, kind: 'review', at: sqlTime(d.createdAt), d }))
        .sort((a, b) => a.at - b.at),
      ...notes
        .map((n): Item => ({ key: `note:${n.id}`, kind: 'note', at: sqlTime(n.createdAt), n }))
        .sort((a, b) => a.at - b.at),
    ],
    [cards, silent, huddles, waiting, notes, onOpenHuddle],
  );
  const drawn = items.slice(0, shown);
  const moving = useCardGuard(drawn.map((i) => i.key));

  const past = useMemo<Past[]>(
    () =>
      [
        ...answered.map(
          (a): Past => ({ key: `answered:${a.chatId}:${a.request.requestId}`, kind: 'answered', at: a.at, a }),
        ),
        ...(reviews ?? [])
          .filter((d) => d.status !== 'pending')
          .map((d): Past => ({ key: `review:${d.id}`, kind: 'review', at: sqlTime(d.updatedAt), d })),
      ].sort((a, b) => b.at - a.at),
    [answered, reviews],
  );
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today = past.filter((p) => p.at >= midnight);
  const older = past.filter((p) => p.at < midnight);
  const yes = (p: Past) => (p.kind === 'answered' ? p.a.allowed : p.d.status === 'approved');

  const ready = cards !== null && reviews !== null;
  const chats = new Set(items.flatMap((i) => (i.kind === 'ask' ? [i.chat.chatId] : []))).size;
  const questions = items.filter((i) => i.kind === 'ask').length;
  const total = needsYouTotal({
    goAheads: questions,
    deliverablesWaiting: waiting.length,
    handoffsWaiting: onOpenHandoff ? handoffsWaiting : 0,
    setupProposals: setupCount,
    huddlesWaiting: onOpenHuddle ? huddles.length : 0,
    notesWaiting: notes.length,
    silentChats: silent.length,
  });
  // Approving many at once is for work handed in only, and only within one project.
  const bulk = [...new Map(waiting.map((d) => [d.projectId, d.projectName])).entries()]
    .map(([projectId, name]) => ({ projectId, name, list: waiting.filter((d) => d.projectId === projectId) }))
    .filter((g) => g.list.length > 1);

  /** "Skylark, Offline forecasts, 3 minutes ago", and the way to the chat. */
  const from = (c: { projectId: number; projectName: string; chatId: number; chatTitle: string }, at: number) => (
    <div className="needs-from">
      <span>
        {r.name(c.projectName)}, {r.name(c.chatTitle)}
        {at > 0 && `, ${agoWords(at, now)}`}
      </span>
      <Button
        kind="quiet"
        size="sm"
        onClick={() => onOpenChat(c.projectId, c.chatId)}
        aria-label={`Open the chat ${r.name(c.chatTitle)}`}
        testId="needs-goahead-open"
      >
        Open chat
      </Button>
    </div>
  );

  const card = (item: Item) => {
    switch (item.kind) {
      case 'ask':
        return (
          <li key={item.key} data-testid={`needs-goahead-${item.chat.chatId}`}>
            {from(item.chat, item.at)}
            <PermissionCard
              request={item.request}
              providerName={aiName(item.chat)}
              provider={item.chat.provider}
              chatId={item.chat.chatId}
              mode={item.chat.permissionMode}
              cwd={item.chat.cwd}
              onAnswer={(a) => answer(item.chat.chatId, item.request.requestId, a)}
            />
          </li>
        );
      case 'quiet': {
        const { c } = item;
        const projectName = projects.find((p) => p.id === c.projectId)?.name ?? 'Project';
        return (
          <li key={item.key} data-testid={`needs-quiet-${c.id}`}>
            {from({ projectId: c.projectId, projectName, chatId: c.id, chatTitle: c.title }, 0)}
            <QuietCard chatId={c.id} since={item.since} again={item.again} name={aiName(c)} onError={onError} />
          </li>
        );
      }
      case 'talk':
        return (
          <li key={item.key} data-testid={`needs-huddle-${item.h.id}`}>
            <div className="needs-from">
              <span>Talk it over</span>
            </div>
            <Card padded>
              <strong className="needs-what">{r.name(item.h.topic.replace(/\s+/g, ' ').trim())}</strong>
              <p className="needs-say">They are done talking. Have the answer written up, or let them go on.</p>
              <Button kind="main" onClick={() => onOpenHuddle?.(item.h)} testId={`needs-huddle-open-${item.h.id}`}>
                Open the talk
              </Button>
            </Card>
          </li>
        );
      case 'review':
        return (
          <li key={item.key} data-testid="needs-reviews">
            {from(item.d, item.at)}
            <ul className="notes needs-list">
              <ReviewCard
                d={item.d}
                onDecided={decided}
                onOpenChat={() => onOpenChat(item.d.projectId, item.d.chatId)}
                onError={onError}
              />
            </ul>
          </li>
        );
      case 'note':
        return (
          <li key={item.key} data-testid={`needs-note-${item.n.id}`}>
            <NoteCard n={item.n} ago={agoWords(item.at, now)} onDecided={onChanged} onError={onError} />
          </li>
        );
    }
  };

  return (
    <Page
      title="Needs you"
      subtitle={
        <span data-testid="needs-you-summary">
          {ready ? needsLede(chats, total - questions, questions) : 'Looking at your chats'}
        </span>
      }
      className="needs-page"
      testId="needs-you-pane"
    >
      {gone > 0 && (
        <Notice
          message={
            gone === 1
              ? 'A question is gone: it was answered somewhere else, an answer of yours covered it too, or its chat stopped.'
              : `${gone} questions are gone: answered somewhere else, covered by an answer of yours, or their chats stopped.`
          }
          onDismiss={() => setGone(0)}
          testId="needs-gone"
        />
      )}

      {/* Setup another AI proposed (propose_setup): only shows while one waits. */}
      <SetupProposals onError={onError} onCountChange={updateSetupCount} />

      {!ready && <LoadingState title="Looking at your chats" />}

      {drawn.length > 0 && (
        // While cards move up into the place of one that went, no press counts: it was meant for the one before.
        <fieldset className="needs-cards" disabled={moving} aria-label="What waits for you" data-testid="needs-cards">
          <ul>{drawn.map(card)}</ul>
        </fieldset>
      )}
      {items.length > drawn.length && (
        <Button onClick={() => setShown((n) => n + SHOWN)} testId="needs-more">
          Show {Math.min(SHOWN, items.length - drawn.length)} more of {items.length}
        </Button>
      )}

      {bulk.length > 0 && (
        <div className="needs-bulk">
          {bulk.map((g) => (
            <Button
              key={g.projectId}
              icon="check"
              title="Only what was handed in: it allows no command, and publishes and merges nothing."
              onClick={() => void approveAll(g.list)}
              testId={`needs-approve-all-${g.projectId}`}
            >
              Approve all {g.list.length} reviews in {r.name(g.name)}
            </Button>
          ))}
        </div>
      )}

      {onOpenHandoff && handoffsWaiting > 0 && <HandoffsSection onOpen={onOpenHandoff} onError={onError} />}

      {ready && total === 0 && (
        <EmptyState
          icon="check"
          title="Nothing waits for you"
          body="When an AI wants to do something that needs your yes, or hands in its work, it shows up here."
          testId="needs-you-clear"
        />
      )}

      {today.length > 0 && (
        <Fold summary={`What you answered earlier today (${today.length})`} testId="needs-today">
          <p className="needs-say">{answeredLede(today.filter(yes).length, today.length - today.filter(yes).length)}</p>
          <PastList list={today} now={now} onOpenChat={onOpenChat} onDecided={decided} onError={onError} />
        </Fold>
      )}
      {older.length > 0 && (
        <Fold summary={`Before today (${older.length})`} testId="needs-older">
          <PastList list={older} now={now} onOpenChat={onOpenChat} onDecided={decided} onError={onError} />
        </Fold>
      )}
      {onOpenHandoff && handoffsWaiting === 0 && earlierHandoffs > 0 && (
        <Fold summary={`Work passed on earlier (${earlierHandoffs})`} testId="needs-handoffs">
          <HandoffsSection onOpen={onOpenHandoff} onError={onError} />
        </Fold>
      )}
    </Page>
  );
}

/** What I answered, a line each; open one to read all of it. */
function PastList({
  list,
  now,
  onOpenChat,
  onDecided,
  onError,
}: {
  list: readonly Past[];
  now: number;
  onOpenChat(projectId: number, chatId: number): void;
  onDecided(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const shown = all ? list : list.slice(0, 60);
  return (
    <>
      <ul className="needs-past">
        {shown.map((p) => {
          const c = p.kind === 'answered' ? p.a : p.d;
          const isOpen = open === p.key;
          const good = p.kind === 'answered' ? p.a.allowed : p.d.status === 'approved';
          const verdict =
            p.kind === 'review' ? STATUS_LABEL[p.d.status] : p.a.allowed ? SCOPE_LABEL[p.a.scope] : 'You said no';
          return (
            <li key={p.key}>
              <button
                type="button"
                className="needs-past-row"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : p.key)}
                data-testid={p.kind === 'answered' ? `needs-row-answered-${p.a.chatId}` : `needs-row-review-${p.d.id}`}
              >
                <span className={`needs-past-what${p.kind === 'answered' ? ' mono' : ''}`}>
                  {p.kind === 'answered' ? askLine(r, p.a.request) : `${KIND_LABEL[p.d.kind]}: ${r.text(p.d.title)}`}
                </span>
                <span className="needs-past-who">
                  {r.name(c.projectName)}, {r.name(c.chatTitle)}, {agoWords(p.at, now)}
                </span>
                <Tag tone={good ? 'ok' : 'neutral'}>{verdict}</Tag>
              </button>
              {isOpen && p.kind === 'answered' && (
                <div className="needs-past-open" data-testid="needs-answered">
                  {p.a.request.risk && <Tag tone="warn">{p.a.request.risk.label}</Tag>}
                  <ToolDetails tool={p.a.request.tool} input={redactToolInput(r, p.a.request.input)} />
                  {p.a.message && (
                    <div className="needs-note">
                      <span className="small-label">What you said</span>
                      <div className="note-text">{r.text(p.a.message)}</div>
                    </div>
                  )}
                  <Button size="sm" onClick={() => onOpenChat(c.projectId, c.chatId)}>
                    Open chat
                  </Button>
                </div>
              )}
              {isOpen && p.kind === 'review' && (
                <ul className="notes needs-list">
                  <ReviewCard
                    d={p.d}
                    onDecided={onDecided}
                    onOpenChat={() => onOpenChat(c.projectId, c.chatId)}
                    onError={onError}
                  />
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length < list.length && (
        <Button size="sm" onClick={() => setAll(true)}>
          Show all {list.length}
        </Button>
      )}
    </>
  );
}
