// What Nightport started, and what that started in turn, so that all of it ends with it: an AI's program with the
// commands it runs, a tool server behind cmd or npx, ComfyUI. A Family holds the programs of one chat (or of one
// tool server, or of the app itself). Ending one never goes by name: only by the ids of programs Nightport started
// and of those the system says came from them, each with the moment it started, as an id is given out again later.
// What must live on (Setup, the restart into an update, sign-in windows, terminals I opened) is in no family, and
// my own browser or editor that something in a family opened is left alone (own-programs.ts).
//
// A program whose own starter has ended already is found only when that starter was Nightport's own program: the
// system doesn't say any more where the others came from. No Electron imports.
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import diagnostics from 'node:diagnostics_channel';
import path from 'node:path';
import { isOwn, mayBeOwn, OWN_PATTERN, plainName } from './own-programs';

const WIN = process.platform === 'win32';
const system32 = (...p: string[]) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...p);

const running = (child: ChildProcess) => child.exitCode === null && !child.signalCode;

/**
 * Ends a program and everything it started: an engine's build is a tree of them. `leaving`: Nightport closes, so it
 * waits for that. Windows would end the one who does it along with Nightport, and leave the rest of the tree running.
 */
export function endTree(child: ChildProcess, leaving = false): void {
  if (!running(child)) return;
  if (!child.pid) {
    child.kill();
    return;
  }
  if (WIN) {
    const args = ['/pid', String(child.pid), '/T', '/F'];
    if (leaving) {
      spawnSync(system32('taskkill.exe'), args, { windowsHide: true, stdio: 'ignore', timeout: 5000 });
      return;
    }
    spawn(system32('taskkill.exe'), args, { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

// ---- The system's list of programs ----

/** One running program: its id, who started it, and when (ms). */
export interface Row {
  pid: number;
  ppid: number;
  started: number;
  name?: string;
  /** My own browser or editor, not one a tool runs for itself. */
  own?: boolean;
  /** How much of the processor it has used so far, in ms, where the system says so. */
  cpu?: number;
}

/** How far two accounts of when something started may lie apart: ps rounds to seconds. */
const SLACK_MS = WIN ? 50 : 2000;
/**
 * How long the system may take to say what runs. Windows needs one or two seconds with 800 programs, and a busy PC
 * sometimes three more to start the one that is asked. Without an answer whole trees are ended, my browser in them
 * included, so only quitting is in a hurry.
 */
const LOOK_MS = 20_000;
const LOOK_LEAVING_MS = 8000;
/** And for a look after the first, when quitting. */
const AGAIN_MS = 4000;

/**
 * Answers every line it reads with the list and a dot, and ends with its input. Command lines can hold secrets: only
 * those of browsers and editors are read, and nothing keeps them.
 */
const LIST_WINDOWS = `$t = [char]9
while ($null -ne [Console]::In.ReadLine()) {
  try {
    Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name,CommandLine,KernelModeTime,UserModeTime | Where-Object CreationDate | ForEach-Object {
      $line = if ($_.Name -match '${OWN_PATTERN}') { $_.CommandLine -replace '[\\r\\n\\t]', ' ' } else { '' }
      $cpu = [int64](($_.KernelModeTime + $_.UserModeTime) / 10000)
      "{0} {1} {2}$t{3}$t{4}$t{5}" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name, $line, $cpu
    }
  } catch {}
  '.'
}`;

const windowsRows = (text: string): Row[] =>
  text.split('\n').flatMap((l) => {
    const [ids, file = '', line = '', cpu = ''] = l.split('\t');
    const m = /^(\d+) (\d+) (\d+)$/.exec(ids!.trim());
    if (!m) return [];
    const name = plainName(file);
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        started: Number(m[3]),
        name,
        own: isOwn(name, line),
        cpu: Number(cpu) || 0,
      },
    ];
  });

/** `time` of ps: 1-02:03:04 on Linux, 123:04.56 on a Mac. */
export function cpuTime(text: string): number {
  const [clock = '', days = '0'] = text.split('-').reverse();
  return (clock.split(':').reduce((n, part) => n * 60 + Number(part), 0) + Number(days) * 86_400) * 1000;
}

/** `ps` with pid, ppid, time, lstart and comm: that last one can hold spaces. */
export const psRows = (text: string): Row[] =>
  text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(?:([\d:.-]+)\s+)?([A-Za-z]+\s+\w+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/.exec(line);
    const started = m ? Date.parse(m[4]!) : Number.NaN;
    return Number.isFinite(started)
      ? [
          {
            pid: Number(m![1]),
            ppid: Number(m![2]),
            started,
            name: plainName(m![5]!),
            ...(m![3] ? { cpu: cpuTime(m![3]) } : {}),
          },
        ]
      : [];
  });

/** The system's list, as often as it is needed: on Windows one program answers each look, as starting it takes longest. */
class Looks {
  private asked: ChildProcess | null = null;

  /** Every program running now, or null when the system didn't say in time. */
  look(ms = this.asked && leaving ? AGAIN_MS : lookMs()): Promise<Row[] | null> {
    return WIN ? this.askWindows(ms) : this.askPs(ms);
  }

  close(): void {
    this.asked?.stdin?.end();
    this.asked = null;
  }

  private async askPs(ms: number): Promise<Row[] | null> {
    const o = { timeout: ms, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } };
    const ps = (...args: string[]) =>
      new Promise<string>((resolve) => execFile('/bin/ps', args, o, (error, out) => resolve(error ? '' : out)));
    const rows = psRows(await ps('-A', '-o', 'pid=,ppid=,time=,lstart=,comm='));
    const maybe = rows.filter((r) => mayBeOwn(r.name!));
    if (maybe.length) {
      // Not told (one of them has ended meanwhile, say): then it is taken for mine, and left alone.
      const said = await ps('-ww', '-o', 'pid=,args=', '-p', maybe.map((r) => r.pid).join(','));
      const lines = new Map(said.split('\n').map((l) => [Number.parseInt(l, 10), l.replace(/^\s*\d+\s+/, '')]));
      for (const r of maybe) r.own = isOwn(r.name!, lines.get(r.pid) ?? '');
    }
    return rows.length ? rows : null;
  }

  private askWindows(ms: number): Promise<Row[] | null> {
    const child = (this.asked ??= spawn(
      system32('WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', LIST_WINDOWS],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    ));
    return new Promise((resolve) => {
      let said = '';
      const done = (rows: Row[] | null) => {
        clearTimeout(timer);
        child.stdout!.off('data', hear);
        child.off('error', fail).off('exit', fail);
        // Late or broken: its answer must not be taken for the next one's.
        if (!rows && this.asked === child) {
          this.asked = null;
          child.on('error', () => undefined);
          child.kill();
        }
        resolve(rows);
      };
      const fail = () => done(null);
      const hear = (d: Buffer) => {
        said += d.toString('latin1');
        if (!/^\.\r?\n/m.test(said)) return;
        const rows = windowsRows(said);
        done(rows.length ? rows : null);
      };
      const timer = setTimeout(fail, ms);
      child.on('error', fail).on('exit', fail);
      child.stdout!.on('data', hear);
      child.stdin!.on('error', () => undefined).write('\n');
    });
  }
}

