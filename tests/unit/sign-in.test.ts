import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_AIS, type SignInAi, type SignInStatus } from '../../electron/shared/sign-in';
import { AI_PROGRAMS, asksForCode, HELLO, signInLink } from '../../electron/sign-in/programs';
import { causeOf, problemFor, signInCause } from '../../electron/sign-in/problems';
import { SignIns, type SignInsDeps } from '../../electron/sign-in/service';

const PRETEND = path.join(__dirname, '..', 'fakes', 'pretend-ai.js');
const LONG = { timeout: 15_000, interval: 20 };
let dir: string;
let open: SignIns[] = [];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-sign-in-'));
});
afterEach(() => {
  for (const s of open) s.dispose();
  open = [];
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const notes = (name: string) =>
  existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), 'utf8').trim().split('\n') : [];
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** What of the pretend program, and of what it started, still runs. */
const left = () => notes('pids').map(Number).filter(runs);
const count = (args: string) => notes('args').filter((a) => a === args).length;

function make(how: string, more: Partial<SignInsDeps> = {}, env: Record<string, string> = {}) {
  vi.stubEnv('PRETEND_AI', how);
  vi.stubEnv('PRETEND_DIR', dir);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const seen: SignInStatus[] = [];
  const opened: string[] = [];
  const copied: string[] = [];
  const logged: string[] = [];
  const children: ChildProcess[] = [];
  const log = (event: string, data?: unknown) => void logged.push(JSON.stringify([event, data]));
  const forget = vi.fn<() => void>();
  const s = new SignIns({
    find: async () => PRETEND,
    folder: (_ai, account) => (account ? path.join(dir, account) : null),
    open: async (url) => void opened.push(url),
    copy: (text) => void copied.push(text),
    reach: async () => true,
    changed: (status) => void seen.push(status),
    forget,
    log: { info: log, warn: log },
    start: (file, args, options) => {
      const child = spawn(file, args, options);
      children.push(child);
      return child;
    },
    ...more,
  });
  open.push(s);
  const until = (state: SignInStatus['state'], ai: SignInAi = 'codex') =>
    vi.waitFor(() => expect(s.status(ai).state).toBe(state), LONG);
  const linked = (ai: SignInAi) => vi.waitFor(() => expect(s.status(ai).hasLink).toBe(true), LONG);
  return { s, seen, opened, copied, logged, children, forget, until, linked };
}

