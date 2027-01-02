// Gemini through Google's Antigravity CLI (`agy`), run unmodified and signed in with its own Google
// login: a Google AI plan, no API key. Google's Antigravity terms (section 6, December 2026) permit
// running the unmodified harness headless and wrapping it in another app's UI; they forbid taking
// its OAuth tokens into other software. Nightport never touches them: agy keeps its own sign-in
// (Windows Credential Manager) and Nightport only starts it.
//
// A chat runs `agy acp`, the Agent Client Protocol over stdin and stdout (acp.ts): Nightport opens a
// session, hands it its own tool server for the session (search, notes, ask_local, the other chats,
// the MCP servers from Settings), sends my messages, and answers every permission agy asks for.
// agy runs with its own data folder in Nightport's (`--gemini-dir`), whose settings make it ask
// before every read, write, command and tool call (`toolPermission: strict`, tested with agy
// 1.5.22). Nightport answers from fixed rules: no writes and no commands (read-only, D1), no file
// its read rules keep from every model, Nightport's own tools yes.
//
// A second opinion is one headless run (`--input-format stream-json`), read-only by session-only
// settings.
import { goAheadNote } from '../chat/go-ahead';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EffortLevel, ModelOption, PlanUsage, PlanWindow, RewindPreview, NoticeAction } from '../shared/types';
import type {
  ChatEvent,
  PermissionAnswer,
  Provider,
  ProviderSession,
  SendAttachment,
  StartOptions,
} from '../providers/types';
import type { StepCopies } from '../edition-layer';
import type { MemoryService } from '../memory/service';
import { Asides } from '../knowledge/chat';
import { ChatSeat, type PipeAccess } from '../chat/seat';
import { AcpConnection } from './acp';
import { appFamily, chatFamily, endTree, type Family, whenNoted } from '../process-tree';
import { askedAt, keepReading } from './plan-reading';
import { touchesMemory } from '../chat/memory-guard';
import { commandOf } from '../shared/risk';
import { changesHumanRules, HUMAN_RULES_DIR, inHumanRules, readsOnly } from '../chat/human-rules-guard';
import { chatFolderDirs, chatFolderNote, listFolderNote, withAttachments } from '../providers/attachments';
import { sharedMediaNote } from '../chat/shared-media';
import { placesOnPath, Program } from '../providers/find';
import { asOpened, editGuard, OTHER_SIGN_INS, readGuard, rulePatterns, type ReadGuard } from '../providers/read-guard';

type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});

export const CREDENTIAL = 'Google AI plan (Antigravity)';

/** Where Google's installer puts agy, or agy on PATH. */
export const AGY = new Program(() => [
  ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')] : []),
  ...placesOnPath(process.platform === 'win32' ? 'agy.exe' : 'agy'),
  ...(process.platform === 'win32' ? [] : [path.join(os.homedir(), '.local', 'bin', 'agy')]),
]);

/** How to run agy: the program, and anything before agy's own arguments (tests run a script). */
export interface AgyCommand {
  command: string;
  prefix: string[];
}

// ---- Chats: agy acp ------------------------------------------------------------------------------

/**
 * The settings in Nightport's own agy folder. `toolPermission: strict` makes agy ask before every
 * read, write, command and tool call, also outside the working folder (agy reads its temp folder
 * without asking); Default mode, never Auto; the deny rules say the same again in agy's own terms.
 */
export const AGY_ACP_SETTINGS = {
  agentMode: '',
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  permissions: { deny: ['write_file(*)', 'command(*)'] },
};

/** The folder an editing Gemini may write in on its own: the one above its project (C:\code
 * for C:\code\MyApp), so sibling repos and worktrees work. A drive root has none. */
export function editRoot(cwd: string): string {
  const abs = path.resolve(cwd);
  const up = path.dirname(abs);
  return up === abs ? abs : up;
}

/** Writes Nightport's agy settings (agy reads `<gemini dir>\antigravity-cli\settings.json`). */
// When I let Gemini edit, agy's own deny rules for writes and commands go; `strict` stays, so agy
// still asks Nightport before each one, and Nightport's rules decide (agyVerdict).
export function writeAgySettings(home: string, editor = false): void {
  // An editor may reach outside its workspace: strict still makes agy ask Nightport first, and a write
  // outside the parent folder comes to me as an Allow or Deny card.
  writeSettings(
    home,
    editor
      ? { ...AGY_ACP_SETTINGS, allowNonWorkspaceAccess: true, permissions: { deny: [] as string[] } }
      : AGY_ACP_SETTINGS,
  );
}

/** These settings for an agy folder; a file that says the same already is left alone. */
export function writeSettings(home: string, settings: typeof AGY_ACP_SETTINGS): void {
  const dir = path.join(home, 'antigravity-cli');
  const file = path.join(dir, 'settings.json');
  const want = `${JSON.stringify(settings, null, 2)}\n`;
  try {
    if (readFileSync(file, 'utf8') === want) return;
  } catch {
    // not there yet
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, want);
}

/** `agy acp`'s arguments: the terminal sandbox, Nightport's agy folder, the folders it works in. */
export function agyAcpArgs(o: { home: string; include?: string[] }): string[] {
  const args = ['acp', '--sandbox', '--gemini-dir', o.home];
  for (const d of o.include ?? []) args.push('--add-dir', d);
  return args;
}

const AGY_TOOLS: Record<string, string> = {
  read_file: 'Read',
  view_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  run_command: 'Shell',
  search_web: 'WebSearch',
  read_url_content: 'WebFetch',
  list_dir: 'Glob',
  find_by_name: 'Glob',
  grep_search: 'Grep',
};

/**
 * A tool's name for the chat's steps, as Claude's are named. agy calls Nightport's tools
 * `mcp_switchboard_<tool>`; a Settings server's tool passed on (`github__create_issue`) goes by
 * that server's name.
 */
export function agyToolName(name: string): string {
  const own = /^mcp_switchboard_(.+)$/.exec(name);
  if (own) {
    const t = own[1]!;
    const i = t.indexOf('__');
    return i > 0 ? `mcp__${t.slice(0, i)}__${t.slice(i + 2)}` : `mcp__switchboard__${t}`;
  }
  return AGY_TOOLS[name] ?? name;
}

/** What a call is given. agy sends it as rawInput or as args: the one that holds anything. */
const agyInput = (call: Json): Json => {
  const raw = obj(call.rawInput);
  return Object.keys(raw).length ? raw : obj(call.args);
};

/**
 * One of agy's tool calls, by the tool it really is. Since 1.6 agy calls every tool server's tools
 * through one wrapper of its own (`call_mcp_tool`, a command by its kind, with ServerName, ToolName
 * and Arguments); before, each had a name (`mcp_<server>_<tool>`). Only Nightport's own server, by
 * its exact name, comes out as `mcp_switchboard_<tool>`.
 */
export function agyRealCall(call: Json): Json {
  const raw = agyInput(call);
  if (str(call.name) !== 'call_mcp_tool') return { ...call, rawInput: raw, args: undefined };
  const server = str(raw.ServerName) ?? '';
  const tool = str(raw.ToolName) ?? '';
  let input = raw.Arguments;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      // not JSON: shown as nothing
    }
  }
  return {
    ...call,
    name: server === 'switchboard' && tool ? `mcp_switchboard_${tool}` : `mcp_server ${server || '?'}: ${tool || '?'}`,
    kind: 'other',
    rawInput: obj(input),
    args: undefined,
  };
}

