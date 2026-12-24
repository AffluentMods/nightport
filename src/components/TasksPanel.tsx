import { useEffect, useRef, useState } from 'react';
import type {
  Chat,
  FinishedTask,
  Project,
  RunningTask,
  RunningTurn,
  TaskOutcome,
  TasksSnapshot,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, MODEL_NAMES, type IconName } from './Icon';
import { activityWords, formatDuration, toolWords } from '../words';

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
  const parts: string[] = [];
  if (t.toolUses) parts.push(`${t.toolUses} tool use${t.toolUses === 1 ? '' : 's'}`);
  if (t.tokens) parts.push(`${compact(t.tokens)} tokens`);
  return parts.join(', ');
}

interface Props {
  snapshot: TasksSnapshot;
  chats: Chat[];
  projects: Project[];
  onOpenChat(chat: Chat): void;
  onClose(): void;
  onChanged(): void;
  onError(message: string): void;
}

/** What's running, everywhere (11.3): every working chat and Claude Code task, and today's finished work. */
export function TasksPanel({ snapshot, chats, projects, onOpenChat, onClose, onChanged, onError }: Props) {
  const r = useRedactor();
  const [now, setNow] = useState(Date.now());
  const [stopping, setStopping] = useState<Set<string>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);
  const anyRunning = snapshot.turns.length > 0 || snapshot.tasks.length > 0;

  // Elapsed times tick once a second while something runs.
  useEffect(() => {
    if (!anyRunning) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyRunning]);

  useEffect(() => heading.current?.focus(), []);

  const chatOf = (id: number) => chats.find((c) => c.id === id);
  // Both are only ever shown, so they hand back the stand-in while recording mode is on.
  const titleOf = (id: number) => {
    const title = chatOf(id)?.title;
    return title ? r.name(title) : 'A chat';
  };
  const projectOf = (id: number) => {
    const name = projects.find((p) => p.id === chatOf(id)?.projectId)?.name;
    return name ? r.name(name) : undefined;
  };

  const stop = (key: string, chatId: number, taskId?: string) => {
    setStopping((prev) => new Set(prev).add(key));
    unwrap(api.tasks.stop({ chatId, taskId }))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setStopping((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        onChanged();
      });
  };

  const clear = () =>
    unwrap(api.tasks.clearFinished())
      .then(onChanged)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  // Running, grouped by chat: a chat's turn first, then its tasks; chats with only background tasks too.
  const chatIds = [...new Set([...snapshot.turns.map((t) => t.chatId), ...snapshot.tasks.map((t) => t.chatId)])];
  const waiting = snapshot.turns.filter((t) => t.activity.kind === 'waiting').length;
  const parts: string[] = [];
  const n = snapshot.turns.length;
  const k = snapshot.tasks.length;
  if (n) parts.push(n === 1 ? '1 chat is working' : `${n} chats are working`);
  if (k) parts.push(k === 1 ? '1 task is running' : `${k} tasks are running`);
  const needs = waiting === 1 ? ' One needs your OK.' : waiting > 1 ? ` ${waiting} need your OK.` : '';
  const lede = anyRunning ? `${parts.join(', and ')}.${needs}` : 'Nothing is running right now.';

  const turnRow = (t: RunningTurn) => {
    const chat = chatOf(t.chatId);
    const key = `turn-${t.chatId}`;
    const isWaiting = t.activity.kind === 'waiting';
    return (
      <li key={key} className="task-row" data-testid={`running-turn-${t.chatId}`}>
        <span className="task-lead" aria-hidden="true">
          <span className={`dot ${isWaiting ? 'waiting' : 'busy'}`} />
        </span>
        <div className="task-main">
          {chat ? (
            <button type="button" className="task-title link-button" onClick={() => onOpenChat(chat)}>
              {r.name(chat.title)}
            </button>
          ) : (
            <span className="task-title">{titleOf(t.chatId)}</span>
          )}
          <div className="task-meta">
            {MODEL_NAMES[t.provider]}
            {projectOf(t.chatId) ? `, in ${projectOf(t.chatId)}` : ''}
          </div>
          <div className={`task-status ${isWaiting ? 'is-warn' : ''}`} data-testid={`turn-activity-${t.chatId}`}>
            {activityWords(t.activity)}, for {formatDuration(now - t.startedAt)}
          </div>
        </div>
        <button
          type="button"
          className="secondary small"
          onClick={() => stop(key, t.chatId)}
          disabled={stopping.has(key)}
          aria-label={`Stop ${titleOf(t.chatId)}`}
          data-testid={`stop-turn-${t.chatId}`}
        >
          <Icon name="stop" size={12} />
          {stopping.has(key) ? 'Stopping' : 'Stop'}
        </button>
      </li>
    );
  };

  const taskRow = (t: RunningTask, underTurn: boolean) => {
    const key = `task-${t.chatId}-${t.taskId}`;
    const kind = TASK_KIND[t.kind];
    const detail = [
      t.background ? `${kind.words} in the background` : kind.words,
      underTurn ? '' : `from ${titleOf(t.chatId)}`,
      `for ${formatDuration(now - t.startedAt)}`,
    ]
      .filter(Boolean)
      .join(', ');
    const work = progressWords(t);
    return (
      <li key={key} className={`task-row ${underTurn ? 'is-sub' : ''}`} data-testid={`running-task-${t.taskId}`}>
        <span className="task-lead task-icon" aria-hidden="true">
          <Icon name={kind.icon} size={14} />
        </span>
        <div className="task-main">
          <span className={`task-title ${t.kind === 'shell' ? 'mono' : ''}`}>{r.text(t.description)}</span>
          <div className="task-status">{detail}</div>
          {work && (
            <div className="task-meta" data-testid={`task-work-${t.taskId}`}>
              {work}
            </div>
          )}
          {(t.summary || t.lastTool) && (
            <div className="task-meta">{t.summary ? r.text(t.summary) : `Now: ${toolWords(t.lastTool!)}`}</div>
          )}
        </div>
        <button
          type="button"
          className="secondary small"
          onClick={() => stop(key, t.chatId, t.taskId)}
          disabled={stopping.has(key)}
          aria-label={`Stop ${r.text(t.description)}`}
          data-testid={`stop-task-${t.taskId}`}
        >
          <Icon name="stop" size={12} />
          {stopping.has(key) ? 'Stopping' : 'Stop'}
        </button>
      </li>
    );
  };

  const finishedRow = (f: FinishedTask) => {
    const o = OUTCOME[f.outcome];
    const chat = chatOf(f.chatId);
    const title = f.kind === 'turn' ? titleOf(f.chatId) : r.text(f.description);
    const at = new Date(f.endedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const what = f.kind === 'turn' ? MODEL_NAMES[f.provider] : `${TASK_KIND[f.kind].words} from ${titleOf(f.chatId)}`;
    return (
      <li key={f.id} className="task-row" data-testid={`finished-${f.id}`}>
        <span className={`task-lead outcome is-${f.outcome}`} aria-hidden="true">
          <Icon name={o.icon} size={13} />
        </span>
        <div className="task-main">
          {f.kind === 'turn' && chat ? (
            <button type="button" className="task-title link-button" onClick={() => onOpenChat(chat)}>
              {title}
            </button>
          ) : (
            <span className={`task-title ${f.kind === 'shell' ? 'mono' : ''}`}>{title}</span>
          )}
          <div className="task-status">
            <span className={`outcome-words is-${f.outcome}`} data-testid={`finished-outcome-${f.id}`}>
              {o.words}
            </span>
            {f.outcome === 'done' ? ' in ' : ' after '}
            {f.endedAt - f.startedAt < 1000 ? 'less than a second' : formatDuration(f.endedAt - f.startedAt)}, at {at}
          </div>
          <div className="task-meta">{what}</div>
        </div>
      </li>
    );
  };

  return (
    <aside className="tasks-panel" aria-labelledby="tasks-title" data-testid="tasks-panel">
      <div className="tasks-head">
        <h2 id="tasks-title" ref={heading} tabIndex={-1}>
          Tasks
        </h2>
        <button
          type="button"
          className="ghost small icon-only"
          onClick={onClose}
          aria-label="Close Tasks"
          title="Close Tasks"
          data-testid="tasks-close"
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      <p className="tasks-lede" data-testid="tasks-lede" aria-live="polite">
        {lede}
      </p>

      <section aria-labelledby="tasks-running">
        <div className="section-title">
          <h3 id="tasks-running">
            Running
            {anyRunning && <span className="count">{snapshot.turns.length + snapshot.tasks.length}</span>}
          </h3>
        </div>
        {anyRunning ? (
          <ul className="task-list" data-testid="tasks-running">
            {chatIds.flatMap((id) => {
              const turn = snapshot.turns.find((t) => t.chatId === id);
              const tasks = snapshot.tasks.filter((t) => t.chatId === id);
              return [...(turn ? [turnRow(turn)] : []), ...tasks.map((t) => taskRow(t, Boolean(turn)))];
            })}
          </ul>
        ) : (
          <p className="tasks-empty">
            When a model is working, or Claude Code runs a command or a subagent, it shows here.
          </p>
        )}
      </section>

      <section aria-labelledby="tasks-finished">
        <div className="section-title">
          <h3 id="tasks-finished">
            Finished today
            {snapshot.finished.length > 0 && <span className="count">{snapshot.finished.length}</span>}
          </h3>
          {snapshot.finished.length > 0 && (
            <button type="button" className="ghost small" onClick={clear} data-testid="tasks-clear">
              Clear finished
            </button>
          )}
        </div>
        {snapshot.finished.length ? (
          <ul className="task-list" data-testid="tasks-finished">
            {snapshot.finished.map(finishedRow)}
          </ul>
        ) : (
          <p className="tasks-empty">Nothing has finished yet today.</p>
        )}
      </section>
    </aside>
  );
}
