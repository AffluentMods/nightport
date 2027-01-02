// Settings tells the truth: folders closed to AIs, the AI a new chat starts on, the limit on a key, and a key that goes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { KEY_REFUSED } from '../../electron/shared/check-reasons';
import { keyUsable, newChatAi } from '../../electron/shared/new-chat-ai';
import { DEFAULT_ICON, type ModelProfile } from '../../electron/shared/profiles';
import { ApiSession, LIMIT_REACHED, Spending, type ApiTarget } from '../../electron/providers/api-chat';
import { apiCost, priceKnown } from '../../electron/providers/prices';
import { readGuard } from '../../electron/providers/read-guard';
import type { ChatEvent } from '../../electron/providers/types';
import { openDatabase } from '../../electron/store/db';
import { Profiles } from '../../electron/store/profiles';
import { agyReadDenies } from '../../electron/subscriptions/antigravity';
import { closeFolder, closedFolders, healClosed } from '../../electron/vault/closed';
import { excludedReadRules } from '../../electron/vault/rules';
import { madeWithKey } from '../../src/public-ui/profilesStore';

vi.mock('../../src/api', () => ({ api: {}, unwrap: () => undefined }));

describe('closed folders', () => {
  let base: string;
  let root: string;
  let home: string;
  beforeEach(() => {
    base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-closed-')));
    root = path.join(base, 'Nightport');
    home = path.join(base, 'home');
    for (const d of ['Taxes/2026', 'Odd (1)', '.hidden']) mkdirSync(path.join(root, d), { recursive: true });
    mkdirSync(path.join(home, 'Documents', 'Taxes'), { recursive: true });
    writeFileSync(path.join(root, 'list.md'), 'x');
    writeFileSync(path.join(root, 'Taxes', 'w2.md'), 'x');
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));
  const close = (typed: string) => closeFolder(root, typed, home);

  it('takes a name, a place inside it, and a whole path to it', () => {
    expect(close('Taxes')).toEqual({ ok: true, folder: 'Taxes' });
    expect(close(path.join(root, 'Taxes', '2026'))).toEqual({ ok: true, folder: 'Taxes/2026' });
    expect(close(`"${path.join(root, 'Taxes')}"`)).toEqual({ ok: true, folder: 'Taxes' });
  });

  it('refuses in words whatever it could not close', () => {
    const why = (typed: string) => {
      const c = close(typed);
      return c.ok ? `closed ${c.folder}` : c.why;
    };
    const outside = /outside your Nightport folder/;
    expect(why(path.join(home, 'Documents', 'Taxes'))).toMatch(outside);
    expect(why('~/Documents/Taxes')).toMatch(outside);
    expect(why('../home')).toMatch(outside);
    expect(why('\\\\server\\share')).toMatch(outside);
    expect(why('Taxs')).toMatch(/no such folder/);
    expect(why(root)).toMatch(/whole Nightport folder/);
    expect(why('list.md')).toMatch(/is a file/);
    expect(why('.hidden')).toMatch(/starts with a dot/);
    expect(why('Odd (1)')).toMatch(/can not be closed/);
    expect(why('  ')).toMatch(/Type the name/);
  });

  it('says which of the ones from before do nothing, and mends those it can', () => {
    const before = [path.join(home, 'Documents', 'Taxes'), 'Gone', path.join(root, 'Taxes'), 'Taxes', 'Odd (1)'];
    const now = healClosed(root, before, home);
    expect(closedFolders(root, now).map((f) => f.state)).toEqual(['outside', 'missing', 'closed', 'search-only']);
    expect(now[2]).toBe('Taxes');
  });

  // By what each AI is really given, not by the words on the page.
  it('a closed folder is one Claude, Gemini and an AI on a key may not read, and a refused one would not have been', () => {
    const w2 = path.join(root, 'Taxes', 'w2.md');
    const rules = excludedReadRules(root, ['Taxes']);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.startsWith('Read(') && r.includes('/Taxes'))).toBe(true);
    expect(readGuard(rules, home).denied(w2)).toBe(true);
    expect(readGuard(rules, home).denied(path.join(root, 'list.md'))).toBe(false);
    const list = (d: string) =>
      readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }));
    const gemini = agyReadDenies(rules, home, list).map((p) => p.toLowerCase());
    expect(gemini).toContain(path.join(root, 'Taxes').split(path.sep).join('/').toLowerCase());

    const typedBefore = path.join(home, 'Documents', 'Taxes');
    writeFileSync(path.join(typedBefore, 'w2.md'), 'x');
    expect(readGuard(excludedReadRules(root, [typedBefore]), home).denied(path.join(typedBefore, 'w2.md'))).toBe(false);
  });
});

describe('the AI a new chat starts on', () => {
  const key = { id: 'k', usable: true, tested: true };
  it('is never a key by itself while another AI can answer', () => {
    expect(newChatAi({ chosen: null, ready: { claude: true }, onKeys: [key] })).toEqual({
      provider: 'claude',
      profileId: null,
    });
    expect(newChatAi({ chosen: null, ready: { claude: false, ollama: true }, onKeys: [key] }).provider).toBe('ollama');
  });
  it('is the key for somebody who has nothing else, but never a refused one', () => {
    const refused = { id: 'r', usable: false, tested: false };
    expect(newChatAi({ chosen: null, ready: { claude: false }, onKeys: [refused, key] })).toEqual({
      provider: 'api',
      profileId: 'k',
    });
    expect(newChatAi({ chosen: null, ready: {}, onKeys: [refused] })).toEqual({ provider: 'claude', profileId: null });
  });
  it('is the one that was chosen', () => {
    const chosen = { provider: 'api' as const, profileId: 'k' };
    expect(newChatAi({ chosen, ready: { claude: true }, onKeys: [key] })).toEqual(chosen);
  });
  it('knows a key that was turned down', () => {
    const c = { kind: 'anthropic' as const, hasKey: true, check: null };
    expect(keyUsable(c)).toBe(true);
    expect(keyUsable({ ...c, check: { ok: false, detail: KEY_REFUSED, at: 1 } })).toBe(false);
    expect(keyUsable({ ...c, hasKey: false })).toBe(false);
  });
});