/** A tool's input for its step, with the names the chat shows (file_path, command). */
function stepInput(tool: string, raw: unknown): unknown {
  const i = obj(raw);
  const { toolSummary: _summary, ...rest } = i;
  const file = str(i.Path) ?? str(i.AbsolutePath) ?? str(i.TargetFile);
  if ((tool === 'Read' || tool === 'Write' || tool === 'Edit') && file) return { file_path: file, ...rest };
  if (tool === 'Shell' && str(i.CommandLine)) return { command: i.CommandLine, ...rest };
  return rest;
}

/** What a finished tool gave back, as text. */
function toolOutput(u: Json): string {
  if (typeof u.rawOutput === 'string') return u.rawOutput;
  const parts = Array.isArray(u.content) ? u.content.map(obj) : [];
  return parts
    .map((p) => str(obj(p.content).text) ?? '')
    .filter(Boolean)
    .join('\n');
}

/** Maps agy's session updates onto ChatEvents, one turn at a time. */
export class AcpMapper {
  private text = '';
  private readonly started = new Set<string>();
  private readonly ended = new Set<string>();
  /** It said or did something this turn. */
  private any = false;

  constructor(private model?: string | null) {}

  /** Nothing at all came this turn: no text, no tool. */
  get silent(): boolean {
    return !this.any;
  }

  /** It has said something since its last tool. */
  get answered(): boolean {
    return this.text.trim() !== '';
  }

  setModel(model: string | null): void {
    this.model = model;
  }

  nextTurn(): void {
    this.text = '';
    this.any = false;
  }

  private flush(): ChatEvent[] {
    if (!this.text.trim()) {
      this.text = '';
      return [];
    }
    const e: ChatEvent = { kind: 'message', text: this.text.replace(/\n+$/, ''), model: this.model ?? undefined };
    this.text = '';
    return [e];
  }

  update(u: Json): ChatEvent[] {
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const t = str(obj(u.content).text) ?? '';
        if (!t) return [];
        this.any = true;
        this.text += t;
        return [{ kind: 'text-delta', text: t }];
      }
      case 'tool_call':
      case 'tool_call_update': {
        const id = str(u.toolCallId);
        if (!id) return [];
        this.any = true;
        const out: ChatEvent[] = [];
        if (!this.started.has(id)) {
          this.started.add(id);
          const call = agyRealCall(u);
          const tool = agyToolName(str(call.name) ?? str(call.title) ?? 'tool');
          out.push(...this.flush(), { kind: 'tool-start', toolUseId: id, tool, input: stepInput(tool, call.rawInput) });
        }
        if ((u.status === 'completed' || u.status === 'failed') && !this.ended.has(id)) {
          this.ended.add(id);
          out.push({ kind: 'tool-end', toolUseId: id, ok: u.status === 'completed', output: toolOutput(u) });
        }
        return out;
      }
      case 'plan': {
        const entries = Array.isArray(u.entries) ? u.entries : [];
        const steps = entries
          .map((raw) => {
            const e = obj(raw);
            const text = str(e.content)?.trim() ?? '';
            if (!text) return null;
            const st = str(e.status);
            const status: 'completed' | 'in_progress' | 'pending' =
              st === 'completed' || st === 'done' ? 'completed' : st === 'in_progress' ? 'in_progress' : 'pending';
            return { text, doing: null, status };
          })
          .filter(
            (s): s is { text: string; doing: null; status: 'completed' | 'in_progress' | 'pending' } => s !== null,
          );
        return [{ kind: 'plan', steps }];
      }
      default:
        return [];
    }
  }

  /** One answer to session/prompt: its text and its tokens. The turn may go on. */
  part(result: Json): ChatEvent[] {
    const u = obj(result.usage);
    return [
      ...this.flush(),
      {
        kind: 'usage',
        model: this.model ?? undefined,
        // Input leaves out what came from the cache; output already holds the thinking.
        inputTokens: num(u.inputTokens),
        outputTokens: num(u.outputTokens),
        cacheReadTokens: num(u.cachedReadTokens),
        costUsd: 0,
      },
    ];
  }

  /** The turn's end, from session/prompt's answer: the text, the tokens, why it stopped. */
  finish(result: Json, notice: string | null, action?: NoticeAction): ChatEvent[] {
    const out = this.part(result);
    if (notice) out.push({ kind: 'notice', text: notice, ...(action ? { action } : {}) });
    out.push(
      result.stopReason === 'cancelled'
        ? { kind: 'done', reason: 'interrupted', isError: false }
        : { kind: 'done', reason: 'completed', isError: false },
    );
    return out;
  }

  /** Whatever streamed but never finished (the process ended early). */
  leftover(): ChatEvent[] {
    return this.flush();
  }
}

const READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'find_by_name',
  'grep_search',
  'codebase_search',
  'view_code_item',
  'view_file_outline',
]);
const WEB_TOOLS = new Set(['search_web', 'read_url_content']);
/** Tools that read the files inside a folder (a search through their text). */
const READS_INSIDE = /grep|search|codebase/;

/** Input keys that hold text a tool writes, replaces or searches for, not where. */
const CONTENT_KEY =
  /content|code|text|replace|chunk|instruction|description|summary|query|pattern|regex|diff|patch|message|comment|old|new|^target$/i;
/** One line, no longer than a path, none of the characters Windows forbids in one (but for the `?` of `\\?\`). */
const looksLikePath = (v: string) => v.length <= 400 && !/[\r\n"*?<>|]/.test(v.trim().replace(/^[\\/]{2}\?[\\/]/, ''));

/** Every path a tool call names: its locations, and the path-like strings in its input. */
export function agyPaths(call: Json): string[] {
  const out = new Set<string>();
  const add = (v: string) => {
    const p = v.trim();
    if (p) out.add(asOpened(/^file:/i.test(p) ? fileUrlPath(p) : p));
  };
  for (const l of Array.isArray(call.locations) ? call.locations : []) {
    const p = str(obj(l).path);
    if (p) add(p);
  }
  const walk = (v: unknown, key: string, depth: number) => {
    if (typeof v === 'string') {
      // A path key is always a path (SearchPath, DirectoryPath, TargetFile). What a tool writes or
      // looks for (CodeContent, TargetContent, ReplacementContent, Query, a regex) never is, even
      // with slashes in it: taking file text for paths refused every Gemini edit (2026-12-03). agy's
      // newer edit sends Edits: [{ Target, Replacement }], Target being the old text: a one-line
      // `/// comment` target read as a device path refused the edit (2026-12-08).
      if (key === 'toolSummary') return;
      if (/path|dir|folder|uri|cwd/i.test(key)) add(v);
      else if (CONTENT_KEY.test(key)) return;
      else if ((/file|target/i.test(key) || /[\\/]/.test(v)) && looksLikePath(v)) add(v);
      return;
    }
    if (depth > 2) return;
    if (Array.isArray(v)) for (const x of v) walk(x, key, depth + 1);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1);
  };
  walk(agyInput(call), '', 0);
  return [...out];
}

