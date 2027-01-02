// Signing in to an AI, the hello that proves it answers, and adding a key: what the window is told. One service for
// the first start and for Settings; the work is in electron/sign-in. No runtime imports.
import type { Connection } from './profiles';
import type { System } from './system-words';

/** The AIs a person signs in to with an account. Their own programs do it; Nightport never sees the login. */
export const SIGN_IN_AIS = ['claude', 'codex', 'gemini'] as const;
export type SignInAi = (typeof SIGN_IN_AIS)[number];

/** What people call them. */
export const SIGN_IN_NAMES: Record<SignInAi, string> = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' };

/**
 * The makers' own one-line installers, as their pages give them. Shown to be copied and run by the person: Nightport
 * never runs one itself.
 */
export const INSTALL_LINES: Record<SignInAi, Record<'windows' | 'other', string>> = {
  claude: {
    windows: 'irm https://claude.ai/install.ps1 | iex',
    other: 'curl -fsSL https://claude.ai/install.sh | bash',
  },
  codex: {
    windows: 'irm https://chatgpt.com/codex/install.ps1 | iex',
    other: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  gemini: {
    windows: 'irm https://antigravity.google/cli/install.ps1 | iex',
    other: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  },
};

export const installLine = (ai: SignInAi, system: System): string =>
  INSTALL_LINES[ai][system === 'windows' ? 'windows' : 'other'];

/**
 * How an AI stands on this computer. `missing`: its program isn't here. `too-old`: the program can't say. `unsure`:
 * the program is here and gave no clear answer; a hello finds out.
 */
export type AiReady = 'ready' | 'sign-in' | 'missing' | 'too-old' | 'unsure';

/** Why an AI doesn't answer, or a sign-in didn't finish. */
export type AiCause =
  | 'not-signed-in'
  | 'used-up'
  | 'no-network'
  /** Only a key: the company was asked, and said nothing in time. */
  | 'too-slow'
  | 'missing'
  | 'too-old'
  /** The account is fine, and this isn't part of it. */
  | 'not-included'
  /** Only a sign-in: the company's page said no, or the person did. */
  | 'refused'
  /** Only a sign-in: the code from the page was not accepted. */
  | 'wrong-code'
  /** Only a sign-in: nobody finished it in time. The page was closed, say. */
  | 'time-up'
  /** Only a key. */
  | 'key-refused'
  | 'unknown';

/** What the one button does. `get-program` and `update-program` open `page` (aiSignIn.openPage). */
export type AiStep =
  | 'sign-in'
  | 'sign-in-again'
  | 'try-again'
  | 'get-program'
  | 'update-program'
  | 'other-ai'
  | 'free-ai'
  | 'check-key';

/** One cause in plain words, and the one button that helps. */
export interface AiProblem {
  cause: AiCause;
  title: string;
  text: string;
  step: AiStep;
  button: string;
}

export type SignInState = 'idle' | 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled';

export interface SignInStatus {
  ai: SignInAi;
  /** Which of my accounts on it (Settings); null is the program's own. */
  account: string | null;
  state: SignInState;
  /** When it was started (ms since 1970), for the time so far. */
  since: number | null;
  /** The program gave a link, so Copy the link has something to copy. The link itself stays in the main process. */
  hasLink: boolean;
  /** The page shows a code that has to come back here: show a field for it (aiSignIn.giveCode). */
  wantsCode: boolean;
  /** It was signed in before anybody did anything. */
  already: boolean;
  /** Only when `failed`. */
  problem: AiProblem | null;
}

export type HelloResult = { ok: true; answer: string; ms: number } | { ok: false; problem: AiProblem };

/** A hello goes to an AI I sign in to, a model that runs on a key (its profile), or the free local AI. */
export type HelloInput = { ai: SignInAi; account?: string | null } | { profile: string } | { freeAi: true };

export type AddKeyResult =
  | {
      ok: true;
      connection: Connection;
      /** Whose key it is: "Anthropic". */
      owner: string;
      /** The model to begin with, and every other it can use. Empty when the key was kept without a test. */
      suggested: string | null;
      models: { id: string; name: string }[];
      /** This key was here already: nothing was added. */
      already: boolean;
    }
  | {
      ok: false;
      /** `whose`: its form doesn't say; ask, and send it again with `kind`. */
      why: 'not-a-key' | 'whose' | 'failed';
      problem: AiProblem;
      /** The key may well be right (no network): "Keep it anyway" is fair, with `untested`. */
      mayKeep: boolean;
    };
