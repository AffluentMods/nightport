// What a tool request would do that is worth a warning, read from the request itself by fixed rules.
// Never from what the model says about it. No label means no rule matched, not that it is safe: a
// script the command starts isn't read, for one.

export interface Risk {
  /** A few plain words for the card: "Deletes files". */
  label: string;
  /** It may be impossible to take back: a yes counts for this one time, "Allow for this chat" is not offered. */
  once: boolean;
}

const DELETES: Risk = { label: 'Deletes files', once: true };
const DATA: Risk = { label: 'Deletes data', once: true };
const REWRITES: Risk = { label: 'Overwrites shared history', once: true };
const DISCARDS: Risk = { label: 'Throws away changes', once: true };
const REMOTE_SCRIPT: Risk = { label: 'Runs a script from the internet', once: true };
const ENCODED: Risk = { label: 'Runs an encoded command', once: true };
const SYSTEM: Risk = { label: 'Changes this computer', once: true };
const TOO_LONG: Risk = { label: 'Too long to check', once: true };
const PUBLISHES: Risk = { label: 'Publishes or uploads', once: false };
const INSTALLS: Risk = { label: 'Installs software', once: false };

/** True for destructive or publishing commands that Full auto never lets through without asking. */
export const isDangerous = (risk: Risk | null | undefined): boolean =>
  Boolean(risk && (risk.once || risk.label === PUBLISHES.label));

/** Words in the name of a tool server's tool that say it deletes, sends, publishes or pays. */
const TOOL_WORDS = new Set(
  (
    'delete remove destroy drop purge wipe erase reset revoke uninstall send post publish unpublish deploy release ' +
    'upload share invite submit email mail reply comment tweet sms call dial merge push pay payment purchase buy ' +
    'order checkout charge refund transfer withdraw subscribe unsubscribe'
  ).split(' '),
);
/** A tool that starts with one of these only looks. */
const LOOKS = new Set(
  'get list read search find show view describe check count query fetch lookup estimate'.split(' '),
);

/**
 * Whether Full auto still asks before a tool server's tool: its name says it deletes, sends, publishes
 * or pays, or what it is given deletes data. Read from names, so one with a harmless name gets by.
 */
export function toolAsks(tool: string, input: unknown): boolean {
  const name = /^mcp__.+?__(.+)$/.exec(tool)?.[1];
  if (!name) return false;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  // The first words may be the server's own name: stripe_list_orders, account_get_usage.
  const looks = words.findIndex((w) => LOOKS.has(w));
  // Looking for the words "drop table" in some documentation deletes nothing.
  const searches = words.some((w) => /^(?:search|find|lookup|docs?|documentation)$/.test(w));
  if (losesData(input, searches)) return true;
  const acts = words.findIndex((w) => TOOL_WORDS.has(w));
  return acts >= 0 && (looks < 0 || acts < looks);
}

/** Whether database commands that delete are in what a tool is given. For a search, only where a command belongs. */
function losesData(input: unknown, searches: boolean, key = '', depth = 0): boolean {
  if (typeof input === 'string')
    return (!searches || /sql|statement|command|script|code/i.test(key)) && DATA_LOSS.test(input);
  if (!input || typeof input !== 'object') return false;
  // Deeper than anything a person would write: not read, so asked.
  if (depth > 8) return true;
  return Object.entries(input).some(([k, v]) => losesData(v, searches, Array.isArray(input) ? key : k, depth + 1));
}

/** What Full auto still asks before, for any tool but my browser's: the one rule for the chats and for Claude's own hook. */
export function fullAutoAsks(tool: string, input: unknown): boolean {
  // My own tools (switchboard, lab) have rules of their own; an added server's tool is read by its name.
  return isDangerous(riskOf(input)) || (!/^mcp__(?:switchboard|lab|browser)__/.test(tool) && toolAsks(tool, input));
}

