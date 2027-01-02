// A copy before each step of ChatGPT (Codex), for undo. Codex has no requests to answer as Claude and Gemini do, but
// it waits for a hook: a small program of ours (undo/step-hook.ts) that tells Nightport which step comes. The hook
// goes along on the command line for this one run; the person's own settings file is never written, and their own
// hooks and what they trusted stay as they are.
//
// Codex passes over a hook that nobody trusted, without a word. So its own list is asked for the hash of ours, and
// exactly that one is trusted. Whether it was really called is checked step by step (AskedSteps): when one came
// without it, the chat says so, and the copy from before the message is what undo has. The other way round, a step
// that was asked about and never began was refused by Codex, which tells of that nowhere else.
//
// The pipe takes calls from any program that has this chat's key, so nothing is taken from one on trust: not the
// folder it names, and not that a step it tells of is really coming. No Electron imports.
import { readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { PipeAccess } from '../chat/seat';
import type { StepCopies } from '../edition-layer';
import { canRun, cmdProgram, placesOnPath, Program } from '../providers/find';
import { ASKED_CHARS } from '../undo/steps';
import { BEFORE_STEP, STEP_KEY, STEP_PIPE } from '../undo/step-names';
import { codexAppServer, NoAnswerError } from './codex-models';

/** Codex waits this long for the hook. Nightport itself answers within 15 seconds (waitMs in main.ts). */
const HOOK_S = 20;
/** A tenth of a second on a quiet PC. On a very busy one its first start took over thirty: then it goes without. */
const LIST_MS = 30_000;
/** A Codex that has no hooks is asked again after this. One that didn't answer in time is asked at the next message. */
const AGAIN_MS = 10 * 60_000;
/** A hook that was trusted and not called: Codex may be another version now. */
const STALE_MS = 60_000;

const WINDOWS = process.platform === 'win32';
const fold = (p: string) => (WINDOWS ? p.toLowerCase() : p);
const inside = (root: string, p: string) => {
  const rel = path.relative(fold(root), fold(p));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

/** Node for the hook, by its full path. One that lies in the project is never it, whatever PATH says. */
const nodes = new Map<string, Program>();
function nodeFor(cwd: string): Promise<string | null> {
  const key = `${cwd}\n${process.env.PATH ?? ''}`;
  const places = () => placesOnPath(WINDOWS ? 'node.exe' : 'node').filter((p) => !inside(cwd, p));
  const p = nodes.get(key) ?? new Program(places, undefined, canRun);
  nodes.set(key, p);
  return p.find();
}

/**
 * The line Codex gives to a shell, in the project's folder. Both programs are named in full: a bare `node` is looked
 * for in that folder first by cmd, and by PowerShell when PATH has a dot in it, and a project's own node.cmd ran.
 *
 * Windows: PowerShell, which takes a quoted program for a text and not for something to run, so cmd starts it. The
 * same line does in cmd. Where a shell gets it with its quotes escaped, nothing runs: then undo has the copies from
 * before and after the message. macOS and Linux: the person's own shell, which all read two quoted paths alike.
 *
 * Null for a path that one of them would read as more than a path.
 */
export function hookCommand(script: string, node: string, windows = WINDOWS): string | null {
  const odd = windows ? /["'$`%!^&|<>;\r\n]/ : /["$`\\!\r\n]/;
  const full = windows ? path.win32.isAbsolute : path.posix.isAbsolute;
  if ([script, node].some((p) => !p || odd.test(p) || !full(p))) return null;
  if (!windows) return `"${node}" "${script}"`;
  return odd.test(cmdProgram()) || /\s/.test(cmdProgram()) ? null : `${cmdProgram()} /d /c call "${node}" "${script}"`;
}

const flag = (command: string) =>
  `hooks.PreToolUse=[{matcher="apply_patch|Bash",hooks=[{type="command",command=${JSON.stringify(command)},timeout=${HOOK_S}}]}]`;

interface ListedHook {
  key?: unknown;
  eventName?: unknown;
  command?: unknown;
  source?: unknown;
  currentHash?: unknown;
}

/** The settings that trust our hook and no other, from Codex's own list. Null when ours isn't on it exactly once. */
export function trustOurs(listed: unknown, command: string): string | null {
  const data = (listed as { data?: { hooks?: ListedHook[] }[] } | null)?.data;
  const all = Array.isArray(data) ? data.flatMap((d) => (Array.isArray(d?.hooks) ? d.hooks : [])) : [];
  const ours = all.filter((h) => h.source === 'sessionFlags' && h.eventName === 'preToolUse' && h.command === command);
  const [h] = ours;
  if (ours.length !== 1 || typeof h!.key !== 'string' || typeof h!.currentHash !== 'string') return null;
  return `hooks.state={${JSON.stringify(h!.key)}={trusted_hash=${JSON.stringify(h!.currentHash)}}}`;
}

/** By program, account and script: the same for every chat, so it is asked once. */
const known = new Map<string, { at: number; flags: Promise<string[] | null> }>();

/** The settings that bring our hook along, or null when this Codex can't have it. */
async function hookFlags(o: {
  program: string;
  script: string;
  cwd: string;
  env: Record<string, string>;
}): Promise<string[] | null> {
  const node = await nodeFor(o.cwd);
  const command = node ? hookCommand(o.script, node) : null;
  if (!command) return null;
  const key = [o.program, o.env.CODEX_HOME ?? '', command].join('\n');
  const had = known.get(key);
  if (had && ((await had.flags) || Date.now() - had.at < AGAIN_MS)) return had.flags;
  const hook = flag(command);
  const flags = codexAppServer(
    { command: o.program, args: ['app-server', '--config', hook], env: o.env, timeoutMs: LIST_MS },
    (ask) => ask('hooks/list', { cwds: [o.cwd] }),
  ).then(
    (listed) => {
      const trust = trustOurs(listed, command);
      return trust ? [hook, trust] : null;
    },
    (e: unknown) => {
      if (e instanceof NoAnswerError) known.delete(key);
      return null;
    },
  );
  known.set(key, { at: Date.now(), flags });
  return flags;
}

/**
 * A folder as it really is on the disk: links, short names and letter case. One that isn't there yet by its parent, and
 * a link to one that isn't there by where it leads: who writes through it makes that.
 */
function realFolder(dir: string, links = 0): string {
  try {
    return fold(realpathSync.native(dir));
  } catch {
    const up = path.dirname(dir);
    let to: string | null = null;
    try {
      to = readlinkSync(dir);
    } catch {
      // No link.
    }
    // One that leads round in a circle leads nowhere, and stays the link it is.
    if (to !== null && links < 40) return realFolder(path.resolve(realFolder(up), to), links + 1);
    return up === dir ? fold(dir) : fold(path.join(realFolder(up), path.basename(dir)));
  }
}
/** The same for a file: a link stays the link it is. */
const place = (p: string): string => fold(path.join(realFolder(path.dirname(path.resolve(p))), path.basename(p)));

/** A command's letters and digits. Codex tells of it as its shell got it, with quotes added and escaped. */
const bare = (command: string) => command.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
/** `"C:\...\powershell.exe" -Command '...'` or `/bin/bash -lc '...'`, without the shell and its switches. */
const inShell = (command: string) => command.replace(/^\s*(?:"[^"]*"|'[^']*'|\S+)(?:\s+(?:-\w+|\/[a-z]))*\s+/i, '');
/** So many letters of a command's end are no accident. */
const LONG = 12;

interface Asked {
  tool: string;
  /** A command's letters, or nothing for a patch. */
  text: string;
  cut: boolean;
  files: Set<string>;
  /** Files of it lie outside what this chat may change. */
  outside: boolean;
}

/** A step Codex told of: a command as it ran, or the files of a patch. Null: one that says nothing of itself. */
export type ToldStep = { command: string } | { files: string[] } | null;

/**
 * The steps Codex asked about in this message, until each is told of. They are known again by what they are and not
 * counted, so that calls somebody makes up can't stand in for a step that nobody asked about.
 */
export class AskedSteps {
  private readonly asked = new Map<string, Asked>();
  private odd = 0;

  /** A new message begins. */
  reset(): void {
    this.asked.clear();
  }

  ask(step: { id: string; tool: string; command: string; files: string[]; outside: boolean }): void {
    const id = step.id || `-${this.odd++}`;
    const files = step.files.map(place);
    const had = this.asked.get(id);
    // The rest of a patch with very many files.
    if (had && files.length) {
      for (const f of files) had.files.add(f);
      had.outside ||= step.outside;
      return;
    }
    // More than any message has: made up. The oldest go.
    if (this.asked.size >= 2000) this.asked.delete(this.asked.keys().next().value!);
    const cut = step.command.length >= ASKED_CHARS;
    this.asked.set(id, {
      tool: step.tool,
      text: bare(step.command),
      cut,
      files: new Set(files),
      outside: step.outside,
    });
  }

  /** Whether somebody asked before this step. Each question stands for one step. */
  told(step: ToldStep): boolean {
    const found =
      step && [...this.asked].find(([, a]) => ('command' in step ? ranAs(a, step.command) : of(a, step.files)));
    if (!found) return false;
    this.asked.delete(found[0]);
    return true;
  }

  /** What was asked about and never began. */
  left(): { command: boolean; outside: boolean }[] {
    return [...this.asked.values()].map((a) => ({ command: !a.files.size, outside: a.outside }));
  }
}

const of = (a: Asked, files: string[]) => files.length > 0 && files.every((f) => a.files.has(place(f)));

function ranAs(a: Asked, command: string): boolean {
  if (a.files.size) return false;
  const inner = bare(inShell(command));
  if (a.cut ? inner.startsWith(a.text) && a.text !== '' : inner === a.text) return true;
  const whole = bare(command);
  return a.text.length >= LONG && (a.cut ? whole.includes(a.text) : whole.endsWith(a.text));
}

/** What a chat may do for this message: nothing, change files in these folders, or anything (null). */
export type Reach = 'looks' | { within: string[] | null };

/** One chat's hook: its key on Nightport's pipe, and the steps it asked about. */
export class CodexSteps {
  private readonly steps = new AskedSteps();
  private key: string | null = null;
  /** Codex's id of this conversation, once it is known. */
  private session: string | null = null;
  private missed = false;
  private reach: Reach;
  /** The real places of the folders its steps may change, or null for anywhere. */
  private within: string[] | null = [];

  constructor(
    private readonly o: {
      chatId: number;
      cwd: string;
      /** Where undo's copies are made. Without it the steps are only known. */
      steps?: StepCopies;
      /** The hook's program, and the pipe it calls. Without them each step is one that nobody asked about. */
      script?: string;
      pipe?: PipeAccess;
      /** A step was asked about, and its copy is made: Codex goes on with it now. */
      goes?: (command: boolean) => void;
    },
  ) {
    this.reach = { within: [o.cwd] };
    this.within = [realFolder(o.cwd)];
  }

  private readonly asked = async (tool: string, args: Record<string, unknown>): Promise<string> => {
    if (tool !== BEFORE_STEP || typeof args.tool !== 'string') throw new Error('Nightport takes steps here only.');
    const { chatId, cwd, steps } = this.o;
    const input = args.input && typeof args.input === 'object' ? (args.input as Record<string, unknown>) : {};
    const command = typeof input.command === 'string' ? input.command : '';
    // Always in this chat's folder: the folder a call names is that of the step, or anything at all.
    const files = (Array.isArray(input.changes) ? input.changes : [])
      .map((c) => (c as { path?: unknown } | null)?.path)
      .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
      .map((p) => path.resolve(cwd, p));
    if (!command.trim() && !files.length) return '';
    const mine = files.filter((f) => this.mayChange(f));
    // The steps of Codex's own helpers get their copy too. They aren't among the steps it tells of.
    if (!this.session || args.session === this.session)
      this.steps.ask({
        id: typeof args.id === 'string' ? args.id : '',
        tool: args.tool,
        command,
        files,
        outside: mine.length < files.length,
      });
    if (this.reach !== 'looks' && steps) {
      if (mine.length) await steps.beforeStep(chatId, 'Patch', { changes: mine.map((f) => ({ path: f })) }, cwd);
      else if (!files.length) await steps.beforeStep(chatId, 'Shell', { command }, cwd);
    }
    this.o.goes?.(!files.length);
    return '';
  };

  private mayChange(file: string): boolean {
    // The link that stands there, and the file it leads to: Codex may write either.
    const both = [place(file), realFolder(file)];
    return !this.within || this.within.some((root) => both.every((p) => inside(root, p)));
  }

  /** What Codex gets for this: settings for its command line, and what the hook finds in its environment. */
  async start(program: string | undefined, env: Record<string, string>) {
    const { script, pipe } = this.o;
    const flags = program && script && pipe ? await hookFlags({ program, script, cwd: this.o.cwd, env }) : null;
    if (!flags) return null;
    this.key ??= pipe!.bridge.register(this.asked);
    return { flags, env: { [STEP_PIPE]: pipe!.bridge.address, [STEP_KEY]: this.key } };
  }

  begins(session: string | null, reach: Reach = { within: [this.o.cwd] }): void {
    this.session = session;
    this.missed = false;
    this.reach = reach;
    this.within = reach === 'looks' ? [] : (reach.within?.map((dir) => realFolder(dir)) ?? null);
    this.steps.reset();
  }

  heard(session: string): void {
    this.session = session;
  }

  /** Codex began a step, or told of one that is over already. */
  told(step: ToldStep): void {
    if (this.steps.told(step) || this.reach === 'looks' || !this.o.steps) return;
    this.missed = true;
    this.o.steps.missed(this.o.chatId, 'ChatGPT');
  }

  /** A patch with these files is done. */
  done(files: string[]): void {
    const { chatId, cwd, steps } = this.o;
    if (files.length) steps?.afterStep(chatId, 'Patch', { changes: files.map((f) => ({ path: f })) }, cwd);
  }

  /**
   * Whether Codex refused a step of this message, asked at its end. A patch that never began may also be one that
   * didn't fit its file, so within the folder it says nothing.
   */
  refused(): boolean {
    return this.steps.left().some((s) => this.reach === 'looks' || s.command || s.outside);
  }

  /** Whether a step of this message came without a question: what is trusted is then looked up again. */
  wasMissed(): boolean {
    if (this.missed) for (const [k, v] of known) if (Date.now() - v.at > STALE_MS) known.delete(k);
    return this.missed;
  }

  close(): void {
    if (this.key) this.o.pipe?.bridge.unregister(this.key);
    this.key = null;
  }
}
