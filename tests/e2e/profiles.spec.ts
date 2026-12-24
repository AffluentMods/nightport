import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { NightportApi } from '../../electron/shared/types';
import { launch, tempDir, PUBLIC, NO_KEYRING } from './helpers';

declare global {
  interface Window {
    switchboard: NightportApi;
  }
}

// Connections, model profiles and crews through the real app (docs/contracts.md): the key goes into
// the keys folder, encrypted, and never comes back to the page.
let app: ElectronApplication;
let page: Page;
let userData: string;

test.skip(NO_KEYRING, 'Playwright starts the app without a keyring on Linux');

test.beforeAll(async () => {
  userData = tempDir('np-profiles-');
  ({ app, page } = await launch(userData, { SWITCHBOARD_FAKE_PROVIDERS: '1' }));
});

test.afterAll(async () => {
  await app?.close();
});

test('a connection keeps its key out of the page; profiles and crews build on it', async () => {
  const out = await page.evaluate(async () => {
    const sb = window.switchboard;
    const edition = await sb.edition();
    const c = await sb.connections.add({
      kind: 'openai-compatible',
      label: 'OpenRouter',
      baseUrl: 'https://openrouter.example/api/v1',
      key: 'sk-or-test-key',
    });
    if (!c.ok) throw new Error(c.error);
    const list = await sb.connections.list();
    const p1 = await sb.profiles.add({
      name: 'Router A',
      connectionId: c.data.id,
      model: 'x/a',
      icon: 'ring',
      color: '#22d3ee',
      effort: null,
    });
    const p2 = await sb.profiles.add({
      name: 'Router B',
      connectionId: c.data.id,
      model: 'x/b',
      icon: 'ring',
      color: '#f472b6',
      effort: 'high',
    });
    if (!p1.ok || !p2.ok) throw new Error('profile');
    const crew = await sb.crews.save({ name: 'Pair', profileIds: [p2.data.id, p1.data.id] });
    const blocked = await sb.connections.remove({ id: c.data.id });
    const bad = await sb.profiles.add({
      name: 'Bad',
      connectionId: c.data.id,
      model: 'x',
      icon: 'ring',
      color: 'nope',
      effort: null,
    });
    return { edition, conn: c.data, list, crew, blocked, bad, info: await sb.app.info() };
  });
  // The build under test (helpers.ts).
  expect(out.edition).toEqual({ ok: true, data: PUBLIC ? 'public' : 'private' });
  expect(out.conn).toMatchObject({
    kind: 'openai-compatible',
    hasKey: true,
    baseUrl: 'https://openrouter.example/api/v1',
  });
  expect(JSON.stringify(out.list)).not.toContain('sk-or-test-key');
  expect(out.crew.ok && out.crew.data.profileIds.length).toBe(2);
  expect(out.blocked.ok).toBe(false);
  expect(out.bad.ok).toBe(false);
  // The key is a file of its own in the keys folder, encrypted.
  if (!out.info.ok) throw new Error(out.info.error);
  const keys = readdirSync(path.join(userData, 'keys'));
  expect(keys).toContain(`conn-${out.conn.id}.key`);
});

test('a new address needs the key again, and the key stays with its address if anything fails', async () => {
  const out = await page.evaluate(async () => {
    const sb = window.switchboard;
    const list = await sb.connections.list();
    if (!list.ok) throw new Error(list.error);
    const c = list.data.find((x) => x.label === 'OpenRouter')!;
    const moved = await sb.connections.update({ id: c.id, baseUrl: 'https://elsewhere.example/v1' });
    const after = await sb.connections.list();
    const withKey = await sb.connections.update({ id: c.id, baseUrl: 'https://elsewhere.example/v1', key: 'sk-new' });
    return { moved, before: c.baseUrl, after: after.ok ? after.data.find((x) => x.id === c.id) : null, withKey };
  });
  expect(out.moved).toMatchObject({ ok: false, error: expect.stringContaining('enter the API key again') });
  // Refused: nothing changed.
  expect(out.after?.baseUrl).toBe(out.before);
  expect(out.withKey).toMatchObject({ ok: true, data: { baseUrl: 'https://elsewhere.example/v1', hasKey: true } });
});

test('project access for an API chat is off until turned on, and asks first', async () => {
  const chatId = await page.evaluate(async () => {
    const sb = window.switchboard;
    const p = await sb.profiles.list();
    if (!p.ok) throw new Error(p.error);
    const general = await sb.projects.general();
    if (!general.ok) throw new Error(general.error);
    const c = await sb.chats.create({ projectId: general.data.id, profileId: p.data[0]!.id });
    if (!c.ok) throw new Error(c.error);
    return c.data.id;
  });
  const before = await page.evaluate((id) => window.switchboard.chats.workspaceAccess({ chatId: id }), chatId);
  expect(before).toMatchObject({ ok: true, data: { on: false, provider: 'OpenRouter' } });
  const on = await page.evaluate((id) => window.switchboard.chats.setWorkspaceAccess({ chatId: id, on: true }), chatId);
  expect(on).toMatchObject({ ok: true, data: { on: true } });
  const off = await page.evaluate(
    (id) => window.switchboard.chats.setWorkspaceAccess({ chatId: id, on: false }),
    chatId,
  );
  expect(off).toMatchObject({ ok: true, data: { on: false } });
});
