import {
  PROVIDER_NAMES,
  type ChatPermissionMode,
  type EffortLevel,
  type HistoryItem,
  type PermissionRequest,
  type ProviderId,
} from '../../../electron/shared/types';
import { askFirstWords } from '../../askFirst';
import { HERE } from '../../systemWords';
import type { IconName } from '../Icon';

type ToolItem = Extract<HistoryItem, { type: 'tool' }>;

/** Plain 2.0 display name for each AI provider. */
export function aiDisplayName(provider: ProviderId): string {
  switch (provider) {
    case 'claude':
      return 'Claude';
    case 'codex':
      return PROVIDER_NAMES.codex;
    case 'gemini':
      return 'Gemini';
    case 'ollama':
      return 'Private AI';
    case 'claude-api':
      return 'Claude (API)';
    case 'api':
      return 'API model';
  }
}

/**
 * Plain 2.0 display name for a specific Answerer, preserving account or profile names when there
 * are multiple accounts of the same AI (e.g. "Claude (Work)", "ChatGPT (Personal)", "My profile").
 */
export function answererDisplayName(a: { provider: ProviderId; name: string; profileId?: string | null }): string {
  // A version of mine has the name I gave it.
  if (a.profileId && a.name) return a.name;
  if (a.provider === 'ollama') {
    return 'Private AI';
  }
  if (a.provider === 'api' || a.provider === 'claude' || a.provider === 'codex') {
    return a.name || aiDisplayName(a.provider);
  }
  return aiDisplayName(a.provider);
}

/** Short avatar badge text and color token class for each AI. */
export function aiAvatarInfo(provider: ProviderId): { short: string; toneClass: string } {
  switch (provider) {
    case 'claude':
    case 'claude-api':
      return { short: 'C', toneClass: 'av-claude' };
    case 'codex':
      return { short: 'GP', toneClass: 'av-codex' };
    case 'gemini':
      return { short: 'Ge', toneClass: 'av-gemini' };
    case 'ollama':
      return { short: 'Pr', toneClass: 'av-ollama' };
    default:
      return { short: 'AI', toneClass: 'av-api' };
  }
}

export interface SimplePermissionOption {
  /** Underlying mode persisted on the chat. */
  mode: ChatPermissionMode;
  label: string;
  detail: string;
  icon: IconName;
  /** Modes that map visually to this plain-language choice when active. */
  matches: readonly ChatPermissionMode[];
}

export interface AiPermissionSpec {
  /** Honest plain options offered in the popover (never promises Ask first when it cannot ask). */
  options: readonly SimplePermissionOption[];
  /** Footnote shown under the choices in "What may <AI> do by itself?". */
  note: string;
  /** True when the AI can only read/answer and cannot edit project files. */
  readOnly: boolean;
}

/**
 * Single authoritative permission table per AI (2.0).
 * Claude asks, ChatGPT can't, Gemini asks only before writing outside its folders,
 * and AIs on an API key or this PC read only.
 */