/** Whether what a click is on, by its own words, buys, pays, deletes or publishes. */
export function clickAsks(label: string): boolean {
  const said = (/"([^"]*)"/.exec(label)?.[1] ?? label).trim();
  // "View purchase history" only looks. "Review and pay" does not.
  if (/^(?:view|see|show|learn|about|how|browse|search|sort|filter)\b/i.test(said) && !/\band\b|[&+,]/i.test(said))
    return false;
  return (
    /\b(?:buy|pay|purchase|check ?out|place (?:your |my |the )?order|order now|donate|subscribe|transfer|withdraw|delete|publish|deploy)\b/i.test(
      said,
    ) || /^(?:post|tweet|repost|reply)(?: now| all)?$/i.test(said)
  );
}

/** The worst first: a command that does several things gets the first of these. */
const WORST: readonly Risk[] = [
  DELETES,
  DATA,
  REWRITES,
  DISCARDS,
  REMOTE_SCRIPT,
  ENCODED,
  SYSTEM,
  TOO_LONG,
  PUBLISHES,
  INSTALLS,
];

// ---- Reading a command ----

/** One program and what it is given. */
interface Step {
  words: string[];
  /** What stood before it: a pipe, an opening bracket, or anything else that ends a step. */
  after: '|' | '(' | ';';
}

/** What a command line is made of: its steps, what its $( ) and ` ` run, and the text it is fed. */
interface Line {
  steps: Step[];
  inner: string[];
  heredocs: { text: string; from: number }[];
  /** A quote that never closed: the rest was read as one word. */
  open: boolean;
}

/** From just after "$(", up to the bracket that closes it. */
function closing(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return text.length;
}

