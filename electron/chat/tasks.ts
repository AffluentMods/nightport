// What's running, everywhere (Phase 11.3): every chat's turn and what it's doing, Claude Code's own
// tasks (shell commands and subagents), and what finished today. Kept in memory: a turn's record is
// in its chat, so nothing here needs to outlive the app.
import type {
  FinishedTask,
  ProviderId,
  RunningTask,
  RunningTurn,
  TaskOutcome,
  TasksSnapshot,
  TurnActivity,
} from '../shared/types';
import type { ChatEvent } from '../providers/types';

type TaskEvent = Extract<ChatEvent, { kind: 'task' }>;
type LiveEvent = Extract<ChatEvent, { kind: 'tasks-live' }>;

/** Finished entries kept, at most. */
const MAX_FINISHED = 200;

export function taskKind(taskType: string | undefined): RunningTask['kind'] {
  if (taskType === 'local_bash') return 'shell';
  if (taskType === 'local_agent' || taskType === 'remote_agent') return 'agent';
  if (taskType === 'local_workflow') return 'workflow';
  return 'other';
}

const OUTCOME: Record<TaskEvent['status'], TaskOutcome | null> = {
  running: null,
  completed: 'done',
  failed: 'error',
  stopped: 'stopped',
};

const sameActivity = (a: TurnActivity, b: TurnActivity) =>
  a.kind === b.kind && ('tool' in a ? a.tool : '') === ('tool' in b ? b.tool : '');

export class TaskBoard {
  private readonly turns = new Map<number, RunningTurn>();
  private readonly tasks = new Map<string, RunningTask & { provider: ProviderId }>();
  private finished: FinishedTask[] = [];
  private seq = 0;

  constructor(
    /** Something about this chat's turn or tasks changed. */
    private readonly changed: (chatId: number) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private key = (chatId: number, taskId: string) => `${chatId}:${taskId}`;

  private finish(entry: Omit<FinishedTask, 'id' | 'endedAt'>): void {
    this.finished.unshift({ ...entry, id: `f${++this.seq}`, endedAt: this.now() });
    if (this.finished.length > MAX_FINISHED) this.finished.length = MAX_FINISHED;
  }

  turnStarted(chatId: number, provider: ProviderId): void {
    const t = this.now();
    this.turns.set(chatId, { chatId, provider, startedAt: t, activity: { kind: 'starting' }, activitySince: t });
    this.changed(chatId);
  }

  /** Reports a change only when the activity really changed (text streams in many small pieces). */
  activity(chatId: number, activity: TurnActivity): void {
    const turn = this.turns.get(chatId);
    if (!turn || sameActivity(turn.activity, activity)) return;
    turn.activity = activity;
    turn.activitySince = this.now();
    this.changed(chatId);
  }

  turnActivity(chatId: number): TurnActivity | null {
    return this.turns.get(chatId)?.activity ?? null;
  }

  turnEnded(chatId: number, outcome: TaskOutcome): void {
    const turn = this.turns.get(chatId);
    if (!turn) return;
    this.turns.delete(chatId);
    // A foreground task can't outlive the call that waits for it. The turn goes on top, as the newest.
    for (const task of this.tasks.values()) if (task.chatId === chatId && !task.background) this.endTask(task, outcome);
    this.finish({
      chatId,
      provider: turn.provider,
      kind: 'turn',
      description: null,
      startedAt: turn.startedAt,
      outcome,
    });
    this.changed(chatId);
  }

  private endTask(task: RunningTask & { provider: ProviderId }, outcome: TaskOutcome): void {
    this.tasks.delete(this.key(task.chatId, task.taskId));
    const { provider, chatId, kind, description, startedAt } = task;
    this.finish({ chatId, provider, kind, description, startedAt, outcome });
  }

  task(chatId: number, provider: ProviderId, e: TaskEvent): void {
    const key = this.key(chatId, e.taskId);
    const known = this.tasks.get(key);
    const outcome = OUTCOME[e.status];
    if (outcome) {
      if (known) {
        this.endTask(known, outcome);
        this.changed(chatId);
      }
      return;
    }
    if (!known) {
      if (!e.description) return;
      this.tasks.set(key, {
        chatId,
        provider,
        taskId: e.taskId,
        kind: taskKind(e.taskType),
        description: e.description,
        background: e.background ?? false,
        startedAt: this.now(),
        lastTool: e.lastTool ?? null,
        summary: e.summary ?? null,
        tokens: e.tokens ?? null,
        toolUses: e.toolUses ?? null,
      });
    } else {
      if (e.description) known.description = e.description;
      if (e.taskType) known.kind = taskKind(e.taskType);
      if (e.background !== undefined) known.background = e.background;
      if (e.lastTool) known.lastTool = e.lastTool;
      if (e.summary) known.summary = e.summary;
      if (e.tokens !== undefined) known.tokens = e.tokens;
      if (e.toolUses !== undefined) known.toolUses = e.toolUses;
    }
    this.changed(chatId);
  }

  /** The SDK's full set of live background tasks: ones that left it have ended; new ones are added. */
  live(chatId: number, provider: ProviderId, e: LiveEvent): void {
    const ids = new Set(e.tasks.map((t) => t.taskId));
    for (const task of this.tasks.values())
      if (task.chatId === chatId && task.background && !ids.has(task.taskId)) this.endTask(task, 'done');
    for (const t of e.tasks) {
      const known = this.tasks.get(this.key(chatId, t.taskId));
      if (known) known.background = true;
      else this.task(chatId, provider, { kind: 'task', status: 'running', background: true, ...t });
    }
    this.changed(chatId);
  }

  /** The chat's provider session ended: its tasks went with it. */
  sessionClosed(chatId: number): void {
    let any = false;
    for (const task of this.tasks.values())
      if (task.chatId === chatId) {
        this.endTask(task, 'stopped');
        any = true;
      }
    if (any) this.changed(chatId);
  }

  /** Any subagent or command of this chat still running (they can outlive the turn that started them). */
  hasRunning(chatId: number, shells = true): boolean {
    for (const task of this.tasks.values())
      if (task.chatId === chatId && (shells || task.kind !== 'shell')) return true;
    return false;
  }

  /** A background command of this chat still running that was started since then. */
  commandSince(chatId: number, since: number): boolean {
    for (const task of this.tasks.values())
      if (task.chatId === chatId && task.kind === 'shell' && task.startedAt >= since) return true;
    return false;
  }

  hasTask(chatId: number, taskId: string): boolean {
    return this.tasks.has(this.key(chatId, taskId));
  }

  /** Running now, and what finished since midnight (local time). */
  snapshot(): TasksSnapshot {
    const midnight = new Date(this.now());
    midnight.setHours(0, 0, 0, 0);
    return {
      turns: [...this.turns.values()].map((t) => ({ ...t, activity: { ...t.activity } })),
      tasks: [...this.tasks.values()].map((t) => {
        const { provider, ...rest } = t;
        void provider;
        return rest;
      }),
      finished: this.finished.filter((f) => f.endedAt >= midnight.getTime()),
    };
  }

  clearFinished(): void {
    this.finished = [];
  }
}
