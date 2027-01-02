// Signing in to an AI from a button, and the hello that proves it answers: one service for the first start and for
// Settings. The AI's own program does the sign-in: it opens the browser, and keeps the login where it always does.
// Nightport starts it without a window, watches whether it is through, and can end it. What it prints is looked at for
// the link and for why it failed, and then dropped: nothing of it is logged, kept or given to the window.
// No Electron imports.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../log';
import { KeptRun } from '../store/kept-run';
import { UserError } from '../store/repo';
import { programCommand } from '../subscriptions/exe';
import {
  type AiCause,
  type AiReady,
  type HelloResult,
  SIGN_IN_AIS,
  SIGN_IN_NAMES,
  type SignInAi,
  type SignInStatus,
} from '../shared/sign-in';
import { aiProblem, causeOf, PROGRAM_PAGES, signInCause } from './problems';
import type { NewAccounts } from './new-accounts';
import { AI_PROGRAMS, type AiProgram, asksForCode, plain, signInLink } from './programs';
import { ask, endOnly, type Start, whenOver } from './run';

/** How long a person gets to finish in the browser. OpenAI's own codes live 15 minutes, Google's page longer. */
export const SIGN_IN_MS = 15 * 60_000;
/** How long an AI gets for its hello. Codex takes half of it on a slow day. */
export const HELLO_MS = 60_000;
/** With no answer by then it is looked at whether there is a network: Claude Code waits for one without a word. */
const DOUBT_MS = 12_000;
const STATUS_MS = 20_000;
/** A program that said yes has this long to end by itself. */
const SAID_YES_MS = 2000;
const SAID_YES = /success|(?<!not )\b(logged|signed) in\b/i;
/** What the programs said about being signed in counts this long for whoever asks next. */
const KEEP_MS = 15_000;
const MAX_ANSWER = 400;

export interface SignInsDeps {
  /** Where the AI's program is now; null when it isn't on this computer. */
  find(ai: SignInAi): Promise<string | null>;
  /** The folder an added account keeps its sign-in in; null for the program's own. */
  folder(ai: SignInAi, account: string | null): string | null;
  /** The model a new chat with it starts on, or null for its own choice. */
  model?(ai: SignInAi): string | null;
  /** Opens a page in the person's browser. */
  open(url: string): Promise<void>;
  copy(text: string): void;
  /** Whether this computer gets any answer from there. */
  reach(url: string): Promise<boolean>;
  /** Told at every change, for the window. */
  changed(status: SignInStatus): void;
  /** A sign-in may have changed: whoever keeps an answer about it asks again. */
  forget(): void;
  /** Accounts that were added only to be signed in to: they go again when that doesn't happen. */
  added?: NewAccounts;
  log: Pick<Logger, 'info' | 'warn'>;
  limits?: { signInMs?: number; helloMs?: number; doubtMs?: number };
  start?: Start;
}

/** One sign-in, from the button to its end. */
interface Run {
  status: SignInStatus;
  child: ChildProcess | null;
  said: string;
  link: string | null;
  saidYes: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  over: boolean;
  /** Set once it is being ended, for whoever wants to know when that is through. */
  ending: Promise<void> | null;
  /** It was asked to sign in although somebody is signed in: that alone doesn't mean it is through. */
  again: boolean;
}

const idle = (ai: SignInAi): SignInStatus => ({
  ai,
  account: null,
  state: 'idle',
  since: null,
  hasLink: false,
  wantsCode: false,
  already: false,
  problem: null,
});

export class SignIns {
  private readonly runs = new Map<SignInAi, Run>();
  private readonly kept = new KeptRun<AiReady>(KEEP_MS);
  private readonly hellos = new Map<string, { answer: Promise<HelloResult>; stop(leaving: boolean): void }>();
  private closed = false;

  constructor(private readonly d: SignInsDeps) {}

  // ---- How each stands ----

  private env(ai: SignInAi, account: string | null): NodeJS.ProcessEnv {
    const name = AI_PROGRAMS[ai].folderVar;
    const folder = name ? this.d.folder(ai, account) : null;
    return name && folder ? { ...process.env, [name]: folder } : { ...process.env };
  }

  private look(ai: SignInAi, account: string | null): Promise<AiReady> {
    return this.kept.get(`${ai} ${account ?? ''}`, async () => {
      const exe = await this.d.find(ai);
      if (!exe) return 'missing';
      const program = AI_PROGRAMS[ai];
      const { cut, said, failed } = await ask(exe, program.status, {
        env: this.env(ai, account),
        limitMs: STATUS_MS,
        start: this.d.start,
      }).answer;
      return cut || failed ? 'unsure' : program.ready(said);
    });
  }