function read(text: string): Line {
  const line: Line = { steps: [], inner: [], heredocs: [], open: false };
  let step: Step = { words: [], after: ';' };
  let word: string | null = null;
  let waiting: { end: string; from: number }[] = [];
  const endWord = () => {
    if (word !== null) step.words.push(word);
    word = null;
  };
  const endStep = (after: Step['after']) => {
    endWord();
    if (step.words.length) line.steps.push(step);
    step = { words: [], after };
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if ((c === '\\' || c === '`') && (next === '\n' || (next === '\r' && text[i + 2] === '\n'))) {
      // A line that goes on.
      endWord();
      i += next === '\r' ? 2 : 1;
    } else if (c === '\\' && (next === '"' || next === "'" || next === ' ' || next === ';')) {
      word = (word ?? '') + next;
      i++;
    } else if (c === '@' && (next === "'" || next === '"') && /[\r\n]/.test(text[i + 2] ?? '')) {
      // PowerShell's text over several lines.
      const end = text.indexOf(`\n${next}@`, i + 2);
      word = (word ?? '') + text.slice(i + 2, end < 0 ? undefined : end);
      if (end < 0) line.open = true;
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      word = (word ?? '') + text.slice(i + 1, end < 0 ? undefined : end);
      if (end < 0) line.open = true;
      i = end < 0 ? text.length : end;
    } else if (c === '"') {
      word ??= '';
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '\\' && (text[j + 1] === '"' || text[j + 1] === '\\')) word += text[++j];
        else if (text[j] === '$' && text[j + 1] === '(') {
          // Inside quotes this still runs.
          const end = closing(text, j + 2);
          line.inner.push(text.slice(j + 2, end));
          j = end;
        } else word += text[j];
      }
      if (j >= text.length) line.open = true;
      i = j;
    } else if (c === '<' && next === '<' && text[i + 2] !== '<') {
      // The lines up to a word are text for this step, not commands.
      const m = /^<<-?\s*(["']?)([\w.-]+)\1/.exec(text.slice(i, i + 80));
      endWord();
      if (m) waiting.push({ end: m[2]!, from: line.steps.length });
      i += m ? m[0].length - 1 : 1;
    } else if (c === '\n' && waiting.length) {
      endStep(';');
      for (const { end, from } of waiting) {
        const at = i + 1;
        let stop = at;
        while (stop < text.length) {
          const eol = text.indexOf('\n', stop);
          const to = eol < 0 ? text.length : eol;
          if (text.slice(stop, to).trim() === end) break;
          stop = to + 1;
        }
        line.heredocs.push({ text: text.slice(at, stop), from });
        const eol = text.indexOf('\n', stop);
        i = eol < 0 ? text.length : eol;
      }
      waiting = [];
    } else if (c === '|') {
      endStep(next === '|' ? ';' : '|');
      if (next === '|' || next === '&') i++;
    } else if (c === '(') endStep('(');
    else if (c === ';' || c === '&' || c === '\n' || c === ')' || c === '`') endStep(';');
    else if ((c === '{' || c === '}') && word === null && (next === undefined || /[\s;]/.test(next))) endStep(';');
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endStep(';');
  return line;
}

// ---- What each program does ----

/** Words that run the command after them. */
const RUNS_NEXT = new Set(
  'sudo doas env xargs nice timeout stdbuf time nohup command exec builtin then do else if elif while until ! npx bunx pnpx'.split(
    ' ',
  ),
);
/** Their flags that take a value. */
const NEXT_VALUES = new Map<string, RegExp>([
  ['sudo', /^-[ugpCDhRTU]$/],
  ['doas', /^-[uC]$/],
  ['env', /^-[uCS]$/],
  ['xargs', /^-[adEILnPs]$/],
  ['nice', /^-n$/],
  ['timeout', /^-[ks]$/],
  ['npx', /^(?:-p|--package)$/],
]);

const nameOf = (word: string): string =>
  (word.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '');

/** The program a step runs, behind sudo, xargs, X=1 and the like, and what it is given. */
function program(words: readonly string[]): { name: string; args: string[] } | null {
  let i = 0;
  while (i < words.length) {
    const word = words[i]!;
    if (/^\w+=/.test(word)) {
      i++;
      continue;
    }
    const name = nameOf(word);
    if (!RUNS_NEXT.has(name)) return { name, args: words.slice(i + 1) };
    const takesValue = NEXT_VALUES.get(name);
    i++;
    while (i < words.length && words[i]!.startsWith('-')) i += takesValue?.test(words[i]!) ? 2 : 1;
    if (name === 'timeout') i++;
  }
  return null;
}

const has = (args: readonly string[], ...flags: string[]) => args.some((a) => flags.includes(a));
/** A one-letter flag, on its own or among others: -f, -fd. */
const letter = (args: readonly string[], l: string) => args.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(l));
/** The words that aren't flags. */
const plain = (args: readonly string[]) => args.filter((a) => !/^[-/]\w|^--/.test(a));

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh', 'eval', 'wsl', 'ssh']);
const FETCHES = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod']);
const RUNS_TEXT = new Set([...SHELLS, 'python', 'python3', 'py', 'node', 'perl', 'ruby', 'iex', 'invoke-expression']);
const DELETE_FILES = new Set(
  'rm rmdir rd del erase unlink shred srm trash rimraf remove-item ri clear-content clear-recyclebin truncate'.split(
    ' ',
  ),
);
const DATABASES = new Set('psql mysql mariadb sqlite3 sqlcmd mongosh mongo duckdb wrangler'.split(' '));
/** Database commands are read in the whole text: they may come through a pipe or a file. */
const DATA_LOSS =
  /\b(?:drop\s+(?:table|database|schema|index|view|collection)\b|truncate\s+(?:table\s+)?["'`[\w]|delete\s+from\b|dropDatabase\b)/i;
const PACKAGES = new Set('pip pip3 pipx uv gem cargo go brew winget choco scoop apt apt-get dnf yum snap'.split(' '));

function gitRisk(args: readonly string[]): Risk | null {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-'))
    i += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]!) ? 2 : 1;
  const rest = args.slice(i + 1);
  const flags = rest.includes('--') ? rest.slice(0, rest.indexOf('--')) : rest;
  const force = has(flags, '--force') || letter(flags, 'f');
  const dry = has(flags, '--dry-run');
  switch (args[i]) {
    case 'push':
      if (dry || letter(flags, 'n')) return null;
      return force ||
        letter(flags, 'd') ||
        has(flags, '--delete', '--mirror', '--prune') ||
        flags.some((a) => a.startsWith('--force') || /^[+:]\S/.test(a))
        ? REWRITES
        : PUBLISHES;
    case 'clean':
      return dry || letter(flags, 'n') ? null : DELETES;
    case 'rm':
      return dry || letter(flags, 'n') || has(flags, '--cached') ? null : DELETES;
    case 'reset':
      return has(flags, '--hard', '--merge', '--keep') ? DISCARDS : null;
    case 'restore': {
      const staged = has(flags, '--staged') || letter(flags, 'S');
      return staged && !has(flags, '--worktree') && !letter(flags, 'W') ? null : DISCARDS;
    }
    case 'checkout': {
      if (force || rest.includes('--') || has(rest, '.')) return DISCARDS;
      if (letter(flags, 'B')) return DISCARDS;
      // One name can be a branch or a file, and a file loses its changes: a file is what looks like one.
      const names = plain(flags);
      if (names.length === 1 && /[\\*]|^\.{1,2}\/|\/$|\.(?=\w*[a-z])\w{1,10}$/i.test(names[0]!)) return DISCARDS;
      // Two names are a commit and a file, unless a branch is made or followed.
      return !letter(flags, 'b') && !has(flags, '--orphan', '--track', '-t') && names.length > 1 ? DISCARDS : null;
    }
    case 'switch':
      return force || has(flags, '--discard-changes', '--force-create') || letter(flags, 'C') ? DISCARDS : null;
    case 'branch':
      return force || letter(flags, 'D') ? DISCARDS : null;
    case 'stash':
      return has(rest.slice(0, 1), 'drop', 'clear') ? DISCARDS : null;
    case 'worktree':
      return rest[0] === 'remove' ? DISCARDS : null;
    case 'reflog':
      return has(rest.slice(0, 1), 'expire', 'delete') ? DISCARDS : null;
    case 'update-ref':
      return letter(flags, 'd') ? DISCARDS : null;
    case 'filter-branch':
    case 'filter-repo':
      return DISCARDS;
    default:
      return null;
  }
}