/** Every program running now, or null when the system didn't say in time. `ms`: for who can wait longer for it. */
export async function listPrograms(ms?: number): Promise<Row[] | null> {
  const looks = new Looks();
  try {
    return await looks.look(ms);
  } finally {
    looks.close();
  }
}

/** Whether a program has this id now. */
function taken(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// ---- Families ----

interface Root {
  child: ChildProcess;
  from: number;
  /** When it ended, once known. */
  until: number | null;
}

/** Programs remembered per family: a Codex chat starts one each turn. */
const KEEP_ROOTS = 500;

const families = new Set<Family>();
/** Nightport is quitting: nothing new is started any more. */
let leaving = false;
const lookMs = () => (leaving ? LOOK_LEAVING_MS : LOOK_MS);

export class Family {
  private roots: Root[] = [];
  /** What came from them, as last seen: its id and when it started. */
  private seen = new Map<number, number>();
  /** Being ended: what runs is noted first, and its programs wait for that before they go (whenNoted). */
  noting: Promise<void> | null = null;

  /**
   * `saves`: its programs get a moment to save and end by themselves before they are ended. `commands`: they run
   * commands, and end those with all that runs under them when they save, my browser included.
   */
  constructor(
    readonly saves = false,
    readonly commands = false,
  ) {}

  add(child: ChildProcess): void {
    families.add(this);
    this.settle();
    if (this.roots.length >= KEEP_ROOTS) this.roots.shift();
    const root: Root = { child, from: Date.now() - SLACK_MS, until: null };
    this.roots.push(root);
    child.on('exit', () => (root.until ??= Date.now()));
    if (leaving) child.on('spawn', () => endTree(child));
  }

  /** Notes the end of the ones that ended unheard: the Codex SDK takes every listener off its program. */
  settle(): void {
    for (const r of this.roots) if (!running(r.child)) r.until ??= Date.now();
  }

  /** Its own programs that still run. */
  alive(): ChildProcess[] {
    return this.roots.filter((r) => running(r.child)).map((r) => r.child);
  }

  /** Whether anything can be left of it. */
  get empty(): boolean {
    return !this.roots.some((r) => r.child.pid);
  }

  /** All of it that runs, by the system's list. My own browser or editor is not of it, nor what runs under that. */
  members(rows: readonly Row[]): Row[] {
    this.settle();
    const byPid = new Map(rows.map((r) => [r.pid, r]));
    const kids = new Map<number, Row[]>();
    for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
    const found = new Map<number, Row>();
    const todo: Row[] = [];
    const take = (r: Row) => {
      if (r.pid === process.pid || found.has(r.pid)) return;
      found.set(r.pid, r);
      todo.push(r);
    };
    for (const { child, from, until } of this.roots) {
      if (!child.pid) continue;
      const own = byPid.get(child.pid);
      if (running(child)) {
        if (own) take(own);
        continue;
      }
      // It ended: what it started while it ran still names it. Only Windows keeps that.
      for (const r of kids.get(child.pid) ?? [])
        if (!r.own && r.started >= from && r.started <= (until ?? Date.now())) take(r);
    }
    for (const [pid, started] of this.seen) {
      const r = byPid.get(pid);
      if (r && Math.abs(r.started - started) <= SLACK_MS) take(r);
    }
    for (let r = todo.shift(); r; r = todo.shift())
      // A starter that is younger than what it "started" only got the id of the one that did.
      // A browser's own helpers have its name: those of a tool's browser go with it.
      for (const kid of kids.get(r.pid) ?? [])
        if (kid.started >= r.started - SLACK_MS && (!kid.own || kid.name === r.name)) take(kid);
    return [...found.values()];
  }

  /** What started a browser or editor of mine, but for its own programs: gone first, nothing leads to mine any more. */
  openers(rows: readonly Row[]): Row[] {
    const roots = new Set(this.roots.map((r) => r.child.pid));
    return this.members(rows).filter(
      (m) =>
        !roots.has(m.pid) &&
        rows.some((r) => r.ppid === m.pid && r.own && r.name !== m.name && r.started >= m.started - SLACK_MS),
    );
  }

  /**
   * Whether any of what was noted still runs, asked of the system by id: at once, where its whole list takes
   * seconds. An id may be somebody else's by now, so nothing is ended by this alone.
   */
  get maybeLeft(): boolean {
    return this.alive().length > 0 || [...this.seen.keys()].some(taken);
  }

  note(rows: readonly Row[]): void {
    this.seen = new Map(this.members(rows).map((r) => [r.pid, r.started]));
  }

  /** Remembers what runs of it now, before a program of it ends and the system forgets what it started. */
  async remember(): Promise<void> {
    const rows = await listPrograms();
    if (rows) this.note(rows);
  }

  /** Ends all of it. What its programs must do first (save, say goodbye) is asked of them right after this call. */
  end(graceMs = SAVE_MS): Promise<void> {
    // Quitting ends them all at once.
    return leaving ? (this.noting ?? Promise.resolve()) : finish([this], graceMs);
  }

  forget(): void {
    this.roots = [];
    this.seen.clear();
    families.delete(this);
  }
}

/**
 * Ends a program of a family (`end` does it) once it is noted what else runs: at once, unless the whole family is
 * being ended, or the system (macOS, Linux) would forget what the program started.
 */
export function whenNoted(family: Family | null | undefined, end: () => void): void {
  if (family?.noting) void family.noting.then(end);
  else if (family && !WIN && family.alive().length) void family.remember().finally(end);
  else end();
}

/**
 * Ends a program and everything it started but my own browser or editor: for commands that may open one (a check that
 * shows its report, a setup command with a sign-in page). Takes the second or two the system needs for its list.
 */
export async function endSparing(child: ChildProcess): Promise<void> {
  if (!child.pid) return endTree(child);
  const family = new Family();
  family.add(child);
  await family.end(0);
}

/** What Nightport starts for itself, outside any chat: questions to a model, a setup command, ComfyUI. */
export const appFamily = new Family();

const chats = new Map<number, Family>();

/** A chat's own family. It outlives the chat's sessions: those start again, what they started may run on. */
export function chatFamily(chatId: number | undefined): Family {
  if (chatId === undefined) return appFamily;
  let f = chats.get(chatId);
  if (!f) chats.set(chatId, (f = new Family(true, true)));
  return f;
}

/** A chat goes away: all its AI started goes too. Called before its session is closed. */
export function endChatFamily(chatId: number, graceMs?: number): Promise<void> {
  const f = chats.get(chatId);
  chats.delete(chatId);
  return f ? f.end(graceMs) : Promise.resolve();
}

// ---- Programs a library starts ----

const startedFor = new AsyncLocalStorage<{ family: Family; done: boolean }>();
diagnostics.subscribe('child_process', (message) => {
  const store = startedFor.getStore();
  if (!store || store.done) return;
  store.done = true;
  store.family.add((message as { process: ChildProcess }).process);
});

/**
 * Runs `start`, and the first program it starts belongs to the family: the Codex SDK, the Agent SDK and the MCP
 * client give no handle to theirs. Only the first: what is started further on is somebody else's.
 */
export const inFamily = <T>(family: Family, start: () => T): T => startedFor.run({ family, done: false }, start);

// ---- The end ----

/** How long the AIs have to save when they are ended. Claude Code needs half a second of it. */
const SAVE_MS = 3000;
/** Quitting never takes longer than this: a slow look, the time to save, and a slow look again. */
export const QUIT_MAX_MS = 15_000;
const ROUNDS = 3;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Ends these programs, just listed: at once, on Windows too. */
function kill(rows: readonly Row[]): void {
  for (const { pid } of rows)
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Gone already, or not mine to end.
    }
}

