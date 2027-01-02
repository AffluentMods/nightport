import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async () => [] }));

import { checkProblem } from '../../electron/shared/check-reasons';
import type { ProviderStatus } from '../../electron/shared/types';
import { listModels } from '../../electron/providers/api-catalog';
import { anyReady, blockedBy, isReady, withReadiness, type Readiness } from '../../src/aiReady';

const status = (id: 'claude' | 'codex' | 'gemini' | 'ollama', ok: boolean, detail: string): ProviderStatus => ({
  id,
  ok,
  detail,
  signIn: '',
});
const pc = (claude: ProviderStatus | undefined, accounts: Record<string, boolean> = {}): Readiness => ({
  providers: { ...(claude ? { claude } : {}), gemini: status('gemini', true, 'Antigravity CLI 1.0') },
  accounts,
});
const signedIn = status('claude', true, 'Signed in (claude.ai)');

describe('whether any AI can answer', () => {
  const all = [{ provider: 'claude' as const }, { provider: 'codex' as const }];
  const none = { claude: status('claude', false, 'Not signed in'), codex: status('codex', false, 'Not signed in') };
  it('is not a no while the check is still out', () => {
    expect(anyReady({ providers: {}, accounts: {} }, all)).toBeUndefined();
    expect(anyReady({ providers: none, accounts: {} }, all)).toBe(false);
    expect(anyReady({ providers: { ...none, claude: signedIn }, accounts: {} }, all)).toBe(true);
    // One on my own key needs no check.
    expect(anyReady({ providers: {}, accounts: {} }, [...all, { provider: 'api' as const }])).toBe(true);
  });
});

describe('why a chat cannot answer', () => {
  const claude = { provider: 'claude' as const, claudeAccount: null };
  it('tells not installed, not signed in and everything else apart', () => {
    expect(blockedBy(pc(status('claude', false, "Claude Code isn't installed.")), claude, 'x')?.why).toBe('missing');
    expect(blockedBy(pc(status('claude', false, 'Not signed in')), claude, 'x')?.why).toBe('signed-out');
    expect(blockedBy(pc(status('claude', false, 'Unknown')), claude, 'x')).toBeNull();
    expect(blockedBy(pc(signedIn), claude, 'The process closed unexpectedly')).toBeNull();
  });
  it('goes by the account the chat is on', () => {
    const work = { provider: 'claude' as const, claudeAccount: 'work' };
    expect(blockedBy(pc(signedIn, { 'claude:work': false }), work, 'x')?.why).toBe('signed-out');
    expect(blockedBy(pc(status('claude', false, 'Not signed in'), { 'claude:work': true }), work, 'x')).toBeNull();
  });
  it('goes by the failure while the check still runs, and no longer once it has an answer', () => {
    const said = "Claude Code isn't installed. Install it, then try again.";
    expect(blockedBy(pc(undefined), claude, said)).toEqual({ why: 'missing', sure: true });
    expect(blockedBy(pc(signedIn), claude, said)).toBeNull();
  });
  it('leaves Try again for a sign-in only a message can check, and for what has no program', () => {
    const gemini = { provider: 'gemini' as const };
    expect(blockedBy(pc(signedIn), gemini, "Antigravity isn't signed in. Run `agy` once.")).toEqual({
      why: 'signed-out',
      sure: false,
    });
    expect(blockedBy(pc(signedIn), { provider: 'ollama' }, "Ollama isn't installed")).toBeNull();
  });
});

it('marks only what is known not to be ready', () => {
  const r = pc(signedIn, { 'codex:two': false });
  expect(withReadiness('Claude', isReady(r, { provider: 'claude' }))).toBe('Claude');
  expect(withReadiness('Two', isReady(r, { provider: 'codex', codexAccount: 'two' }))).toBe('Two (not connected)');
  expect(withReadiness('ChatGPT', isReady(r, { provider: 'codex' }))).toBe('ChatGPT');
  expect(withReadiness('My key', isReady(r, { provider: 'api' }))).toBe('My key');
});

describe('a failed key check', () => {
  const problem = async (
    kind: 'gemini' | 'openai' | 'openai-compatible',
    reply: () => Promise<Response>,
    url?: string,
  ) =>
    listModels({ kind, baseUrl: url ?? null }, 'made-up-key', reply).then(
      () => 'works',
      (e: Error) => {
        expect(e.message).not.toContain('made-up-key');
        return checkProblem(e.message);
      },
    );
  const says = (code: number) => async () => new Response('made-up-key', { status: code });
  it('is the key, the way there, or something else', async () => {
    expect(await problem('openai', says(401))).toBe('key');
    // How Google answers a key it doesn't know.
    expect(await problem('gemini', says(400))).toBe('key');
    expect(await problem('openai', says(400))).toBe('other');
    expect(await problem('openai', says(503))).toBe('other');
    expect(await problem('openai', () => Promise.reject(new Error('ENOTFOUND made-up-key')))).toBe('unreachable');
  });
  it('asks OpenRouter about the key itself, since its list is open to all', async () => {
    const asked: string[] = [];
    const openRouter = (key: number) => async (url?: string) => {
      asked.push(url!);
      return url!.endsWith('/key')
        ? new Response('{}', { status: key })
        : new Response(JSON.stringify({ data: [{ id: 'a/b' }] }), { status: 200 });
    };
    const base = 'https://openrouter.ai/api/v1';
    expect(await problem('openai-compatible', openRouter(401) as () => Promise<Response>, base)).toBe('key');
    expect(asked).toEqual([`${base}/models`, `${base}/key`]);
    expect(await problem('openai-compatible', openRouter(200) as () => Promise<Response>, base)).toBe('works');
  });
});
