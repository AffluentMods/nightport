import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Chat,
  FinishedTask,
  PendingCards,
  Project,
  ProviderId,
  QueuedMessage,
  RunningTask,
  RunningTurn,
  TaskOutcome,
  TasksSnapshot,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { activityWords, formatDuration, toolWords } from '../words';
import { confirmDialog } from './ConfirmDialog';
import { ChatMark, useModelName } from './ChatMark';
import { ProofEvidence, useProofsOf } from './GameProofs';
import { Icon, type IconName } from './Icon';
import { PermissionCard } from './PermissionCard';
import { evidenceWords, proofsOfChat } from './proofMatch';
import { useCardGuard } from './useCardGuard';
import { stopsOf, tasksLede, toolCount, troubled, waitWords, workingChats } from './tasksView';
import './tasks.css';

// Tasks (11.3): what every chat is doing now, what waits to start, and what finished today. A request
// that holds a chat up is answered right here, on the same card as in the chat.

const TASK_KIND: Record<RunningTask['kind'], { words: string; icon: IconName }> = {
  shell: { words: 'Shell command', icon: 'terminal' },
  agent: { words: 'Subagent', icon: 'sparkle' },
  workflow: { words: 'Workflow', icon: 'activity' },
  other: { words: 'Task', icon: 'activity' },
};

const OUTCOME: Record<TaskOutcome, { words: string; icon: IconName }> = {
  done: { words: 'Done', icon: 'check' },
  stopped: { words: 'Stopped', icon: 'stop' },
  error: { words: 'Ended with an error', icon: 'alert' },
};

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format;

/** "12 tool uses, 203.2K tokens": a subagent's work so far. */
export function progressWords(t: RunningTask): string {
  return [toolCount(t.toolUses), t.tokens ? `${compact(t.tokens)} tokens` : ''].filter(Boolean).join(', ');
}

/** Finished shows this many until I ask for all. */
const FINISHED_SHOWN = 40;

type Tab = 'now' | 'waiting' | 'finished';

interface Props {
  snapshot: TasksSnapshot;
  chats: Chat[];
  projects: Project[];
  onOpenChat(chat: Chat): void;
  onChanged(): void;
  onError(message: string): void;
}