/** Ends these programs with what runs under them now, without the system's list. */
function killTrees(children: readonly ChildProcess[]): Promise<void> {
  if (!children.length) return Promise.resolve();
  if (!WIN) {
    for (const child of children) endTree(child);
    return wait(50);
  }
  return new Promise((resolve) => {
    const args = ['/T', '/F', ...children.flatMap((c) => ['/PID', String(c.pid)])];
    execFile(system32('taskkill.exe'), args, { timeout: AGAIN_MS, windowsHide: true }, () => resolve());
  });
}

async function finish(which: readonly Family[], graceMs: number): Promise<void> {
  const all = which.filter((f) => !f.empty);
  if (!all.length) return;
  const looks = new Looks();
  const look = looks.look().then(async (rows) => {
    // Not said in time: then what runs is ended now, while it can still be found under its own programs. The AIs
    // write their conversations as they go, so these can be picked up again all the same.
    if (!rows) return killTrees(all.flatMap((f) => f.alive()));
    for (const f of all) {
      f.note(rows);
      if (f.commands) kill(f.openers(rows));
    }
  });
  for (const f of all) f.noting = look;
  await look;
  const busy = () => all.some((f) => f.saves && f.alive().length);
  for (const until = Date.now() + graceMs; busy() && Date.now() < until; ) await wait(50);
  const left = () => all.some((f) => f.maybeLeft);
  for (let round = 0; left() && round < ROUNDS; round++) {
    const rows = await looks.look();
    if (!rows) {
      await killTrees(all.flatMap((f) => f.alive()));
      break;
    }
    const still = [...new Map(all.flatMap((f) => f.members(rows)).map((r) => [r.pid, r])).values()];
    if (!still.length) break;
    kill(still);
    // One that was ended keeps its id for a moment.
    for (const until = Date.now() + 500; left() && Date.now() < until; ) await wait(50);
  }
  looks.close();
  for (const f of all) {
    f.noting = null;
    if (!f.alive().length) f.forget();
  }
}

/** Whether quitting has to wait for endAll. */
export const anyLeft = (): boolean => [...families].some((f) => !f.empty);

/**
 * Nightport quits: every family ends, and nothing new starts. The caller asks the chats to save right after this
 * call. Comes back within QUIT_MAX_MS, whatever happens.
 */
export async function endAll(): Promise<void> {
  leaving = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    finish([...families], SAVE_MS),
    new Promise<void>((r) => {
      timer = setTimeout(r, QUIT_MAX_MS);
    }),
  ]);
  clearTimeout(timer);
}