  /** How each AI stands on this computer, asked of its own program. `again`: whatever is remembered. */
  async ready(again = false): Promise<Record<SignInAi, AiReady>> {
    if (again) this.kept.forget();
    const all = await Promise.all(SIGN_IN_AIS.map((ai) => this.look(ai, null)));
    return Object.fromEntries(SIGN_IN_AIS.map((ai, i) => [ai, all[i]!])) as Record<SignInAi, AiReady>;
  }

  // ---- The sign-in ----

  status(ai: SignInAi): SignInStatus {
    const run = this.runs.get(ai);
    return run ? { ...run.status } : idle(ai);
  }

  private set(run: Run, change: Partial<SignInStatus>): void {
    run.status = { ...run.status, ...change };
    // One that was replaced says nothing any more.
    if (this.runs.get(run.status.ai) === run && !this.closed) this.d.changed({ ...run.status });
  }

  /** The end of it, whichever: only the first counts. The program is gone when this comes back. */
  private finish(run: Run, state: 'done' | 'failed' | 'cancelled', cause?: AiCause): Promise<void> {
    return (run.ending ??= this.end(run, state, cause));
  }

  private async end(run: Run, state: 'done' | 'failed' | 'cancelled', cause?: AiCause): Promise<void> {
    run.over = true;
    if (run.timer) clearTimeout(run.timer);
    run.said = '';
    run.link = null;
    const { ai } = run.status;
    if (run.child) await endOnly(run.child);
    await this.settle(run, state);
    if (state !== 'cancelled') this.forget();
    this.d.log.info('ai_sign_in_ended', { ai, state, ...(cause ? { cause } : {}) });
    this.set(run, {
      state,
      hasLink: false,
      wantsCode: false,
      problem: state === 'failed' ? aiProblem(cause ?? 'unknown', 'sign-in', ai) : null,
    });
  }

  /** A new account stays when somebody signed in to it. Otherwise it goes, unless it is being signed in to again. */
  private async settle(run: Run, state: 'done' | 'failed' | 'cancelled'): Promise<void> {
    const { ai, account } = run.status;
    const { added } = this.d;
    if (!account || !added?.isNew(ai, account) || this.closed) return;
    if (state === 'done') return added.settled(ai, account);
    const other = () => {
      const now = this.runs.get(ai);
      return now !== run && !!now && !now.over && now.status.account === account;
    };
    if (other()) return;
    // The browser may have been quicker than the Cancel.
    this.kept.forget();
    const now = await this.look(ai, account).catch((): AiReady => 'unsure');
    if (now === 'ready' || now === 'unsure' || other() || this.closed) return;
    if (added.takeBack(ai, account)) this.forget();
  }

  private forget(): void {
    this.kept.forget();
    this.d.forget();
  }

  /**
   * Starts a sign-in and comes back once the program runs; `changed` tells the rest. Somebody who is signed in already
   * is done at once, unless `again`. One that is under way for the same account goes on.
   */
  async start(ai: SignInAi, account: string | null = null, again = false): Promise<SignInStatus> {
    if (this.closed) return idle(ai);
    // Throws for an account that isn't there any more, before anything is ended.
    const env = this.env(ai, account);
    const before = this.runs.get(ai);
    if (before && !before.over && before.status.account === account && !again) return this.status(ai);
    const run: Run = {
      status: { ...idle(ai), account, state: 'starting', since: Date.now() },
      child: null,
      said: '',
      link: null,
      saidYes: false,
      timer: null,
      over: false,
      ending: null,
      again,
    };
    this.runs.set(ai, run);
    this.set(run, {});
    // Two at a time would wait at the same address for the browser.
    if (before) await this.finish(before, 'cancelled');
    if (!again) {
      this.kept.forget();
      const now = await this.look(ai, account);
      if (run.over) return this.status(ai);
      if (now === 'ready') {
        run.status.already = true;
        await this.finish(run, 'done');
        return this.status(ai);
      }
      if (now === 'missing' || now === 'too-old') {
        await this.finish(run, 'failed', now);
        return this.status(ai);
      }
    }
    await this.open(run, env);
    return this.status(ai);
  }