describe('the monthly limit on Claude with a key', () => {
  const sse = (input: number, text: string, output: number | null) =>
    [
      ['message_start', { message: { usage: { input_tokens: input } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text' } }],
      ['content_block_delta', { index: 0, delta: { type: 'text_delta', text } }],
      ...(output === null
        ? []
        : [
            ['message_delta', { usage: { output_tokens: output } }],
            ['message_stop', {}],
          ]),
    ]
      .map(([event, data]) => `event: ${String(event)}\ndata: ${JSON.stringify(data)}\n\n`)
      .join('');
  /** A chat on a key, with what every chat this month spent so far. */
  function chat(
    spent: number,
    cap: number | null,
    kind: ApiTarget['kind'] = 'anthropic',
    body = sse(1_000_000, 'Hi', 100_000),
  ) {
    const books = { spent, asked: 0 };
    const spending = new Spending(() => ({ spent: books.spent, cap }));
    const say = () =>
      new Promise<ChatEvent[]>((done) => {
        const events: ChatEvent[] = [];
        const session = new ApiSession(
          {
            cwd: os.tmpdir(),
            model: null,
            effort: null,
            permissionMode: 'default',
            resume: null,
            onEvent: (e: ChatEvent) => {
              events.push(e);
              if (e.kind === 'usage') books.spent += e.costUsd;
              if (e.kind === 'busy' && !e.busy) done(events);
            },
            requestPermission: async () => ({ behavior: 'deny', message: '' }),
          } as unknown as ConstructorParameters<typeof ApiSession>[0],
          {
            target: { kind, baseUrl: null, key: 'sk-made-up', model: 'claude-opus-5-5', effort: null, label: 'Mine' },
            guard: readGuard([], null),
            spending,
            fetch: async () => {
              books.asked++;
              return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
            },
          },
        );
        session.send('hello');
      });
    return { books, say };
  }

  it('counts what a reply cost, and sends nothing more once it is reached', async () => {
    const { books, say } = chat(0, 5);
    const first = await say();
    // 1M in at $4 and 100K out at $20 a million.
    expect(first.find((e) => e.kind === 'usage')).toMatchObject({ costUsd: 6, exact: true });
    expect(books).toEqual({ spent: 6, asked: 1 });
    const second = await say();
    expect(books.asked).toBe(1);
    expect(JSON.stringify(second)).toContain(LIMIT_REACHED);
    expect(second.find((e) => e.kind === 'usage')).toBeUndefined();
  });

  it('counts a reply that broke off', async () => {
    const { books, say } = chat(
      0,
      null,
      'anthropic',
      sse(1_000_000, 'Hi', null).replace('"text":"Hi"', '"text":"Hi"') +
        'event: error\ndata: {"type":"error","error":{"type":"overloaded_error"}}\n\n',
    );
    await say();
    expect(books.spent).toBeGreaterThanOrEqual(4);
  });

  it('leaves other companies alone: their prices are not known here', async () => {
    const { books, say } = chat(100, 5, 'openai', 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n');
    await say();
    expect(books).toEqual({ spent: 100, asked: 1 });
  });

  it('a model whose price is not known counts as the dearest', () => {
    const u = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };
    expect(priceKnown('claude-sonnet-4-5-20250929')).toBe(true);
    expect(priceKnown('claude-next-9')).toBe(false);
    expect(apiCost('claude-next-9', u)).toBeGreaterThanOrEqual(apiCost('claude-fable-5-1', u));
  });
});

describe('removing a key', () => {
  let db: DatabaseSync;
  let profiles: Profiles;
  beforeEach(() => {
    db = openDatabase(':memory:');
    profiles = new Profiles(db, 'public', () => true);
  });
  afterEach(() => db.close());
  const on = (connectionId: string, name: string) =>
    profiles.addProfile({ name, connectionId, model: 'm', icon: DEFAULT_ICON.openai, color: '#4F8FF7', effort: null });

  it('takes the AI made with it along, in one go, and nothing that was not named', () => {
    const key = profiles.addConnection({ kind: 'openai', label: 'OpenAI key' });
    const made = on(key.id, 'OpenAI key');
    expect(madeWithKey(made, key)).toBe(true);
    const mine = on(key.id, 'Proofreader');
    expect(madeWithKey(mine, key)).toBe(false);
    expect(madeWithKey({ ...made, always: 'Short answers' } as ModelProfile, key)).toBe(false);

    expect(() => profiles.removeConnection(key.id, [made.id])).toThrow(/Proofreader/);
    expect(profiles.listProfiles().map((p) => p.id)).toEqual(expect.arrayContaining([made.id, mine.id]));
    profiles.removeProfile(mine.id);
    profiles.removeConnection(key.id, [made.id]);
    expect(profiles.listConnections()).toEqual([]);
    expect(profiles.listProfiles()).toEqual([]);
  });
});
