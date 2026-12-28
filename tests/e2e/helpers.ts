import os from 'node:os';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { neutralWords } from '../../scripts/release/neutral-words.mjs';

export const ROOT = path.resolve(__dirname, '..', '..');

/** Settings is a dialog over the window: close it (its X) before using what's under it. */
export async function closeSettings(page: Page): Promise<void> {
  const close = page.getByTestId('settings-close');
  if (!(await close.isVisible().catch(() => false))) return;
  await close.click();
  await expect(page.getByTestId('settings-pane')).toHaveCount(0);
}

/** Opens Settings unless it's open already. */
export async function openSettings(page: Page): Promise<void> {
  if (
    await page
      .getByTestId('settings-pane')
      .isVisible()
      .catch(() => false)
  )
    return;
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('settings-pane')).toBeVisible();
}

/**
 * The build under test is the public edition: NIGHTPORT_EDITION=public when it was packaged, or a copy
 * of the repository that holds no other (as edition.config.ts decides).
 */
export const PUBLIC =
  process.env.NIGHTPORT_EDITION === 'public' || !existsSync(path.join(ROOT, 'electron', 'private', 'layer.ts'));
/**
 * Text as the build under test shows it: the public build writes "the user" for the owner's name
 * (scripts/release/neutral-words.mjs), so an expected sentence goes through the same pass there.
 */
export const shown = (text: string): string => (PUBLIC ? neutralWords(text) : text);
/** My name before I set one (electron/profile.ts DEFAULT_NAME). */
export const DEFAULT_NAME = PUBLIC ? 'You' : 'affluent';
export const APP_URL = 'app://switchboard/index.html';
/**
 * Playwright starts Electron with `--password-store=basic`: on Linux that is no keyring at all, and
 * Nightport keeps no key without one. A spec that saves a key can't run there.
 */
export const NO_KEYRING = process.platform === 'linux';

export function tempDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/** Launches the built, unpackaged app (`.vite/build/main.cjs`) with its own data folder. */
export async function launch(
  userData: string,
  extraEnv: Record<string, string> = {},
  /** Chromium switches (a fake microphone, say). */
  extraArgs: string[] = [],
  /** How the sidebar lists the work: my folders with every chat, or (as it is for me at first) the projects. */
  view: 'folders' | 'projects' = 'folders',
): Promise<{ app: ElectronApplication; page: Page }> {
  // The test app opens without stealing focus (SWITCHBOARD_E2E_QUIET) and runs below normal priority,
  // so tests running on this PC never get in the way of what I'm doing on it.
  const env = {
    ...process.env,
    SWITCHBOARD_E2E_QUIET: '1',
    SWITCHBOARD_USER_DATA: userData,
    // Never this PC's phones. The real adb also starts a server that outlives the app and holds on to its
    // output, and close() then waits for that for ever.
    SWITCHBOARD_FAKE_ANDROID: '1',
    ...extraEnv,
  } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', ...extraArgs], cwd: ROOT, env });
  await lowerPriority(app);
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="sidebar"]');
  // Processes started after the window opened (its renderer, the GPU process) are lowered too.
  await lowerPriority(app);
  // The window never takes focus (above), so the page is told it has focus instead: without it,
  // key presses (Ctrl+K and the like) were dropped whenever another app on this PC was in front.
  await emulateFocus(page);
  if (view === 'folders') await listFolders(page);
  return { app, page };
}

/** The sidebar's other list, with my folders and every chat in them, as its button switches to. */
async function listFolders(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'nightport:sidebar-view';
    localStorage.setItem(key, 'folders');
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
}

/** The page acts focused (key events, :focus, document.hasFocus) without its window taking focus. */
export async function emulateFocus(page: Page): Promise<void> {
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  } catch {
    // Not available: the test runs as before.
  }
}

/**
 * Every process of a test app (main, renderers, GPU) at below-normal priority. Best effort. With every core
 * taken by normal programs Windows gives it nothing at all and tests time out: NIGHTPORT_E2E_PRIORITY=normal
 * leaves the app as it runs for me (one test app needs a core or two).
 */
async function lowerPriority(app: ElectronApplication): Promise<void> {
  if (process.env.NIGHTPORT_E2E_PRIORITY === 'normal') return;
  try {
    const pids = await app.evaluate(({ app: a }) => [process.pid, ...a.getAppMetrics().map((m) => m.pid)]);
    for (const pid of new Set(pids)) {
      try {
        os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Gone already, or not ours to change.
      }
    }
  } catch {
    // The app closed before it could be asked.
  }
}

/** Nightport's confirm dialog: waits for it, returns what it says, and picks its action. */
/** Picks something under the arrow beside New chat, by its test id: a team, a huddle, Compare, Broadcast. */
export async function startNew(page: Page, testId: string): Promise<void> {
  await page.getByTestId('nav-new-menu').click();
  await page.getByTestId(testId).click();
}

export async function acceptDialog(page: Page): Promise<string> {
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  await dialog.getByTestId('confirm-ok').click();
  await expect(dialog).toHaveCount(0);
  return text;
}

export function readLog(userData: string): string {
  try {
    return readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8');
  } catch {
    return '';
  }
}

/** New chat, then the folder it works in and (optionally) who answers, before its first message. */
export async function newChatIn(page: Page, projectId: number, provider?: string): Promise<void> {
  await page.getByTestId('nav-new-chat').click();
  const folder = page.getByTestId('setup-folder');
  await expect(folder.locator(`option[value="${projectId}"]`)).toHaveCount(1);
  await folder.selectOption(String(projectId));
  await expect(folder).toHaveValue(String(projectId));
  if (provider) {
    await page.getByTestId('setup-provider').selectOption(provider);
    await expect(page.getByTestId('setup-provider')).toHaveValue(provider);
  }
}

/**
 * For pictures that get published: this PC's own plan (how much of it is used) is nobody's business,
 * so the pages are told there is none. Check each picture with noPlanShown before it is taken.
 */
export async function hideOwnPlan(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...a: unknown[]) => Promise<{ ok: boolean; data: Record<string, unknown> | null }>;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const summary = handlers.get('usage:summary')!;
    ipcMain.removeHandler('usage:summary');
    ipcMain.handle('usage:summary', async (...a: unknown[]) => {
      const r = await summary(...a);
      return r.ok ? { ...r, data: { ...r.data, plan: null, account: null } } : r;
    });
    for (const channel of ['usage:plan', 'usage:account', 'usage:accountCached']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => ({ ok: false, error: 'Not in published pictures.' }));
    }
  });
}

/** Nothing of this PC's own plan may be in a published picture. */
export async function noPlanShown(page: Page): Promise<void> {
  const shown = await page.locator('body').innerText();
  if (/plan \d+%|\d+% of (the week|5 hours)/i.test(shown)) throw new Error("This PC's own plan is on the page.");
}