describe('a sign-in', () => {
  it.each(SIGN_IN_AIS)('%s: waits for the browser, goes on by itself, and leaves no program', async (ai) => {
    const t = make('yes', {}, ai === 'gemini' ? { PRETEND_IS: 'gemini' } : {});
    expect((await t.s.start(ai)).state).toBe('waiting');
    await t.until('done', ai);
    expect(t.seen.map((x) => x.state).filter((x, i, all) => x !== all[i - 1])).toEqual(['starting', 'waiting', 'done']);
    expect(t.seen.some((x) => x.hasLink)).toBe(true);
    expect(t.s.status(ai)).toMatchObject({ already: false, problem: null, hasLink: false });
    expect(t.forget).toHaveBeenCalled();
    await vi.waitFor(() => expect(left()).toEqual([]), LONG);
    // The browser is the program's to open.
    expect(t.opened).toEqual([]);
  });

  it('is done at once for somebody who is signed in, and asks again when told to', async () => {
    const t = make('signed-in');
    expect(await t.s.start('claude')).toMatchObject({ state: 'done', already: true });
    expect(notes('args')).toEqual(['auth status']);
    vi.stubEnv('PRETEND_AI', 'hangs');
    writeFileSync(path.join(dir, 'signed-in'), '');
    expect(await t.s.start('claude', null, true)).toMatchObject({ state: 'waiting', already: false });
    // Being signed in was true before: it says nothing about this one.
    expect((await t.s.check('claude')).state).toBe('waiting');
  });

  it.each([
    ['refused', 'refused'],
    ['not-included', 'not-included'],
    ['other', 'unknown'],
    // It ended well, and nobody is signed in.
    ['says-yes-is-not', 'unknown'],
    ['old', 'too-old'],
  ])('%s: has failed, with one cause and one button', async (how, cause) => {
    const t = make(how);
    await t.s.start('codex');
    await t.until('failed');
    const { problem } = t.s.status('codex');
    expect(problem).toMatchObject({ cause });
    expect(problem!.button).toBeTruthy();
    // What the program said stays with it.
    expect(JSON.stringify([t.seen, t.logged])).not.toMatch(/somebody@|made-up/);
  });

  it('says it when the program is not there, or the network is not', async () => {
    const none = make('yes', { find: async () => null });
    expect((await none.s.start('claude')).problem).toMatchObject({ cause: 'missing', step: 'get-program' });
    await none.s.openPage('claude');
    expect(none.opened).toEqual(['https://claude.com/claude-code']);
    const offline = make('other', { reach: async () => false });
    await offline.s.start('codex');
    await offline.until('failed');
    expect(offline.s.status('codex').problem?.cause).toBe('no-network');
  });

  it('one that hangs is ended when its time is up', async () => {
    const t = make('hangs', { limits: { signInMs: 900 } });
    await t.s.start('codex');
    await t.until('failed');
    expect(t.s.status('codex').problem?.cause).toBe('time-up');
    expect(left()).toEqual([]);
  });

  it('does not wait for the browser, and leaves it open', async () => {
    const t = make('browser-stays');
    await t.s.start('codex');
    const began = Date.now();
    await t.until('done');
    expect(Date.now() - began).toBeLessThan(10_000);
    const browser = Number(notes('browser')[0]);
    expect(runs(browser)).toBe(true);
    process.kill(browser);
  });

  it('one that stays after its yes is ended, and it is done', async () => {
    const t = make('stays');
    await t.s.start('codex');
    await t.until('done');
    expect(left()).toEqual([]);
  });

  it('closed half way by somebody else has failed, and is not waited for', async () => {
    const t = make('hangs');
    await t.s.start('codex');
    t.children.at(-1)!.kill('SIGKILL');
    await t.until('failed');
    expect(t.s.status('codex').problem?.cause).toBe('unknown');
  });

  it('cancelled: the program is gone when the answer comes, and it stays cancelled', async () => {
    const t = make('hangs');
    await t.s.start('codex');
    await vi.waitFor(() => expect(left()).toHaveLength(1), LONG);
    expect((await t.s.cancel('codex')).state).toBe('cancelled');
    expect(left()).toEqual([]);
    await new Promise((r) => setTimeout(r, 200));
    expect(t.s.status('codex').state).toBe('cancelled');
    await expect(t.s.openAgain('codex')).rejects.toThrow('not open any more');
  });

  it('cancelled before the program runs: it is never started', async () => {
    let there: (file: string) => void = () => undefined;
    const t = make('yes', { find: () => new Promise((r) => (there = r)) });
    const started = t.s.start('codex');
    await t.s.cancel('codex');
    there(PRETEND);
    expect((await started).state).toBe('cancelled');
    expect(count('login')).toBe(0);
  });

  it('pressed twice is one sign-in; for another account the first one ends', async () => {
    const t = make('hangs');
    await Promise.all([t.s.start('codex'), t.s.start('codex')]);
    await t.s.start('codex');
    await t.linked('codex');
    expect(count('login')).toBe(1);
    expect(await t.s.start('codex', 'work')).toMatchObject({ state: 'waiting', account: 'work' });
    await t.linked('codex');
    expect(count('login')).toBe(2);
    expect(left()).toHaveLength(1);
  });

  it('quitting ends it', async () => {
    const t = make('hangs');
    await t.s.start('codex');
    await t.linked('codex');
    t.s.dispose();
    await vi.waitFor(() => expect(left()).toEqual([]), LONG);
  });
});