export function TasksPane({ snapshot, chats, projects, onOpenChat, onChanged, onError }: Props) {
  const r = useRedactor();
  const [tab, setTab] = useState<Tab>('now');
  const [now, setNow] = useState(Date.now());
  const [stopping, setStopping] = useState<Set<string>>(new Set());
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [allFinished, setAllFinished] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const anyRunning = snapshot.turns.length > 0 || snapshot.tasks.length > 0;
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  // Elapsed times tick once a second while something runs.
  useEffect(() => {
    if (!anyRunning) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyRunning]);

  useEffect(() => heading.current?.focus(), []);

  // The cards themselves, read again when one is asked or answered, here or elsewhere.
  const loadCards = useCallback(() => {
    unwrap(api.deliverables.pendingCards()).then(setCards).catch(report);
  }, [report]);
  useEffect(() => {
    loadCards();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'permission' || event.kind === 'permission-resolved' || event.kind === 'busy') loadCards();
    });
  }, [loadCards]);

  const chatOf = (id: number) => chats.find((c) => c.id === id);
  const modelName = useModelName();
  /** Who answers in a chat: a chat that's gone is known by its model alone. */
  const whoIn = (id: number, provider: ProviderId) => modelName(chatOf(id) ?? { provider, profileId: null });
  // Both are only ever shown, so they hand back the stand-in while recording mode is on.
  const titleOf = (id: number) => {
    const title = chatOf(id)?.title;
    return title ? r.name(title) : 'A chat';
  };
  const projectOf = (id: number) => {
    const name = projects.find((p) => p.id === chatOf(id)?.projectId)?.name;
    return name ? r.name(name) : undefined;
  };

  const doing = (key: string, action: Promise<unknown>) => {
    setStopping((prev) => new Set(prev).add(key));
    action.catch(report).finally(() => {
      setStopping((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      onChanged();
    });
  };
  const stop = (key: string, chatId: number, taskId?: string) => doing(key, unwrap(api.tasks.stop({ chatId, taskId })));

  const stopAll = async () => {
    const names = [...workingChats(snapshot)].map((id) => titleOf(id));
    const ok = await confirmDialog({
      title: 'Stop everything that is running?',
      body: 'Files already changed stay as they are, and messages that wait stay waiting. You can send any chat on again.',
      lists: [{ label: names.length === 1 ? '1 chat' : `${names.length} chats`, items: names }],
      confirm: 'Stop everything',
      cancel: 'Keep working',
      danger: true,
    });
    if (!ok) return;
    // What runs now, not when I was asked. One that ended in the meantime is no error.
    const all = await unwrap(api.tasks.list()).catch(() => snapshot);
    const stops = stopsOf(all);
    const stopEach = async () => {
      const failed = (await Promise.allSettled(stops.map((s) => unwrap(api.tasks.stop(s))))).flatMap((r, i) =>
        r.status === 'rejected' ? [stops[i]!] : [],
      );
      if (!failed.length) return;
      const still = stopsOf(await unwrap(api.tasks.list()));
      const left = failed.filter((f) => still.some((s) => s.chatId === f.chatId && s.taskId === f.taskId));
      if (left.length)
        throw new Error(`Couldn't stop ${[...new Set(left.map((s) => titleOf(s.chatId)))].join(', ')}. Try again.`);
    };
    doing('all', stopEach());
  };

  const answer = (
    chatId: number,
    requestId: string,
    a: Parameters<Parameters<typeof PermissionCard>[0]['onAnswer']>[0],
  ) => {
    unwrap(api.chats.answerPermission({ chatId, requestId, ...a }))
      .catch(report)
      .finally(loadCards);
  };

  const chatIds = workingChats(snapshot);
  const errors = troubled(snapshot);
  const proofs = useProofsOf(chatIds.flatMap((id) => chatOf(id)?.projectId ?? []));
  /** The chat whose evidence is open. */
  const [evidence, setEvidence] = useState<number | null>(null);
  const settling = useCardGuard(
    chatIds.flatMap((id) => cards.find((c) => c.chatId === id)?.pending.map((p) => p.requestId) ?? []),
  );
  const waitingMessages = snapshot.waiting;
  const busy = new Set(snapshot.turns.map((t) => t.chatId));

  const name = (id: number, className = 'task-title') => {
    const chat = chatOf(id);
    return chat ? (
      <button
        type="button"
        className={`${className} link-button`}
        title={r.name(chat.title)}
        onClick={() => onOpenChat(chat)}
      >
        {r.name(chat.title)}
      </button>
    ) : (
      <span className={className}>{titleOf(id)}</span>
    );
  };
  const openButton = (id: number) => {
    const chat = chatOf(id);
    return (
      chat && (
        <button
          type="button"
          className="ghost small"
          aria-label={`Open ${r.name(chat.title)}`}
          onClick={() => onOpenChat(chat)}
        >
          Open
        </button>
      )
    );
  };

  const stopButton = (key: string, what: string, testId: string, chatId: number, taskId?: string) => (
    <button
      type="button"
      className="secondary small"
      onClick={() => stop(key, chatId, taskId)}
      disabled={stopping.has(key) || stopping.has('all')}
      aria-label={`Stop ${what}`}
      data-testid={testId}
    >
      <Icon name="stop" size={12} />
      {stopping.has(key) || stopping.has('all') ? 'Stopping' : 'Stop'}
    </button>
  );

  const taskRow = (t: RunningTask) => {
    const kind = TASK_KIND[t.kind];
    const work = progressWords(t);
    const doingNow = t.doing ? r.text(t.doing) : t.lastTool ? toolWords(t.lastTool) : '';
    const on = t.summary ? r.text(t.summary) : doingNow && `Now: ${doingNow}`;
    return (
      <li key={t.taskId} className="task-row" data-testid={`running-task-${t.taskId}`}>
        <span className="task-lead task-icon" aria-hidden="true">
          <Icon name={kind.icon} size={14} />
        </span>
        <div className="task-main">
          <span className={`task-title ${t.kind === 'shell' ? 'mono' : ''}`}>{r.text(t.description)}</span>
          <div className="task-status">
            {t.background ? `${kind.words} in the background` : kind.words}, for {formatDuration(now - t.startedAt)}
            {work && <span data-testid={`task-work-${t.taskId}`}>, {work}</span>}
          </div>
          {on && <div className="task-meta">{on}</div>}
        </div>
        {stopButton(`task-${t.chatId}-${t.taskId}`, r.text(t.description), `stop-task-${t.taskId}`, t.chatId, t.taskId)}
      </li>
    );
  };

  const turnWords = (t: RunningTurn) => (
    <>
      <span data-testid={`turn-activity-${t.chatId}`}>
        {activityWords(t.activity)}, for {formatDuration(now - t.startedAt)}
      </span>
      {t.toolUses > 0 && <span>{toolCount(t.toolUses)}</span>}
    </>
  );

  const chatCard = (id: number) => {
    const turn = snapshot.turns.find((t) => t.chatId === id);
    const tasks = snapshot.tasks.filter((t) => t.chatId === id);
    const asks = cards.find((c) => c.chatId === id);
    const waits = turn?.activity.kind === 'waiting';
    const provider = turn?.provider ?? chatOf(id)?.provider ?? 'claude';
    const shows = proofsOfChat(proofs, id);
    return (
      <li key={id} className={`tasks-card ${waits ? 'is-waiting' : ''}`} data-testid={`running-chat-${id}`}>
        <div className="tasks-card-head" data-testid={turn ? `running-turn-${id}` : undefined}>
          <ChatMark chat={chatOf(id) ?? { provider, profileId: null }} size={18} />
          <div className="task-main">
            {name(id)}
            <div className={`tasks-facts ${waits ? 'is-warn' : ''}`}>
              {turn ? turnWords(turn) : <span>Its answer is done. This still runs:</span>}
              {projectOf(id) && <span className="tasks-project">{projectOf(id)}</span>}
            </div>
          </div>
          <div className="tasks-card-actions">
            {shows.length > 0 && (
              <button
                type="button"
                className="ghost small"
                aria-expanded={evidence === id}
                onClick={() => setEvidence(evidence === id ? null : id)}
                data-testid={`tasks-evidence-${id}`}
              >
                {shows.length === 1 ? evidenceWords(shows[0]!) : `Evidence for ${shows.length} tasks`}
              </button>
            )}
            {openButton(id)}
            {turn && stopButton(`turn-${id}`, titleOf(id), `stop-turn-${id}`, id)}
          </div>
        </div>
        {asks && asks.pending.length > 0 && (
          <fieldset className="tasks-asks" disabled={settling} aria-label={`${titleOf(id)} needs your OK`}>
            {asks.pending.map((request) => (
              <PermissionCard
                key={request.requestId}
                request={request}
                providerName={modelName(asks)}
                cwd={asks.cwd}
                onAnswer={(a) => answer(id, request.requestId, a)}
              />
            ))}
          </fieldset>
        )}
        {tasks.length > 0 && <ul className="task-list tasks-sub">{tasks.map(taskRow)}</ul>}
        {evidence === id &&
          shows.map((v) => (
            <div key={v.id} className="tasks-evidence">
              <strong>
                {v.task === null ? '' : `Task ${v.task}: `}
                {r.text(v.title)}
              </strong>
              <ProofEvidence v={v} onError={onError} />
            </div>
          ))}
      </li>
    );
  };

  const errorCard = (f: FinishedTask) => (
    <li key={f.id} className="tasks-card is-error" data-testid={`tasks-error-${f.chatId}`}>
      <div className="tasks-card-head">
        <span className="outcome is-error" aria-hidden="true">
          <Icon name="alert" size={18} />
        </span>
        <div className="task-main">
          {name(f.chatId)}
          <div className="tasks-facts">
            <span>
              {whoIn(f.chatId, f.provider)} stopped on an error after {spent(f)}
            </span>
            {toolCount(f.toolUses) && <span>{toolCount(f.toolUses)}</span>}
            {projectOf(f.chatId) && <span className="tasks-project">{projectOf(f.chatId)}</span>}
          </div>
        </div>
        <div className="tasks-card-actions">
          {openButton(f.chatId)}
          {chatOf(f.chatId) && (
            <button
              type="button"
              className="secondary small"
              disabled={stopping.has(`retry-${f.chatId}`)}
              aria-label={`Try again in ${titleOf(f.chatId)}`}
              title="Sends your last message there again"
              onClick={() => doing(`retry-${f.chatId}`, unwrap(api.chats.retry({ chatId: f.chatId })))}
              data-testid={`tasks-retry-${f.chatId}`}
            >
              <Icon name="refresh" size={13} />
              Try again
            </button>
          )}
        </div>
      </div>
      {f.reason && <p className="tasks-reason">{r.text(f.reason)}</p>}
    </li>
  );

  const messageRow = (q: QueuedMessage) => {
    const chat = chatOf(q.chatId);
    const model = whoIn(q.chatId, 'claude');
    const from = q.fromChat === null ? '' : q.from ? `From ${r.name(q.from.title)}. ` : 'From another chat. ';
    const working = busy.has(q.chatId);
    return (
      <li key={q.id} className="task-row" data-testid={`tasks-message-${q.id}`}>
        <span className="task-lead" aria-hidden="true">
          <ChatMark chat={chat ?? { provider: 'claude', profileId: null }} />
        </span>
        <div className="task-main">
          <span className="task-title">{r.text(q.text) || 'Files only'}</span>
          <div className="task-status">
            To {titleOf(q.chatId)}. {from}
            {waitWords(q, working, model)}
          </div>
        </div>
        <div className="tasks-card-actions">
          {openButton(q.chatId)}
          {!working && !q.held && (
            <button
              type="button"
              className="secondary small"
              disabled={stopping.has(`send-${q.id}`)}
              onClick={() => doing(`send-${q.id}`, unwrap(api.chats.queueSendNow({ id: q.id })))}
              data-testid={`tasks-send-${q.id}`}
            >
              Send now
            </button>
          )}
        </div>
      </li>
    );
  };

  const finishedRow = (f: FinishedTask) => {
    const o = OUTCOME[f.outcome];
    const at = new Date(f.endedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const what =
      f.kind === 'turn' ? whoIn(f.chatId, f.provider) : `${TASK_KIND[f.kind].words} from ${titleOf(f.chatId)}`;
    const facts = [what, projectOf(f.chatId), toolCount(f.toolUses)].filter(Boolean).join(', ');
    return (
      <li key={f.id} className="task-row" data-testid={`finished-${f.id}`}>
        <span className={`task-lead outcome is-${f.outcome}`} aria-hidden="true">
          <Icon name={o.icon} size={13} />
        </span>
        <div className="task-main">
          {f.kind === 'turn' ? (
            name(f.chatId)
          ) : (
            <span className={`task-title ${f.kind === 'shell' ? 'mono' : ''}`}>{r.text(f.description)}</span>
          )}
          <div className="task-status">{facts}</div>
        </div>
        <div className="tasks-ended">
          <span className={`outcome-words is-${f.outcome}`} data-testid={`finished-outcome-${f.id}`}>
            {o.words}
          </span>
          <span className="task-status">
            {f.outcome === 'done' ? 'in' : 'after'} {spent(f)}, at {at}
          </span>
        </div>
      </li>
    );
  };

  const nowCount = chatIds.length + errors.length;
  // A command a subagent waited for is part of that subagent's work, not a row of its own.
  const ended = snapshot.finished.filter((f) => !f.inner);
  const finished = allFinished ? ended : ended.slice(0, FINISHED_SHOWN);
  const tabs: { id: Tab; label: string; n: number }[] = [
    { id: 'now', label: 'Working', n: nowCount },
    { id: 'waiting', label: 'Waiting to start', n: waitingMessages.length },
    { id: 'finished', label: 'Finished today', n: ended.length },
  ];

  return (
    <div className="settings">
      <section className="page tasks-page" aria-labelledby="tasks-title" data-testid="tasks-page">
        <div className="tasks-top-row">
          <div>
            <h1 id="tasks-title" ref={heading} tabIndex={-1}>
              Tasks
            </h1>
            <p className="tasks-lede" data-testid="tasks-lede" aria-live="polite">
              {tasksLede(snapshot)}
            </p>
          </div>
          {anyRunning && (
            <button
              type="button"
              className="secondary danger"
              disabled={stopping.has('all')}
              onClick={() => void stopAll()}
              data-testid="tasks-stop-all"
            >
              Stop everything
            </button>
          )}
        </div>
        <div className="tasks-bar">
          <div className="seg" role="group" aria-label="Show">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={tab === t.id ? 'on' : ''}
                aria-pressed={tab === t.id}
                onClick={() => setTab(t.id)}
                data-testid={`tasks-tab-${t.id}`}
              >
                {t.label} <span className="muted">{t.n}</span>
              </button>
            ))}
          </div>
          {tab === 'finished' && ended.length > 0 && (
            <button
              type="button"
              className="ghost small"
              onClick={() => void unwrap(api.tasks.clearFinished()).then(onChanged).catch(report)}
              data-testid="tasks-clear"
            >
              Clear finished
            </button>
          )}
        </div>

        {tab === 'now' &&
          (nowCount > 0 ? (
            <ul className="tasks-cards" data-testid="tasks-running">
              {chatIds.map(chatCard)}
              {errors.map(errorCard)}
            </ul>
          ) : (
            <p className="tasks-empty">
              When an AI is working, or runs a command or a subagent, it shows here with what it is doing.
            </p>
          ))}
        {tab === 'waiting' &&
          (waitingMessages.length > 0 ? (
            <ul className="task-list tasks-rows" data-testid="tasks-waiting">
              {waitingMessages.map(messageRow)}
            </ul>
          ) : (
            <p className="tasks-empty">
              Nothing waits. A message you send while an AI is working waits here until it has finished.
            </p>
          ))}
        {tab === 'finished' &&
          (ended.length > 0 ? (
            <>
              <ul className="task-list tasks-rows" data-testid="tasks-finished">
                {finished.map(finishedRow)}
              </ul>
              {finished.length < ended.length && (
                <button type="button" className="ghost small tasks-more" onClick={() => setAllFinished(true)}>
                  Show all {ended.length}
                </button>
              )}
            </>
          ) : (
            <p className="tasks-empty">Nothing has finished yet today.</p>
          ))}
      </section>
    </div>
  );
}

const spent = (f: FinishedTask) =>
  f.endedAt - f.startedAt < 1000 ? 'less than a second' : formatDuration(f.endedAt - f.startedAt);
