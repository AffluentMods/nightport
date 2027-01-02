import { describe, expect, it, vi } from 'vitest';
import { keyForm, suggestedModel } from '../../electron/shared/ai-keys';
import { KEY_REFUSED, NO_ANSWER, NOT_REACHED } from '../../electron/shared/check-reasons';
import type { Connection } from '../../electron/shared/profiles';
import { listModels } from '../../electron/providers/api-catalog';
import { ApiProvider, type ApiTarget } from '../../electron/providers/api-chat';
import { addKey, helloOnKey, type KeyDeps } from '../../electron/sign-in/key';

// Made up, in the form of the real ones.
const X = 'madeUpMadeUpMadeUpMadeUpMadeUp';
const KEYS = {
  Anthropic: `sk-ant-api03-${X}`,
  OpenAI: `sk-proj-${X}`,
  'Google Gemini': `AIza${'x'.repeat(35)}`,
  OpenRouter: `sk-or-v1-${X}`,
  Groq: `gsk_${X}`,
  xAI: `xai-${X}`,
};
const NOBODYS = `sk-${'a1'.repeat(16)}`;

describe('whose key it is', () => {
  it.each(Object.entries(KEYS))('%s', (name, key) => {
    for (const pasted of [key, ` ${key}\n`, `"${key}"`, `Bearer ${key}`, `export SOME_API_KEY="${key}"`, `KEY: ${key}`])
      expect(keyForm(pasted)).toMatchObject({ is: 'key', key, owner: { name } });
  });

  it('asks when the form does not say, and names what is no key', () => {
    expect(keyForm(NOBODYS).is).toBe('whose');
    for (const [pasted, what] of [
      ['', 'empty'],
      ['https://example.com/keys', 'web address'],
      ['somebody@example.com', 'email'],
      ['my secret words', 'more than a key'],
      ['sk-ant-api03-abc...xyz', 'shortened'],
      ['sk-ant-api03-abc', 'part of a key'],
      [`sk-ant-oat01-${X}`, 'a sign-in'],
      [`sk-admin-${X}`, 'managing'],
      ['hunter2', 'too short'],
    ] as const)
      expect(keyForm(pasted)).toMatchObject({ is: 'other', what: expect.stringContaining(what) as string });
  });
});

it('begins with the newest everyday model', () => {
  const claude = ['claude-haiku-9-9', 'claude-sonnet-4-5-20250929', 'claude-sonnet-5-5', 'claude-opus-5-5'];
  expect(suggestedModel('anthropic', claude)).toBe('claude-sonnet-5-5');
  expect(suggestedModel('openai', ['gpt-5', 'gpt-5.2', 'gpt-5.2-mini', 'gpt-5-2025-08-07', 'o3'])).toBe('gpt-5.2');
  expect(suggestedModel('gemini', ['gemini-2.5-flash', 'gemini-3-flash', 'gemini-3-pro'])).toBe('gemini-3-flash');
  expect(suggestedModel('openai-compatible', ['a/b', 'c/d'])).toBe('a/b');
  expect(suggestedModel('openai', [])).toBeNull();
});

function kept(models: KeyDeps['models']) {
  const all: (Connection & { key: string })[] = [];
  const bare = ({ key: _key, ...c }: Connection & { key: string }): Connection => c;
  const d: KeyDeps = {
    connections: () => all.map(bare),
    keyOf: (id) => all.find((c) => c.id === id)?.key ?? null,
    add: (input, key) => {
      all.push({ ...input, id: `c${all.length}`, hasKey: true, check: null, createdAt: 0, key });
      return bare(all.at(-1)!);
    },
    change: (id, input, key) => {
      const c = all.find((x) => x.id === id)!;
      Object.assign(c, { ...input, key, check: null });
      return bare(c);
    },
    checked: (id, ok, detail) => {
      const c = all.find((x) => x.id === id)!;
      c.check = { ok, detail, at: 1 };
      return bare(c);
    },
    models,
  };
  return { d, all };
}
const fails = (why: string) => () => Promise.reject(new Error(why));