describe('nothing opened', () => {
  it('opens or copies a link that finishes by itself', async () => {
    const t = make('hangs');
    await t.s.start('codex');
    await t.linked('codex');
    await t.s.openAgain('codex');
    expect(t.s.copyLink('codex').wantsCode).toBe(false);
    const link = 'https://auth.openai.com/oauth/authorize?response_type=code&state=made-up-state';
    expect([t.opened, t.copied]).toEqual([[link], [link]]);
    expect(JSON.stringify([t.seen, t.logged])).not.toContain('made-up');
  });

  it("starts Claude's program again, whose own page finishes by itself", async () => {
    const t = make('hangs');
    await t.s.start('claude');
    await t.linked('claude');
    expect((await t.s.openAgain('claude')).state).toBe('waiting');
    await t.linked('claude');
    expect(count('auth login')).toBe(2);
    expect(left()).toHaveLength(1);
    expect(t.opened).toEqual([]);
  });

  it("takes the code Claude's copied link ends in, and keeps it nowhere", async () => {
    const t = make('code');
    await t.s.start('claude');
    await t.linked('claude');
    expect(t.s.copyLink('claude').wantsCode).toBe(true);
    expect(() => t.s.giveCode('claude', 'two words')).toThrow('not the whole code');
    t.s.giveCode('claude', ' good-code ');
    await t.until('done', 'claude');
    expect(notes('codes')).toEqual(['good-code']);
    expect(JSON.stringify([t.seen, t.logged, notes('args')])).not.toContain('good-code');
    await vi.waitFor(() => expect(left()).toEqual([]), LONG);
  });

  it('says so when the code was not accepted, or there is no link', async () => {
    const t = make('code');
    await t.s.start('claude');
    await t.linked('claude');
    t.s.giveCode('claude', 'old-code');
    await t.until('failed', 'claude');
    expect(t.s.status('claude').problem?.cause).toBe('wrong-code');
    const none = make('no-link');
    await none.s.start('codex');
    expect(() => none.s.copyLink('codex')).toThrow('gave no link');
  });

  it('"I am signed in" looks at once', async () => {
    const t = make('hangs');
    await t.s.start('codex');
    expect((await t.s.check('codex')).state).toBe('waiting');
    writeFileSync(path.join(dir, 'signed-in'), '');
    expect((await t.s.check('codex')).state).toBe('done');
    expect(left()).toEqual([]);
  });
});

it('tells how each AI stands', async () => {
  const t = make('signed-in');
  expect(await t.s.ready()).toEqual({ claude: 'ready', codex: 'ready', gemini: 'ready' });
  vi.stubEnv('PRETEND_AI', 'yes');
  expect(await t.s.ready(true)).toEqual({ claude: 'sign-in', codex: 'sign-in', gemini: 'sign-in' });
  vi.stubEnv('PRETEND_AI', 'old');
  expect((await t.s.ready(true)).claude).toBe('too-old');
  expect((await make('yes', { find: async () => null }).s.ready()).gemini).toBe('missing');
});