/** Whether curl or PowerShell's web commands send a file, or what they were piped, to somewhere that isn't this PC. */
function sendsOut(name: string, args: readonly string[]): boolean {
  const where = args.filter((a) => /^(?:https?:\/\/|[\w-]+(?:\.[\w-]+)*(?::\d+)?(?:\/|$))/i.test(a) && /[.:/]/.test(a));
  const here = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;
  const urls = args.filter((a) => /^https?:\/\//i.test(a));
  if (urls.length ? urls.every((u) => here.test(u)) : where.some((u) => here.test(u))) return false;
  if (name === 'curl')
    return args.some(
      (a, i) =>
        /^(?:-T.*|--upload-file(?:=.*)?)$/.test(a) ||
        (/^(?:-d|-F|--data|--data-\w+|--form|--json)$/.test(a) && /^(?:[^=]*=)?[@<]/.test(args[i + 1] ?? '')) ||
        /^(?:-d|-F|--data(?:-\w+)?=|--form=|--json=)(?:[^=]*=)?[@<]/.test(a),
    );
  if (name === 'wget') return args.some((a) => /^--(?:post|body)-file/.test(a));
  return args.some((a) => /^-infile$/i.test(a));
}

/** Whether a cloud command copies something out of this PC, or puts something live. A copy that comes in is not that. */
function cloudSends(args: readonly string[]): boolean {
  const given = args.filter((a) => !a.startsWith('-'));
  if (given.some((a) => /^(?:deploy|publish|upload|mv|move)$/.test(a))) return true;
  const at = given.findIndex((a) => /^(?:cp|copy|copyto|sync|rsync)$/.test(a));
  if (at < 0) return false;
  const far = (a: string | undefined) => a !== undefined && /^[^/\\]{2,}:/.test(a);
  const [from, to] = [given[at + 1], given[at + 2]];
  // Only what is plainly "from there to here"; anything unclear counts as going out.
  return !(far(from) && to !== undefined && !far(to) && /^(?:\.{0,2}[\\/]|\.{1,2}$|[a-z]:[\\/])/i.test(to));
}

function programRisk(name: string, args: readonly string[]): Risk | null {
  const words = plain(args);
  const [first, second] = words;
  const lower = args.map((a) => a.toLowerCase());
  if (DELETE_FILES.has(name)) return has(lower, '-whatif', '--help') ? null : DELETES;
  if (name.startsWith('mkfs')) return DATA;
  if (PACKAGES.has(name))
    return has(words.slice(0, 2), 'publish') && !has(args, '--dry-run')
      ? PUBLISHES
      : has(words.slice(0, 2), 'install', 'add')
        ? INSTALLS
        : null;
  if (FETCHES.has(name)) return sendsOut(name, args) ? PUBLISHES : null;
  switch (name) {
    case 'git':
      return gitRisk(args);
    case 'aws':
    case 'gcloud':
    case 'gsutil':
    case 'az':
    case 'rclone':
      if (has(lower, '--dryrun', '--dry-run')) return null;
      if (words.some((a) => /^(?:rm|rb|delete|purge|deletefile|terminate)(?:-|$)/.test(a))) return DATA;
      return cloudSends(args) ? PUBLISHES : null;
    case 'find':
    case 'fd':
      return has(args, '-delete') ? DELETES : null;
    case 'rsync':
      if (has(args, '--dry-run') || letter(args, 'n')) return null;
      if (args.some((a) => a.startsWith('--delete'))) return DELETES;
      // The last one is where it goes: host:path is another computer, C:\path is not.
      return /^[^/\\]{2,}:/.test(args.filter((a) => !a.startsWith('-')).at(-1) ?? '') ? PUBLISHES : null;
    case 'robocopy':
      return has(lower, '/mir', '/purge') && !has(lower, '/l') ? DELETES : null;
    case 'dd':
      return args.some((a) => a.startsWith('of=')) ? DATA : null;
    case 'format':
      return args.some((a) => /^[a-z]:$/i.test(a)) ? DATA : null;
    case 'diskpart':
    case 'format-volume':
    case 'clear-disk':
    case 'dropdb':
      return DATA;
    case 'docker':
    case 'podman':
    case 'docker-compose':
      if (has(words.slice(0, 2), 'rm', 'rmi', 'prune')) return DATA;
      if (words.slice(0, 2).includes('down')) return has(args, '-v', '--volumes') ? DATA : null;
      return first === 'push' || second === 'push' ? PUBLISHES : null;
    case 'kubectl':
    case 'helm':
      return has(words.slice(0, 1), 'delete', 'uninstall') && !args.some((a) => a.startsWith('--dry-run'))
        ? DATA
        : null;
    case 'terraform':
    case 'tofu':
    case 'pulumi':
      if (first === 'destroy' || has(args, '-destroy', '--destroy')) return DATA;
      return first === 'apply' || (name === 'pulumi' && first === 'up') ? PUBLISHES : null;
    case 'prisma':
      return first === 'migrate' && second === 'reset' ? DATA : null;
    case 'reg':
      return has(lower.slice(0, 1), 'add', 'delete', 'import') ? SYSTEM : null;
    case 'schtasks':
      return has(lower, '/create', '/delete', '/change') ? SYSTEM : null;
    case 'netsh':
      return has(lower, 'set', 'add', 'delete', 'reset') ? SYSTEM : null;
    case 'icacls':
      return lower.some((a) => /^\/(?:grant|deny|remove|reset|setowner|inheritance|restore)/.test(a)) ? SYSTEM : null;
    case 'shutdown':
    case 'reboot':
    case 'restart-computer':
    case 'stop-computer':
    case 'bcdedit':
    case 'takeown':
    case 'set-executionpolicy':
    case 'setx':
      return SYSTEM;
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun':
      if (has(args, '--dry-run')) return null;
      if (has(words.slice(0, 2), 'publish', 'unpublish')) return PUBLISHES;
      // A script of the project's own that says so by its name: npm run deploy, yarn release:prod.
      if (words.slice(0, 2).some((w) => /^(?:deploy|release|publish)(?::|$)/.test(w))) return PUBLISHES;
      return has(words.slice(0, 1), 'install', 'i', 'add') && second !== undefined ? INSTALLS : null;
    case 'dart':
    case 'flutter':
      return words.includes('publish') && !letter(args, 'n') && !has(args, '--dry-run') ? PUBLISHES : null;
    case 'twine':
      return first === 'upload' ? PUBLISHES : null;
    case 'gh':
      if (second === 'delete' && has(words.slice(0, 1), 'repo', 'release', 'gist')) return DATA;
      if (first === 'api') {
        const how = args.findIndex((a) => a === '-X' || a === '--method');
        const verb = (how >= 0 ? args[how + 1] : args.find((a) => /^(?:-X|--method=)\w/.test(a)))?.replace(
          /^(?:-X|--method=)/,
          '',
        );
        if (/^delete$/i.test(verb ?? '')) return DATA;
        if (verb ? !/^get$/i.test(verb) : has(args, '-f', '-F', '--field', '--raw-field', '--input')) return PUBLISHES;
        return null;
      }
      if (has(words.slice(0, 1), 'gist', 'repo') && has([second ?? ''], 'create', 'edit')) return PUBLISHES;
      return (first === 'release' && has([second ?? ''], 'create', 'upload', 'edit')) ||
        (first === 'pr' && has([second ?? ''], 'create', 'merge', 'comment')) ||
        (first === 'issue' && has([second ?? ''], 'create', 'comment'))
        ? PUBLISHES
        : null;
    case 'wrangler':
    case 'vercel':
    case 'netlify':
    case 'fly':
    case 'flyctl':
    case 'firebase':
    case 'railway':
      return (has(words.slice(0, 2), 'deploy') || has(args, '--prod')) && !has(args, '--dry-run') ? PUBLISHES : null;
    case 'scp':
    case 'sftp':
      return PUBLISHES;
    case 'pacman':
      return args.some((a) => /^-S(?!s|i)/.test(a)) ? INSTALLS : null;
    case 'install-module':
    case 'install-package':
    case 'msiexec':
      return INSTALLS;
    default:
      return null;
  }
}

/** Where the first word that is neither a flag nor a flag's value stands; past the end when there is none. */
function afterFlags(args: readonly string[], takesValue: RegExp, from = 0): number {
  let i = from;
  while (i < args.length && args[i]!.startsWith('-') && args[i] !== '--') i += takesValue.test(args[i]!) ? 2 : 1;
  return i;
}

/** ssh's flags that take a value, also at the end of a group: -i key, -tp 22. */
const SSH_VALUES = /^-[46AaCfGgKkMNnqsTtVvXxYy]*[BbcDEeFIiJLlmOopQRSWw]$/;
const EXEC_VALUES =
  /^(?:-[dit]*[euwcn]|--(?:env|env-file|user|workdir|detach-keys|index|preserve-fds|container|namespace|context|cluster|kubeconfig|filename|pod-running-timeout|request-timeout))$/;
const WSL_VALUES = /^(?:-[du]|--(?:distribution|distribution-id|user|cd|shell-type))$/;
const POWERSHELL_VALUES =
  /^-(?:ex\w*|ep|w|wi\w*|wd|wo\w*|version|inputformat|outputformat|configurationname|custompipename|settingsfile|psconsolefile)$/i;
const isPowerShell = (name: string) => name === 'powershell' || name === 'pwsh';

/** PowerShell's -EncodedCommand, however short it is written (-e, -enc, -ec): nobody can read what it runs. */
const isEncoded = (args: readonly string[]) => {
  // What comes after -Command or -File is the command's or the script's own.
  const own = args.findIndex((a) => /^[-/](?:c|command|commandwithargs|f|file)$/i.test(a));
  return (own < 0 ? args : args.slice(0, own)).some((a) => {
    const flag = /^[-/](\w+)$/.exec(a)?.[1]?.toLowerCase();
    return flag !== undefined && (flag === 'ec' || 'encodedcommand'.startsWith(flag));
  });
};

/** The command a program is handed to run, in words: after -c, -exec, a host, a container. */
function handedOn(name: string, args: readonly string[]): string | string[] | null {
  if (name === 'find' || name === 'fd') {
    const at = args.findIndex((a) => /^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(a));
    return at < 0 ? null : args.slice(at + 1);
  }
  if (/^(?:docker|podman|docker-compose|kubectl)$/.test(name) && args.includes('exec')) {
    const rest = args.slice(args.indexOf('exec') + 1);
    // kubectl takes flags after the pod too, and its command stands after "--".
    if (name === 'kubectl' && rest.includes('--')) return rest.slice(rest.indexOf('--') + 1);
    return rest.slice(afterFlags(rest, EXEC_VALUES) + 1).filter((a, i) => i > 0 || a !== '--');
  }
  if (!SHELLS.has(name)) return null;
  if (name === 'eval') return args.join(' ');
  if (name === 'ssh') {
    // ssh [flags] host [flags] command
    let host = afterFlags(args, SSH_VALUES);
    if (args[host] === '--') host++;
    const at = afterFlags(args, SSH_VALUES, host + 1);
    return args.slice(args[at] === '--' ? at + 1 : at).join(' ');
  }
  if (name === 'wsl') {
    const rest = args.filter((a, i) => i > 0 || a !== '~');
    const at = afterFlags(rest, WSL_VALUES);
    return rest.slice(rest[at] === '--' ? at + 1 : at).join(' ');
  }
  const at = args.findIndex((a) => (name === 'cmd' ? /^\/[ck]$/i : /^-(?:\w*c|command|commandwithargs)$/i).test(a));
  if (at >= 0) return args.slice(at + 1).join(' ');
  return isPowerShell(name) ? plain(args.slice(afterFlags(args, POWERSHELL_VALUES))).join(' ') : null;
}

/** Commands inside commands are followed this far. */
const DEPTH = 5;

function risksIn(text: string, found: Set<Risk>, depth: number): void {
  let line = read(text);
  // A quote that never closes: what looked like text may be commands, so it is read without quotes.
  if (line.open) line = read(text.replace(/["']/g, ' '));
  const deeper = (t: string) => {
    if (depth < DEPTH && t.trim()) risksIn(t, found, depth + 1);
  };
  let last: string | null = null;
  let fetched = false;
  const names: (string | null)[] = [];
  for (const { words, after } of line.steps) {
    const p = program(words);
    names.push(p?.name ?? null);
    if (after !== '|') fetched = false;
    if (p) {
      const risk = programRisk(p.name, p.args);
      if (risk) found.add(risk);
      if (isPowerShell(p.name) && isEncoded(p.args)) found.add(ENCODED);
      if (DATABASES.has(p.name) && DATA_LOSS.test(text)) found.add(DATA);
      const on = handedOn(p.name, p.args);
      if (Array.isArray(on)) {
        const inner = program(on);
        const r = inner && programRisk(inner.name, inner.args);
        if (r) found.add(r);
        if (inner && DATABASES.has(inner.name) && DATA_LOSS.test(text)) found.add(DATA);
        if (inner && isPowerShell(inner.name) && isEncoded(inner.args)) found.add(ENCODED);
        const shell = inner && handedOn(inner.name, inner.args);
        if (typeof shell === 'string') deeper(shell);
      } else if (on) deeper(on);
      // What was fetched is run: curl ... | sh, iex (irm ...), bash <(curl ...).
      if (fetched && RUNS_TEXT.has(p.name) && !p.args.some((a) => /^-(?:c|m|e)$/.test(a) || /\.\w+$/.test(a)))
        found.add(REMOTE_SCRIPT);
      if (FETCHES.has(p.name)) {
        if (after === '(' && last && RUNS_TEXT.has(last)) found.add(REMOTE_SCRIPT);
        fetched = true;
      }
    }
    last = p?.name ?? null;
  }
  for (const t of line.inner) {
    const p = program(read(t).steps[0]?.words ?? []);
    if (p && FETCHES.has(p.name) && names.some((n) => n && RUNS_TEXT.has(n))) found.add(REMOTE_SCRIPT);
    deeper(t);
  }
  // Text fed to a shell runs; fed to anything else it is only text.
  for (const h of line.heredocs) if (names.slice(h.from).some((n) => n && SHELLS.has(n))) deeper(h.text);
}

export function commandOf(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const c = (input as { command?: unknown }).command;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.map((x) => (/\s/.test(String(x)) ? `'${String(x).replaceAll("'", ' ')}'` : String(x))).join(' ');
}

/** Longer than any command a person can check: read up to here, and said so past it. */
const READ = 200_000;

export function riskOf(input: unknown): Risk | null {
  const whole = commandOf(input);
  if (!whole.trim()) return null;
  const command = whole.slice(0, READ);
  const found = new Set<Risk>();
  if (whole.length > READ) found.add(TOO_LONG);
  risksIn(command, found, 0);
  return WORST.find((r) => found.has(r)) ?? null;
}