describe('adding a key', () => {
  it('tests it, keeps it once, and never gives it back', async () => {
    const { d, all } = kept(async () => [{ id: 'claude-sonnet-5-5', name: 'Sonnet' }]);
    const r = await addKey(d, { key: KEYS.Anthropic });
    expect(r).toMatchObject({ ok: true, owner: 'Anthropic', suggested: 'claude-sonnet-5-5', already: false });
    expect(all[0]).toMatchObject({ kind: 'anthropic', label: 'Anthropic key', check: { ok: true } });
    expect(await addKey(d, { key: ` ${KEYS.Anthropic} ` })).toMatchObject({ ok: true, already: true });
    expect(all).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(X);
  });

  it('keeps nothing that was refused, whatever is asked', async () => {
    const { d, all } = kept(fails(KEY_REFUSED));
    for (const untested of [false, true])
      expect(await addKey(d, { key: KEYS.OpenAI, untested })).toMatchObject({
        ok: false,
        why: 'failed',
        mayKeep: false,
        problem: { cause: 'key-refused', step: 'check-key' },
      });
    expect(all).toEqual([]);
  });

  it('without a network it is kept only when asked to', async () => {
    const { d, all } = kept(fails(NOT_REACHED));
    expect(await addKey(d, { key: KEYS.Groq })).toMatchObject({ mayKeep: true, problem: { cause: 'no-network' } });
    expect(all).toEqual([]);
    expect(await addKey(d, { key: KEYS.Groq, untested: true })).toMatchObject({ ok: true, models: [] });
    expect(all[0]).toMatchObject({ baseUrl: 'https://api.groq.com/openai/v1', check: { ok: false } });
  });

  it('a new key takes the place of the old one only once it is tested, and only from the same company', async () => {
    let answer: KeyDeps['models'] = async () => [{ id: 'claude-sonnet-5-5', name: 'Sonnet' }];
    const { d, all } = kept((...a) => answer(...a));
    const first = await addKey(d, { key: KEYS.Anthropic });
    if (!first.ok) throw new Error('not added');
    const replaces = first.connection.id;
    const old = all[0]!.key;
    const next = `${KEYS.Anthropic}New`;

    answer = fails(KEY_REFUSED);
    expect(await addKey(d, { key: next, replaces })).toMatchObject({ ok: false, problem: { cause: 'key-refused' } });
    expect(all[0]!.key).toBe(old);
    answer = async () => [];
    expect(await addKey(d, { key: KEYS.OpenAI, replaces })).toMatchObject({ ok: false, mayKeep: false });
    expect(all[0]!.key).toBe(old);

    expect(await addKey(d, { key: next, replaces, label: 'Work' })).toMatchObject({ ok: true });
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: replaces, key: next, label: 'Work', check: { ok: true } });
  });

  it('a slow company is not called no internet', async () => {
    const r = await addKey(kept(fails(NO_ANSWER)).d, { key: KEYS.Groq });
    expect(r).toMatchObject({ mayKeep: true, problem: { cause: 'too-slow', title: 'Groq did not answer in time' } });
  });

  it('asks whose it is without sending it anywhere', async () => {
    const models = vi.fn<KeyDeps['models']>(async () => []);
    const { d } = kept(models);
    expect(await addKey(d, { key: NOBODYS })).toMatchObject({ ok: false, why: 'whose' });
    expect(await addKey(d, { key: 'my secret words' })).toMatchObject({ ok: false, why: 'not-a-key' });
    expect(models).not.toHaveBeenCalled();
    expect((await addKey(d, { key: NOBODYS, kind: 'openai' })).ok).toBe(true);
  });

  it('a provider that repeats the key changes nothing', async () => {
    const asked: string[] = [];
    const { d } = kept((c, key) =>
      listModels(c, key, async (url) => {
        asked.push(url);
        return new Response(`bad key ${key}`, { status: 403 });
      }),
    );
    expect(JSON.stringify(await addKey(d, { key: KEYS.OpenAI }))).not.toContain(X);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain(X);
  });
});

describe('a hello on a key', () => {
  const target: ApiTarget = {
    kind: 'openai',
    baseUrl: null,
    key: KEYS.OpenAI,
    model: 'gpt-5',
    effort: null,
    label: 'Mine',
  };
  const ask = (reply: () => Promise<Response>, ms?: number) =>
    helloOnKey(new ApiProvider(reply), target, 'Say hello', process.cwd(), ms);

  it('gives the answer', async () => {
    const delta = { choices: [{ delta: { content: 'Hello!' }, finish_reason: 'stop' }] };
    const body = `data: ${JSON.stringify(delta)}\n\ndata: [DONE]\n\n`;
    const reply = async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    expect(await ask(reply)).toMatchObject({ ok: true, answer: 'Hello!' });
  });

  it.each([
    [401, 'key-refused'],
    [429, 'used-up'],
    [500, 'unknown'],
  ])('%i is %s', async (status, cause) => {
    const r = await ask(async () => new Response(`no ${KEYS.OpenAI}`, { status }));
    expect(r).toMatchObject({ ok: false, problem: { cause } });
    expect(JSON.stringify(r)).not.toContain(X);
  });

  it('tells no network, and ends one that hangs', async () => {
    expect(await ask(() => Promise.reject(new Error('ENOTFOUND')))).toMatchObject({ problem: { cause: 'no-network' } });
    expect(await ask(() => new Promise(() => undefined), 200)).toMatchObject({ problem: { cause: 'unknown' } });
  });
});
