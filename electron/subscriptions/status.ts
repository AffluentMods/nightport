// Whether Claude Code, Codex and Antigravity (Gemini) are installed and signed in, asked of their
// own CLIs. Nightport never reads their credential files; it runs their official status commands.
import { runProgram } from '../programs';
import type { ProviderStatus } from '../shared/types';
import { SIGN_IN } from '../providers/status';
import { KeptRun } from '../store/kept-run';
import { AGY } from './antigravity';
import { programCommand as command, type CliPrograms } from './exe';

const CLAUDE_MISSING = "Claude Code isn't installed.";
const CODEX_MISSING = "Codex isn't installed.";

/** How long what a CLI said counts for whoever asks next: one page can ask for each team and each account. */
const KEEP_MS = 15_000;

const run = async (exe: string, argv: string[], env?: NodeJS.ProcessEnv) => {
  const [file, args] = command(exe, argv);
  const { error, stdout, stderr } = await runProgram(file, args, { timeout: 15_000, env });
  const code = !error ? 0 : typeof error.code === 'number' ? error.code : 1;
  return { code, out: `${stdout}${stderr}`.trim() };
};

/** What one CLI said about one sign-in; `exe` is null when it isn't installed. */
type Said = { exe: string; code: number; out: string } | { exe: null };

/** The CLIs' own answers, each asked once for everybody. A folder of null is the sign-in the CLI has for itself. */
function answers(programs: CliPrograms) {
  const kept = new KeptRun<Said>(KEEP_MS);
  // Each time the program is looked for too, so one just installed or removed shows.
  const ask = (key: string, find: () => Promise<string | null>, argv: string[], env?: NodeJS.ProcessEnv) =>
    kept.get(key, async (): Promise<Said> => {
      const exe = await find();
      return exe === null ? { exe } : { exe, ...(await run(exe, argv, env)) };
    });
  return {
    claude: (folder: string | null) =>
      ask(
        `claude ${folder ?? ''}`,
        () => programs.claude.again(),
        ['auth', 'status'],
        folder ? { ...process.env, CLAUDE_CONFIG_DIR: folder } : undefined,
      ),
    codex: (folder: string | null) =>
      ask(
        `codex ${folder ?? ''}`,
        () => programs.codex.again(),
        ['login', 'status'],
        folder ? { ...process.env, CODEX_HOME: folder } : undefined,
      ),
    agy: () => ask('agy', () => AGY.again(), ['--version']),
    forget: () => kept.forget(),
  };
}
type Answers = ReturnType<typeof answers>;

/**
 * Whether Claude Code is signed in with the sign-in kept in this folder (null: its own, the
 * `claude` command's). Claude Code answers; Nightport never reads the sign-in itself.
 */
async function claudeAccountStatus(
  ask: Answers,
  folder: string | null,
): Promise<{ signedIn: boolean; detail: string }> {
  const r = await ask.claude(folder);
  if (r.exe === null) return { signedIn: false, detail: CLAUDE_MISSING };
  try {
    const s = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { loggedIn?: boolean; authMethod?: string };
    return s.loggedIn
      ? { signedIn: true, detail: `Signed in (${s.authMethod ?? 'unknown method'})` }
      : { signedIn: false, detail: 'Not signed in' };
  } catch {
    return { signedIn: false, detail: r.out.split('\n')[0] || 'Unknown' };
  }
}

async function claudeStatus(ask: Answers): Promise<ProviderStatus> {
  const r = await ask.claude(null);
  if (r.exe === null) return { id: 'claude', ok: false, detail: CLAUDE_MISSING, signIn: SIGN_IN.claude };
  const { exe } = r;
  try {
    const s = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { loggedIn?: boolean; authMethod?: string };
    return s.loggedIn
      ? {
          id: 'claude',
          ok: true,
          detail: `Signed in (${s.authMethod ?? 'unknown method'})`,
          signIn: SIGN_IN.claude,
          path: exe,
        }
      : { id: 'claude', ok: false, detail: 'Not signed in', signIn: SIGN_IN.claude, path: exe };
  } catch {
    return { id: 'claude', ok: false, detail: r.out.split('\n')[0] || 'Unknown', signIn: SIGN_IN.claude };
  }
}

async function codexStatus(ask: Answers): Promise<ProviderStatus> {
  const r = await ask.codex(null);
  if (r.exe === null) return { id: 'codex', ok: false, detail: CODEX_MISSING, signIn: SIGN_IN.codex };
  const { exe } = r;
  const first = r.out.split('\n').find(Boolean) ?? '';
  return r.code === 0
    ? { id: 'codex', ok: true, detail: first || 'Signed in', signIn: SIGN_IN.codex, path: exe }
    : { id: 'codex', ok: false, detail: first || 'Not signed in', signIn: SIGN_IN.codex, path: exe };
}

/** Whether Codex is signed in with the sign-in kept in this CODEX_HOME (null: its own). Codex answers. */
async function codexAccountStatus(ask: Answers, folder: string | null): Promise<{ signedIn: boolean; detail: string }> {
  const r = await ask.codex(folder);
  if (r.exe === null) return { signedIn: false, detail: CODEX_MISSING };
  const first = r.out.split('\n').find(Boolean) ?? '';
  return r.code === 0
    ? { signedIn: true, detail: first || 'Signed in' }
    : { signedIn: false, detail: first || 'Not signed in' };
}

/** Antigravity's CLI for Gemini: installed and its version; the sign-in is agy's own, checked on the first message. */
async function geminiStatus(ask: Answers): Promise<ProviderStatus> {
  const r = await ask.agy();
  if (r.exe === null)
    return { id: 'gemini', ok: false, detail: "Antigravity CLI isn't installed.", signIn: SIGN_IN.gemini };
  const { exe } = r;
  const first = r.out.split('\n').find(Boolean) ?? '';
  return r.code === 0
    ? {
        id: 'gemini',
        ok: true,
        detail: `Antigravity CLI ${first.replace(/^agy\s*/i, '')} (sign-in is checked on the first message)`.trim(),
        signIn: SIGN_IN.gemini,
        path: exe,
      }
    : { id: 'gemini', ok: false, detail: first || "Antigravity CLI didn't start.", signIn: SIGN_IN.gemini, path: exe };
}

/** The three subscription models' checks, run with the programs this build uses. */
export function cliStatuses(programs: CliPrograms) {
  const ask = answers(programs);
  return {
    /** In Settings' order. */
    statuses: (): Promise<ProviderStatus[]> => Promise.all([claudeStatus(ask), codexStatus(ask), geminiStatus(ask)]),
    accountStatus: (folder: string | null) => claudeAccountStatus(ask, folder),
    codexAccountStatus: (folder: string | null) => codexAccountStatus(ask, folder),
    /** The CLIs are asked again from now on: a sign-in may have changed. */
    forgetStatuses: () => ask.forget(),
  };
}
