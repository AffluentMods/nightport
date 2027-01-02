import { useCallback, useEffect, useState } from 'react';
import type {
  Chat,
  FinishedTask,
  PendingCards,
  Project,
  ProviderId,
  QueuedMessage,
  RunningTask,
  TasksSnapshot,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { formatDuration, toolWords } from '../words';
import { confirmDialog } from './ConfirmDialog';
import { Button, Card, EmptyState, Page, Row, Section, StateMark, Tag } from '../ui';
import { ProofEvidence, useProofsOf } from './GameProofs';
import type { IconName } from './Icon';
import { PermissionCard } from './PermissionCard';
import { QuietActs } from './Quiet';
import { evidenceWords, proofsOfChat } from './proofMatch';
import { useCardGuard } from './useCardGuard';
import { useAiName } from './needs/useAiName';
import {
  endWords,
  isUsedUp,
  nowWords,
  stopAllWords,
  stopsOf,
  tasksLede,
  toolCount,
  troubled,
  waitWords,
  workingChats,
} from './tasksView';
import './tasks.css';

// Running now (was: Tasks): who is at work, on what and for how long, with one Stop each. Under it what waits to
// start and what finished today. A question that holds a chat up can be answered right here too.

const TASK_KIND: Record<RunningTask['kind'], { words: string; icon: IconName }> = {
  shell: { words: 'Shell command', icon: 'terminal' },
  agent: { words: 'Subagent', icon: 'sparkle' },
  workflow: { words: 'Workflow', icon: 'activity' },
  other: { words: 'Task', icon: 'activity' },
};

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format;

/** "12 tool uses, 203.2K tokens": a subagent's work so far. */
export function progressWords(t: RunningTask): string {
  return [toolCount(t.toolUses), t.tokens ? `${compact(t.tokens)} tokens` : ''].filter(Boolean).join(', ');
}

/** Finished shows this many until I ask for all. */
const FINISHED_SHOWN = 40;

interface Props {
  snapshot: TasksSnapshot;
  chats: Chat[];
  projects: Project[];
  onOpenChat(chat: Chat): void;
  /** The Workspace map; not on the phone. */
  onSeeMap?(): void;
  onChanged(): void;
  onError(message: string): void;
}

export function TasksPane({ snapshot, chats, projects, onOpenChat, onSeeMap, onChanged, onError }: Props) {
  const r = useRedactor();
  const [now, setNow] = useState(Date.now());
  const [stopping, setStopping] = useState<Set<string>>(new Set());
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [allFinished, setAllFinished] = useState(false);
  /** The chat whose question is open here. */
  const [asking, setAsking] = useState<number | null>(null);
  const anyRunning = snapshot.turns.length > 0 || snapshot.tasks.length > 0;
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  // Elapsed times tick once a second while something runs.
  useEffect(() => {
    if (!anyRunning) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyRunning]);

  // The page opens from the status bar and a shortcut too: a screen reader says where I am.
  useEffect(() => document.querySelector<HTMLElement>('.run-page .ui-page-title')?.focus(), []);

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
  const modelName = useAiName();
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
  /** An AI may take a few seconds to stop: the button says "Stopping" until it has (the app ends it after 10). */
  const untilStopped = async (stops: { chatId: number; taskId?: string }[]) => {
    const until = Date.now() + 12_000;
    for (;;) {
      const s = await unwrap(api.tasks.list());
      const on = stops.some((x) => {
        const was = snapshot.turns.find((t) => t.chatId === x.chatId);
        return x.taskId
          ? s.tasks.some((t) => t.chatId === x.chatId && t.taskId === x.taskId)
          : s.turns.some((t) => t.chatId === x.chatId && (!was || t.startedAt === was.startedAt));
      });
      if (!on || Date.now() > until) return;
      await new Promise((done) => setTimeout(done, 250));
    }
  };
  const stop = (key: string, chatId: number, taskId?: string) =>
    doing(
      key,
      unwrap(api.tasks.stop({ chatId, taskId })).then(() => untilStopped([{ chatId, taskId }])),
    );

  const stopAll = async () => {
    const names = [...workingChats(snapshot)].map((id) => titleOf(id));
    const ok = await confirmDialog({
      title: 'Stop everything?',
      body: stopAllWords(snapshot),
      lists: [{ label: names.length === 1 ? 'This chat stops' : `These ${names.length} chats stop`, items: names }],
      confirm: 'Stop everything',
      cancel: names.length === 1 ? 'Let it work' : 'Let them work',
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
      if (!failed.length) return untilStopped(stops);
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
  ) =>
    unwrap(api.chats.answerPermission({ chatId, requestId, ...a }))
      .catch(report)
      .finally(loadCards);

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

  /** A chat's name, which opens it. */
  const name = (id: number) => {
    const chat = chatOf(id);
    return chat ? (
      <button type="button" className="run-name" title={r.name(chat.title)} onClick={() => onOpenChat(chat)}>
        {r.name(chat.title)}
      </button>
    ) : (
      titleOf(id)
    );
  };

  const stopButton = (key: string, what: string, testId: string, chatId: number, taskId?: string) => {
    const going = stopping.has(key) || stopping.has('all');
    return (
      <Button
        size="sm"
        onClick={() => stop(key, chatId, taskId)}
        disabled={going}
        aria-label={`Stop ${what}`}
        testId={testId}
      >
        {going ? 'Stopping' : 'Stop'}
      </Button>
    );
  };

  /** A command or a helper of a chat, under it. */
  const taskRow = (t: RunningTask) => {
    const kind = TASK_KIND[t.kind];
    const work = progressWords(t);
    const doingNow = t.doing ? r.text(t.doing) : t.lastTool ? toolWords(t.lastTool) : '';
    const on = t.summary ? r.text(t.summary) : doingNow && `Now: ${doingNow}`;
    return (
      <Row
        key={t.taskId}
        testId={`running-task-${t.taskId}`}
        className="run-part"
        icon={kind.icon}
        title={<span className={t.kind === 'shell' ? 'mono' : undefined}>{r.text(t.description)}</span>}
        subtitle={
          <>
            {t.background ? `${kind.words} in the background` : kind.words}, {formatDuration(now - t.startedAt)}
            {work && <span data-testid={`task-work-${t.taskId}`}>, {work}</span>}
            {on && <span className="run-on">{on}</span>}
          </>
        }
        trailing={stopButton(
          `task-${t.chatId}-${t.taskId}`,
          r.text(t.description),
          `stop-task-${t.taskId}`,
          t.chatId,
          t.taskId,
        )}
      />
    );
  };

  const workingRow = (id: number) => {
    const turn = snapshot.turns.find((t) => t.chatId === id);
    const tasks = snapshot.tasks.filter((t) => t.chatId === id);
    const asks = cards.find((c) => c.chatId === id);
    const questions = asks?.pending.length ?? 0;
    const waits = turn?.activity.kind === 'waiting';
    const quiet = turn?.activity.kind === 'quiet' ? turn.activity : null;
    const provider = turn?.provider ?? chatOf(id)?.provider ?? 'claude';
    const shows = proofsOfChat(proofs, id);
    const who = [whoIn(id, provider), projectOf(id)].filter(Boolean).join(', ');
    return (
      <li key={id} data-testid={`running-chat-${id}`}>
        <Row
          testId={turn ? `running-turn-${id}` : undefined}
          leading={
            <StateMark
              state={waits ? 'waiting' : quiet ? 'silent' : 'working'}
              label={waits ? 'Waits for you' : quiet ? 'Gives no sign any more' : 'Working'}
              glyphOnly
            />
          }
          title={name(id)}
          subtitle={
            <span data-testid={`turn-activity-${id}`}>
              {who}. {turn ? nowWords(turn, now, (t) => r.text(t)) : 'Its answer is done. This still runs:'}
              {turn && turn.toolUses > 0 && `, ${toolCount(turn.toolUses)}`}
            </span>
          }
          trailing={
            <>
              {shows.length > 0 && (
                <Button
                  kind="quiet"
                  size="sm"
                  aria-expanded={evidence === id}
                  onClick={() => setEvidence(evidence === id ? null : id)}
                  testId={`tasks-evidence-${id}`}
                >
                  {shows.length === 1 ? evidenceWords(shows[0]!) : `Evidence for ${shows.length} tasks`}
                </Button>
              )}
              {questions > 0 && (
                <Button
                  kind="main"
                  size="sm"
                  aria-expanded={asking === id}
                  onClick={() => setAsking(asking === id ? null : id)}
                  testId={`tasks-answer-${id}`}
                >
                  {questions === 1 ? 'Answer' : `Answer ${questions}`}
                </Button>
              )}
              {quiet && <QuietActs chatId={id} again={quiet.again} onError={onError} />}
              {turn && !quiet && stopButton(`turn-${id}`, titleOf(id), `stop-turn-${id}`, id)}
            </>
          }
        />
        {asks && questions > 0 && asking === id && (
          <fieldset className="run-asks" disabled={settling} aria-label={`${titleOf(id)} waits for your answer`}>
            {asks.pending.map((request) => (
              <PermissionCard
                key={request.requestId}
                request={request}
                providerName={modelName(asks)}
                provider={asks.provider}
                chatId={id}
                mode={asks.permissionMode}
                cwd={asks.cwd}
                onAnswer={(a) => answer(id, request.requestId, a)}
              />
            ))}
          </fieldset>
        )}
        {tasks.map(taskRow)}
        {evidence === id &&
          shows.map((v) => (
            <div key={v.id} className="run-evidence">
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

  const messageRow = (q: QueuedMessage) => {
    const model = whoIn(q.chatId, 'claude');
    const from = q.fromChat === null ? '' : q.from ? `From ${r.name(q.from.title)}. ` : 'From another chat. ';
    const working = busy.has(q.chatId);
    return (
      <li key={q.id}>
        <Row
          testId={`tasks-message-${q.id}`}
          leading={<StateMark state="waiting" label="Waiting to start" glyphOnly />}
          title={r.text(q.text) || 'Files only'}
          subtitle={
            <>
              To {name(q.chatId)}. {from}
              {waitWords(q, working, model)}
            </>
          }
          trailing={
            !working &&
            !q.held && (
              <Button
                size="sm"
                disabled={stopping.has(`send-${q.id}`)}
                onClick={() => doing(`send-${q.id}`, unwrap(api.chats.queueSendNow({ id: q.id })))}
                testId={`tasks-send-${q.id}`}
              >
                Send now
              </Button>
            )
          }
        />
      </li>
    );
  };

  /** One that failed and has not worked since: it stays on top, with what can be done about it. */
  const inTrouble = new Set(errors.map((f) => f.id));
  const finishedRow = (f: FinishedTask) => {
    const chat = chatOf(f.chatId);
    const trouble = inTrouble.has(f.id);
    const usedUp = f.outcome === 'error' && isUsedUp(f.reason);
    const who = whoIn(f.chatId, f.provider);
    const at = new Date(f.endedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const where = f.kind === 'turn' ? projectOf(f.chatId) : `${TASK_KIND[f.kind].words} from ${titleOf(f.chatId)}`;
    const mark =
      f.outcome === 'done' ? (
        <StateMark state="finished" glyphOnly />
      ) : f.outcome === 'stopped' ? (
        <Tag icon="stop">
          <span className="visually-hidden">Stopped</span>
        </Tag>
      ) : (
        <StateMark state={usedUp ? 'waiting' : 'failed'} label={usedUp ? 'Plan used up' : 'Failed'} glyphOnly />
      );
    return (
      <li key={f.id} data-testid={trouble ? `tasks-error-${f.chatId}` : undefined}>
        <Row
          testId={`finished-${f.id}`}
          leading={<span data-testid={`finished-outcome-${f.id}`}>{mark}</span>}
          title={
            f.kind === 'turn' ? (
              name(f.chatId)
            ) : (
              <span className={f.kind === 'shell' ? 'mono' : undefined}>{r.text(f.description)}</span>
            )
          }
          subtitle={
            <>
              {endWords(f, f.kind === 'turn' ? who : '', r.text(f.reason))}
              <span className="run-on">{[where, toolCount(f.toolUses), `at ${at}`].filter(Boolean).join(', ')}</span>
            </>
          }
          trailing={
            trouble && chat ? (
              <>
                {usedUp && (
                  <Button
                    size="sm"
                    onClick={() => onOpenChat(chat)}
                    aria-label={`Choose who goes on in ${titleOf(f.chatId)}`}
                  >
                    Choose
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={stopping.has(`retry-${f.chatId}`)}
                  aria-label={`Try again in ${titleOf(f.chatId)}`}
                  title="Sends your last message there again"
                  onClick={() => doing(`retry-${f.chatId}`, unwrap(api.chats.retry({ chatId: f.chatId })))}
                  testId={`tasks-retry-${f.chatId}`}
                >
                  Try again
                </Button>
              </>
            ) : null
          }
        />
      </li>
    );
  };

  // A command a helper waited for is part of that helper's work, not a row of its own.
  const ended = [...errors, ...snapshot.finished.filter((f) => !f.inner && !inTrouble.has(f.id))];
  const finished = allFinished ? ended : ended.slice(0, FINISHED_SHOWN);

  return (
    <Page
      title="Running now"
      subtitle={
        <>
          What every AI is doing at this moment.{' '}
          <span data-testid="tasks-lede" role="status">
            {tasksLede(snapshot)}
          </span>
        </>
      }
      actions={
        <div className="run-actions">
          {onSeeMap && (
            <Button kind="quiet" icon="city" onClick={onSeeMap} testId="see-as-map">
              See it as a map
            </Button>
          )}
          {anyRunning && (
            <Button
              kind="danger"
              icon="stop"
              disabled={stopping.has('all')}
              onClick={() => void stopAll()}
              testId="tasks-stop-all"
            >
              Stop everything
            </Button>
          )}
        </div>
      }
      className="run-page"
      testId="tasks-page"
    >
      {chatIds.length > 0 ? (
        <Card>
          <ul className="run-list" data-testid="tasks-running">
            {chatIds.map(workingRow)}
          </ul>
        </Card>
      ) : (
        <EmptyState
          title="No AI is at work"
          body="When one answers, or runs a command or a helper, it shows here with what it is doing and a Stop."
          testId="tasks-none"
        />
      )}
      {waitingMessages.length > 0 && (
        <Section title="Waiting to start" card>
          <ul className="run-list" data-testid="tasks-waiting">
            {waitingMessages.map(messageRow)}
          </ul>
        </Section>
      )}
      {ended.length > 0 && (
        <Section
          title="Finished today"
          actions={
            <Button
              kind="quiet"
              size="sm"
              onClick={() => void unwrap(api.tasks.clearFinished()).then(onChanged).catch(report)}
              testId="tasks-clear"
            >
              Clear the list
            </Button>
          }
        >
          <Card>
            <ul className="run-list" data-testid="tasks-finished">
              {finished.map(finishedRow)}
            </ul>
          </Card>
          {finished.length < ended.length && (
            <Button kind="quiet" size="sm" onClick={() => setAllFinished(true)}>
              Show all {ended.length}
            </Button>
          )}
        </Section>
      )}
    </Page>
  );
}
