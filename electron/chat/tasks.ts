// What's running, everywhere (Phase 11.3): every chat's turn and what it's doing, Claude Code's own
// tasks (shell commands, subagents and workflows), and what finished today. Kept in memory: a turn's
// record is in its chat, so nothing here needs to outlive the app.
import type {
  ChatPlan,
  ChatWork,
  FinishedTask,
  PlanStep,
  ProviderId,
  RunningTask,
  RunningTurn,
  TaskDetail,
  TaskOutcome,
  TasksSnapshot,
  TurnActivity,
  WorkflowAgent,
} from '../shared/types';
import { toolWords } from '../shared/activity-words';
import type { ChatEvent } from '../providers/types';

type TaskEvent = Extract<ChatEvent, { kind: 'task' }>;
type LiveEvent = Extract<ChatEvent, { kind: 'tasks-live' }>;

/** Finished entries kept, at most. */
const MAX_FINISHED = 200;
/** Finished tasks whose details are kept. */
const MAX_DETAILS = 60;
/** A task's latest steps, and the longest text kept of what it was asked or answered. */
const MAX_STEPS = 40;
/** As many as Claude Code lets one workflow have: fewer would miscount it. */
const MAX_AGENTS = 1000;
const MAX_TEXT = 6000;
/** Plan steps kept per chat for its running turn. */
const MAX_PLAN_STEPS = 40;
/** Longer than a phone shows: a key is taken out of the whole text before that cut, never cut in half here. */
const MAX_PLAN_TEXT = 2000;

/** What a tool that is still running will do to the plan: nothing, when it fails. */
type Asked = { add: PlanStep } | { id: string; change: Record<string, unknown> };

const stepStatus = (v: unknown, fallback: PlanStep['status'] = 'pending'): PlanStep['status'] =>
  v === 'completed' || v === 'in_progress' || v === 'pending' ? v : fallback;

const cleanStepText = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, MAX_PLAN_TEXT) : null;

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

/** A running task with what only its details show, which the window's list leaves out. */
interface Kept extends RunningTask {
  provider: ProviderId;
  asked: string | null;
  command: string | null;
  steps: TaskDetail['steps'];
  /** Another agent's own (a subagent's, or one's in a workflow): that one waits for it, not the chat. */
  owned: boolean;
  /** A workflow's agents by their number in it. */
  crew: Map<number, WorkflowAgent>;
}

const cut = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text);

const NEW_AGENT: WorkflowAgent = {
  label: 'Agent',
  phase: null,
  state: 'waiting',
  asked: null,
  result: null,
  doing: null,
  tokens: null,
  toolUses: null,
  startedAt: null,
  endedAt: null,
};

const inOrder = (crew: Map<number, WorkflowAgent>) => [...crew].sort(([a], [b]) => a - b).map(([, agent]) => agent);

/** A task as the window's list has it. */
function listed(t: Kept): RunningTask {
  const { provider, asked, command, steps, owned, crew, ...rest } = t;
  void [provider, asked, command, steps, owned];
  const agents = [...crew.values()];
  return agents.length
    ? {
        ...rest,
        agents: { done: agents.filter((a) => a.state === 'done' || a.state === 'error').length, total: agents.length },
      }
    : rest;
}

/** How a task ended. */
type End = Pick<TaskDetail, 'endedAt' | 'outcome' | 'result'>;

function detailOf(t: Kept, end: End): TaskDetail {
  const { provider, owned, crew, ...rest } = t;
  void [provider, owned];
  // Nothing in a workflow that is over still works or waits.
  const agents = inOrder(crew).map((a) =>
    end.outcome && (a.state === 'running' || a.state === 'waiting') ? { ...a, state: 'stopped' as const } : a,
  );
  return { ...rest, ...end, steps: [...t.steps], agents };
}

/** When a turn last gave a sign of life, and what it has open: from here silence.ts tells one that hangs. */
interface Pulse {
  heard: number;
  /** It said or did something: sent again, it could do that twice. */
  worked: boolean;
  /** Its steps that are not over, and when each began. */
  steps: Map<string, { tool: string; at: number }>;
  quiet: boolean;
  /** It is for a message of mine, which can go once more. */
  again: boolean;
  /** Nightport sent that message once more by itself already. */
  resent: boolean;
}