export function aiPermissionSpec(provider: ProviderId): AiPermissionSpec {
  switch (provider) {
    case 'claude':
      return {
        readOnly: false,
        options: [
          {
            mode: 'default',
            label: 'Asks first',
            detail: 'Shows each change and command and waits for your yes',
            icon: 'shield',
            matches: ['default'],
          },
          {
            mode: 'acceptEdits',
            label: 'Asks when it matters',
            detail: 'Edits files on its own. Still asks before commands, deleting, paying or publishing',
            icon: 'play',
            matches: ['acceptEdits'],
          },
          {
            mode: 'plan',
            label: 'Looks only',
            detail: 'Reads and explains. Changes nothing',
            icon: 'eye',
            matches: ['plan'],
          },
        ],
        note: 'Only for this chat. Nightport goes by what a command says. It can miss what a script does inside.',
      };
    case 'codex':
      return {
        readOnly: false,
        options: [
          {
            mode: 'default',
            label: 'Stays in the folder',
            detail:
              'Changes files and runs commands in the folder your project is in. It can not stop to ask you. On Windows it can still delete files outside that folder',
            icon: 'folder',
            matches: ['default', 'acceptEdits'],
          },
          {
            mode: 'plan',
            label: 'Looks only',
            detail: 'Reads and explains. Changes nothing',
            icon: 'eye',
            matches: ['plan'],
          },
        ],
        note: askFirstWords('codex') ?? '',
      };
    case 'gemini':
      return {
        readOnly: false,
        options: [
          {
            mode: 'default',
            label: 'Works without asking',
            detail:
              'Changes files and runs commands without asking, deletes included. Asks before it writes a file outside the folder your project is in',
            icon: 'bolt',
            matches: ['default', 'acceptEdits', 'auto', 'fullAuto', 'plan'],
          },
        ],
        note: 'Gemini runs commands and edits files without asking, and only asks before writing outside the folder your project is in. Use Claude if you want approval before every step.',
      };
    case 'ollama':
      return {
        readOnly: true,
        options: [
          {
            mode: 'plan',
            label: 'Looks only',
            detail: 'Private AI answers from what you share. It does not change project files',
            icon: 'eye',
            matches: ['default', 'acceptEdits', 'auto', 'fullAuto', 'plan'],
          },
        ],
        note: 'AIs running on this computer read and answer only. They do not edit project files.',
      };
    case 'claude-api':
    case 'api':
      return {
        readOnly: true,
        options: [
          {
            mode: 'plan',
            label: 'Looks only',
            detail: 'Answers from what you share. Does not change project files without tools enabled',
            icon: 'eye',
            matches: ['default', 'acceptEdits', 'auto', 'fullAuto', 'plan'],
          },
        ],
        note: 'AIs on an API key read and answer only by default.',
      };
  }
}

/**
 * Resolves the active permission label and truthful description for a chat's current mode.
 * Chats on Auto or Full auto (e.g. from 1.8 or Exact levels) always show their own name and true
 * behavior rather than being disguised under a safer-sounding plain label.
 */
export function activePermissionOption(provider: ProviderId, mode: ChatPermissionMode): SimplePermissionOption {
  const spec = aiPermissionSpec(provider);
  if (provider === 'claude') {
    if (mode === 'auto') {
      return {
        mode: 'auto',
        label: 'Auto',
        detail:
          'Runs edits and routine commands without asking. Still asks on actions that can not be undone, memory, and untrusted tools.',
        icon: 'bolt',
        matches: ['auto'],
      };
    }
    if (mode === 'fullAuto') {
      return {
        mode: 'fullAuto',
        label: 'Full auto',
        detail:
          'Runs routine steps, browser, and tools without asking. Still asks before deleting, sending, publishing, paying, memory, and guarded pages.',
        icon: 'bolt',
        matches: ['fullAuto'],
      };
    }
  }
  if (provider === 'codex' && (mode === 'auto' || mode === 'fullAuto')) {
    return {
      mode,
      label: mode === 'fullAuto' ? 'Full auto' : 'Auto',
      detail: 'Can change files outside this project folder too. ChatGPT can not stop to ask you.',
      icon: 'bolt',
      matches: [mode],
    };
  }
  return spec.options.find((o) => o.matches.includes(mode)) ?? spec.options[0]!;
}

/** All five exact levels shown in "Exact levels" (d-pop-levels, "The names from before 2.0"). */
export const EXACT_LEVELS: readonly { mode: ChatPermissionMode; title: string; detail: string }[] = [
  { mode: 'default', title: 'Ask first', detail: 'Asks before edits and commands' },
  { mode: 'acceptEdits', title: 'Auto-edit', detail: 'Edits go through; commands still ask' },
  {
    mode: 'auto',
    title: 'Auto',
    detail: 'Edits and routine commands run without asking; risky steps still ask',
  },
  {
    mode: 'fullAuto',
    title: 'Full auto',
    detail: 'Routine steps, browser and tools run without asking; deleting, sending, paying and publishing still ask',
  },
  { mode: 'plan', title: 'Plan', detail: 'Reads and plans only. Changes nothing' },
];

