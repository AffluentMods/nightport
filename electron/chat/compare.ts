// One task given to several models at once, each in a worktree of its own from the same commit, to look at
// side by side and keep the best. Every attempt is an ordinary chat: it asks, shows its steps and can be
// written to like any other. Broadcast (broadcast.ts) sends the task; this remembers who took part.
import type { BroadcastSnapshot } from '../shared/broadcast';
import {
  MAX_ATTEMPTS,
  type CompareAttempt,
  type ComparePick,
  type CompareRun,
  type CompareStart,
  type CompareSummary,
  type TestRun,
} from '../shared/compare';
import { nameOfToday } from '../shared/ai-names';
import type { GitOps } from '../git-ops';
import type { Chat, FileDiff } from '../shared/types';
import { UserError } from '../store/repo';

/** How many are remembered. The chats of an older one stay. */
const KEPT = 50;
const MAX_REPLY = 1500;

interface Entry {
  chatId: number;
  name: string;
  provider: Chat['provider'];
  /** When it was added, for one that came later than the others. */
  at?: number;
  /** How its first turn ended, once it has. */
  end?: { failed: string | null; ms: number };
}
interface Saved {
  id: string;
  task: string;
  projectId: number;
  base: string;
  createdAt: number;
  kept: number | null;
  tests?: boolean;
  /** Broadcast's ids of the attempts added later. */
  more?: string[];
  entries: Entry[];
}

export interface CompareDeps {
  load(): Saved[];
  save(runs: Saved[]): void;
  /** The chat, or null when it is archived or gone. */
  chat(id: number): Chat | null;
  create(projectId: number, title: string, pick: ComparePick): Promise<Chat>;
  /** Its worktree and branch go with it. */
  archive(id: number): Promise<void>;
  send(id: string, chatIds: number[], task: string): void;
  busy(id: number): boolean;
  waiting(id: number): boolean;
  reply(id: number): string | null;
  tests(id: number): TestRun | null;
  mergeBack(chat: Chat): Promise<{ sha: string; subject: string }[]>;
  note(chatId: number, text: string): void;
  git: Pick<GitOps, 'filesSince' | 'diffSince' | 'status' | 'commit'>;
}

/** The task's first line, short enough for a title or a commit's subject. */
export function taskTitle(task: string, max = 60): string {
  const line = task.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max + 1);
  return cut.slice(0, cut.lastIndexOf(' ') > max / 2 ? cut.lastIndexOf(' ') : max).trimEnd();
}

/** The task as it is sent. */
const asked = (run: Pick<Saved, 'task' | 'tests'>) =>
  run.tests
    ? `${run.task}\n\nWhen it is done, run the project's tests that cover it, fix what they find, and say what they showed.`
    : run.task;

export class Compare {
  private runs: Saved[];
  /** Being started or kept now: a second press does nothing. */
  private readonly at = new Set<string>();

  constructor(private readonly deps: CompareDeps) {
    this.runs = deps.load();
    // Nothing is sent again after a restart, so what hadn't ended never will by itself.
    for (const run of this.runs)
      for (const e of run.entries) e.end ??= { failed: 'Nightport closed before it finished.', ms: 0 };
  }

  has(id: string): boolean {
    return this.runs.some((r) => r.id === id || r.more?.includes(id));
  }

  private find(id: string): Saved {
    const run = this.runs.find((r) => r.id === id);
    if (!run) throw new UserError('That comparison is no longer here.');
    return run;
  }

  private save(): void {
    this.deps.save(this.runs);
  }

  private async once<T>(id: string, fn: () => Promise<T>): Promise<T> {
    if (this.at.has(id)) throw new UserError('Still working on that.');
    this.at.add(id);
    try {
      return await fn();
    } finally {
      this.at.delete(id);
    }
  }

  start(input: CompareStart): Promise<CompareSummary> {
    return this.once(input.id, async () => {
      if (this.has(input.id)) return summary(this.find(input.id));
      if (input.picks.length < 2) throw new UserError('Pick at least two to compare.');
      if (input.picks.length > MAX_ATTEMPTS) throw new UserError(`Pick at most ${MAX_ATTEMPTS}.`);
      const made: Chat[] = [];
      try {
        // One after the other: git makes one worktree at a time in a repository.
        for (const pick of input.picks)
          made.push(await this.deps.create(input.projectId, `${pick.name}: ${taskTitle(input.task, 40)}`, pick));
      } catch (e) {
        // All or none: half a comparison would only leave folders behind.
        for (const c of made) await this.deps.archive(c.id).catch(() => undefined);
        throw e;
      }
      const run: Saved = {
        id: input.id,
        task: input.task,
        projectId: input.projectId,
        base: made[0]!.baseBranch ?? 'main',
        createdAt: Date.now(),
        kept: null,
        tests: input.tests ?? false,
        entries: made.map((c, i) => ({ chatId: c.id, name: input.picks[i]!.name, provider: c.provider })),
      };
      this.runs = [run, ...this.runs].slice(0, KEPT);
      this.save();
      this.deps.send(
        run.id,
        made.map((c) => c.id),
        asked(run),
      );
      return summary(run);
    });
  }