/** A `file:` address as the path it opens: `file:///C:/x`, `file:///home/me/x`, `file://server/share/x`. */
function fileUrlPath(url: string): string {
  const [, host = '', rest = ''] = /^file:(?:[\\/]{2}([^\\/]*))?(.*)$/is.exec(url) ?? [];
  let p = rest.replace(/[?#].*$/s, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    // A stray % stands for itself.
  }
  if (host && host.toLowerCase() !== 'localhost') return `//${host}${p}`;
  return p.replace(/^[\\/]+([A-Za-z])[:|](?=[\\/]|$)/, '$1:');
}

export type AgyVerdict =
  | { allow: true }
  | { allow: false; refused: string }
  /** The person decides, on a card: a write outside the project's parent folder, or a change to memory. */
  | { allow: 'ask'; path: string; memory?: boolean };

/** The command a call runs, if it is one: the one reading of it, for the decision and for the card. */
const agyCommand = (call: Json): string | undefined => {
  const raw = agyInput(call);
  return str(raw.CommandLine) ?? (commandOf(raw) || undefined);
};

/**
 * Nightport's answer to one of agy's permission requests. Nightport's own tool server: yes (what in
 * it acts for me asks me on its own card). Reading: yes, unless a path is one no model may read.
 * The web: yes. Writing, editing, commands, anything else: no. `closed`: what my rules say no model may
 * change.
 */
export function agyVerdict(
  call: Json,
  guard: ReadGuard,
  cwd: string,
  edit: { on: boolean; folders: string[]; memory?: string[]; closed?: ReadGuard } = { on: false, folders: [] },
): AgyVerdict {
  call = agyRealCall(call);
  const name = str(call.name) ?? str(call.title) ?? 'a tool';
  const kind = str(call.kind) ?? 'other';
  const command = agyCommand(call);
  if (name.startsWith('mcp_'))
    return name.startsWith('mcp_switchboard_') ? { allow: true } : { allow: false, refused: `use ${name}` };
  // A project's 00_Human_Rules is the person's alone to change (human-rules-guard.ts).
  {
    const reading = kind === 'read' || kind === 'search' || kind === 'fetch' || READ_TOOLS.has(name);
    if (
      (command && changesHumanRules('Bash', { command }, cwd)) ||
      (!reading && !(command && readsOnly(command)) && agyPaths(call).some((p) => inHumanRules(path.resolve(cwd, p))))
    )
      return { allow: false, refused: `change ${HUMAN_RULES_DIR} (only you change it)` };
  }
  const writes = changesFiles(kind, name);
  // A file my rules say no model may change: no, before any card.
  if (edit.on && edit.closed && writes) {
    const shut = agyPaths(call).find((p) => edit.closed!.denied(p, { cwd, folder: true }));
    if (shut) return { allow: false, refused: `change ${path.basename(shut)} (your deny rules)` };
  }
  // A command or a write that would change my about-me or rules: always a card (memory-guard.ts).
  const memory = edit.memory ?? [];
  if (edit.on && memory.length) {
    const hit = agyPaths(call).find((p) => touchesMemory('Write', { file_path: p }, memory, cwd));
    if (hit) return { allow: 'ask', path: path.resolve(cwd, hit), memory: true };
    if (command && touchesMemory('Bash', { command }, memory, cwd))
      return { allow: 'ask', path: command, memory: true };
  }
  if (kind === 'execute' || name === 'run_command')
    return edit.on ? { allow: true } : { allow: false, refused: 'run commands' };
  if (writes) {
    if (!edit.on) return { allow: false, refused: 'change files' };
    // An editor writes anywhere under its project's parent folder (sibling repos and worktrees
    // included) and in its chat's own folder; anywhere else only when the person allows it on a
    // card; and never a file no model may read.
    const bad = agyPaths(call).find((p) => guard.denied(p, { cwd, folder: false }));
    if (bad) return { allow: false, refused: `read ${path.basename(bad)}` };
    const roots = [editRoot(cwd), ...edit.folders].map((f) => path.resolve(f).toLowerCase());
    const outside = agyPaths(call).find((p) => {
      const abs = path.resolve(cwd, p).toLowerCase();
      return !roots.some((r) => abs === r || abs.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
    });
    return outside ? { allow: 'ask', path: path.resolve(cwd, outside) } : { allow: true };
  }
  if (WEB_TOOLS.has(name) || kind === 'fetch' || kind === 'read' || kind === 'search' || READ_TOOLS.has(name)) {
    // A web address is no path; a file:// one is checked as one.
    const folder = !WEB_TOOLS.has(name) && (kind === 'search' || READS_INSIDE.test(name));
    const bad = agyPaths(call).find((p) => guard.denied(p, { cwd, folder }));
    return bad ? { allow: false, refused: `read ${path.basename(bad.replace(/[\\/]+$/, ''))}` } : { allow: true };
  }
  return { allow: false, refused: `use ${name}` };
}

/** What writes, by its kind or its name. */
const changesFiles = (kind: string, name: string): boolean =>
  kind === 'edit' || kind === 'delete' || kind === 'move' || /write|edit|replace|delete|move|rename/.test(name);

/** A step of agy as undo knows steps: the files it changes, or a command. Null for one that only reads. */
export function agyStep(asked: Json): { tool: string; input: unknown } | null {
  const call = agyRealCall(asked);
  const name = str(call.name) ?? str(call.title) ?? '';
  const kind = str(call.kind) ?? 'other';
  // A tool server's tool is covered by the looks around the message only, as Claude's are.
  if (name.startsWith('mcp_')) return null;
  const command = agyCommand(call);
  if (kind === 'execute' || name === 'run_command') return { tool: 'Shell', input: { command: command || name } };
  if (!changesFiles(kind, name)) return null;
  const paths = agyPaths(call);
  // A folder that is moved or deleted holds more than the path says, and so does a step that names nothing.
  if (!paths.length || kind === 'delete' || kind === 'move' || /delete|move|rename/.test(name))
    return { tool: 'Shell', input: { command: name || kind } };
  return { tool: 'Patch', input: { changes: paths.map((p) => ({ path: p })) } };
}

/** What agy refused by its own deny rules (editing is off) without asking Nightport, as it does since 1.6. */
export function agyRuledOut(u: Json): 'run commands' | 'change files' | null {
  if (u.status !== 'failed') return null;
  const m = /Permission denied for (\w+)\(.*Matches user-configured deny rule/s.exec(toolOutput(u));
  return m ? (m[1] === 'command' ? 'run commands' : m[1] === 'write_file' ? 'change files' : null) : null;
}

/** What Nightport refused in a turn, in one notice. `lookOnly`: this chat only looks, whatever my setting says. */
export function refusedNotice(refused: Iterable<string>, lookOnly = false): string | null {
  const all = [...new Set(refused)];
  if (!all.length) return null;
  const readOnly = all.filter((r) => r === 'run commands' || r === 'change files');
  const reads = all.filter((r) => r.startsWith('read ')).map((r) => r.slice(5));
  const other = all.filter((r) => r.startsWith('use ')).map((r) => r.slice(4));
  const outside = all.filter((r) => r.startsWith('write ')).map((r) => r.slice(6));
  const closed = all.filter((r) => r.startsWith('change ') && r !== 'change files');
  const parts: string[] = [];
  if (readOnly.length)
    parts.push(
      `Gemini can't ${readOnly.join(' or ')}${lookOnly ? ' here: it only looks.' : ': editing is off for Gemini.'}`,
    );
  if (outside.length) parts.push(`Gemini wasn't allowed to ${outside.map((o) => `write ${o}`).join(', ')}.`);
  if (closed.length) parts.push(`Gemini wasn't allowed to ${closed.join(', ')}.`);
  if (reads.length)
    parts.push(
      `Nightport kept ${reads.join(', ')} from Gemini: no model may read ${reads.length > 1 ? 'them' : 'it'}.`,
    );
  if (other.length) parts.push(`Gemini wasn't allowed to use ${other.join(', ')}.`);
  return parts.join(' ');
}

/** A turn agy ended with nothing in it: no text, no step, no tokens. */
const EMPTY_ANSWER = 'empty answer';

/** How often in one turn agy is told to go on after a refused step. */
const MAX_GO_ON = 3;

/** What agy is told when a refused step ended its turn. */
export const goOnText = (refused: Iterable<string>, lookOnly = false): string =>
  `From Nightport: a step of yours was refused (${[...refused].join(', ').replaceAll('you said no', 'the user said no')}). ` +
  `Go on without it, and don't try to get it done another way.${lookOnly ? ' You can only look here: no commands and no changes.' : ''} ` +
  'Then finish your answer, and say what you had to leave out.';

export function friendlyAgyError(message: string): string {
  const m = message.replace(/\s+/g, ' ').trim();
  if (m === EMPTY_ANSWER)
    return "Gemini gave no answer: Google's service doesn't seem to be available right now. Send your message again in a few minutes.";
  if (/ENOENT|not recognized|cannot find|no such file/i.test(m))
    return "Google's Antigravity CLI isn't installed. In PowerShell run `irm https://antigravity.google/cli/install.ps1 | iex`, then run `agy` once and sign in with your Google account.";
  if (/authenticat|sign.?in|log.?in|logged in|unauthori[sz]ed|credential|token source/i.test(m))
    return "Antigravity isn't signed in. In a terminal, run `agy` once and sign in with your Google account, then try again.";
  if (m.startsWith('no answer to '))
    return "Gemini didn't start: Antigravity gave no answer. Send your message again; if it happens again, run `agy` once in a terminal to see what it says.";
  if (/quota|rate.?limit|exhausted|limit reached/i.test(m))
    return `Gemini: your plan's limit is reached for now (${m.slice(0, 200)}).`;
  return `Gemini: ${m.slice(0, 400) || 'stopped with an error.'}`;
}

const isSignInError = (m: string) =>
  /ENOENT|authenticat|sign.?in|log.?in|logged in|unauthori[sz]ed|token source/i.test(m);

export interface AgyDeps {
  agy: () => AgyCommand | null | Promise<AgyCommand | null>;
  /** Nightport's own agy folder (`--gemini-dir`). */
  home: string;
  /** Nightport's tool server, started by agy for each session. */
  memory?: MemoryService;
  /** The other chats and the Settings servers, through Nightport's pipe. */
  pipe?: PipeAccess;
  /** A copy before each step, for undo. */
  steps?: StepCopies;
  /** How long agy's own turn may go without an update before it counts as over (tests shorten it). */
  ownTurnQuietMs?: number;
  /** Optional: resolves a base model + effort choice into agy's concrete suffixed model slug. */
  resolveModel?(model: string | null, effort: EffortLevel | null): Promise<string | null>;
}

/** agy's own turn (after a background command) ends after this long without an update. */
export const OWN_TURN_QUIET_MS = 20_000;

/** How long agy has to stop a turn by itself before its process is ended. */
const STOP_WAIT_MS = 5_000;

/** One Gemini chat's session: an `agy acp` process across turns, started again (and resumed) when needed. */
export class AgySession implements ProviderSession {
  private child: ChildProcess | null = null;
  private conn: AcpConnection | null = null;
  private ready: Promise<string> | null = null;
  private sessionId: string | null;
  private model: string | null;
  private effort: EffortLevel | null;
  private notesSent: boolean;
  private readonly asides: Asides;
  /**
   * The hint for a conversation that began before it existed: it goes with the next message, once.
   * With no tool server (Node isn't there) each message brings the entry that fits it instead.
   */
  private hintDue: boolean;
  private isAlive = true;
  private readonly mapper: AcpMapper;
  private stderr = '';
  private turn = false;
  private interrupting = false;
  /** agy working on its own between my turns (a background command finished, and it went on): no
   * session/prompt answer ever ends that, so it ends after OWN_TURN_QUIET_MS without updates. */
  private ownTurn: NodeJS.Timeout | null = null;
  private readonly refused = new Set<string>();
  /** Steps refused this turn, each one counted. */
  private refusals = 0;
  private readonly guard: ReadGuard;
  private readonly closed: ReadGuard;
  private readonly seat: ChatSeat | null;
  /** Its agy, and what that starts. */
  private readonly family: Family;

  constructor(
    private readonly opts: StartOptions,
    private readonly deps: AgyDeps,
  ) {
    this.family = chatFamily(opts.scope.chatId);
    this.sessionId = opts.resume ?? null;
    this.model = opts.model ?? null;
    this.effort = opts.effort ?? null;
    this.notesSent = Boolean(opts.resume);
    this.asides = new Asides(opts.knowledge);
    this.hintDue = opts.knowledge?.unheard ?? false;
    this.mapper = new AcpMapper(resolveAgyModel(this.model, this.effort));
    this.guard = readGuard(opts.denyRules ?? [], os.homedir());
    this.closed = editGuard(opts.denyRules ?? [], os.homedir());
    this.seat =
      deps.pipe && opts.scope.chatId !== undefined
        ? new ChatSeat(deps.pipe, opts.scope.chatId, (e) => this.opts.onEvent(e), opts.scope.projectId)
        : null;
  }

  get alive(): boolean {
    return this.isAlive;
  }

  private emit(e: ChatEvent): void {
    if (e.kind === 'done') this.turn = false;
    this.opts.onEvent(e);
  }

  private server() {
    return this.deps.memory?.serverCommand(this.opts.scope, 'gemini') ?? null;
  }

  private get hasTools(): boolean {
    return this.server() !== null;
  }

  private hint(): string {
    return this.hasTools ? (this.opts.knowledge?.hint ?? '') : '';
  }

  /** The note every new conversation starts with: about me, my rules, skills, the chat folder, a recap. */
  private notes(): string {
    const server = this.server();
    const tools = server !== null;
    // The other chats are reached through that server too: without Node there is no way to them.
    const chats = tools && this.seat !== null;
    return [
      this.opts.preamble,
      this.opts.toolNote?.({ tools, chats, askLocal: server?.args.includes('--ask-local') }),
      this.hint(),
      tools ? this.opts.skills?.note : '',
      chatFolderNote(this.opts.chatFolder, !this.opts.readOnly, !this.opts.readOnly),
      sharedMediaNote(this.opts.sharedMedia, !this.opts.readOnly),
      listFolderNote(this.opts.listFolder, chats),
      chats ? goAheadNote(this.opts.goAheadCode) : '',
      this.opts.teamRoleNote?.({ tools, chats }) ?? '',
      this.opts.recap,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /** Nightport's tool server for the session; the pipe's key goes over agy's stdin, not a command line. */
  private mcpServers(): Json[] {
    const server = this.server();
    if (!server) return [];
    const key = this.seat?.register() ?? null;
    return [
      {
        name: 'switchboard',
        command: server.command,
        args: key ? [...server.args, '--crew', this.seat!.address] : server.args,
        env: key ? [{ name: 'NIGHTPORT_CREW_KEY', value: key }] : [],
      },
    ];
  }

  /** Starts agy and opens the session: the chat's own conversation again, or a new one. */
  private connect(): Promise<string> {
    this.ready ??= this.open();
    const ready = this.ready;
    ready.catch(() => {
      if (this.ready === ready) this.stop();
    });
    return ready;
  }

  private async open(): Promise<string> {
    const stops = this.stops;
    const cmd = await this.deps.agy();
    // Stopped or closed while agy was looked for: nothing is started that nobody would end.
    if (stops !== this.stops || this.interrupting) throw new Error('Antigravity stopped.');
    if (!cmd) throw new Error('ENOENT: agy');
    // A chat that only looks has a folder of its own: agy reads these settings as it starts, and an
    // editing Gemini starting at the same moment must not get this one's.
    const home = this.opts.lookOnly ? `${this.deps.home}-look` : this.deps.home;
    writeAgySettings(home, !this.opts.readOnly);
    // Where it works besides the working folder: this chat's files and artifacts, its sidebar
    // folder, the vault's skills, my other projects. It may read elsewhere too, by Nightport's rules.
    const include = [
      ...(this.opts.readOnly ? [] : [editRoot(this.opts.cwd)]),
      ...chatFolderDirs(this.opts.chatFolder),
      ...(this.opts.listFolder ? [this.opts.listFolder.dir] : []),
      ...(this.opts.skills?.note ? [this.opts.skills.folder] : []),
      ...(this.opts.sharedMedia ? [this.opts.sharedMedia] : []),
      ...(this.opts.projectFolders ?? []),
    ];
    const child = spawn(cmd.command, [...cmd.prefix, ...agyAcpArgs({ home, include })], {
      cwd: this.opts.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });
    this.family.add(child);
    this.child = child;
    this.stderr = '';
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-4000);
    });
    child.on('close', () => {
      if (this.child !== child) return;
      this.child = null;
      this.conn = null;
      this.ready = null;
    });
    const conn = new AcpConnection(child, {
      notification: (method, params) => {
        if (method !== 'session/update' || params.sessionId !== this.sessionId) return;
        this.opts.onSign?.();
        const update = obj(params.update);
        const events = this.mapper.update(update);
        const ruled = agyRuledOut(update);
        if (ruled) this.refused.add(ruled);
        if (!this.turn && events.length) this.ownTurnGoesOn();
        this.stepDone(update);
        for (const e of events) this.emit(e);
      },
      request: async (method, params) => {
        if (method !== 'session/request_permission') throw new Error(`Nightport doesn't answer ${method}.`);
        return this.permission(params);
      },
    });
    this.conn = conn;
    await conn.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'nightport', version: '1' },
      },
      START_ANSWER_MS,
    );
    const mcpServers = this.mcpServers();
    let id: string | null = null;
    if (this.sessionId) {
      try {
        await conn.request(
          'session/resume',
          { sessionId: this.sessionId, cwd: this.opts.cwd, mcpServers },
          START_ANSWER_MS,
        );
        id = this.sessionId;
      } catch (e) {
        // A conversation agy can't pick up (from an older Gemini chat, or gone): a fresh one, with my notes.
        // One that only gave no answer is still there for the next try.
        const why = e instanceof Error ? e.message : String(e);
        if (isSignInError(why) || why.startsWith('no answer to ')) throw e;
        this.sessionId = null;
        this.notesSent = false;
      }
    }
    if (!id) {
      const r = await conn.request<Json>('session/new', { cwd: this.opts.cwd, mcpServers }, START_ANSWER_MS);
      id = str(r.sessionId) ?? null;
      if (!id) throw new Error('Antigravity started no session.');
      this.sessionId = id;
    }
    const resolved = await this.effectiveModel();
    this.mapper.setModel(resolved);
    if (resolved)
      await conn.request('session/set_model', { sessionId: id, modelId: resolved }, START_ANSWER_MS).catch(() => null);
    this.opts.onEvent({
      kind: 'session',
      providerSessionId: id,
      model: resolved ?? undefined,
      credential: CREDENTIAL,
      version: 'agy',
    });
    return id;
  }

  /** After Stop: ends the process if agy doesn't cancel by itself. Only ever for the turn I stopped. */
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  /** Writes outside the parent folder waiting on the person's Allow or Deny, by request id. */
  private readonly asking = new Map<string, { resolve: (allow: boolean) => void; toolUseId: string }>();
  /** Steps that got their yes, and their copy before it, by agy's id: what undo hears of when they are done. */
  private readonly copied = new Map<string, { tool: string; input: unknown }>();
  /** Steps agy told of: whether each changes something and is not over yet. */
  private readonly seen = new Map<string, boolean>();
  /** How often everything open was declined: a request still being looked up then is one of them. */
  private declined = 0;

  /** One of agy's permission requests, answered by Nightport's rules (agyVerdict). */
  private async permission(params: Json): Promise<Json> {
    // What it really calls, read once: the decision and the card go by the same input.
    const call = agyRealCall(obj(params.toolCall));
    const options = Array.isArray(params.options) ? params.options.map(obj) : [];
    // agy asks before each step: where its files really are is looked up off this thread.
    const paths = agyPaths(call);
    const { cwd } = this.opts;
    const { declined } = this;
    const [guard, closed] = await Promise.all([this.guard.knowing(paths, cwd), this.closed.knowing(paths, cwd)]);
    // Stopped or closed meanwhile: no card is put up for that turn any more.
    if (this.declined !== declined) return { outcome: { outcome: 'cancelled' } };
    const verdict = agyVerdict(call, guard, cwd, {
      on: !this.opts.readOnly,
      folders: [
        ...(this.opts.chatFolder ? [this.opts.chatFolder] : []),
        ...(this.opts.listFolder?.shared ? [this.opts.listFolder.shared] : []),
        ...(this.opts.sharedMedia ? [this.opts.sharedMedia] : []),
      ],
      memory: this.opts.memoryFiles ?? [],
      closed,
    });
    let allow: boolean;
    if (verdict.allow === 'ask') {
      // The question says whether Undo could take the step back, so the copy is there before it.
      await this.copyBefore(call);
      if (this.declined !== declined) return { outcome: { outcome: 'cancelled' } };
      allow = await this.ask(call, verdict.path, verdict.memory);
      if (!allow)
        this.refused.add(
          verdict.memory ? 'change your memory (you said no)' : `write ${path.basename(verdict.path)} (you said no)`,
        );
    } else {
      allow = verdict.allow;
      if (verdict.allow === false) this.refused.add(verdict.refused);
    }
    if (allow) {
      // Also after a question: the file may have changed while it waited.
      await this.copyBefore(call);
      // Stopped while the copy was made: the step must not begin any more.
      if (this.declined !== declined) return { outcome: { outcome: 'cancelled' } };
    } else this.refusals++;
    const pick = options.find((o) => o.kind === (allow ? 'allow_once' : 'reject_once'));
    return pick ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } };
  }

  /** For undo: agy waits for this answer, so the copy is made before its step begins. It never fails. */
  private async copyBefore(call: Json): Promise<void> {
    const { chatId } = this.opts.scope;
    const step = this.deps.steps && chatId !== undefined ? agyStep(call) : null;
    if (!step) return;
    const id = str(call.toolCallId);
    if (id) this.copied.set(id, step);
    await this.deps.steps!.beforeStep(chatId!, step.tool, step.input, this.opts.cwd);
  }

  /** One of its steps is over. One that changed something without having asked had no copy before it. */
  private stepDone(update: Json): void {
    const { chatId } = this.opts.scope;
    const id = str(update.toolCallId);
    if (!this.deps.steps || chatId === undefined || !id) return;
    if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
    // Only its first word says what the step is.
    if (!this.seen.has(id)) this.seen.set(id, agyStep(update) !== null);
    if (update.status !== 'completed' && update.status !== 'failed') return;
    const step = this.copied.get(id);
    this.copied.delete(id);
    if (step) this.deps.steps.afterStep(chatId, step.tool, step.input, this.opts.cwd);
    // What it reports between my messages began, and asked, before.
    else if (update.status === 'completed' && this.turn && this.seen.get(id)) this.deps.steps.missed(chatId, 'Gemini');
    this.seen.set(id, false);
  }

  /**
   * Puts an Allow or Deny card in the chat. One about memory is marked for the person: no permission mode answers
   * it. A command goes on it as a command, so Nightport's own checks read it as one and the card shows what it does.
   */
  private ask(call: Json, target: string, memory = false): Promise<boolean> {
    const command = str(call.kind) === 'execute' || str(call.name) === 'run_command' ? agyCommand(call) : undefined;
    const tool = str(call.name) ?? str(call.title) ?? 'write_file';
    const requestId = randomUUID();
    const toolUseId = str(call.toolCallId) ?? requestId;
    return new Promise<boolean>((resolve) => {
      this.asking.set(requestId, { resolve, toolUseId });
      this.emit({
        kind: 'permission',
        request: {
          requestId,
          toolUseId,
          tool: command ? agyToolName(tool) : tool,
          input: command ? { command } : { path: target },
          title: memory
            ? 'Gemini wants to change your memory (about-me or rules)'
            : `Gemini wants to change a file outside ${editRoot(this.opts.cwd)}`,
          description: target,
          canRemember: false,
          ...(memory ? { mustAsk: 'memory' as const } : {}),
        },
      });
    });
  }

  send(text: string, _messageId?: string, attachments: SendAttachment[] = []): void {
    const body = withAttachments(text, attachments, () => '. Read it with your file tool.');
    // Its own turn's text is kept; this turn's done ends the busy state for both.
    this.endOwnTurn('completed', true);
    this.dropStopTimer();
    this.turn = true;
    this.interrupting = false;
    void this.run(body);
  }

  private async run(body: string): Promise<void> {
    try {
      const id = await this.connect();
      if (this.interrupting) {
        this.emit({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      const heard = this.notesSent;
      const due = this.hintDue;
      const notes = heard ? (due ? this.hint() : '') : this.notes();
      this.notesSent = true;
      this.hintDue = false;
      this.mapper.nextTurn();
      this.refused.clear();
      this.refusals = 0;
      const conn = this.conn;
      if (!conn) throw new Error('Antigravity stopped.');
      const ask = async (text: string) =>
        obj(await conn.request<Json>('session/prompt', { sessionId: id, prompt: [{ type: 'text', text }] }));
      const asked = this.hasTools ? body : this.asides.before(body);
      let result = await ask(notes ? `${notes}\n\n${asked}` : asked);
      // Google's service was down: agy ends the turn at once, with nothing in it and no error.
      if (this.mapper.silent && !this.interrupting && result.stopReason !== 'cancelled' && !result.usage) {
        // It may not have kept the message: my notes go with the next one again.
        this.notesSent = heard;
        this.hintDue = due;
        this.asides.failed();
        throw new Error(EMPTY_ANSWER);
      }
      // agy drops the whole turn when one step is refused, and says nothing: it is told to go on.
      let told = 0;
      for (let i = 0; i < MAX_GO_ON; i++) {
        if (this.interrupting || this.refusals === told || this.mapper.answered) break;
        told = this.refusals;
        for (const e of this.mapper.part(result)) this.emit(e);
        result = await ask(goOnText(this.refused, this.opts.lookOnly));
      }
      // Refused because editing is off for Gemini: the notice carries the switch that allows it.
      const blocked = this.refused.has('run commands') || this.refused.has('change files');
      const action: NoticeAction | undefined =
        blocked && !this.opts.lookOnly ? { kind: 'allow-editing', provider: 'gemini' } : undefined;
      for (const e of this.mapper.finish(result, refusedNotice(this.refused, this.opts.lookOnly), action)) this.emit(e);
    } catch (e) {
      this.mapper.leftover().forEach((x) => this.emit(x));
      if (this.interrupting) {
        this.emit({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      const why = e instanceof Error ? e.message : String(e);
      const tail = this.stderr.trim().split('\n').slice(-3).join('\n');
      this.emit({ kind: 'error', message: friendlyAgyError(why.startsWith('exit code') && tail ? tail : why) });
      this.emit({ kind: 'done', reason: 'error', isError: true });
    } finally {
      this.interrupting = false;
      this.dropStopTimer();
    }
  }

  /** The turn a Stop was for is over: the process it might have ended keeps running for the next one. */
  private dropStopTimer(): void {
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
  }

  answerPermission(requestId: string, answer: PermissionAnswer): boolean {
    const waiting = this.asking.get(requestId);
    if (waiting) {
      this.asking.delete(requestId);
      waiting.resolve(answer.allow);
      // The card goes: without this it stayed up after Allow.
      this.emit({ kind: 'permission-resolved', requestId, toolUseId: waiting.toolUseId, allowed: answer.allow });
      return true;
    }
    return this.seat?.answer(requestId, answer) ?? false;
  }

  /** Every open card is a no (the turn stopped, or the chat closed). */
  private declineAsking(): void {
    this.declined += 1;
    for (const [requestId, { resolve, toolUseId }] of this.asking) {
      resolve(false);
      this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: false });
    }
    this.asking.clear();
  }

  /** agy said something with no turn of mine running: its own turn starts, or goes on. */
  private ownTurnGoesOn(): void {
    if (this.ownTurn) clearTimeout(this.ownTurn);
    this.ownTurn = setTimeout(() => this.endOwnTurn('completed'), this.deps.ownTurnQuietMs ?? OWN_TURN_QUIET_MS);
    this.ownTurn.unref();
  }

  /** Ends agy's own turn: what it wrote is kept as a message, and the chat is free again. */
  private endOwnTurn(reason: 'completed' | 'interrupted', quiet = false): void {
    if (!this.ownTurn) return;
    clearTimeout(this.ownTurn);
    this.ownTurn = null;
    this.mapper.leftover().forEach((e) => this.emit(e));
    if (!quiet) this.emit({ kind: 'done', reason, isError: false });
  }

  /** Stops the turn (session/cancel); if agy doesn't stop soon, the process goes and resumes next time. */
  async interrupt(): Promise<void> {
    this.seat?.declineAll();
    this.declineAsking();
    if (this.ownTurn && !this.turn) {
      if (this.conn && this.sessionId) this.conn.notify('session/cancel', { sessionId: this.sessionId });
      this.endOwnTurn('interrupted');
      return;
    }
    if (!this.turn) return;
    this.interrupting = true;
    if (this.conn && this.sessionId) this.conn.notify('session/cancel', { sessionId: this.sessionId });
    const child = this.child;
    this.dropStopTimer();
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (this.turn && this.child === child) this.stop();
    }, STOP_WAIT_MS);
    this.stopTimer.unref();
  }

  private async effectiveModel(): Promise<string | null> {
    if (this.deps.resolveModel) return this.deps.resolveModel(this.model, this.effort);
    return resolveAgyModel(this.model, this.effort);
  }

  private async applyModel(): Promise<void> {
    const resolved = await this.effectiveModel();
    this.mapper.setModel(resolved);
    const conn = this.conn;
    if (conn && this.sessionId && resolved)
      // One that hangs must not hold up the change: it is set again when agy next starts.
      await conn
        .request('session/set_model', { sessionId: this.sessionId, modelId: resolved }, START_ANSWER_MS)
        .catch(() => null);
  }

  /** Another model: set at once when agy runs, or when it next starts. */
  async setModel(model: string | null): Promise<void> {
    if (model === this.model) return;
    this.model = model;
    await this.applyModel();
  }

  /** Another effort level: maps onto agy's suffixed model slug and applies at once when running. */
  async setEffort(effort: EffortLevel | null): Promise<void> {
    if (effort === this.effort) return;
    this.effort = effort;
    await this.applyModel();
  }

  async setPermissionMode(): Promise<void> {}

  async rewind(): Promise<RewindPreview> {
    return {
      canRewind: false,
      error: "Gemini chats can't rewind files: Antigravity keeps no checkpoints Nightport can use.",
      filesChanged: [],
      insertions: 0,
      deletions: 0,
    };
  }

  /** How often its process was ended: one still being started then is not wanted any more. */
  private stops = 0;

  private stop(): void {
    this.stops++;
    const c = this.child;
    this.child = null;
    this.conn = null;
    this.ready = null;
    if (!c) return;
    whenNoted(this.family, () => {
      c.kill();
      // On macOS and Linux that only asks, and one that hangs doesn't hear it.
      if (process.platform !== 'win32')
        setTimeout(() => {
          if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
        }, KILL_AFTER_MS).unref();
    });
  }

  close(): void {
    this.isAlive = false;
    if (this.ownTurn) clearTimeout(this.ownTurn);
    this.ownTurn = null;
    this.declineAsking();
    this.seat?.close();
    const { child, conn } = this;
    if (!child || !this.family.noting) return this.stop();
    // The chat goes, or Nightport does: agy stops its step, and its input ends. It has a moment to save then.
    this.interrupting = true;
    if (conn && this.sessionId) conn.notify('session/cancel', { sessionId: this.sessionId });
    this.stops++;
    whenNoted(this.family, () => child.stdin?.end());
  }
}

// ---- Second opinions: one headless run -----------------------------------------------------------

/**
 * Settings for one headless run only (agy never saves them): Default mode instead of Auto, no file
 * writes or edits (`write_file(*)` covers both) and no commands, by rule, plus the files it may not read.
 * A read outside the working folder needs a yes, and a headless run has nobody to give it, so agy
 * refuses it (tested 2026-12-22). `strict` would refuse the reads inside the folder too.
 */
export function agySettings(readDeny: readonly string[] = []) {
  return {
    agentMode: '',
    permissions: { deny: ['write_file(*)', 'command(*)', ...readDeny.map((p) => `read_file(${p})`)] },
  };
}

const GLOB = /[*?[\]{}]/;
const globRegex = (g: string) =>
  new RegExp(
    `^${g
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')}$`,
    'i',
  );

/**
 * Nightport's Read deny rules (Claude Code's form) as paths a headless run can deny. agy's
 * `read_file(path)` matches an exact file or a whole folder; it ignores globs. So `<folder>/**`
 * becomes the folder (`~` my home folder), and a rule for one name inside each sub-folder (the Claude accounts' sign-ins,
 * `<root>/**\/.credentials.json`, `<root>/*\/settings*.json`) becomes the files of that name in each
 * sub-folder today. Rules for a name anywhere (`**\/.env`) can't be said; agy guards .env and .git
 * itself.
 */
export function agyReadDenies(
  rules: readonly string[],
  home: string | null,
  list: (dir: string) => { name: string; dir: boolean }[],
): string[] {
  const out = new Set<string>();
  const abs = (p: string) => {
    const drive = /^\/\/([a-z])\/(.*)$/i.exec(p);
    if (drive) return `${drive[1]!.toUpperCase()}:/${drive[2]}`;
    return p.startsWith('//') ? p.slice(1) : null;
  };
  for (const pattern of rulePatterns(rules, 'Read', home)) {
    const p = abs(pattern);
    if (!p) continue;
    const plain = p.replace(/\/\*\*$/, '');
    if (!GLOB.test(plain)) {
      out.add(plain);
      continue;
    }
    // <base>/*/<rest> or <base>/**/<rest>: <rest> inside each sub-folder of <base>.
    const each = /^([^*?[\]{}]+)\/\*\*?\/(.+)$/.exec(p);
    if (!each) continue;
    const [, base, rest] = each as unknown as [string, string, string];
    const restPlain = rest.replace(/\/\*\*$/, '');
    for (const sub of list(base).filter((e) => e.dir)) {
      const dir = `${base}/${sub.name}`;
      if (!GLOB.test(restPlain)) out.add(`${dir}/${restPlain}`);
      else if (!restPlain.includes('/'))
        for (const f of list(dir).filter((e) => globRegex(restPlain).test(e.name))) out.add(`${dir}/${f.name}`);
    }
  }
  if (home) for (const f of OTHER_SIGN_INS) out.add(`${home.replace(/\\/g, '/').replace(/\/+$/, '')}/${f}`);
  return [...out];
}

function listDir(dir: string): { name: string; dir: boolean }[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }));
  } catch {
    return [];
  }
}

