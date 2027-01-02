// Runs a project's own checks once I said yes to them. There are two steps and no way around the first: preview() reads
// files and starts nothing, run() takes that plan's id and the checks I ticked. A plan is good for one yes, and is
// refused when what it would run is another by then, so a script can't be swapped between my look and my yes. One run at
// a time on the whole computer, below everything else's priority, each check with an end. What came of it is kept as
// files, so no table is needed. No Electron imports.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tail } from '../games/runner';
import { AS_IT_WAS } from '../lying-programs';
import { appFamily, endSparing, endTree } from '../process-tree';
import { changedSince, type Git, type Standing, standing } from '../games/state';
import type { VerifyPlan, VerifyResult, VerifyRun } from '../shared/verification';
import { verifyState } from '../shared/verification';
import { redactText } from '../store/redact';
import { UserError } from '../store/repo';
import { terminalEnv } from '../terminal/terminals';
import { findChecks, type FindDeps, type FoundCheck, startOf } from './verification-find';
import { judge, plain } from './verification-read';

/** How long a plan waits for my yes. */
export const PLAN_MS = 30 * 60_000;
const MAX_PLANS = 50;
/** Runs kept for each project. */
const KEEP = 30;
const MAX_PROBLEMS = 40;
/** A program that writes more than this is ended: it is stuck in a circle. */
const MAX_LOG = 64 * 1024 * 1024;
const READ_BYTES = 8 * 1024 * 1024;
const CHANGED = 'What it runs changed since you looked, so it was left out. Look again to see it.';

export interface VerifyAsk {
  projectId: number;
  chatId: number | null;
  /** The project's folder, or the chat's own copy of it. */
  dir: string;
  asked: VerifyPlan['asked'];
  /** Only these; every one that is found when left out. */
  ids?: readonly string[];
}

export interface VerificationDeps extends FindDeps {
  /** Where the runs are kept: a folder for each project in it. */
  base: string;
  git: Git;
  changed(projectId: number): void;
  ended(run: VerifyRun): void;
  /** Waits until nothing else that takes the whole computer runs (a game's checks). */
  ready?(): Promise<void>;
  now?(): number;
  /** Tests: milliseconds in place of a check's minutes. */
  limitMs?: number;
  log(event: string, data: Record<string, unknown>): void;
}

interface Kept {
  plan: VerifyPlan;
  dir: string;
  /** Each check exactly as it was shown. */
  was: Map<string, string>;
}
/** How the folder stood when each check began, kept beside its run to tell later whether files changed since. */
interface Stood {
  dir: string;
  stands: (Standing | null)[];
  /** Which of them each check began on, by its id. */
  at: Record<string, number>;
}
interface Job {
  run: VerifyRun;
  dir: string;
  was: Map<string, string>;
  minutes: Map<string, number>;
  stopped: boolean;
  stop: () => void;
  /** Settles when I stop it, so waiting for its turn ends too. */
  stopping: Promise<void>;
  child: ChildProcess | null;
  done: Promise<VerifyRun>;
  finish(run: VerifyRun): void;
}

/** What is kept from fetching anything by itself. A script that does so on its own is shown before it runs. */
const OFFLINE: Record<string, string> = {
  CI: 'true',
  NO_COLOR: '1',
  npm_config_yes: 'false',
  npm_config_offline: 'true',
  npm_config_update_notifier: 'false',
  pnpm_config_verify_deps_before_run: 'false',
  COREPACK_ENABLE_NETWORK: '0',
  CARGO_NET_OFFLINE: 'true',
  GOPROXY: 'off',
  GOTOOLCHAIN: 'local',
  PIP_NO_INDEX: '1',
  UV_OFFLINE: '1',
  // Compilers that stay behind after a build would hold its files open.
  MSBUILDDISABLENODEREUSE: '1',
  UseSharedCompilation: 'false',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
};

export const checkEnv = (env: NodeJS.ProcessEnv = process.env): Record<string, string> => ({
  ...terminalEnv(env),
  ...OFFLINE,
});

/** All that decides what a check does, to compare it later. */
const signature = (f: FoundCheck): string =>
  JSON.stringify([
    f.program,
    f.args,
    f.cwd,
    f.check.command,
    f.check.scripts,
    f.check.warnings,
    f.check.blocked,
    f.reaches,
  ]);