  /** One more attempt at the same task, from the branch as it is now. */
  add(id: string, pick: ComparePick, dispatchId: string): Promise<CompareSummary> {
    return this.once(id, async () => {
      const run = this.find(id);
      if (run.kept !== null) throw new UserError('One attempt of this comparison is merged already.');
      if (run.entries.length >= MAX_ATTEMPTS) throw new UserError(`A comparison has at most ${MAX_ATTEMPTS} attempts.`);
      const chat = await this.deps.create(run.projectId, `${pick.name}: ${taskTitle(run.task, 40)}`, pick);
      if ((chat.baseBranch ?? 'main') !== run.base) {
        await this.deps.archive(chat.id).catch(() => undefined);
        throw new UserError(
          `The others started from ${run.base}, and the project is on ${chat.baseBranch} now. Switch it back first.`,
        );
      }
      run.entries.push({ chatId: chat.id, name: pick.name, provider: chat.provider, at: Date.now() });
      run.more = [...(run.more ?? []), dispatchId];
      this.save();
      this.deps.send(dispatchId, [chat.id], asked(run));
      return summary(run);
    });
  }

  /** What Broadcast says of the first turn: how it ended, and how long it took. */
  heard(snap: BroadcastSnapshot): void {
    const run = this.runs.find((r) => r.id === snap.dispatchId || r.more?.includes(snap.dispatchId));
    if (!run) return;
    let changed = false;
    for (const row of snap.rows) {
      const entry = run.entries.find((e) => e.chatId === row.chatId);
      if (!entry || entry.end || row.phase === 'queued' || row.phase === 'streaming') continue;
      const failed =
        row.phase === 'done' ? null : (row.reason ?? (row.phase === 'cancelled' ? 'Stopped.' : 'It failed.'));
      entry.end = { failed, ms: Math.max(0, row.updatedAt - (entry.at ?? run.createdAt)) };
      changed = true;
    }
    if (changed) this.save();
  }

  list(): CompareSummary[] {
    return this.runs.map(summary);
  }

  async get(id: string): Promise<CompareRun> {
    const run = this.find(id);
    const { entries, more: _more, tests: _tests, ...rest } = run;
    return { ...rest, attempts: await Promise.all(entries.map((e) => this.attempt(run, e))) };
  }

  private async attempt(run: Saved, e: Entry): Promise<CompareAttempt> {
    const chat = this.deps.chat(e.chatId);
    const base = { chatId: e.chatId, name: nameOfToday(e.name), provider: e.provider, ms: e.end?.ms || null };
    if (!chat?.worktreePath)
      return { ...base, branch: null, state: 'gone', reason: null, files: [], reply: null, tests: null };
    const state = this.deps.waiting(e.chatId)
      ? 'waiting'
      : this.deps.busy(e.chatId) || !e.end
        ? 'working'
        : e.end.failed
          ? 'failed'
          : 'done';
    return {
      ...base,
      branch: chat.branch,
      state,
      reason: state === 'failed' ? e.end!.failed : null,
      // A git that fails now (the folder is being written to) is asked again at the next look.
      files: await this.deps.git.filesSince(chat.worktreePath, chat.baseBranch ?? run.base).catch(() => []),
      reply: this.deps.reply(e.chatId)?.trim().slice(0, MAX_REPLY) || null,
      tests: state === 'working' ? null : this.deps.tests(e.chatId),
    };
  }

  private open(run: Saved, chatId: number): Chat & { worktreePath: string } {
    if (!run.entries.some((e) => e.chatId === chatId)) throw new UserError('That chat is not in this comparison.');
    const chat = this.deps.chat(chatId);
    if (!chat?.worktreePath) throw new UserError('That attempt is archived.');
    return { ...chat, worktreePath: chat.worktreePath };
  }

  async diff(id: string, chatId: number, path: string): Promise<FileDiff> {
    const run = this.find(id);
    const chat = this.open(run, chatId);
    return this.deps.git.diffSince(chat.worktreePath, chat.baseBranch ?? run.base, path);
  }

  /** Commits what the attempt left uncommitted and merges it into the branch it came from. The others stay. */
  keep(id: string, chatId: number): Promise<number> {
    return this.once(id, async () => {
      const run = this.find(id);
      if (run.kept !== null) throw new UserError('One attempt of this comparison is merged already.');
      const chat = this.open(run, chatId);
      if (this.deps.busy(chatId)) throw new UserError('Wait until it has finished before keeping it.');
      const { files } = await this.deps.git.status(chat.worktreePath, null, true);
      if (files.length) await this.deps.git.commit(chat.worktreePath, taskTitle(run.task, 72), true);
      const commits = await this.deps.mergeBack(chat);
      run.kept = chatId;
      this.save();
      this.deps.note(chatId, `Kept from a comparison and merged into ${chat.baseBranch}.`);
      return commits.length;
    });
  }

  /** Archives every attempt but the kept one, with their worktrees and branches. */
  archiveRest(id: string): Promise<number> {
    return this.once(id, async () => {
      const run = this.find(id);
      const rest = run.entries.filter((e) => e.chatId !== run.kept && this.deps.chat(e.chatId));
      const working = rest.find((e) => this.deps.busy(e.chatId));
      if (working) throw new UserError(`${working.name} is still working. Stop it first.`);
      for (const e of rest) await this.deps.archive(e.chatId);
      return rest.length;
    });
  }

  /** Takes it off the list; its chats stay. */
  forget(id: string): void {
    this.runs = this.runs.filter((r) => r.id !== id);
    this.save();
  }
}

const summary = ({ entries, id, task, projectId, createdAt, kept }: Saved): CompareSummary => ({
  id,
  task,
  projectId,
  createdAt,
  kept,
  names: entries.map((e) => nameOfToday(e.name)),
});
