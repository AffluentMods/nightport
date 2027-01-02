import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { NightportApi } from '../../electron/shared/types';
import { launch, tempDir, PUBLIC, unfoldSettings } from './helpers';

declare global {
  interface Window {
    switchboard: NightportApi;
  }
}

// Run only against a public build (NIGHTPORT_EDITION=public npx electron-forge package). The public
// edition runs Claude Code, Codex and agy the way the private one does, but only the copies the
// person installed. These runs never see this PC's own: home, app data and PATH are temp folders,
// with only Node (for the stand-in Claude Code below) and Git (projects are repositories) on PATH.
test.skip(!PUBLIC, 'needs the public build');

const SYSTEM = process.env.SystemRoot ?? 'C:\\Windows';

/** Git's own folder from the real PATH: it holds git and nothing else Nightport looks for. */
const gitDir = (process.env.PATH ?? '')
  .split(path.delimiter)
  .find((d) => d && existsSync(path.join(d, process.platform === 'win32' ? 'git.exe' : 'git')));

/**
 * The stand-in Claude Code: `auth status` says it is signed in, and a chat (stream-json on stdin
 * and stdout, the protocol Nightport's own client speaks) gets a short streamed reply.
 */
const STAND_IN_CLAUDE = String.raw`
const args = process.argv.slice(2);
if (args.join(' ') === 'auth status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  process.exit(0);
}
if (!args.includes('stream-json')) process.exit(1);
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const session = '0f0e0d0c-0b0a-4908-8706-050403020100';
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    const m = JSON.parse(line);
    if (m.type === 'control_request') {
      const response =
        m.request.subtype === 'initialize'
          ? { commands: [], models: [{ value: 'opus', displayName: 'Opus', description: 'Stand-in' }], account: {} }
          : {};
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
      return;
    }
    if (m.type !== 'user') return;
    const c = m.message.content;
    const text = typeof c === 'string' ? c : c.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
    const reply = 'Stand-in Claude heard: ' + text.split('\n').pop();
    out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-stand-in', apiKeySource: 'none', claude_code_version: '0.0.1' });
    for (const piece of [reply.slice(0, 9), reply.slice(9)])
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }, parent_tool_use_id: null, session_id: session });
    out({ type: 'assistant', message: { model: 'claude-stand-in', content: [{ type: 'text', text: reply }] }, parent_tool_use_id: null, uuid: 'a-' + Date.now(), session_id: session });
    out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: session, modelUsage: { 'claude-stand-in': { inputTokens: 10, outputTokens: 5, costUSD: 0 } } });
  })
  .on('close', () => process.exit(0));
`;

/** A home with nothing installed, or with a stand-in npm-installed Claude Code that is signed in. */
function sandbox(withClaude: boolean): Record<string, string> {
  const home = tempDir('np-public-home-');
  const appData = path.join(home, 'AppData', 'Roaming');
  const localAppData = path.join(home, 'AppData', 'Local');
  mkdirSync(appData, { recursive: true });
  mkdirSync(localAppData, { recursive: true });
  if (withClaude) {
    const pkg = path.join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, 'cli.js'), STAND_IN_CLAUDE);
  }
  return {
    USERPROFILE: home,
    HOME: home,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    PATH: [path.dirname(process.execPath), gitDir ?? '', path.join(SYSTEM, 'System32'), SYSTEM]
      .filter(Boolean)
      .join(path.delimiter),
  };
}

