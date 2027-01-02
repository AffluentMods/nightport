import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';
import type { NightportApi } from '../../electron/shared/types';
import { launch, readLog, tempDir, NO_KEYRING } from './helpers';

declare global {
  interface Window {
    switchboard: NightportApi;
  }
}

// The phone app's Desktop link against the real app (docs/contracts.md, section 3): turned on,
// paired from the QR values over pinned TLS, then a chat driven from the "phone" with its reply
// arriving on the event stream. The phone here is this test, doing exactly what the app does.
test.describe.configure({ mode: 'serial' });

/** Of this run alone: the tests of another checkout may be running beside it. */
const PORT = 48_000 + (process.pid % 1000);
const ENV = { SWITCHBOARD_FAKE_PROVIDERS: '1', NIGHTPORT_LINK_HOST: '127.0.0.1', NIGHTPORT_LINK_PORT: String(PORT) };
let userData: string;
let app: ElectronApplication;
let page: Page;
let projectId: number;
let chatId: number;
let fingerprint: string;
let key: string;

interface Reply {
  ok: boolean;
  data?: unknown;
  error?: string;
  code?: string;
}

/** A call as the phone makes it: only the pinned certificate is accepted. */
function call(method: string, p: string, body?: unknown, auth = true): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = https.request(
      {
        host: '127.0.0.1',
        port: PORT,
        method,
        path: p,
        // A connection per call, so each one is checked against the pin (a reused session has no certificate to look at).
        agent: false,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: {
          ...(auth && key ? { authorization: `Bearer ${key}` } : {}),
          ...(raw ? { 'content-type': 'application/json', 'content-length': raw.length } : {}),
        },
      },
      (res) => {
        const cert = (res.socket as TLSSocket).getPeerCertificate(false);
        if (createHash('sha256').update(cert.raw).digest('base64url') !== fingerprint) {
          req.destroy();
          reject(new Error('pin mismatch'));
          return;
        }
        let b = '';
        res.on('data', (c: Buffer) => (b += c.toString()));
        res.on('end', () => resolve(JSON.parse(b) as Reply));
      },
    );
    req.on('error', reject);
    req.end(raw);
  });
}

/** The event stream as the phone keeps it open: its lines as they come, and what ends it. */
function openStream(): { lines: Record<string, unknown>[]; close(): void } {
  const lines: Record<string, unknown>[] = [];
  const stream = https.request({
    host: '127.0.0.1',
    port: PORT,
    path: '/api/v1/events',
    rejectUnauthorized: false,
    checkServerIdentity: () => undefined,
    headers: { authorization: `Bearer ${key}` },
  });
  stream.on('response', (res) => {
    let buf = '';
    res.on('data', (c: Buffer) => {
      buf += c.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        lines.push(JSON.parse(buf.slice(0, i)));
        buf = buf.slice(i + 1);
      }
    });
  });
  stream.on('error', () => undefined);
  stream.end();
  return { lines, close: () => stream.destroy() };
}

test.skip(NO_KEYRING, 'Playwright starts the app without a keyring on Linux');

test.beforeAll(async () => {
  userData = tempDir('np-link-data-');
  const repo = path.join(tempDir('np-link-work-'), 'link-repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  ({ app, page } = await launch(userData, ENV));
  const added = await page.evaluate((p) => window.switchboard.projects.add({ path: p }), repo);
  if (!added.ok) throw new Error(added.error);
  projectId = added.data.id;
  const chat = await page.evaluate(
    (id) => window.switchboard.chats.create({ projectId: id, title: 'Linked chat' }),
    projectId,
  );
  if (!chat.ok) throw new Error(chat.error);
  chatId = chat.data.id;
});

test.afterAll(async () => {
  await app?.close();
});

test('Desktop link is off until turned on, then pairs once from the QR values', async () => {
  const off = await page.evaluate(() => window.switchboard.link.status());
  expect(off.ok && off.data.enabled).toBe(false);
  const refused = await page.evaluate(() => window.switchboard.link.pair());
  expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('Turn on') });
  const on = await page.evaluate(() => window.switchboard.link.setEnabled({ enabled: true }));
  expect(on.ok && on.data.listening).toBe(true);
  const pairing = await page.evaluate(() => window.switchboard.link.pair());
  if (!pairing.ok) throw new Error(pairing.error);
  expect(pairing.data.qr).toMatch(/^data:image\/png;base64,/);
  const url = new URL(pairing.data.url);
  expect(url.searchParams.get('p')).toBe(String(PORT));
  fingerprint = url.searchParams.get('fp')!;
  const paired = await call('POST', '/api/v1/pair', {
    token: url.searchParams.get('t'),
    deviceName: 'Test phone',
    platform: 'android',
  });
  expect(paired.ok).toBe(true);
  key = (paired.data as { deviceKey: string }).deviceKey;
  // The key is nowhere in the app's data or log.
  expect(readLog(userData)).not.toContain(key);
  const status = await page.evaluate(() => window.switchboard.link.status());
  expect(status.ok && status.data.devices.map((d) => d.name)).toEqual(['Test phone']);
});