/** A headless run's arguments: stream in and out, read-only settings with the terminal sandbox, the model. */
export function agyArgs(o: { model?: string | null; readDeny?: string[] }): string[] {
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--sandbox',
    '--settings',
    JSON.stringify(agySettings(o.readDeny)),
  ];
  if (o.model) args.push('--model', o.model);
  return args;
}

/** One message in, as agy's stream input takes it. */
export const userLine = (text: string) => `${JSON.stringify({ event: 'user', message: { content: text } })}\n`;

// ---- Models and plan limits ----------------------------------------------------------------------

const AGY_EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/i;
const AGY_EFFORT_LABEL = /\s*\((Low|Medium|High|XHigh|Extra\s+High|Max)\)\s*$/i;
const AGY_EFFORT_ORDER: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Splits an agy slug into its base model and effort suffix, if it has one (e.g. gemini-4-neon-high). */
export function splitAgyModel(slug: string): { base: string; effort: EffortLevel | null } {
  const m = AGY_EFFORT_SUFFIX.exec(slug);
  if (!m) return { base: slug, effort: null };
  return { base: slug.slice(0, m.index), effort: m[1]!.toLowerCase() as EffortLevel };
}

/**
 * Resolves a Nightport `(model, effort)` choice to agy's concrete model slug.
 * Supports grouped base models (`gemini-4-neon` + `xhigh` -> `gemini-4-neon-xhigh`), default effort
 * when `effort` is null (`gemini-4-neon` -> its first listed slug, e.g. `gemini-4-neon-high`), and
 * legacy suffixed slugs already stored on older chats (`gemini-4-carbon-low`).
 */