/** Plain 3-tier thinking scale in "Who answers" (Quick / Normal / Deep). */
export type ThinkTier = 'quick' | 'normal' | 'deep';

export function effortToTier(effort: EffortLevel | null, efforts: readonly EffortLevel[]): ThinkTier {
  if (!effort || efforts.length === 0) return 'normal';
  if (effort === 'low') return 'quick';
  if (effort === 'high' || effort === 'xhigh' || effort === 'max') return 'deep';
  if (effort === 'medium') return 'normal';
  return efforts.includes('medium') ? 'normal' : 'quick';
}

export function tierToEffort(tier: ThinkTier, efforts: readonly EffortLevel[]): EffortLevel | null {
  if (efforts.length === 0) return null;
  if (tier === 'quick') return efforts.includes('low') ? 'low' : efforts[0]!;
  if (tier === 'normal') return efforts.includes('medium') ? 'medium' : efforts[Math.floor(efforts.length / 2)]!;
  // Deep prefers high (or the strongest available level).
  if (efforts.includes('high')) return 'high';
  if (efforts.includes('xhigh')) return 'xhigh';
  return efforts[efforts.length - 1]!;
}

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Patch']);
/** What Gemini calls its own file tools: a card says the same of them as of Edit. */
const GEMINI_WRITES = new Set([
  'write_to_file',
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
]);
/** Its card for a file outside the project. The tool can have any name there (electron/subscriptions/antigravity.ts). */
const GEMINI_OUTSIDE = 'Gemini wants to change a file outside ';

/** A command, as Claude's two shells and Gemini's name it. */
export const isCommandTool = (tool: string): boolean => tool === 'Bash' || tool === 'PowerShell' || tool === 'Shell';

/** It changes About me or Rules, which every AI is given (electron/chat/memory-guard.ts). */
export const changesMemory = (r: Pick<PermissionRequest, 'mustAsk' | 'description' | 'descriptionSource'>): boolean =>
  r.mustAsk === 'memory' ||
  (r.descriptionSource === 'app' && Boolean(r.description?.startsWith('This changes your memory (about-me or rules)')));

const BOOKKEEPING_TOOLS = new Set(['TodoWrite', 'update_steps', 'TaskCreate', 'TaskUpdate']);

/**
 * Shell metacharacters, command chaining, redirections, subshells, variable expansion ($ or %),
 * or line breaks that forbid calling a command a plain test run.
 */
