import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { Profiles, checkBaseUrl, isLocalConnection, isLocalHost, kindsFor } from '../../electron/store/profiles';
import { Secrets } from '../../electron/secrets';
import { catalogRequest, failureText, listModels, parseCatalog } from '../../electron/providers/api-catalog';
import type { ConnectionKind, ModelProfileInput } from '../../electron/shared/profiles';

// Connections, model profiles and crews (docs/contracts.md, section 1).
let db: DatabaseSync;
let dir: string;
let secrets: Secrets;
let profiles: Profiles;

beforeEach(() => {
  db = openDatabase(':memory:');
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-profiles-'));
  secrets = new Secrets(dir, {
    available: () => true,
    encrypt: (s: string) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
    decrypt: (b: Buffer) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
  });
  profiles = new Profiles(db, 'public', (id) => secrets.hasConnection(id));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const profile = (connectionId: string, extra: Partial<ModelProfileInput> = {}): ModelProfileInput => ({
  name: 'Gemini (work)',
  connectionId,
  model: 'gemini-2.5-pro',
  icon: 'spark',
  color: '#4F8FF7',
  effort: null,
  ...extra,
});

describe('connections', () => {
  it('the public edition only knows API kinds; the private one adds the subscriptions', () => {
    expect(kindsFor('public')).not.toContain('claude-subscription');
    expect(kindsFor('private')).toContain('claude-subscription');
    expect(() => profiles.addConnection({ kind: 'claude-subscription', label: 'x' })).toThrow("can't use that kind");
    const priv = new Profiles(db, 'private', () => false);
    const sub = priv.addConnection({ kind: 'claude-subscription', label: 'Personal' });
    // A private connection left in the data is invisible to a public build.
    expect(profiles.listConnections().map((c) => c.id)).not.toContain(sub.id);
    expect(priv.listConnections().map((c) => c.id)).toContain(sub.id);
  });

  it('keys live encrypted in the keys folder, never in the database; the page only sees hasKey', () => {
    const c = profiles.addConnection({ kind: 'anthropic', label: 'Work key' });
    expect(c.hasKey).toBe(false);
    secrets.setConnection(c.id, 'sk-ant-secret-123');
    expect(profiles.getConnection(c.id).hasKey).toBe(true);
    expect(JSON.stringify(profiles.getConnection(c.id))).not.toContain('sk-ant');
    const files = readdirSync(dir);
    expect(files).toEqual([`conn-${c.id}.key`]);
    expect(readFileSync(path.join(dir, files[0]!)).toString()).not.toContain('sk-ant');
    expect(secrets.getConnection(c.id)).toBe('sk-ant-secret-123');
    // No key text anywhere in the database.
    const rows = JSON.stringify(db.prepare('SELECT * FROM connections').all());
    expect(rows).not.toContain('sk-ant');
    secrets.setConnection(c.id, null);
    expect(profiles.getConnection(c.id).hasKey).toBe(false);
    expect(() => secrets.setConnection('../evil', 'x')).toThrow('not allowed');
  });

  it('a key is asked for only where hasKey is shown, not to find a profile or its connection', () => {
    const c = profiles.addConnection({ kind: 'anthropic', label: 'Work key' });
    const p = profiles.addProfile(profile(c.id));
    let asked = 0;
    const counting = new Profiles(db, 'public', () => Boolean(++asked));
    expect(counting.getProfile(p.id).connectionId).toBe(c.id);
    expect(counting.listProfiles()).toHaveLength(1);
    expect(counting.bareConnection(c.id)).toMatchObject({ id: c.id, kind: 'anthropic', baseUrl: null });
    expect(asked).toBe(0);
    expect(counting.listConnections()[0]!.hasKey).toBe(true);
    expect(asked).toBe(1);
    expect(() => counting.bareConnection('gone')).toThrow('no longer exists');
    // A kind this edition can't use is not there for a chat either.
    const sub = new Profiles(db, 'private', () => false).addConnection({ kind: 'claude-subscription', label: 'x' });
    expect(() => counting.bareConnection(sub.id)).toThrow('no longer exists');
  });

  it('checks addresses: OpenAI-compatible needs one, Ollama defaults to this PC, no credentials in it', () => {
    expect(() => checkBaseUrl('openai-compatible', '')).toThrow('needs the server address');
    expect(checkBaseUrl('ollama', null)).toBe('http://127.0.0.1:11434');
    expect(checkBaseUrl('openai-compatible', 'https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api/v1');
    expect(() => checkBaseUrl('openai-compatible', 'https://u:p@x.example/v1')).toThrow('name or password');
    expect(() => checkBaseUrl('openai-compatible', 'file:///etc/passwd')).toThrow('https://');
    expect(checkBaseUrl('anthropic', null)).toBeNull();
  });

  it('takes an address only where one is used, and plain http:// only on my own network', () => {
    // Anthropic and Gemini always use their own address; OpenAI may go through a proxy.
    expect(() => checkBaseUrl('anthropic', 'https://proxy.example/v1')).toThrow('its own address');
    expect(() => checkBaseUrl('gemini', 'https://proxy.example/v1')).toThrow('its own address');
    expect(checkBaseUrl('openai', 'https://proxy.example/v1')).toBe('https://proxy.example/v1');
    // A key over plain http:// to the internet is refused; LAN, Tailscale and this PC are fine.
    expect(() => checkBaseUrl('openai-compatible', 'http://api.example.com/v1')).toThrow('unencrypted');
    expect(() => checkBaseUrl('ollama', 'http://8.8.8.8:11434')).toThrow('unencrypted');
    for (const ok of [
      'http://192.168.1.20:11434',
      'http://10.0.0.5:1234/v1',
      'http://172.20.1.1:8080/v1',
      'http://100.101.102.103:11434',
      'http://gpu-box:11434',
      'http://ollama.lan:11434',
      'http://box.example-tailnet.ts.net:11434',
      'http://[::1]:11434',
      'http://localhost:1234/v1',
    ])
      expect(checkBaseUrl('ollama', ok), ok).toBeTruthy();
    expect(isLocalHost('172.32.0.1')).toBe(false);
    expect(isLocalHost('fd12:3456::1')).toBe(true);
    expect(isLocalHost('2001:db8::1')).toBe(false);
    const local = (baseUrl: string | null, kind: ConnectionKind = 'openai-compatible') =>
      isLocalConnection({ kind, baseUrl });
    expect(local('http://192.168.1.9:8080/v1')).toBe(true);
    expect(local('http://[::1]:8080/v1')).toBe(true);
    expect(local(null, 'ollama')).toBe(true);
    expect(local('https://openrouter.ai/api/v1')).toBe(false);
    expect(local(null, 'anthropic')).toBe(false);
  });

  it("can't be removed while a profile uses it", () => {
    const c = profiles.addConnection({ kind: 'gemini', label: 'Gemini' });
    const p = profiles.addProfile(profile(c.id));
    expect(() => profiles.removeConnection(c.id)).toThrow('Gemini (work)');
    profiles.removeProfile(p.id);
    profiles.removeConnection(c.id);
    expect(profiles.listConnections()).toEqual([]);
  });

  it('keeps the result of its last check', () => {
    const c = profiles.addConnection({ kind: 'openai', label: 'OpenAI' });
    const after = profiles.recordCheck(c.id, false, 'the key was refused');
    expect(after.check).toMatchObject({ ok: false, detail: 'the key was refused' });
  });
});

describe('model profiles and crews', () => {
  it('five Gemini profiles on one key: same icon, own names and colors, in my order', () => {
    const c = profiles.addConnection({ kind: 'gemini', label: 'Gemini' });
    const colors = ['#d97757', '#10a37f', '#4f8ff7', '#a78bfa', '#f472b6'];
    const made = colors.map((color, i) => profiles.addProfile(profile(c.id, { name: `Gemini ${i + 1}`, color })));
    expect(made.map((p) => p.order)).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(made.map((p) => p.icon))).toEqual(new Set(['spark']));
    const re = profiles.reorderProfiles([made[4]!.id, made[0]!.id]);
    expect(re.map((p) => p.name)).toEqual(['Gemini 5', 'Gemini 1', 'Gemini 2', 'Gemini 3', 'Gemini 4']);
  });

  it('refuses bad input whatever the page sent', () => {
    const c = profiles.addConnection({ kind: 'openai', label: 'OpenAI' });
    expect(() => profiles.addProfile(profile(c.id, { color: 'red' }))).toThrow('color');
    expect(() => profiles.addProfile(profile(c.id, { icon: 'claude-logo' as never }))).toThrow('icons');
    expect(() => profiles.addProfile(profile(c.id, { name: '  ' }))).toThrow('name');
    expect(() => profiles.addProfile(profile('00000000-0000-4000-8000-000000000000'))).toThrow('connection');
    expect(profiles.addProfile(profile(c.id, { color: '#ABCDEF' })).color).toBe('#abcdef');
  });

  it('crews: ordered, no repeats, at most 8; removing a profile drops it from crews and chats', () => {
    const c = profiles.addConnection({ kind: 'anthropic', label: 'A' });
    const a = profiles.addProfile(profile(c.id, { name: 'A', model: 'claude-x' }));
    const b = profiles.addProfile(profile(c.id, { name: 'B', model: 'claude-y' }));
    const crew = profiles.saveCrew({ name: 'Review', profileIds: [b.id, a.id, b.id] });
    expect(crew.profileIds).toEqual([b.id, a.id]);
    expect(() => profiles.saveCrew({ name: 'Empty', profileIds: [] })).toThrow('at least one');
    const store = new Store(db);
    const proj = store.addProject('C:/code/x', 'x');
    const chat = store.createChat(proj.id, 'T', 'claude');
    db.prepare('UPDATE chats SET profile_id = ? WHERE id = ?').run(b.id, chat.id);
    profiles.removeProfile(b.id);
    expect(profiles.listCrews()[0]!.profileIds).toEqual([a.id]);
    expect(
      (db.prepare('SELECT profile_id FROM chats WHERE id = ?').get(chat.id) as { profile_id: string | null })
        .profile_id,
    ).toBeNull();
    const renamed = profiles.saveCrew({ id: crew.id, name: 'Reviewers', profileIds: [a.id] });
    expect(renamed.name).toBe('Reviewers');
    // A crew is never left empty: removing its last profile removes the crew.
    profiles.removeProfile(a.id);
    expect(profiles.listCrews()).toEqual([]);
  });
});

describe('model catalogs', () => {
  it('asks each kind in its own way, without ever putting the key in the URL', () => {
    const a = catalogRequest({ kind: 'anthropic', baseUrl: null }, 'k1')!;
    expect(a.headers['x-api-key']).toBe('k1');
    const g = catalogRequest({ kind: 'gemini', baseUrl: null }, 'k2')!;
    expect(g.url).toContain('/v1beta/openai/models');
    expect(g.headers.authorization).toBe('Bearer k2');
    const o = catalogRequest({ kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' }, null)!;
    expect(o.url).toBe('http://10.0.0.5:11434/api/tags');
    for (const r of [a, g, o]) expect(r.url).not.toMatch(/k1|k2/);
    expect(catalogRequest({ kind: 'claude-subscription', baseUrl: null }, null)).toBeNull();
  });

  it('reads the OpenAI, Anthropic, Gemini and Ollama list shapes', () => {
    expect(parseCatalog('anthropic', { data: [{ id: 'claude-x', display_name: 'Claude X' }] })).toEqual([
      { id: 'claude-x', name: 'Claude X' },
    ]);
    expect(parseCatalog('gemini', { data: [{ id: 'models/gemini-2.5-pro' }] })[0]!.id).toBe('gemini-2.5-pro');
    expect(parseCatalog('openai-compatible', { data: [{ id: 'x/y', name: 'Y', context_length: 128000 }] })).toEqual([
      { id: 'x/y', name: 'Y', contextMax: 128000 },
    ]);
    expect(parseCatalog('ollama', { models: [{ name: 'llama3.3:latest' }] })).toEqual([
      { id: 'llama3.3:latest', name: 'llama3.3:latest' },
    ]);
  });

  it('says why a check failed in its own words only, never the provider text', async () => {
    expect(failureText(401)).toBe('the key was refused');
    expect(failureText(429)).toBe('too many requests (rate limit or out of credit)');
    const echo = async () => new Response('{"error":{"message":"bad key sk-secret"}}', { status: 403 });
    const err = await listModels({ kind: 'openai', baseUrl: null }, 'sk-secret', echo).catch((e: Error) => e);
    expect((err as Error).message).toBe('the key was refused');
    const ok = async () => new Response(JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }), { status: 200 });
    expect((await listModels({ kind: 'openai', baseUrl: null }, 'sk', ok)).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('never follows a redirect, refuses a huge list, and sends plain http only to local addresses', async () => {
    let init: RequestInit | undefined;
    const ok = async (_u: string, i: RequestInit) => {
      init = i;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };
    await listModels({ kind: 'openai', baseUrl: null }, 'sk', ok);
    expect(init?.redirect).toBe('error');
    const huge = async () => new Response('x'.repeat(5 * 1024 * 1024), { status: 200 });
    await expect(listModels({ kind: 'openai', baseUrl: null }, 'sk', huge)).rejects.toThrow('too large');
    // A name that resolves to the internet doesn't get plain http, whatever it looks like.
    const outside = async () => [{ address: '8.8.8.8' }];
    const inside = async () => [{ address: '192.168.1.20' }];
    const conn = { kind: 'openai-compatible' as const, baseUrl: 'http://box.lan:8080/v1' };
    await expect(listModels(conn, 'sk', ok, 15_000, outside)).rejects.toThrow(
      "isn't on this computer or its local network",
    );
    expect(await listModels(conn, 'sk', ok, 15_000, inside)).toEqual([]);
    // Decimal and hex spellings of a public address are normalized first, so they're refused too.
    const dec = { kind: 'openai-compatible' as const, baseUrl: 'http://134744072/v1' };
    await expect(listModels(dec, 'sk', ok, 15_000, inside)).rejects.toThrow("isn't on this computer");
  });
});

describe('what a version should always do', () => {
  it('is kept, changed, left alone by a page that does not know of it, and gone with the version', () => {
    const c = profiles.addConnection({ kind: 'ollama', label: 'Here' });
    const p = profiles.addProfile(profile(c.id, { always: '  Short answers. ' }));
    expect(p.always).toBe('Short answers.');
    expect(profiles.listProfiles()[0]!.always).toBe('Short answers.');
    // An older page or phone sends the rest without it.
    profiles.updateProfile(p.id, { ...profile(c.id), name: 'Other' });
    expect(profiles.listProfiles()[0]).toMatchObject({ name: 'Other', always: 'Short answers.' });
    profiles.updateProfile(p.id, profile(c.id, { always: '' }));
    expect(profiles.listProfiles()[0]!.always).toBeUndefined();
    expect(() => profiles.addProfile(profile(c.id, { always: 'x'.repeat(601) }))).toThrow(/too long/);
    profiles.updateProfile(p.id, profile(c.id, { always: 'Gone with it' }));
    profiles.removeProfile(p.id);
    expect(new Store(db).getSetting('profiles.always', null)).toEqual({});
  });
});

describe('what Settings chooses for this computer', () => {
  it('tells me everything until I say otherwise, and starts new chats as it did', () => {
    const store = new Store(db);
    expect(store.notices()).toEqual({ needsMe: true, finished: true });
    expect(store.setNotices({ needsMe: true, finished: false })).toEqual({ needsMe: true, finished: false });
    expect(store.notices()).toEqual({ needsMe: true, finished: false });
    // Off and on again: what I had chosen, also after a restart.
    store.setNotices({ needsMe: false, finished: false });
    expect(store.notices()).toEqual({ needsMe: false, finished: false });
    store.setNotices({ needsMe: false, finished: false });
    expect(new Store(db).noticesBefore()).toEqual({ needsMe: true, finished: false });
    store.setSetting('notices.computer', { needsMe: false, finished: false });
    expect(store.noticesBefore()).toEqual({ needsMe: true, finished: true });
    store.setSetting('notices.computer', 'broken');
    expect(store.notices()).toEqual({ needsMe: true, finished: true });
    store.setNewChatMode('auto');
    expect(store.newChatMode()).toBe('auto');
    store.setNewChatMode('default');
    expect(store.newChatMode()).toBe('default');
  });
});