export function resolveAgyModel(
  model: string | null,
  effort: EffortLevel | null,
  catalog: readonly ModelOption[] = [],
): string | null {
  if (!model) return null;
  const { base, effort: embedded } = splitAgyModel(model);
  const entry = catalog.find((m) => m.value === model || m.value === base);
  if (entry && entry.efforts.length > 0) {
    const fallback = entry.resolvedModel ? splitAgyModel(entry.resolvedModel).effort : entry.efforts[0]!;
    const wanted = effort ?? embedded ?? fallback ?? entry.efforts[0]!;
    if (entry.efforts.includes(wanted)) return `${entry.value}-${wanted}`;
    // Effort not supported by this model (e.g. xhigh on Carbon): step down to the closest supported level.
    const idx = AGY_EFFORT_ORDER.indexOf(wanted);
    for (let i = idx - 1; i >= 0; i--) {
      const candidate = AGY_EFFORT_ORDER[i]!;
      if (entry.efforts.includes(candidate)) return `${entry.value}-${candidate}`;
    }
    return entry.resolvedModel ?? `${entry.value}-${entry.efforts[0]!}`;
  }
  if (entry) return entry.value;
  // With an empty catalog or unknown model, keep the stored model unchanged rather than guessing a suffix.
  return model;
}

/**
 * Every model my Antigravity plan offers (Gemini, Claude, GPT, etc.), as `agy models` lists them:
 * slug, a tab (or 2+ spaces), then its display name. Variants that differ only by effort suffix
 * (`-low`, `-medium`, `-high`, `-xhigh`, `-max`) are grouped into one model entry with an Effort
 * submenu, matching Claude's model picker.
 */