/** Every file git doesn't pass over: a check that rewrites the README changed something too. */
const EVERY = () => true;
/** Files named with a result; `touchedMore` counts the rest. */
const MAX_TOUCHED = 50;

/** A folder's name for a check's log. */
const logName = (n: number) => `${n + 1}.log`;

export class Verification {
  private readonly plans = new Map<string, Kept>();
  private readonly line: Job[] = [];
  private closed = false;

  constructor(private readonly d: VerificationDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  // ---------- Looking ----------

  /** What could run here. Reads files, and starts nothing. */
  preview(a: VerifyAsk): VerifyPlan {
    const { checks, more } = findChecks(a.dir, this.d);
    const mine = a.ids ? checks.filter((f) => a.ids!.includes(f.check.id)) : checks;
    const plan: VerifyPlan = {
      id: randomUUID(),
      projectId: a.projectId,
      chatId: a.chatId,
      asked: a.asked,
      expiresAt: this.now() + PLAN_MS,
      checks: mine.map((f) => f.check),
      more: a.ids ? 0 : more,
    };
    for (const [id, k] of this.plans) if (k.plan.expiresAt <= this.now()) this.plans.delete(id);
    while (this.plans.size >= MAX_PLANS) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(plan.id, { plan, dir: a.dir, was: new Map(mine.map((f) => [f.check.id, signature(f)])) });
    return structuredClone(plan);
  }

  dismiss(planId: string): void {
    this.plans.delete(planId);
  }

  // ---------- Running ----------

  /** My yes to these checks of a plan. The only thing that ever starts one. */
  run(planId: string, ids: readonly string[]): VerifyRun {
    const kept = this.plans.get(planId);
    if (!kept || kept.plan.expiresAt <= this.now()) {
      this.plans.delete(planId);
      throw new UserError('That list of checks is too old or was used already. Look again to see what would run.');
    }
    if (this.closed) throw new UserError('Nightport is closing.');
    const picked = kept.plan.checks.filter((c) => ids.includes(c.id));
    if (!ids.length || picked.length !== new Set(ids).size) throw new UserError('Choose checks from the list.');
    const stuck = picked.find((c) => c.blocked);
    if (stuck) throw new UserError(`${stuck.title} can't run. ${stuck.blocked}`);
    if (this.runningIn(kept.dir))
      throw new UserError("This project's checks are running already. Wait for them, or stop them first.");
    // Used from here on, whatever comes of it.
    this.plans.delete(planId);
    const now = new Map(findChecks(kept.dir, this.d).checks.map((f) => [f.check.id, signature(f)]));
    if (picked.some((c) => now.get(c.id) !== kept.was.get(c.id)))
      throw new UserError(
        'What these checks run changed since you looked, so nothing was started. Look again to see it.',
      );

    const run: VerifyRun = {
      id: randomUUID(),
      projectId: kept.plan.projectId,
      chatId: kept.plan.chatId,
      asked: kept.plan.asked,
      startedAt: this.now(),
      endedAt: null,
      commit: null,
      checks: picked.map(
        (c): VerifyResult => ({
          id: c.id,
          kind: c.kind,
          title: c.title,
          folder: c.folder,
          command: c.command,
          state: 'waiting',
          startedAt: null,
          ms: null,
          exitCode: null,
          summary: '',
          tests: null,
          problems: [],
          more: 0,
          ending: '',
          touched: null,
          touchedMore: 0,
        }),
      ),
    };
    let finish: (run: VerifyRun) => void = () => undefined;
    const done = new Promise<VerifyRun>((resolve) => (finish = resolve));
    let stop: () => void = () => undefined;
    const stopping = new Promise<void>((resolve) => (stop = resolve));
    const job: Job = {
      run,
      dir: kept.dir,
      was: kept.was,
      minutes: new Map(picked.map((c) => [c.id, c.minutes])),
      stopped: false,
      stop,
      stopping,
      child: null,
      done,
      finish,
    };
    mkdirSync(this.folder(run), { recursive: true });
    this.save(run);
    this.line.push(job);
    this.d.changed(run.projectId);
    if (this.line.length === 1) void this.go();
    return structuredClone(run);
  }

  private async go(): Promise<void> {
    for (let job = this.line[0]; job; job = this.line[0]) {
      try {
        if (this.d.ready) await Promise.race([this.d.ready(), job.stopping]);
        await this.runJob(job);
      } catch (e) {
        this.d.log('verification_failed', { error: e instanceof Error ? e.message : String(e) });
        for (const c of job.run.checks)
          if (c.state === 'waiting' || c.state === 'running')
            Object.assign(c, { state: 'failed', summary: "Nightport couldn't run it." });
      }
      this.line.shift();
      this.over(job);
    }
  }

  private over(job: Job): void {
    for (const c of job.run.checks)
      if (c.state === 'waiting' || c.state === 'running') Object.assign(c, { state: 'stopped', summary: 'Stopped' });
    job.run.endedAt = this.now();
    try {
      this.save(job.run);
      if (!this.closed) this.prune(job.run.projectId);
    } catch (e) {
      this.d.log('verification_not_kept', { error: e instanceof Error ? e.message : String(e) });
    }
    if (!this.closed) {
      this.d.changed(job.run.projectId);
      this.d.ended(structuredClone(job.run));
    }
    job.finish(structuredClone(job.run));
  }

  private async runJob(job: Job): Promise<void> {
    const { run } = job;
    let before = await standing(this.d.git, job.dir, EVERY);
    run.commit = before?.head ?? null;
    const stood: Stood = { dir: job.dir, stands: [before], at: {} };
    for (const [n, c] of run.checks.entries()) {
      if (job.stopped || this.closed) return;
      const from = this.now();
      // The one before it may have written over it, or I waited long for its turn.
      const found = findChecks(job.dir, this.d).checks.find((f) => f.check.id === c.id);
      if (!found?.program || signature(found) !== job.was.get(c.id)) {
        Object.assign(c, { state: 'blocked', summary: CHANGED });
        continue;
      }
      // How it stood before it ran: what is changed while it runs may not have been looked at.
      stood.at[c.id] = stood.stands.length - 1;
      this.write(run, 'stood.json', stood);
      Object.assign(c, { state: 'running', startedAt: from });
      this.save(run);
      this.d.changed(run.projectId);
      const log = path.join(this.folder(run), logName(n));
      const end = await this.program(job, found, log, this.d.limitMs ?? job.minutes.get(c.id)! * 60_000);
      c.ms = this.now() - from;
      c.exitCode = end.code;
      if (job.stopped || this.closed) return;
      const text = redactText(plain(tail(log, READ_BYTES))).value;
      if (end.why) Object.assign(c, { state: 'failed', summary: end.why });
      else {
        const j = judge(c.kind, end.code, text, { cwd: found.cwd, root: job.dir });
        const problems = j.problems.slice(0, MAX_PROBLEMS);
        Object.assign(c, { ...j, problems, more: j.problems.length - problems.length });
      }
      if (c.state !== 'passed') c.ending = text.trimEnd().split('\n').slice(-25).join('\n').slice(-4000);
      const touched = await changedSince(this.d.git, job.dir, before, EVERY);
      c.touched = touched?.slice(0, MAX_TOUCHED) ?? null;
      c.touchedMore = Math.max(0, (touched?.length ?? 0) - MAX_TOUCHED);
      if (touched?.length) stood.stands.push((before = await standing(this.d.git, job.dir, EVERY)));
      this.save(run);
      this.d.changed(run.projectId);
    }
  }

  private program(
    job: Job,
    f: FoundCheck,
    log: string,
    ms: number,
  ): Promise<{ code: number | null; why: string | null }> {
    return new Promise((resolve) => {
      const start = startOf(f.program!, f.args);
      const file = createWriteStream(log);
      let why: string | null = null;
      let over = false;
      let size = 0;
      const child = spawn(start.file, start.args, {
        cwd: f.cwd,
        env: { ...checkEnv(), ...AS_IT_WAS },
        windowsHide: true,
        windowsVerbatimArguments: start.verbatim,
        // Its own group, so all it started can be ended with it.
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const end = (code: number | null, error: string | null) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        job.child = null;
        // What it left running goes too (a server for its tests, say). Windows has no name for that group once its
        // first program is gone, so there it stays.
        if (process.platform !== 'win32' && child.pid)
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            // Nobody is left.
          }
        const done = () => resolve({ code, why: why ?? error });
        if (file.destroyed) done();
        else file.end(done);
      };
      const cut = (because: string) => {
        if (why !== null) return;
        why = because;
        void endSparing(child);
      };
      job.child = child;
      appFamily.add(child);
      const timer = setTimeout(
        () => cut(`It took longer than ${Math.max(1, Math.round(ms / 60_000))} min, so Nightport ended it.`),
        ms,
      );
      file.on('error', () => {
        if (!over) cut("Nightport couldn't write its log. Is the disk full?");
      });
      for (const out of [child.stdout, child.stderr]) {
        out.on('data', (b: Buffer) => {
          size += b.length;
          if (size > MAX_LOG) cut('It wrote without end, so Nightport ended it.');
        });
        out.pipe(file, { end: false });
      }
      child.on('error', (e) => end(null, `It didn't start: ${e.message}`));
      child.on('close', (code) => end(code, null));
      // A helper it left behind can hold its output open.
      child.on('exit', (code) => setTimeout(() => end(code, null), 5000).unref());
      if (child.pid)
        try {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {
          // It has ended already, or the system won't.
        }
    });
  }

  stop(runId: string): void {
    const job = this.line.find((j) => j.run.id === runId);
    if (!job || job.stopped) return;
    job.stopped = true;
    job.stop();
    if (job.child) void endSparing(job.child);
    if (job !== this.line[0]) {
      // It never began: it leaves the line at once.
      this.line.splice(this.line.indexOf(job), 1);
      this.over(job);
    }
  }

  /** The run once it ended, or null when it takes longer than that. */
  async wait(runId: string, ms: number): Promise<VerifyRun | null> {
    const job = this.line.find((j) => j.run.id === runId);
    if (!job) return this.find(runId);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
    try {
      return await Promise.race([job.done, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  runningIn(dir: string): VerifyRun | null {
    const job = this.line.find((j) => j.dir === dir);
    return job ? structuredClone(job.run) : null;
  }

  /** On the way out of the app. */
  dispose(): void {
    this.closed = true;
    for (const job of this.line) {
      job.stopped = true;
      job.stop();
      // At quit it ends with everything else Nightport started.
      if (job.child && !appFamily.noting) endTree(job.child, true);
    }
  }

  // ---------- What is kept ----------

  private folder(run: { projectId: number; id: string }): string {
    return path.join(this.d.base, String(run.projectId), run.id);
  }

  private write(run: VerifyRun, name: string, what: object): void {
    const file = path.join(this.folder(run), name);
    // In one go: a run that is cut off never leaves half a file.
    writeFileSync(`${file}.new`, JSON.stringify(what));
    renameSync(`${file}.new`, file);
  }

  private save(run: VerifyRun): void {
    this.write(run, 'run.json', run);
  }

  private read(projectId: number, id: string): VerifyRun | null {
    const live = this.line.find((j) => j.run.id === id);
    if (live) return structuredClone(live.run);
    try {
      const run = JSON.parse(readFileSync(path.join(this.folder({ projectId, id }), 'run.json'), 'utf8')) as VerifyRun;
      if (run.endedAt === null) {
        // Nightport closed, or stopped, in the middle of it.
        for (const c of run.checks)
          if (c.state === 'waiting' || c.state === 'running')
            Object.assign(c, { state: 'stopped', summary: 'Nightport was closed meanwhile' });
        run.endedAt = run.startedAt;
      }
      return run;
    } catch {
      return null;
    }
  }

  private ids(projectId: number): string[] {
    try {
      return readdirSync(path.join(this.d.base, String(projectId)));
    } catch {
      return [];
    }
  }

  /** Newest first, and whether files changed since the newest answer of each check. */
  async runs(projectId: number): Promise<VerifyRun[]> {
    const runs = this.kept(projectId);
    // Every run asks git the same about one folder: it is asked once for all of them.
    const asked = new Map<string, ReturnType<Git>>();
    const git: Git = (cwd, args) => {
      const key = JSON.stringify([cwd, args]);
      const had = asked.get(key) ?? this.d.git(cwd, args);
      asked.set(key, had);
      return had;
    };
    const seen = new Set<string>();
    for (const run of runs) {
      const newest = run.checks.filter((c) => (c.state === 'passed' || c.state === 'failed') && !seen.has(c.id));
      if (!newest.length) continue;
      const stood = this.stood(run);
      for (const c of newest) {
        seen.add(c.id);
        const then = stood?.stands[stood.at[c.id] ?? -1] ?? null;
        c.changed = then ? ((await changedSince(git, stood!.dir, then, EVERY))?.length ?? null) : null;
      }
    }
    return runs;
  }

  private stood(run: VerifyRun): Stood | null {
    try {
      return JSON.parse(readFileSync(path.join(this.folder(run), 'stood.json'), 'utf8')) as Stood;
    } catch {
      return null;
    }
  }

  private kept(projectId: number): VerifyRun[] {
    return this.ids(projectId)
      .flatMap((id) => this.read(projectId, id) ?? [])
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  private find(runId: string): VerifyRun | null {
    if (!/^[\w-]+$/.test(runId)) return null;
    let projects: string[];
    try {
      projects = readdirSync(this.d.base);
    } catch {
      return null;
    }
    for (const p of projects) {
      const run = this.read(Number(p), runId);
      if (run) return run;
    }
    return null;
  }

  /** The end of what one check wrote, without keys and passwords. */
  logOf(runId: string, checkId: string, bytes = 200_000): string | null {
    const run = this.find(runId);
    const n = run?.checks.findIndex((c) => c.id === checkId) ?? -1;
    if (!run || n < 0) return null;
    return redactText(plain(tail(path.join(this.folder(run), logName(n)), bytes))).value || null;
  }

  private prune(projectId: number): void {
    for (const run of this.kept(projectId).slice(KEEP))
      if (!this.line.some((j) => j.run.id === run.id)) rmSync(this.folder(run), { recursive: true, force: true });
  }
}

const took = (ms: number | null) =>
  ms === null ? '' : ms < 60_000 ? ` (${Math.max(1, Math.round(ms / 1000))} s)` : ` (${Math.round(ms / 60_000)} min)`;

/** A run in words, for the chat that asked: the evidence, and what it doesn't show. */
export function verifyText(run: VerifyRun): string {
  const head = {
    passed: 'The checks passed.',
    failed: 'The checks FAILED.',
    stopped: 'The checks were stopped.',
    blocked: "Some checks couldn't run.",
    running: 'The checks are running.',
    waiting: 'The checks are waiting their turn.',
  }[verifyState(run)];
  const lines = [`${head}${run.commit ? ` On commit ${run.commit.slice(0, 7)}, with what isn't committed.` : ''}`];
  for (const c of run.checks) {
    lines.push(
      `${c.title}${c.folder ? ` in ${c.folder}` : ''}, ${c.command}: ${c.state === 'failed' ? 'FAILED' : c.state}. ${c.summary}${took(c.ms)}`,
    );
    const shown = c.problems.slice(0, 15);
    for (const p of shown) lines.push(`  ${p.file}${p.line ? `:${p.line}` : ''} ${p.kind}: ${p.text.slice(0, 400)}`);
    const left = c.problems.length + c.more - shown.length;
    if (left > 0) lines.push(`  and ${left} more`);
    if (c.state === 'failed' && !c.problems.length && c.ending)
      lines.push(
        '  The end of what it wrote:',
        ...c.ending
          .split('\n')
          .slice(-15)
          .map((l) => `  | ${l.slice(0, 300)}`),
      );
    if (c.touched?.length)
      lines.push(
        `  It changed files itself: ${c.touched.slice(0, 5).join(', ')}${c.touched.length > 5 ? ` and ${c.touched.length + c.touchedMore - 5} more` : ''}.`,
      );
    else if (c.touched === null && (c.state === 'passed' || c.state === 'failed'))
      lines.push("  Whether it changed files itself can't be told: git doesn't say.");
  }
  return lines.join('\n');
}