export interface Beat extends Pick<Pulse, 'heard' | 'worked' | 'quiet' | 'resent'> {
  chatId: number;
  provider: ProviderId;
  /** Since when a step, or a subagent, is open; null for none. */
  openSince: number | null;
}

const sameActivity = (a: TurnActivity, b: TurnActivity) =>
  a.kind === b.kind && ('tool' in a ? a.tool : '') === ('tool' in b ? b.tool : '');

export class TaskBoard {
  private readonly turns = new Map<number, RunningTurn>();
  private readonly pulses = new Map<number, Pulse>();
  private readonly tasks = new Map<string, Kept>();
  private readonly plans = new Map<
    number,
    { steps: PlanStep[]; left: number; asked: Map<string, Asked>; toolSteps: Map<string, number> }
  >();
  private finished: FinishedTask[] = [];
  /** Finished tasks with their details, oldest first. */
  private readonly over = new Map<string, { task: Kept; end: End }>();
  private seq = 0;

  constructor(
    /** Something about this chat's turn or tasks changed. */
    private readonly changed: (chatId: number) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private key = (chatId: number, taskId: string) => `${chatId}:${taskId}`;

  private finish(entry: Omit<FinishedTask, 'id' | 'endedAt'>): void {
    this.finished.unshift({ ...entry, id: `f${++this.seq}`, endedAt: this.now() });
    if (this.finished.length <= MAX_FINISHED) return;
    // A subagent's own commands go first: a chat's list doesn't show them.
    const inner = this.finished.findLastIndex((f) => f.inner);
    this.finished.splice(inner < 0 ? MAX_FINISHED : inner, 1);
  }

  /** `again`: it is for a message of mine. `resent`: for one Nightport sent once more by itself. */
  turnStarted(chatId: number, provider: ProviderId, again = false, resent = false): void {
    const t = this.now();
    this.plans.delete(chatId);
    this.pulses.set(chatId, { heard: t, worked: false, steps: new Map(), quiet: false, again, resent });
    this.turns.set(chatId, {
      chatId,
      provider,
      startedAt: t,
      activity: { kind: 'starting' },
      activitySince: t,
      toolUses: 0,
    });
    this.changed(chatId);
  }

  /** Preserves recorded toolUseId -> stepIndex attribution when the AI updates its step list. */
  private remapToolSteps(
    prev: { steps: PlanStep[]; toolSteps: Map<string, number> } | undefined,
    nextSteps: readonly PlanStep[],
  ): Map<string, number> {
    const mapped = new Map<string, number>();
    if (!prev || prev.toolSteps.size === 0) return mapped;
    const byText = new Map<string, number>();
    nextSteps.forEach((s, i) => byText.set(s.text.toLowerCase(), i));
    for (const [toolUseId, oldIdx] of prev.toolSteps) {
      const oldText = prev.steps[oldIdx]?.text.toLowerCase();
      if (oldText && byText.has(oldText)) {
        mapped.set(toolUseId, byText.get(oldText)!);
      }
      // Step text is gone from the new list: drop the attribution rather than guessing by index.
    }
    return mapped;
  }

  /** Records which plan step was in_progress when a real tool call started (never guessed later). */
  recordToolStep(chatId: number, toolUseId: string, tool: string): void {
    if (tool === 'TodoWrite' || tool === 'update_steps' || tool === 'TaskCreate' || tool === 'TaskUpdate') return;
    const entry = this.plans.get(chatId);
    if (!entry || entry.steps.length === 0) return;
    const activeIdx = entry.steps.findIndex((s) => s.status === 'in_progress');
    if (activeIdx >= 0) entry.toolSteps.set(toolUseId, activeIdx);
  }

  /** Replaces a chat's current-turn plan directly (Codex todo_list, ACP plan updates). */
  setPlan(chatId: number, steps: PlanStep[], left = 0): void {
    const cleaned: PlanStep[] = [];
    let overflow = Math.max(0, left);
    for (const s of steps) {
      const text = cleanStepText(s.text);
      if (!text) continue;
      if (cleaned.length < MAX_PLAN_STEPS) {
        cleaned.push({
          text,
          doing: cleanStepText(s.doing),
          status: stepStatus(s.status),
          ...(s.id ? { id: s.id } : {}),
        });
      } else {
        overflow++;
      }
    }
    if (cleaned.length === 0) {
      if (this.plans.delete(chatId)) this.changed(chatId);
      return;
    }
    const toolSteps = this.remapToolSteps(this.plans.get(chatId), cleaned);
    this.plans.set(chatId, { steps: cleaned, left: overflow, asked: new Map(), toolSteps });
    this.changed(chatId);
  }

  /** Updates a chat's current-turn plan when it uses TodoWrite, update_steps, TaskCreate or TaskUpdate. */
  planToolStart(chatId: number, tool: string, input: unknown, toolUseId: string): void {
    if (!input || typeof input !== 'object') return;
    const rec = input as Record<string, unknown>;
    if (tool === 'TodoWrite') {
      if (!Array.isArray(rec.todos)) return;
      const steps: PlanStep[] = [];
      let left = 0;
      for (const raw of rec.todos) {
        if (!raw || typeof raw !== 'object') continue;
        const t = raw as Record<string, unknown>;
        const text = cleanStepText(t.content);
        if (!text) continue;
        if (steps.length < MAX_PLAN_STEPS) {
          steps.push({ text, doing: cleanStepText(t.activeForm), status: stepStatus(t.status) });
        } else {
          left++;
        }
      }
      const toolSteps = this.remapToolSteps(this.plans.get(chatId), steps);
      this.plans.set(chatId, { steps, left, asked: new Map(), toolSteps });
      this.changed(chatId);
      return;
    }
    if (tool === 'update_steps' && Array.isArray(rec.steps)) {
      const steps: PlanStep[] = [];
      let left = 0;
      for (const raw of rec.steps) {
        if (!raw || typeof raw !== 'object') continue;
        const t = raw as Record<string, unknown>;
        const text = cleanStepText(t.title ?? t.content ?? t.text);
        if (!text) continue;
        const rawStatus = t.status === 'done' ? 'completed' : t.status;
        if (steps.length < MAX_PLAN_STEPS) {
          steps.push({ text, doing: cleanStepText(t.activeForm), status: stepStatus(rawStatus) });
        } else {
          left++;
        }
      }
      const toolSteps = this.remapToolSteps(this.plans.get(chatId), steps);
      this.plans.set(chatId, { steps, left, asked: new Map(), toolSteps });
      this.changed(chatId);
      return;
    }
    if (tool === 'TaskCreate') {
      const text = cleanStepText(rec.subject);
      if (!text) return;
      const entry = this.plans.get(chatId) ?? { steps: [], left: 0, asked: new Map(), toolSteps: new Map() };
      entry.asked.set(toolUseId, { add: { text, doing: cleanStepText(rec.activeForm), status: 'pending' } });
      this.plans.set(chatId, entry);
      return;
    }
    if (tool === 'TaskUpdate') {
      const id = typeof rec.taskId === 'string' || typeof rec.taskId === 'number' ? String(rec.taskId) : '';
      if (id) this.plans.get(chatId)?.asked.set(toolUseId, { id, change: rec });
    }
  }

  /** A TaskCreate has its number, or a TaskUpdate went through: only now is the plan really changed. */
  planToolEnd(chatId: number, toolUseId: string, ok: boolean, output: string): void {
    const entry = this.plans.get(chatId);
    const asked = entry?.asked.get(toolUseId);
    if (!entry || !asked) return;
    entry.asked.delete(toolUseId);
    if (!ok) return;
    if ('change' in asked) {
      const { id: which, change } = asked;
      if (!entry.steps.some((s) => s.id === which)) return;
      entry.steps =
        change.status === 'deleted'
          ? entry.steps.filter((s) => s.id !== which)
          : entry.steps.map((s) =>
              s.id !== which
                ? s
                : {
                    ...s,
                    text: cleanStepText(change.subject) ?? s.text,
                    doing: cleanStepText(change.activeForm) ?? s.doing,
                    status: stepStatus(change.status, s.status),
                  },
            );
      this.changed(chatId);
      return;
    }
    const step = asked.add;
    const id = /#(\d+)/.exec(output)?.[1];
    if (entry.steps.length < MAX_PLAN_STEPS) {
      entry.steps.push(id ? { ...step, id } : step);
    } else {
      entry.left++;
    }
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

  /** The turn used one more tool. Said with the activity that goes with it. */
  toolUsed(chatId: number): void {
    const turn = this.turns.get(chatId);
    if (turn) turn.toolUses += 1;
  }

  private stepOf(chatId: number): RunningTurn['step'] {
    const plan = this.plans.get(chatId);
    const at = plan?.steps.findIndex((s) => s.status === 'in_progress') ?? -1;
    if (!plan || at < 0) return null;
    const step = plan.steps[at]!;
    return { at: at + 1, of: plan.steps.length + plan.left, text: (step.doing ?? step.text).slice(0, 200) };
  }

  turnActivity(chatId: number): TurnActivity | null {
    const turn = this.turns.get(chatId);
    return turn ? this.activityOf(turn) : null;
  }

  /** What it is on, or that it gives no sign any more. */
  private activityOf(turn: RunningTurn): TurnActivity {
    const p = this.pulses.get(turn.chatId);
    if (!p?.quiet) return { ...turn.activity };
    const step = [...p.steps.values()].at(-1);
    const was = step
      ? 'tool'
      : turn.activity.kind === 'waiting' || turn.activity.kind === 'quiet'
        ? 'thinking'
        : turn.activity.kind;
    const tool = step?.tool ?? (turn.activity.kind === 'tool' ? turn.activity.tool : undefined);
    return { kind: 'quiet', since: p.heard, was, ...(tool ? { tool } : {}), again: p.again };
  }

  // ---------- Signs of life (silence.ts) ----------

  /** Anything at all came from its AI. `worked`: it said or did something. Called for every piece of text. */
  sign(chatId: number, worked = false): void {
    const p = this.pulses.get(chatId);
    if (!p) return;
    p.heard = this.now();
    if (worked) p.worked = true;
    if (!p.quiet) return;
    p.quiet = false;
    this.changed(chatId);
  }

  stepBegan(chatId: number, toolUseId: string, tool: string): void {
    this.pulses.get(chatId)?.steps.set(toolUseId, { tool, at: this.now() });
  }

  stepEnded(chatId: number, toolUseId: string): void {
    this.pulses.get(chatId)?.steps.delete(toolUseId);
  }

  beats(): Beat[] {
    return [...this.turns.values()].flatMap(({ chatId, provider }) => {
      const p = this.pulses.get(chatId);
      if (!p) return [];
      const open = [...p.steps.values()].map((s) => s.at);
      // A command left running in the background says nothing about the turn.
      for (const t of this.tasks.values())
        if (t.chatId === chatId && (t.kind !== 'shell' || !t.background)) open.push(t.startedAt);
      const { heard, worked, quiet, resent } = p;
      return [{ chatId, provider, heard, worked, quiet, resent, openSince: open.length ? Math.min(...open) : null }];
    });
  }

  /** The silence so far was not its AI's: a question waited for me, the PC slept or was offline. */
  restPulse(chatId: number): void {
    const p = this.pulses.get(chatId);
    if (p) p.heard = this.now();
  }

  setQuiet(chatId: number): void {
    const p = this.pulses.get(chatId);
    if (!p || p.quiet) return;
    p.quiet = true;
    this.changed(chatId);
  }

  /** Since when it gives no sign, and whether its message can go again; null while it works. */
  quietOf(chatId: number): { since: number; again: boolean; worked: boolean } | null {
    const p = this.pulses.get(chatId);
    return p?.quiet ? { since: p.heard, again: p.again, worked: p.worked } : null;
  }

  heardAt(chatId: number): number | null {
    return this.pulses.get(chatId)?.heard ?? null;
  }

  turnEnded(chatId: number, outcome: TaskOutcome, reason?: string): void {
    const turn = this.turns.get(chatId);
    if (!turn) return;
    this.turns.delete(chatId);
    this.pulses.delete(chatId);
    // A foreground task can't outlive the call that waits for it, unless a subagent or a workflow that
    // goes on in the background is what waits. The turn goes on top, as the newest.
    for (const task of [...this.tasks.values()])
      if (task.chatId === chatId && !this.goesOn(task)) this.endTask(task, outcome);
    this.finish({
      chatId,
      provider: turn.provider,
      kind: 'turn',
      description: null,
      startedAt: turn.startedAt,
      outcome,
      toolUses: turn.toolUses,
      ...(outcome === 'error' && reason ? { reason: reason.slice(0, 300) } : {}),
    });
    this.changed(chatId);
  }

  /** In the background, or part of what is: it doesn't end with the turn. */
  private goesOn(task: Kept): boolean {
    const seen = new Set<Kept>();
    for (let t: Kept | undefined = task; t && !seen.has(t); ) {
      if (t.background) return true;
      seen.add(t);
      t = t.parentId ? this.tasks.get(this.key(t.chatId, t.parentId)) : undefined;
    }
    // An agent inside a workflow has no number to name: any workflow at work may be the one.
    if (!task.owned || task.parentId) return false;
    return [...this.tasks.values()].some((t) => t.chatId === task.chatId && t.kind === 'workflow' && t.background);
  }

  /** Something another agent waits for: it is what that agent is doing, not a task of the chat's own. */
  private inner = (task: Kept) => !task.background && (task.owned || Boolean(task.parentId));

  private endTask(task: Kept, outcome: TaskOutcome): void {
    const key = this.key(task.chatId, task.taskId);
    this.tasks.delete(key);
    const { provider, chatId, taskId, kind, description, startedAt } = task;
    const inner = this.inner(task);
    this.finish({
      chatId,
      provider,
      taskId,
      kind,
      description,
      startedAt,
      outcome,
      ...(inner ? { inner } : {}),
      ...(task.toolUses ? { toolUses: task.toolUses } : {}),
    });
    this.over.delete(key);
    // No list leads to its details: it would only push out those of one that has a row.
    if (inner) return;
    this.over.set(key, { task, end: { endedAt: this.now(), outcome, result: null } });
    if (this.over.size > MAX_DETAILS) this.over.delete(this.over.keys().next().value!);
  }

  /** What a task's news says of its details: what it was asked, what it is on, its agents. */
  private learn(task: Kept, e: TaskEvent): void {
    if (e.tokens !== undefined) task.tokens = e.tokens;
    if (e.toolUses !== undefined) task.toolUses = e.toolUses;
    if (e.asked) task.asked = cut(e.asked);
    if (e.command) task.command = cut(e.command);
    if (e.parentId) task.parentId = e.parentId;
    if (e.owned) task.owned = true;
    // A command's progress repeats its own name: that is no news of what it is on. A subagent's does
    // too for a tool Claude Code has no words for (a tool server's): then the tool itself says it.
    const doing =
      e.doing && e.doing !== task.description
        ? e.doing
        : e.lastTool && task.kind === 'agent'
          ? toolWords(e.lastTool)
          : null;
    if (doing && doing !== task.doing) {
      task.doing = doing;
      if (task.kind !== 'workflow') {
        task.steps.push({ at: this.now(), text: doing.slice(0, 300) });
        if (task.steps.length > MAX_STEPS) task.steps.shift();
      }
    }
    for (const { index, ...news } of e.agents ?? []) {
      const known = task.crew.get(index);
      if (!known && task.crew.size >= MAX_AGENTS) continue;
      const said = Object.fromEntries(Object.entries(news).filter(([, v]) => v !== undefined));
      task.crew.set(index, { ...(known ?? NEW_AGENT), ...said });
    }
  }

  task(chatId: number, provider: ProviderId, e: TaskEvent): void {
    const key = this.key(chatId, e.taskId);
    const known = this.tasks.get(key);
    const outcome = OUTCOME[e.status];
    if (outcome) {
      if (known) this.endTask(known, outcome);
      // What it said at its end can come just after the news that it ended.
      const over = this.over.get(key);
      const said = over && e.summary ? cut(e.summary) : null;
      const late = over && said !== null && said !== over.end.result;
      if (over) {
        if (late) over.end.result = said;
        this.learn(over.task, e);
      }
      if (known || late) this.changed(chatId);
      return;
    }
    if (!known) {
      if (!e.description) return;
      const task: Kept = {
        chatId,
        provider,
        taskId: e.taskId,
        kind: taskKind(e.taskType),
        description: e.description,
        background: e.background ?? false,
        startedAt: this.now(),
        lastTool: e.lastTool ?? null,
        doing: null,
        summary: e.summary && e.summary !== e.description ? e.summary : null,
        tokens: null,
        toolUses: null,
        // A subagent sent on again keeps its number, and may not say again what it was asked.
        asked: this.over.get(key)?.task.asked ?? null,
        command: null,
        steps: [],
        owned: false,
        crew: new Map(),
      };
      this.learn(task, e);
      this.tasks.set(key, task);
    } else {
      if (e.description) known.description = e.description;
      if (e.taskType) known.kind = taskKind(e.taskType);
      if (e.background !== undefined) known.background = e.background;
      if (e.lastTool) known.lastTool = e.lastTool;
      // A workflow's says what it is for, which its row says already.
      if (e.summary && e.summary !== known.description) known.summary = e.summary;
      this.learn(known, e);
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
    let any = this.plans.delete(chatId);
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
  snapshot(): Omit<TasksSnapshot, 'waiting'> {
    const midnight = new Date(this.now());
    midnight.setHours(0, 0, 0, 0);
    return {
      turns: [...this.turns.values()].map((t) => ({
        ...t,
        activity: this.activityOf(t),
        step: this.stepOf(t.chatId),
      })),
      tasks: [...this.tasks.values()].map(listed),
      finished: this.finished.filter((f) => f.endedAt >= midnight.getTime()),
    };
  }

  /**
   * One chat's turn, its tasks running now, and those over since its last turn began, or since the
   * oldest subagent still at work began (each one's end wakes the chat for a turn of its own).
   */
  chat(chatId: number): ChatWork {
    const turn = this.turns.get(chatId);
    const mine = [...this.tasks.values()].filter((t) => t.chatId === chatId);
    const ids = new Set(mine.map((t) => t.taskId));
    const past = this.finished.filter((f) => f.chatId === chatId);
    const since = Math.min(
      turn?.startedAt ?? past.find((f) => f.kind === 'turn')?.startedAt ?? 0,
      ...mine.filter((t) => t.kind !== 'shell').map((t) => t.startedAt),
    );
    const rawPlan = turn ? this.plans.get(chatId) : undefined;
    const plan: ChatPlan | null =
      rawPlan && rawPlan.steps.length > 0
        ? {
            steps: rawPlan.steps.map((s) => ({ ...s })),
            left: rawPlan.left,
            ...(rawPlan.toolSteps.size > 0 ? { toolSteps: Object.fromEntries(rawPlan.toolSteps) } : {}),
          }
        : null;
    return {
      turn: turn ? { ...turn, activity: this.activityOf(turn) } : null,
      running: mine.filter((t) => t.background || (t.parentId ? !ids.has(t.parentId) : !t.owned)).map(listed),
      finished: past
        .filter((f) => f.kind !== 'turn' && !f.inner && f.endedAt >= since)
        .map((f) => (f.taskId && this.over.get(this.key(chatId, f.taskId))?.end.result ? { ...f, answered: true } : f)),
      plan,
    };
  }

  /** Everything known about one task, running or over; null when it is not known any more. */
  detail(chatId: number, taskId: string): TaskDetail | null {
    const key = this.key(chatId, taskId);
    const task = this.tasks.get(key);
    if (task) return detailOf(task, { endedAt: null, outcome: null, result: null });
    const over = this.over.get(key);
    return over ? detailOf(over.task, over.end) : null;
  }

  clearFinished(): void {
    const chats = new Set(this.finished.map((f) => f.chatId));
    this.finished = [];
    this.over.clear();
    for (const chatId of chats) this.changed(chatId);
  }
}