const UNSAFE_SHELL_RE = /[;&|><`$%\r\n]/;

/** Anchored prefixes for a single plain test-runner invocation. */
const PLAIN_TEST_RUNNER_RE =
  /^(?:(?:(?:npx|bunx|pnpm\s+exec|yarn|uv\s+run|poetry\s+run)\s+)?(?:vitest|jest|pytest|playwright\s+test|mocha|ava|tap|rspec|phpunit|ctest)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|(?:cargo|go|flutter|dotnet|deno|zig)\s+test|(?:python3?|py)\s+-m\s+(?:pytest|unittest)|(?:gradle|gradlew|\.\/gradlew|mvn)\s+test)(?:\s|$)/i;

/**
 * Strict check for ONE plain test command. Shared by plainPermissionCopy, plainStepSummary, and
 * StepsCard so chained or redirected commands (e.g. `npm test && git push --force`,
 * `npx vitest run; curl ... | sh`, `echo jest > ~/.bashrc`) are NEVER labeled as "tests".
 */
export function isPlainTestCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  if (!trimmed) return false;
  if (UNSAFE_SHELL_RE.test(trimmed)) return false;
  return PLAIN_TEST_RUNNER_RE.test(trimmed);
}

/** Normalizes slashes and trailing separators for cross-platform inside-folder checks. */
function normPath(p: string): string {
  const unified = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-zA-Z]:/.test(unified) ? unified.toLowerCase() : unified;
}

const isAbsolutePath = (p: string): boolean => /^(?:[a-zA-Z]:[\\/]|\/|\\\\)/.test(p.trim());

/**
 * True only when `targetPath` resolves inside `cwd` (never climbing out via `..` or pointing to
 * another drive/root). Returns false when `targetPath` is empty or outside `cwd`.
 */
export function isPathInsideFolder(targetPath: string, cwd?: string): boolean {
  const raw = targetPath.trim();
  if (!raw) return false;
  if (!isAbsolutePath(raw)) {
    const segments = raw.replace(/\\/g, '/').split('/');
    let depth = 0;
    for (const seg of segments) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        depth--;
        if (depth < 0) return false;
      } else {
        depth++;
      }
    }
    return Boolean(cwd);
  }
  if (!cwd) return false;
  const base = normPath(cwd);
  const full = normPath(raw);
  if (!base) return false;
  if (full === base) return true;
  if (!full.startsWith(`${base}/`)) return false;
  const tail = full.slice(base.length + 1).split('/');
  let depth = 0;
  for (const seg of tail) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      depth--;
      if (depth < 0) return false;
    } else {
      depth++;
    }
  }
  return true;
}

/** One-line plain summary for a closed group of tool steps ("4 steps, 2 files changed"). */
export function plainStepSummary(items: readonly ToolItem[]): string {
  const work = items.filter((i) => !BOOKKEEPING_TOOLS.has(i.tool));
  const list = work.length > 0 ? work : items;
  const running = list.find((i) => i.ok === null && !i.decision.endsWith('denied'));
  if (running) {
    if (running.tool === 'Bash' || running.tool === 'PowerShell' || running.tool === 'Shell')
      return 'Running a command';
    if (WRITE_TOOLS.has(running.tool)) return 'Changing files';
    if (running.tool === 'Read' || running.tool === 'Glob' || running.tool === 'Grep') return 'Reading files';
    if (running.tool === 'WebSearch' || running.tool === 'WebFetch') return 'Looking it up';
    return 'Working on a step';
  }
  const n = list.length;
  const changed = new Set<string>();
  let ranTests = false;
  let testsPassed = true;
  for (const item of list) {
    const input = item.input && typeof item.input === 'object' ? (item.input as Record<string, unknown>) : {};
    if (WRITE_TOOLS.has(item.tool) && item.ok === true) {
      const f =
        typeof input.file_path === 'string'
          ? input.file_path
          : typeof input.notebook_path === 'string'
            ? input.notebook_path
            : '';
      if (f) changed.add(normPath(f));
    }
    if (
      (item.tool === 'Bash' || item.tool === 'PowerShell' || item.tool === 'Shell') &&
      typeof input.command === 'string' &&
      isPlainTestCommand(input.command)
    ) {
      ranTests = true;
      if (item.ok !== true) testsPassed = false;
    }
  }
  const parts: string[] = [`${n} ${n === 1 ? 'step' : 'steps'}`];
  if (changed.size > 0) parts.push(`${changed.size} ${changed.size === 1 ? 'file' : 'files'} changed`);
  if (ranTests) parts.push(testsPassed ? 'tests passed' : 'tests failed');
  return parts.join(', ');
}

/** The folder a path is in: "C:/shared" of "C:/shared/colors.json", the drive of a file right on it. */
function folderOf(p: string): string {
  const folder = p.replace(/[\\/]+[^\\/]*$/, '');
  return folder === p ? '' : /^(?:[A-Za-z]:)?$/.test(folder) ? p.slice(0, folder.length + 1) : folder;
}

export interface PlainPermissionCopy {
  /** Single clear title describing the exact action. */
  title: string;
  /** Nightport's own truthful line explaining what it does and what it can change (never replaced by the AI). */
  description: string;
  /** Extra explanation written by Nightport itself (memory, browser, MCP, Android, whyAsks), when present. */
  appNote: string | null;
  /** Explanation written by the AI/provider, always attributed ("Claude says: ...") and never replacing Nightport's line. */
  providerNote: string | null;
  /** Exact scope description shown inside the "Do not ask for this again" fold for Allow for this chat. */
  rememberScope: string;
  allowLabel: string;
  danger: boolean;
  /** The folder of a file that isn't in the chat's own folder, as it may be shown. */
  where?: string;
}

/**
 * Plain-word title, Nightport's own truthful explanation, attributed AI note, exact repeat-scope
 * note, and specific action verb button for a permission card.
 * - Never lets the AI's description replace Nightport's warning.
 * - Only calls ONE plain test command a test run (`isPlainTestCommand`).
 * - Claims "in this project" and checkpoints only where true today.
 */
export function plainPermissionCopy(
  request: PermissionRequest,
  providerName: string,
  summary: string,
  crew: string | null,
  opts?: {
    cwd?: string;
    provider?: ProviderId;
    maskPath?: (p: string) => string;
    /** What a plain delete command names, as it may be shown (shared/delete-targets.ts). */
    deletes?: string;
  },
): PlainPermissionCopy {
  const memory = changesMemory(request);
  const given = request.input && typeof request.input === 'object' ? (request.input as Record<string, unknown>) : {};
  const rawDesc = request.description?.trim() || '';
  const appNote = rawDesc && request.descriptionSource === 'app' ? rawDesc : null;
  // Gemini's is only the path or the command again, and both are on the card.
  const again = rawDesc !== '' && (rawDesc === given.path || rawDesc === given.command);
  const providerNote =
    rawDesc && !again && request.descriptionSource !== 'app' ? `${providerName} says: ${rawDesc}` : null;

  if (crew) {
    return {
      title: `${providerName} wants to ${crew}`,
      description: 'This message or action goes out right away.',
      appNote,
      providerNote,
      rememberScope:
        request.rememberSummary ??
        `Allows this in this chat without asking, until this session restarts. Other chats still ask.`,
      allowLabel: 'Allow',
      danger: Boolean(request.risk?.once),
    };
  }
  const isCommand = isCommandTool(request.tool);
  const cmd = isCommand ? summary.trim() : '';
  const isTest = isCommand && isPlainTestCommand(cmd);
  const isDelete =
    Boolean(request.risk?.label && /delete|remove/i.test(request.risk.label)) ||
    (isCommand && /\b(rm\s+-|del\s+|remove-item|rmdir|git\s+clean|git\s+reset\s+--hard)\b/i.test(cmd));

  if (isDelete) {
    return {
      title: `${providerName} wants to delete ${opts?.deletes ?? 'files'}`,
      description: opts?.deletes
        ? `Deletes ${opts.deletes}. Nothing of it goes to ${HERE.bin}.`
        : `Deletes files or folders. Nothing of them goes to ${HERE.bin}.`,
      appNote,
      providerNote,
      rememberScope:
        request.rememberSummary ??
        `${providerName} may run similar commands in this chat without asking, until this session restarts. Other chats still ask.`,
      allowLabel: `Delete ${opts?.deletes ?? 'files'}`,
      danger: true,
    };
  }
  if (isTest && !memory) {
    return {
      title: `${providerName} wants to check that it still works`,
      description: 'Runs tests. They can change files.',
      appNote,
      providerNote,
      rememberScope:
        request.rememberSummary ??
        `${providerName} may run similar commands in this chat without asking, until this session restarts. Other chats still ask.`,
      allowLabel: request.risk?.once ? 'Run once' : 'Run the tests',
      danger: false,
    };
  }
  if (isCommand) {
    return {
      title: memory
        ? `${providerName} wants to run a command that can change what every AI is told about you`
        : `${providerName} wants to run this command`,
      description: request.risk?.once
        ? 'Runs a shell command and may be impossible to undo. Your yes covers this one step.'
        : 'Runs a shell command. Commands can change files or run local programs.',
      appNote,
      providerNote,
      rememberScope:
        request.rememberSummary ??
        `${providerName} may run similar commands in this chat without asking, until this session restarts. Other chats still ask.`,
      allowLabel: request.risk?.once ? 'Run once' : 'Run command',
      danger: Boolean(request.risk?.once),
    };
  }
  const geminis =
    typeof given.path === 'string' &&
    (GEMINI_WRITES.has(request.tool) || Boolean(request.title?.startsWith(GEMINI_OUTSIDE)));
  if (WRITE_TOOLS.has(request.tool) || geminis || memory) {
    const named = [given.file_path, given.notebook_path, given.path].find((p) => typeof p === 'string' && p !== '');
    const targetPath = typeof named === 'string' ? named : memory ? '' : summary;
    const inside = targetPath ? isPathInsideFolder(targetPath, opts?.cwd) : false;
    const shownPath = targetPath && opts?.maskPath ? opts.maskPath(targetPath) : targetPath;
    const file = shownPath ? shownPath.split(/[\\/]/).pop() || shownPath : 'a file';
    const description = inside
      ? `Changes ${file} in this project.`
      : shownPath
        ? `Changes ${file} outside this project (${shownPath}).`
        : 'Changes a file outside this project.';
    // Without its working folder (a huddle) only Gemini's own question says that it is outside.
    const where =
      !inside && (opts?.cwd || geminis) && shownPath && typeof named === 'string' ? folderOf(shownPath) : '';
    if (memory)
      return {
        title: `${providerName} wants to change what every AI is told about you`,
        description: shownPath ? description : 'Changes About me or Rules.',
        appNote,
        providerNote,
        rememberScope: '',
        allowLabel: 'Change it',
        danger: false,
        ...(where ? { where } : {}),
      };
    const verb = geminis ? 'change' : request.tool === 'Write' ? 'write' : 'edit';
    return {
      title: `${providerName} wants to ${verb} ${file}`,
      description,
      ...(where ? { where } : {}),
      appNote,
      providerNote,
      rememberScope:
        request.rememberSummary ??
        `${providerName} may change files in this chat without asking, until this session restarts. Commands still ask. Other chats still ask.`,
      allowLabel: `${verb[0]!.toUpperCase()}${verb.slice(1)} ${file}`,
      danger: false,
    };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(request.tool);
  // A tool nobody here knows: the title that came with the question says more than its raw name, which is then below.
  // Not while recording: it can name anything.
  const own = mcp || opts?.maskPath ? '' : (request.title?.trim() ?? '');
  const toolName = mcp ? mcp[2]!.replace(/_/g, ' ') : request.tool;
  const serverName = mcp ? mcp[1]!.replace(/_/g, ' ') : null;
  return {
    title: own || `${providerName} wants to use ${toolName}${serverName ? ` from ${serverName}` : ''}`,
    description: request.risk?.once
      ? 'May change external data and be impossible to undo. Your yes covers this one step.'
      : summary
        ? `Acts on ${summary.slice(0, 120)}.${own ? ` Tool: ${toolName}.` : ''}`
        : own
          ? `Uses the tool ${toolName} on your behalf.`
          : 'Uses this connected tool on your behalf.',
    appNote,
    providerNote,
    rememberScope:
      request.rememberSummary ??
      `${providerName} may use ${toolName}${serverName ? ` from ${serverName}` : ''} in this chat without asking, until this session restarts. Other tools and other chats still ask.`,
    allowLabel: request.risk?.once ? 'Allow once' : 'Allow',
    danger: Boolean(request.risk?.once),
  };
}

/** What first start keeps for new chats. An AI that only looks leaves nothing to choose: that is no wish for the others. */
export const modeForNewChats = (spec: AiPermissionSpec, chosen: ChatPermissionMode): ChatPermissionMode =>
  spec.readOnly ? 'default' : chosen;