  /** Starts the program, which opens the browser. */
  private async open(run: Run, env: NodeJS.ProcessEnv): Promise<void> {
    const { ai } = run.status;
    const program = AI_PROGRAMS[ai];
    const exe = await this.d.find(ai);
    if (run.over) return;
    if (!exe) return this.finish(run, 'failed', 'missing');
    const [file, args] = programCommand(exe, program.signIn);
    let child: ChildProcess;
    try {
      child = (this.d.start ?? spawn)(file, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      return this.finish(run, 'failed', 'unknown');
    }
    run.child = child;
    run.said = '';
    run.link = null;
    run.saidYes = false;
    for (const stream of [child.stdout, child.stderr])
      stream?.setEncoding('utf8').on('data', (d: string) => this.heard(run, child, program, d));
    child.stdin?.on('error', () => undefined);
    whenOver(child, (code) => void this.closedItself(run, child, code));
    child.on('error', () => {
      if (run.child === child && !child.pid) void this.finish(run, 'failed', 'unknown');
    });
    if (run.timer) clearTimeout(run.timer);
    run.timer = setTimeout(() => void this.failed(run, 'time-up'), this.d.limits?.signInMs ?? SIGN_IN_MS);
    this.d.log.info('ai_sign_in_started', { ai });
    this.set(run, { state: 'waiting', hasLink: false, wantsCode: false });
  }

  private heard(run: Run, child: ChildProcess, program: AiProgram, said: string): void {
    if (run.over || run.child !== child) return;
    run.said = (run.said + said).slice(-64 * 1024);
    run.link ??= signInLink(run.said, program.hosts);
    const wantsCode = run.status.wantsCode || asksForCode(run.said);
    // It may stay for a while after its yes: then it is looked at who is signed in.
    if (!run.saidYes && SAID_YES.test(said)) {
      run.saidYes = true;
      setTimeout(() => void this.lookNow(run), SAID_YES_MS);
    }
    if (run.status.hasLink !== !!run.link || run.status.wantsCode !== wantsCode)
      this.set(run, { hasLink: !!run.link, wantsCode });
  }

  /** The program ended by itself: with a yes, which is checked, or without one. */
  private async closedItself(run: Run, child: ChildProcess, code: number | null): Promise<void> {
    if (run.over || run.child !== child) return;
    if (code !== 0) return this.failed(run, signInCause(plain(run.said).replace(/https?:\/\/\S+/g, '')));
    this.kept.forget();
    const now = await this.look(run.status.ai, run.status.account);
    if (run.over || run.child !== child) return;
    if (now === 'sign-in' || now === 'missing') return this.failed(run, 'unknown');
    return this.finish(run, 'done');
  }

  /** Without a reason of its own, no network is the likely one. */
  private async failed(run: Run, cause: AiCause): Promise<void> {
    const child = run.child;
    const doubt = cause === 'unknown' || cause === 'time-up';
    if (doubt && !(await this.d.reach(AI_PROGRAMS[run.status.ai].reach).catch(() => true))) cause = 'no-network';
    if (run.child === child) await this.finish(run, 'failed', cause);
  }

  private waiting(ai: SignInAi): Run {
    const run = this.runs.get(ai);
    if (!run || run.over || run.status.state !== 'waiting')
      throw new UserError('This sign-in is not open any more. Start it again.');
    return run;
  }

  /**
   * Nothing opened, or the page was closed: once more. A link that finishes by itself is opened; otherwise the program
   * starts again and opens its own, which does.
   */
  async openAgain(ai: SignInAi): Promise<SignInStatus> {
    const run = this.waiting(ai);
    if (run.link && AI_PROGRAMS[ai].linkFinishes) {
      await this.d.open(run.link);
      return this.status(ai);
    }
    const old = run.child;
    // Its end is not the end of the sign-in.
    run.child = null;
    if (old) await endOnly(old);
    if (!run.over) await this.open(run, this.env(ai, run.status.account));
    return this.status(ai);
  }

  /** The link goes to the clipboard from here: the window never has it. */
  copyLink(ai: SignInAi): SignInStatus {
    const run = this.waiting(ai);
    if (!run.link) throw new UserError(`${SIGN_IN_NAMES[ai]} gave no link. Open the browser again instead.`);
    this.d.copy(run.link);
    if (!AI_PROGRAMS[ai].linkFinishes && !run.status.wantsCode) this.set(run, { wantsCode: true });
    return this.status(ai);
  }

  /** The code the page showed, handed to the program and kept nowhere. */
  giveCode(ai: SignInAi, code: string): SignInStatus {
    const run = this.waiting(ai);
    const clean = code.trim();
    // One line: anything after it would be read as the answer to the next question.
    if (!clean || /\s/.test(clean)) throw new UserError('That is not the whole code. Copy it from the page again.');
    if (!run.child?.stdin?.writable) throw new UserError('This sign-in takes no code. Start it again.');
    run.child.stdin.write(`${clean}\n`);
    return this.status(ai);
  }

  /** "I am signed in": looks now instead of waiting for the program. */
  async check(ai: SignInAi): Promise<SignInStatus> {
    const run = this.runs.get(ai);
    if (run && !run.again) await this.lookNow(run);
    return this.status(ai);
  }

  private async lookNow(run: Run): Promise<void> {
    if (run.over) return;
    this.kept.forget();
    if ((await this.look(run.status.ai, run.status.account)) === 'ready') await this.finish(run, 'done');
  }

  /** Comes back when its program is gone. */
  async cancel(ai: SignInAi): Promise<SignInStatus> {
    const run = this.runs.get(ai);
    if (run) await this.finish(run, 'cancelled');
    return this.status(ai);
  }

  openPage(ai: SignInAi): Promise<void> {
    return this.d.open(PROGRAM_PAGES[ai]);
  }

  // ---- Hello ----

  /** A real question to the AI, as a chat asks it. Pressed twice, it is asked once. */
  hello(ai: SignInAi, account: string | null = null): Promise<HelloResult> {
    const key = `${ai} ${account ?? ''}`;
    const running = this.hellos.get(key);
    if (running) return running.answer;
    const env = this.env(ai, account);
    const stops: { now: (leaving?: boolean) => void } = { now: () => undefined };
    const answer = this.sayHello(ai, account, env, stops)
      .then((r) => {
        this.d.log.info('ai_hello', { ai, ok: r.ok, ...(r.ok ? { ms: r.ms } : { cause: r.problem.cause }) });
        return r;
      })
      .finally(() => this.hellos.delete(key));
    this.hellos.set(key, { answer, stop: (leaving) => stops.now(leaving) });
    return answer;
  }

  private async sayHello(
    ai: SignInAi,
    account: string | null,
    env: NodeJS.ProcessEnv,
    stops: { now: (leaving?: boolean) => void },
  ): Promise<HelloResult> {
    const no = (cause: AiCause): HelloResult => ({ ok: false, problem: aiProblem(cause, 'hello', ai) });
    const exe = await this.d.find(ai);
    if (!exe) return no('missing');
    // Asked first, as that is quick: Codex tries for a quarter of a minute before it says that nobody is signed in.
    if ((await this.look(ai, account)) === 'sign-in') return no('not-signed-in');
    const program = AI_PROGRAMS[ai];
    const limitMs = this.d.limits?.helloMs ?? HELLO_MS;
    const began = Date.now();
    const { args, extra, input } = program.hello(this.d.model?.(ai) ?? null);
    // A folder of its own with nothing in it, so that no project's instructions or files are read.
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'nightport-hello-'));
    let offline = false;
    let doubt: ReturnType<typeof setTimeout> | undefined;
    try {
      const once = (all: string[]) => {
        const asked = ask(exe, all, {
          input,
          env,
          cwd,
          limitMs: Math.max(1, limitMs - (Date.now() - began)),
          start: this.d.start,
        });
        stops.now = asked.stop;
        if (this.closed) asked.stop();
        return asked.answer;
      };
      doubt = setTimeout(() => {
        void this.d.reach(program.reach).then(
          (there) => {
            if (there) return;
            offline = true;
            stops.now();
          },
          () => undefined,
        );
      }, this.d.limits?.doubtMs ?? DOUBT_MS);
      // The ones that end in "-" read the question from their input: what is extra goes before that.
      const whole = args.at(-1) === '-' ? [...args.slice(0, -1), ...extra, '-'] : [...args, ...extra];
      let r = await once(whole);
      // An older one that doesn't know the newest options can still answer.
      if (extra.length && !r.cut && !r.failed && r.said.code !== 0 && UNKNOWN_OPTION.test(r.said.err))
        r = await once(args);
      if (r.failed) return no('unknown');
      if (offline) return no('no-network');
      const said = program.answer(r.said);
      if ('answer' in said) {
        const text = shown(said.answer);
        if (text) return { ok: true, answer: text, ms: Date.now() - began };
        return no('unknown');
      }
      let cause = r.cut ? 'unknown' : causeOf(said.error);
      if (!r.cut && cause === 'unknown' && UNKNOWN_OPTION.test(r.said.err)) cause = 'too-old';
      if (cause === 'unknown' && !(await this.d.reach(program.reach).catch(() => true))) cause = 'no-network';
      if (cause === 'not-signed-in') this.forget();
      return no(cause);
    } finally {
      clearTimeout(doubt);
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }

  /** Nightport quits. What can't be waited for is told to end all the same. */
  dispose(): void {
    this.closed = true;
    for (const run of this.runs.values()) {
      run.over = true;
      if (run.timer) clearTimeout(run.timer);
      run.child?.kill();
    }
    for (const h of this.hellos.values()) h.stop(true);
  }
}

const UNKNOWN_OPTION = /unknown option|unexpected argument|unrecogni[sz]ed|flag provided but not defined/i;

/** One line of it, as a greeting is. */
const shown = (answer: string): string => {
  const line = plain(answer).replace(/\s+/g, ' ').trim();
  return line.length > MAX_ANSWER ? `${line.slice(0, MAX_ANSWER - 1).trimEnd()}…` : line;
};