test('the phone lists chats, sends, and gets the reply on the event stream', async () => {
  const hello = await call('GET', '/api/v1/hello');
  expect(hello.data).toMatchObject({ contracts: { profiles: 1, events: 1, pairing: 1 } });
  const chats = (await call('GET', '/api/v1/chats')).data as { id: string; title: string }[];
  expect(chats.map((c) => c.title)).toContain('Linked chat');

  // Open the stream first, as the phone does, then send.
  const { lines, close } = openStream();
  await expect.poll(() => lines.length).toBeGreaterThan(0);
  expect(lines[0]).toMatchObject({ kind: 'reset' });

  const sent = await call('POST', `/api/v1/chats/${chatId}/send`, { text: 'hello from the phone' });
  expect(sent).toEqual({ ok: true, data: { chatId: String(chatId), queued: false } });
  const messages = () =>
    lines
      .filter((l) => (l.event as { kind?: string } | undefined)?.kind === 'message')
      .map((l) => (l.event as { message: { id: string; author: string; text: string } }).message)
      // A message can come again when the desktop updates it: the phone replaces it by id.
      .filter((m, i, all) => all.findLastIndex((o) => o.id === m.id) === i);
  await expect
    .poll(() => messages().map((m) => `${m.author}:${m.text}`), { timeout: 15_000 })
    .toEqual(['me:hello from the phone', 'model:Echo from claude: hello from the phone']);
  close();

  const page1 = (await call('GET', `/api/v1/chats/${chatId}/messages`)).data as { messages: { name: string }[] };
  expect(page1.messages.map((m) => m.name)).toEqual(['You', 'Claude']);
});

test('a chat moved to another folder or given to another AI on the PC is told to the phone', async () => {
  const { lines, close } = openStream();
  await expect.poll(() => lines.length).toBeGreaterThan(0);
  const made = await page.evaluate(async (projectId) => {
    const chat = await window.switchboard.chats.create({ projectId, title: 'Moved about' });
    if (!chat.ok) throw new Error(chat.error);
    const folder = await window.switchboard.projectFolders.create({ name: 'Elsewhere' });
    if (!folder.ok) throw new Error(folder.error);
    return { chat: chat.data.id, folder: folder.data.id };
  }, projectId);
  const latest = () =>
    lines
      .filter((l) => l.chatId === String(made.chat) && (l.event as { kind?: string } | undefined)?.kind === 'chat')
      .map((l) => (l.event as { chat: { provider: string; listFolderId: string | null } }).chat)
      .at(-1);
  const placed = await page.evaluate(
    (m) => window.switchboard.chats.place({ chatId: m.chat, folderId: m.folder, beforeId: null }),
    made,
  );
  expect(placed.ok).toBe(true);
  await expect.poll(() => latest()?.listFolderId).toBe(String(made.folder));
  const given = await page.evaluate(
    (m) => window.switchboard.chats.retarget({ chatId: m.chat, provider: 'codex' }),
    made,
  );
  expect(given.ok).toBe(true);
  await expect.poll(() => latest()?.provider).toBe('codex');
  close();
});

test('the phone can neither manage the link nor change keys, and a removed phone is refused', async () => {
  // Nothing in the link API manages pairing or connections.
  expect((await call('POST', '/api/v1/connections', {})).code).toBe('not_found');
  const status = await page.evaluate(() => window.switchboard.link.status());
  const id = status.ok ? status.data.devices[0]!.id : '';
  await page.evaluate((i) => window.switchboard.link.revoke({ id: i }), id);
  expect(await call('GET', '/api/v1/hello')).toMatchObject({ ok: false, code: 'unpaired' });
  // Turned off, it stops listening.
  await page.evaluate(() => window.switchboard.link.setEnabled({ enabled: false }));
  await expect(call('GET', '/api/v1/hello')).rejects.toThrow();
});