export function parseAgyModels(out: string): ModelOption[] {
  const rows = out
    .split(/\r?\n/)
    .map((l) => /^([a-z0-9][a-z0-9._/-]*)(?:\t+|\s{2,})(\S.*?)\s*$/i.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null && !/^(model|id|slug)$/i.test(m[1]!));

  const outList: ModelOption[] = [];
  const grouped = new Map<string, { option: ModelOption; efforts: Set<EffortLevel> }>();
  for (const m of rows) {
    const slug = m[1]!;
    const label = m[2]!;
    const { base, effort } = splitAgyModel(slug);
    if (!effort) {
      outList.push({ value: slug, displayName: label, description: '', efforts: [] });
      continue;
    }
    let g = grouped.get(base);
    if (!g) {
      const displayName = label.replace(AGY_EFFORT_LABEL, '').trim() || label;
      const option: ModelOption = {
        value: base,
        displayName,
        description: '',
        efforts: [],
        resolvedModel: slug,
      };
      g = { option, efforts: new Set() };
      grouped.set(base, g);
      outList.push(option);
    }
    g.efforts.add(effort);
  }
  for (const { option, efforts } of grouped.values()) {
    option.efforts = AGY_EFFORT_ORDER.filter((e) => efforts.has(e));
  }
  return outList;
}