test.describe('nothing installed', () => {
  let app: ElectronApplication;
  let page: Page;
  test.beforeAll(async () => {
    ({ app, page } = await launch(tempDir('np-public-data-'), sandbox(false)));
  });
  test.afterAll(async () => {
    await app?.close();
  });

  test('first-run setup shows on a fresh install, lets you pick Free AI or skip, and stays closed after skipping', async () => {
    const setup = page.getByTestId('first-run-onboarding');
    await expect(setup).toBeVisible();
    await setup.getByTestId('welcome-setup').click();
    await expect(setup.getByTestId('pick-ai-claude')).toBeVisible();
    await expect(setup.getByTestId('pick-ai-codex')).toBeVisible();
    await expect(setup.getByTestId('pick-ai-free')).toBeVisible();
    await setup.getByTestId('onboard-skip-btn').click();
    await expect(setup).toHaveCount(0, { timeout: 15_000 });
    // After skipping, it does not come back on reload.
    await page.reload();
    await page.waitForSelector('[data-testid="sidebar"]');
    await expect(setup).toHaveCount(0);
  });

  test('the public build is the public edition: the CLIs are listed as not installed, and no lab', async () => {
    expect(await page.evaluate(() => window.switchboard.edition())).toEqual({ ok: true, data: 'public' });
    const statuses = await page.evaluate(() => window.switchboard.providers.status());
    const byId = new Map((statuses.ok ? statuses.data : []).map((s) => [s.id, s]));
    expect(byId.get('claude')).toMatchObject({ ok: false, detail: "Claude Code isn't installed." });
    expect(byId.get('codex')).toMatchObject({ ok: false, detail: "Codex isn't installed." });
    expect(byId.get('gemini')).toMatchObject({ ok: false });
    // Subscription connection kinds are still not something to add: the CLIs are the way in.
    const sub = await page.evaluate(() =>
      window.switchboard.connections.add({ kind: 'claude-subscription' as never, label: 'x', baseUrl: null }),
    );
    expect(sub.ok).toBe(false);
    const conn = await page.evaluate(() =>
      window.switchboard.connections.add({ kind: 'ollama', label: 'Local', baseUrl: null }),
    );
    expect(conn).toMatchObject({ ok: true, data: { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' } });
  });
});

test.describe('Claude Code installed and signed in', () => {
  let app: ElectronApplication;
  let page: Page;
  test.beforeAll(async () => {
    ({ app, page } = await launch(tempDir('np-public-data-'), sandbox(true)));
  });
  test.afterAll(async () => {
    await app?.close();
  });

  test('no key is asked for, and Claude Code is shown as Ready on this PC with its own sign-in', async () => {
    const statuses = await page.evaluate(() => window.switchboard.providers.status());
    const claude = (statuses.ok ? statuses.data : []).find((s) => s.id === 'claude');
    expect(claude).toMatchObject({ ok: true, detail: 'Signed in (claude.ai)' });
    expect(claude?.path?.split(path.sep).slice(-2)).toEqual(['claude-code', 'cli.js']);
    await expect(page.getByTestId('first-run-onboarding')).toBeVisible();
    await page.getByTestId('welcome-setup').click();
    await expect(page.getByTestId('ai-tag-claude')).toContainText('Ready on this computer', { timeout: 10_000 });
    await page.getByTestId('onboard-skip-btn').click();
    await expect(page.getByTestId('first-run-onboarding')).toHaveCount(0);
    const accounts = await page.evaluate(() => window.switchboard.claudeAccounts.list({ status: false }));
    expect(accounts.ok && accounts.data.map((a) => a.isDefault)).toEqual([true]);
  });

  test("a Claude chat streams its reply from the installed Claude Code, through Nightport's own client", async () => {
    const repo = path.join(tempDir('np-public-work-'), 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', repo]);
    const added = await page.evaluate((p) => window.switchboard.projects.add({ path: p }), repo);
    if (!added.ok) throw new Error(added.error);
    const chat = await page.evaluate(
      (id) => window.switchboard.chats.create({ projectId: id, title: 'Stand-in chat', provider: 'claude' }),
      added.data.id,
    );
    if (!chat.ok) throw new Error(chat.error);
    await page.reload();
    await page.getByTestId(`chat-${chat.data.id}`).click();
    const box = page.getByTestId('composer');
    await box.fill('Hello from the public build');
    await box.press('Enter');
    await expect(page.getByTestId('transcript')).toContainText('Stand-in Claude heard: Hello from the public build', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('send')).toBeVisible({ timeout: 15_000 });
    // Stored as the chat's reply, from the stand-in's model.
    const snap = await page.evaluate((id) => window.switchboard.chats.snapshot({ chatId: id }), chat.data.id);
    if (!snap.ok) throw new Error(snap.error);
    expect(JSON.stringify(snap.data)).toContain('Stand-in Claude heard: Hello from the public build');
  });

  test('a new chat can pick Claude, Codex or Gemini, and Settings has the page of your AIs and nothing of the private edition', async () => {
    await page.getByTestId('nav-new-chat').click();
    await page.getByTestId('model-button').click();
    const pop = page.getByTestId('pop-ai');
    for (const id of ['claude', 'codex', 'gemini']) await expect(pop.getByTestId(`pop-ai-${id}`)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('settings-button').click();
    await expect(page.locator('[data-section="common"]')).toBeVisible();
    await page.getByTestId('settings-nav-ais').click();
    await expect(page.locator('[data-section="ais"]')).toBeVisible();
    const ais = page.getByTestId('provider-status');
    for (const name of ['Claude', 'ChatGPT', 'Gemini', 'An AI on this computer']) await expect(ais).toContainText(name);
    await expect(ais.getByTestId('accounts-card-gemini')).toBeVisible();
    await expect(page.getByTestId('add-connection-btn')).toBeVisible();
    // What only the private edition has: the lab's tools and its own way in for a phone.
    for (const id of ['ais', 'tools', 'phone']) {
      await page.getByTestId(`settings-nav-${id}`).click();
      await expect(page.locator(`[data-section="${id}"]`)).toBeVisible();
      await unfoldSettings(page);
      if (id === 'tools') await expect(page.getByTestId('tools-section')).toBeVisible();
      await expect(page.locator('[data-testid="mcp-lab"], #lab-for-claude, #settings-phone-access')).toHaveCount(0);
      await expect(page.getByTestId('settings-pane')).not.toContainText(/Lab AI|homelab/i);
    }
  });
});