describe('hello', () => {
  const signedIn = () => writeFileSync(path.join(dir, 'signed-in'), '');

  it('says at once that nobody is signed in, without asking the AI', async () => {
    const t = make('yes');
    expect(await t.s.hello('codex')).toMatchObject({ problem: { cause: 'not-signed-in' } });
    expect(notes('args')).toEqual(['login status']);
  });

  it.each(SIGN_IN_AIS)('%s: gives the answer as one line', async (ai) => {
    const t = make('yes');
    signedIn();
    expect(await t.s.hello(ai)).toMatchObject({ ok: true, answer: 'Hello! I am ready. What shall we make first?' });
    expect(notes('asked')[0]).toContain(HELLO.slice(0, 30));
    // In an empty folder of its own, which is gone afterwards.
    expect(notes('cwd')[0]).toContain('nightport-hello-');
    expect(existsSync(notes('cwd')[0]!)).toBe(false);
    expect(t.logged.join()).not.toContain('ready.');
  });

  // The words are the programs' own.
  it.each([
    ['claude', 'Not logged in · Please run /login', 'not-signed-in', 'sign-in-again'],
    ['codex', 'Not logged in. Run `codex login` or set CODEX_API_KEY.', 'not-signed-in', 'sign-in-again'],
    ['gemini', 'authentication failed or timed out', 'not-signed-in', 'sign-in-again'],
    ['claude', "You've hit your limit · resets 3pm", 'used-up', 'other-ai'],
    ['codex', "You've hit your usage limit. Upgrade to Plus to continue.", 'used-up', 'other-ai'],
    ['gemini', 'RESOURCE_EXHAUSTED: quota', 'used-up', 'other-ai'],
    ['codex', 'stream disconnected: failed to lookup address information: Try again', 'no-network', 'try-again'],
    ['codex', 'The model requires a newer version of Codex.', 'too-old', 'update-program'],
    ['claude', 'Your organization does not have access to Claude.', 'not-included', 'free-ai'],
    ['gemini', 'something else entirely', 'unknown', 'try-again'],
  ] as const)('%s saying "%s" is %s', async (ai, says, cause, step) => {
    const t = make('yes', {}, { PRETEND_SAYS: says });
    signedIn();
    const r = await t.s.hello(ai);
    expect(r).toMatchObject({ ok: false, problem: { cause, step } });
    if (cause === 'unknown') expect(JSON.stringify([r, t.logged])).not.toContain('entirely');
  });

  it('says when the program is missing', async () => {
    const t = make('yes', { find: async () => null });
    expect(await t.s.hello('codex')).toMatchObject({ problem: { cause: 'missing' } });
  });

  it('asks an older program again without the newest options', async () => {
    const t = make('old-options');
    signedIn();
    expect((await t.s.hello('codex')).ok).toBe(true);
    expect((await t.s.hello('claude')).ok).toBe(true);
  });

  it('ends one that hangs, with all it started', async () => {
    const t = make('hangs-with-child', { limits: { helloMs: 1500 } });
    signedIn();
    expect(await t.s.hello('codex')).toMatchObject({ ok: false, problem: { cause: 'unknown' } });
    // The look at who is signed in, the hello, and what that started.
    expect(notes('pids')).toHaveLength(3);
    await vi.waitFor(() => expect(left()).toEqual([]), LONG);
  });

  it('does not wait out the time without a network', async () => {
    const t = make('hangs', { reach: async () => false, limits: { helloMs: 60_000, doubtMs: 300 } });
    signedIn();
    expect(await t.s.hello('claude')).toMatchObject({ problem: { cause: 'no-network' } });
    expect(left()).toEqual([]);
  });

  it('asked twice at once asks once, and quitting ends it', async () => {
    const t = make('hangs');
    signedIn();
    const first = t.s.hello('codex');
    expect(t.s.hello('codex')).toBe(first);
    await vi.waitFor(() => expect(notes('asked')).toHaveLength(1), LONG);
    t.s.dispose();
    await first;
    expect(left()).toEqual([]);
  });
});

describe('what the programs print', () => {
  it('only a whole link at the maker is one', () => {
    const { hosts } = AI_PROGRAMS.codex;
    expect(signInLink('open https://auth.openai.com/oauth/auth', hosts)).toBeNull();
    expect(signInLink('open https://auth.openai.com/oauth/auth\n', hosts)).toBe('https://auth.openai.com/oauth/auth');
    expect(signInLink('\u001b[94mhttps://auth.openai.com/a\u001b[0m \n', hosts)).toBe('https://auth.openai.com/a');
    for (const bad of [
      'http://localhost:1455 ',
      'http://auth.openai.com/ ',
      'https://auth.openai.com.example.com/ ',
      'https://auth.openai.com@example.com/ ',
      'https://auth.openai.com:8443/ ',
    ])
      expect(signInLink(bad, hosts)).toBeNull();
  });

  it('a code is asked for when it must be given, not when it may', () => {
    expect(asksForCode('Paste the authorization code (or full callback URL) and press enter:')).toBe(true);
    expect(asksForCode('Paste code here if prompted > ')).toBe(false);
  });

  it('a sign-in never fails because nobody is signed in', () => {
    expect(causeOf('Not logged in')).toBe('not-signed-in');
    expect(signInCause('Not logged in')).toBe('unknown');
    expect(signInCause('oauth2: "invalid_grant" "Malformed auth code."')).toBe('wrong-code');
  });

  it('every cause has words and a button, without a dash or a word of the programs in it', () => {
    const causes = ['not-signed-in', 'used-up', 'no-network', 'missing', 'too-old', 'not-included'] as const;
    const more = ['refused', 'wrong-code', 'time-up', 'key-refused', 'unknown'] as const;
    for (const cause of [...causes, ...more])
      for (const during of ['sign-in', 'hello', 'key'] as const) {
        const p = problemFor(cause, during, 'ChatGPT');
        expect(p.title && p.text && p.button && p.step).toBeTruthy();
        expect(Object.values(p).join()).not.toMatch(/[\u2013\u2014]|Codex|CLI/);
      }
  });
});