/** The Gemini group's 5-hour and weekly limits from `agy usage --json` (it reports what's left). */
export function agyPlanUsage(out: string, now = Date.now()): PlanUsage {
  let data: Json = {};
  try {
    data = obj(obj(obj(JSON.parse(out) as unknown).command).data);
  } catch {
    // not JSON
  }
  const groups = Array.isArray(data.groups) ? data.groups.map(obj) : [];
  const gemini = groups.find((g) => /gemini/i.test(str(g.name) ?? '')) ?? {};
  const buckets = Array.isArray(gemini.buckets) ? gemini.buckets.map(obj) : [];
  const windows: PlanWindow[] = [];
  for (const b of buckets) {
    if (typeof b.remaining_fraction !== 'number') continue;
    const win = str(b.window);
    const reset = str(b.reset_time);
    windows.push({
      id: win === '5h' ? 'five_hour' : win === 'weekly' ? 'seven_day' : `window_${win ?? windows.length}`,
      label: win === '5h' ? '5-hour window' : win === 'weekly' ? 'Weekly' : (str(b.name) ?? 'Limit'),
      usedPercent: Math.round(Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100))),
      // agy writes 1970 for a window that hasn't started.
      resetsAt: reset && Date.parse(reset) > 0 ? reset : null,
    });
  }
  windows.sort((a, b) => (a.id === 'five_hour' ? -1 : b.id === 'five_hour' ? 1 : 0));
  return {
    available: windows.length > 0,
    plan: null,
    windows,
    note: windows.length ? null : "Antigravity didn't report the plan's limits.",
    checkedAt: now,
  };
}

