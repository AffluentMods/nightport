// The three programs people sign in with, as each really behaves (tried 31 December 2026 in an empty home: Claude Code
// 2.1, Codex 0.180, Antigravity 1.6): how to ask it whether somebody is signed in, how to start its sign-in, what it
// prints, and how to ask it one short question. No Electron imports.
import { agyArgs, userLine } from '../subscriptions/antigravity';
import type { AiReady, SignInAi } from '../shared/sign-in';

/** What a program said and how it ended; `code` is null when it was ended. */
export interface Said {
  code: number | null;
  out: string;
  err: string;
}

export interface AiProgram {
  /** Where an added account keeps its sign-in, as the program is told. Antigravity has one sign-in only. */
  folderVar: string | null;
  status: string[];
  ready(said: Said): AiReady;
  signIn: string[];
  /** The printed link finishes by itself on this computer. Claude's leads to a page with a code instead. */
  linkFinishes: boolean;
  /** Where its sign-in page may be. Any other address it prints is not opened or copied. */
  hosts: readonly string[];
  /** Asked whether this computer reaches the AI. Any answer will do. */
  reach: string;
  hello(model: string | null): { args: string[]; extra: string[]; input: string };
  /** The answer, or what went wrong in the program's own words. */
  answer(said: Said): { answer: string } | { error: string };
}

export const HELLO =
  'Say hello in one short, friendly sentence, and ask what we shall make first. Plain words only, and use no tools.';

type Json = Record<string, unknown>;
const lines = (out: string): Json[] =>
  out.split(/\r?\n/).flatMap((l) => {
    if (!l.trim().startsWith('{')) return [];
    try {
      return [JSON.parse(l) as Json];
    } catch {
      return [];
    }
  });
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The end of what it said: a program that fails says why last. */
const tail = (said: Said) => `${said.out}\n${said.err}`.trim().slice(-2000) || `exit code ${said.code}`;

/** A program that doesn't know the question is from before it could be asked. */
const unknownCommand = (said: string) =>
  /unknown (command|option|flag)|unrecogni[sz]ed|unexpected argument|flag provided but not defined/i.test(said);

export const AI_PROGRAMS: Record<SignInAi, AiProgram> = {
  claude: {
    folderVar: 'CLAUDE_CONFIG_DIR',
    status: ['auth', 'status'],
    ready: ({ out, err, code }) => {
      const at = out.indexOf('{');
      try {
        const loggedIn = at < 0 ? undefined : (JSON.parse(out.slice(at)) as Json).loggedIn;
        if (typeof loggedIn === 'boolean') return loggedIn ? 'ready' : 'sign-in';
      } catch {
        // Not the answer it gives to this question.
      }
      return code !== null && unknownCommand(`${out}${err}`) ? 'too-old' : 'unsure';
    },
    signIn: ['auth', 'login'],
    linkFinishes: false,
    hosts: ['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com'],
    reach: 'https://api.anthropic.com/',
    hello: (model) => ({
      args: ['-p', '--output-format', 'json', '--max-turns', '1', ...(model ? ['--model', model] : [])],
      // Leaves no conversation behind, and starts nothing of the person's own (hooks, tool servers).
      extra: ['--tools', '', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', ''],
      input: HELLO,
    }),
    answer: (said) => {
      const r = lines(said.out).findLast((l) => l.type === 'result');
      if (!r) return { error: tail(said) };
      if (r.is_error === true || !text(r.result).trim())
        return { error: [r.api_error, r.api_error_status, r.api_error_type, r.result].filter(Boolean).join(' ') };
      return { answer: text(r.result) };
    },
  },
  codex: {
    folderVar: 'CODEX_HOME',
    status: ['login', 'status'],
    ready: ({ out, err, code }) =>
      code === 0
        ? 'ready'
        : /not logged in/i.test(`${out}${err}`)
          ? 'sign-in'
          : code !== null && unknownCommand(`${out}${err}`)
            ? 'too-old'
            : 'unsure',
    signIn: ['login'],
    linkFinishes: true,
    hosts: ['auth.openai.com', 'chatgpt.com'],
    reach: 'https://chatgpt.com/',
    hello: (model) => ({
      args: ['exec', '--json', '--skip-git-repo-check', '-s', 'read-only', ...(model ? ['-m', model] : []), '-'],
      extra: ['--ephemeral'],
      input: HELLO,
    }),
    answer: (said) => {
      const all = lines(said.out);
      const answer = all.map((l) => obj(l.item)).findLast((i) => i.type === 'agent_message' && text(i.text).trim());
      if (answer) return { answer: text(answer.text) };
      const failed = all.findLast((l) => l.type === 'turn.failed' || l.type === 'error');
      return { error: text(obj(failed?.error).message) || text(failed?.message) || tail(said) };
    },
  },
  gemini: {
    folderVar: null,
    status: ['login', '--status'],
    ready: ({ out, err, code }) =>
      code === 0
        ? 'ready'
        : /not signed in/i.test(`${out}${err}`)
          ? 'sign-in'
          : code !== null && unknownCommand(`${out}${err}`)
            ? 'too-old'
            : 'unsure',
    signIn: ['login'],
    linkFinishes: true,
    hosts: ['accounts.google.com', 'antigravity.google'],
    reach: 'https://oauth2.googleapis.com/',
    // Its model names carry an effort that only its own list tells (resolveAgyModel): its default says hello.
    hello: () => ({ args: agyArgs({}), extra: [], input: userLine(HELLO) }),
    answer: (said) => {
      const r = obj(lines(said.out).findLast((l) => l.event === 'result')?.result);
      if (text(r.status) === 'SUCCESS' && text(r.response).trim()) return { answer: text(r.response) };
      return { error: [text(r.error), said.err.trim().slice(-2000)].filter(Boolean).join(' ') || tail(said) };
    },
  },
};

/** The colors and moves a terminal would act on, and the links inside them. */
// oxlint-disable-next-line no-control-regex
const TERMINAL = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
export const plain = (said: string) => said.replace(TERMINAL, '');

/** The sign-in page in what a program printed so far; only one that is printed whole, at its maker's own address. */
export function signInLink(said: string, hosts: readonly string[]): string | null {
  for (const [, found] of plain(said).matchAll(/(https:\/\/[^\s"'<>]+)(?=\s)/g)) {
    try {
      const url = new URL(found!);
      if (hosts.includes(url.hostname) && !url.port && !url.username && !url.password) return url.href;
    } catch {
      // Not an address.
    }
  }
  return null;
}

/** It waits for a code now (agy without a browser; Claude says "if prompted" each time, so that isn't one). */
export const asksForCode = (said: string) => /paste the authorization code/i.test(plain(said));
