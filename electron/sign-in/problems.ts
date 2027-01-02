// Why an AI doesn't answer or a sign-in didn't finish, told from what its program said. What the program said itself
// is never shown or logged: it can carry a code or a name. No Electron imports.
import { type AiCause, type AiProblem, SIGN_IN_NAMES, type SignInAi } from '../shared/sign-in';

/** In this order: "limit" and "log in" are in many sentences that are about something else. */
const SIGNS: readonly (readonly [AiCause, RegExp])[] = [
  [
    'too-old',
    /(needs|requires?) an? (update|newer version)|requires? a newer version|version .{0,40}(no longer|not) supported|please (update|upgrade) (claude code|codex|antigravity|agy|your (cli|client))|unsupported client/i,
  ],
  [
    'no-network',
    /ENOTFOUND|ECONN(REFUSED|RESET|ABORTED)|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|lookup address information|no such host|dial tcp|network (is )?(unreachable|error)|unable to connect|connection error|fetch failed|error sending request|internet connection|dns error/i,
  ],
  [
    'not-included',
    /not (available|included|supported|eligible|enabled)[^.]{0,40}\b(plan|account|region|country|organi[sz]ation)|(account|plan|organi[sz]ation)[^.]{0,40}(not have access|doesn.t (have|include|allow)|does not (have|include|allow)|not eligible|isn.t eligible)|requires? (an? )?[^.]{0,30}(subscription|paid plan|pro or max)|model_not_found|may not exist or you may not have access/i,
  ],
  [
    'used-up',
    /usage limit|(hit|reached|exceeded) your [^.]{0,30}limit|limit reached|rate.?limit|too many requests|quota|RESOURCE_EXHAUSTED|credit balance|insufficient_quota|billing|out of credits?|\b429\b/i,
  ],
  [
    'not-signed-in',
    /not (logged|signed) in|no_credential|please (log|sign) ?in|run \S*\s?\/?login|authenticat|unauthori[sz]ed|invalid api key|token (has )?(expired|been revoked)|expired token|refresh token|\b401\b/i,
  ],
];

export const causeOf = (said: string): AiCause => SIGNS.find(([, form]) => form.test(said))?.[0] ?? 'unknown';

/** The same for a sign-in that ended with a no: there "not signed in" says nothing, and two more things happen. */
export function signInCause(said: string): AiCause {
  if (/code wasn.t accepted|invalid (authorization )?code|malformed auth code|invalid_grant/i.test(said))
    return 'wrong-code';
  if (/access_denied|access denied|said no|cancell?ed/i.test(said)) return 'refused';
  const cause = causeOf(said);
  return cause === 'not-signed-in' || cause === 'used-up' ? 'unknown' : cause;
}

/** The makers' own pages, where their program comes from. Fixed here: nothing a program says is opened as one. */
export const PROGRAM_PAGES: Record<SignInAi, string> = {
  claude: 'https://claude.com/claude-code',
  codex: 'https://developers.openai.com/codex/cli',
  gemini: 'https://antigravity.google/',
};

/** `during`: what didn't work, a sign-in, a hello, or something on a key. `name` is the AI's or the key's company. */
export function problemFor(cause: AiCause, during: 'sign-in' | 'hello' | 'key', name: string): AiProblem {
  const signingIn = during === 'sign-in';
  const title = signingIn ? 'The sign-in did not finish' : `${name} did not answer`;
  const again = signingIn
    ? ({ step: 'sign-in-again', button: 'Open the sign-in page again' } as const)
    : ({ step: 'try-again', button: 'Try again' } as const);
  switch (cause) {
    case 'not-signed-in':
      return {
        cause,
        title: `${name} needs you to sign in`,
        text: `You are not signed in to ${name} on this computer, or the sign-in ran out.`,
        step: 'sign-in-again',
        button: `Sign in to ${name}`,
      };
    case 'used-up':
      if (during === 'key')
        return {
          cause,
          title: `${name} takes no more from this key for now`,
          text: `It was asked too often, or there is no credit left on it. Look at your credit on the page where you made the key.`,
          step: 'try-again',
          button: 'Try again',
        };
      return {
        cause,
        title: `Your ${name} plan is used up for now`,
        text: `${name} takes no more messages from your account at the moment. It works again by itself after a while.`,
        step: 'other-ai',
        button: 'Pick another AI',
      };
    case 'no-network':
      return {
        cause,
        title: 'No internet',
        text: `This computer can not reach ${name}. Check your internet connection, then try again.`,
        ...again,
      };
    case 'too-slow':
      return {
        cause,
        title: `${name} did not answer in time`,
        text: `Nightport waited 15 seconds. ${name} may be busy, or your connection is slow. Try again in a minute.`,
        ...again,
      };
    case 'missing':
      return {
        cause,
        title: `${name} needs its own program first`,
        text: `Nightport works with ${name} through a free program from its maker, and it is not on this computer yet. Get it from their page, then come back.`,
        step: 'get-program',
        button: 'Open the page',
      };
    case 'too-old':
      return {
        cause,
        title: `The ${name} program is too old`,
        text: `It is on this computer, but it needs an update before it can do this. The page says how.`,
        step: 'update-program',
        button: 'Open the page',
      };
    case 'not-included':
      return {
        cause,
        title: `Your account does not include this`,
        text: `You have an account, but ${name} does not let it work in other apps. Some free accounts are like that. You can begin with the free AI on this computer.`,
        step: 'free-ai',
        button: 'Begin with the free one',
      };
    case 'refused':
      return { cause, title, text: `The page said no, or you pressed Cancel there. Nothing was changed.`, ...again };
    case 'wrong-code':
      return {
        cause,
        title,
        text: `${name} did not accept the code. It works only once and only for a short time, so you need a new one.`,
        ...again,
      };
    case 'time-up':
      return {
        cause,
        title,
        text: `${name} did not say yes in time. Maybe the page was closed. Nothing was changed.`,
        ...again,
      };
    case 'key-refused':
      return {
        cause,
        title: 'The key was not accepted',
        text: `${name} does not know this key. Check that you copied all of it, and that it was not deleted there.`,
        step: 'check-key',
        button: 'Check the key',
      };
    case 'unknown':
      return {
        cause,
        title,
        text: signingIn
          ? `${name}'s program stopped before it said yes, and gave no reason Nightport knows. Nothing was changed.`
          : `${name} gave no answer, and no reason Nightport knows.`,
        ...again,
      };
  }
}

export const aiProblem = (cause: AiCause, during: 'sign-in' | 'hello', ai: SignInAi): AiProblem =>
  problemFor(cause, during, SIGN_IN_NAMES[ai]);