function run(cmd: AgyCommand, args: string[], o: { cwd?: string; input?: string; timeoutMs: number }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(cmd.command, [...cmd.prefix, ...args], {
      cwd: o.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });
    appFamily.add(child);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => endTree(child), o.timeoutMs);
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (d: string) => (stdout += d));
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => (stderr = (stderr + d).slice(-4000)));
    child.stdin!.on('error', () => undefined);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin!.end(o.input ?? '');
  });
}

const defaultAgy = async (): Promise<AgyCommand | null> => {
  const p = await AGY.find();
  return p ? { command: p, prefix: [] } : null;
};

/** How long agy has for each step of starting: one that hangs says so instead of thinking for ever. */
const KILL_AFTER_MS = 3000;
const START_ANSWER_MS = 90_000;

export class AntigravityProvider implements Provider {
  readonly id = 'gemini' as const;
  private modelList: { at: number; list: Promise<ModelOption[]> } | null = null;
  private readonly deps: AgyDeps;

  /** agy is looked up as it's needed, so installing it needs no restart. */
  constructor(deps: Partial<AgyDeps> = {}) {
    this.deps = {
      agy: deps.agy ?? defaultAgy,
      home: deps.home ?? path.join(os.tmpdir(), 'nightport-agy'),
      memory: deps.memory,
      pipe: deps.pipe,
      steps: deps.steps,
      ownTurnQuietMs: deps.ownTurnQuietMs,
    };
  }

  start(opts: StartOptions): ProviderSession {
    return new AgySession(opts, {
      ...this.deps,
      resolveModel: async (model, effort) => {
        if (!model) return null;
        const { effort: embedded } = splitAgyModel(model);
        // If already a concrete suffixed slug with no effort override, avoid spawning `agy models` unnecessarily.
        if (embedded && !effort && !this.modelList) return model;
        const list = await this.models().catch(() => []);
        return resolveAgyModel(model, effort, list);
      },
    });
  }

  /** The models my plan has, from `agy models`, kept for 10 minutes. None: agy picks (Default model). */
  async models(): Promise<ModelOption[]> {
    const cmd = await this.deps.agy();
    if (!cmd) return [];
    if (!this.modelList || Date.now() - this.modelList.at > 10 * 60_000) {
      const list = run(cmd, ['models'], { timeoutMs: 30_000 }).then((r) => {
        if (r.code !== 0) throw new Error(r.stderr || `exit code ${r.code}`);
        return parseAgyModels(r.stdout);
      });
      this.modelList = { at: Date.now(), list };
      list.catch(() => {
        if (this.modelList?.list === list) this.modelList = null;
      });
    }
    const pending = this.modelList;
    const models = await pending.list.catch(() => []);
    if (!models.length && this.modelList === pending) this.modelList = null;
    return models;
  }

  private plan: PlanUsage | null = null;
  /** The question on its way: whoever asks meanwhile gets its answer too. */
  private planAsk: Promise<PlanUsage> | null = null;

  /** The Google AI plan's Gemini limits, as `agy usage` reports them. */
  async planUsage(maxAgeMs: number): Promise<PlanUsage> {
    if (this.plan && Date.now() - askedAt(this.plan) < maxAgeMs) return this.plan;
    this.planAsk ??= this.askPlan().finally(() => (this.planAsk = null));
    return this.planAsk;
  }

  private async askPlan(): Promise<PlanUsage> {
    const cmd = await this.deps.agy();
    if (!cmd)
      return {
        available: false,
        plan: null,
        windows: [],
        note: 'Antigravity is not installed.',
        checkedAt: Date.now(),
      };
    const r = await run(cmd, ['usage', '--json'], { timeoutMs: 30_000 });
    return (this.plan = keepReading(this.plan, agyPlanUsage(r.code === 0 ? r.stdout : '')));
  }

  lastPlanUsage(): PlanUsage | null {
    return this.plan;
  }

  /** One answer outside any chat (a second opinion): a fresh, read-only headless run, then gone. */
  async oneShot(
    prompt: string,
    opts: { cwd: string; model?: string | null; denyRules?: readonly string[] },
  ): Promise<string> {
    const cmd = await this.deps.agy();
    if (!cmd) throw new Error(friendlyAgyError('ENOENT: agy'));
    const readDeny = agyReadDenies(opts.denyRules ?? [], os.homedir(), listDir);
    const list = opts.model && !splitAgyModel(opts.model).effort ? await this.models().catch(() => []) : [];
    const model = resolveAgyModel(opts.model ?? null, null, list);
    const r = await run(cmd, agyArgs({ model, readDeny }), {
      cwd: opts.cwd,
      input: userLine(prompt),
      timeoutMs: 600_000,
    });
    let response: string | null = null;
    let error: string | null = null;
    for (const raw of r.stdout.split(/\r?\n/)) {
      if (!raw.trim().startsWith('{')) continue;
      try {
        const line = JSON.parse(raw) as Json;
        if (line.event !== 'result') continue;
        const res = obj(line.result);
        if (str(res.status) === 'SUCCESS') response = str(res.response) ?? '';
        else error = str(res.error) ?? str(res.status) ?? 'error';
      } catch {
        // not JSON
      }
    }
    if (response?.trim()) return response.trim();
    // agy ends such a run with "success" and no words at all.
    if (response !== null && /auto-denied|headless mode cannot prompt/i.test(r.stderr))
      throw new Error("Gemini tried to open something outside this project, which it can't do here. Ask it again.");
    if (response !== null) throw new Error('Gemini gave no answer. Ask it again.');
    throw new Error(friendlyAgyError(error ?? (r.stderr.trim() || `exit code ${r.code}`)));
  }
}
