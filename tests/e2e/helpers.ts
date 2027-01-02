import os from 'node:os';
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NightportApi } from '../../electron/shared/types';
import { neutralWords } from '../../scripts/release/neutral-words.mjs';

export const ROOT = path.resolve(__dirname, '..', '..');

/** Settings is a dialog over the window: close it (its X) before using what's under it. */
export async function closeSettings(page: Page): Promise<void> {
  const close = page.getByTestId('settings-close');
  if (!(await close.isVisible().catch(() => false))) return;
  await close.click();
  await expect(page.getByTestId('settings-pane')).toHaveCount(0);
}

/** Opens everything folded on the page of Settings that is showing: a setting's details are behind its button. */
export async function unfoldSettings(page: Page): Promise<void> {
  // What a page has to read first is not there at once.
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    for (const row of document.querySelectorAll('.sp-page .sp-folding'))
      row.dispatchEvent(new Event('settings-unfold'));
    for (const fold of document.querySelectorAll<HTMLDetailsElement>('.sp-page details')) fold.open = true;
  });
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
  try {
    await page.getByTestId('settings-button').click();
  } catch (e) {
    throw new Error(`${String(e)}\n${await whatIsOpen(page)}`, { cause: e });
  }
  await expect(page.getByTestId('settings-pane')).toBeVisible();
}

interface Seen {
  presses: string[];
  dialogs: string[];
}

/**
 * Keeps the last presses and keys, and what opened over the page. Once a dialog lay over Settings right after a start
 * (settings20.spec.ts, 1 January 2027), and nothing in the app opens one there without a press. A test window is in
 * the middle of the screen of a PC somebody uses: a press the test didn't make came from there.
 */
async function keepPresses(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: { presses: string[]; dialogs: string[] } = { presses: [], dialogs: [] };
    Object.assign(window, { __npSeen: seen });
    const at = () => `${Math.round(performance.now())} ms`;
    const name = (t: EventTarget | null) => {
      const e = t instanceof Element ? (t.closest('[data-testid]') ?? t) : null;
      return e ? (e.getAttribute('data-testid') ?? e.tagName.toLowerCase()) : 'the page';
    };
    const press = (what: string) => {
      seen.presses.push(what);
      if (seen.presses.length > 8) seen.presses.shift();
    };
    addEventListener('pointerdown', (e) => press(`${at()} press on ${name(e.target)}`), true);
    addEventListener(
      'keydown',
      // A letter alone may be something somebody writes elsewhere: only that there was one.
      (e) =>
        press(`${at()} key ${e.ctrlKey || e.altKey || e.key.length > 1 ? e.code : 'a letter'} on ${name(e.target)}`),
      true,
    );
    const look = (root: ParentNode) => {
      for (const d of root.querySelectorAll('.ui-dialog-backdrop'))
        seen.dialogs.push(`${at()} ${name(d.querySelector('[role="dialog"]'))}`);
    };
    look(document);
    new MutationObserver((changes) => {
      for (const c of changes)
        for (const n of c.addedNodes)
          if (n instanceof Element) {
            if (n.matches('.ui-dialog-backdrop')) look(n.parentElement ?? document);
            else look(n);
          }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

/** What lies over the page, when it came, and what was pressed before it. */
async function whatIsOpen(page: Page): Promise<string> {
  return page
    .evaluate(() => {
      const open = [...document.querySelectorAll('.ui-dialog-backdrop [role="dialog"], dialog[open]')].map(
        (d) =>
          `${d.getAttribute('data-testid') ?? d.className} "${d.querySelector('h1, h2, strong')?.textContent ?? ''}"`,
      );
      const { presses, dialogs } = (window as unknown as { __npSeen?: Seen }).__npSeen ?? { presses: [], dialogs: [] };
      const list = (l: string[]) => l.join('; ') || 'none';
      return `Open now: ${list(open)}. Dialogs that came: ${list(dialogs)}. Last presses: ${list(presses)}.`;
    })
    .catch((e: unknown) => `What is open could not be read: ${String(e)}`);
}

/**
 * The build under test is the public edition: NIGHTPORT_EDITION=public, a checkout without
 * electron/private/layer.ts, or a built .vite/build/main.cjs compiled with the public layer.
 */
const BUILT_PUBLIC = (() => {
  try {
    const main = path.join(ROOT, '.vite', 'build', 'main.cjs');
    if (!existsSync(main)) return false;
    const code = readFileSync(main, 'utf8');
    return /\bedition:\s*['"`]public['"`]/.test(code) && !/\bedition:\s*['"`]private['"`]/.test(code);
  } catch {
    return false;
  }
})();

export const PUBLIC =
  process.env.NIGHTPORT_EDITION === 'public' ||
  !existsSync(path.join(ROOT, 'electron', 'private', 'layer.ts')) ||
  BUILT_PUBLIC;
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
  const skipFirstStart =
    extraEnv.SWITCHBOARD_FAKE_PROVIDERS === '1' &&
    !extraEnv.NIGHTPORT_PRETEND_AI &&
    !extraEnv.NIGHTPORT_FIRST_START &&
    extraEnv.SWITCHBOARD_SKIP_FIRST_START === undefined;
  const env = {
    ...process.env,
    SWITCHBOARD_E2E_QUIET: '1',
    SWITCHBOARD_USER_DATA: userData,
    // Never this PC's phones. The real adb also starts a server that outlives the app and holds on to its
    // output, and close() then waits for that for ever.
    SWITCHBOARD_FAKE_ANDROID: '1',
    ...(skipFirstStart ? { SWITCHBOARD_SKIP_FIRST_START: '1' } : {}),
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
  await keepPresses(page);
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
/** Names are hidden: the mark at the top opens the popup, and the second press shows them again. */
export async function showNames(page: Page): Promise<void> {
  await page.getByTestId('recording-pill').click();
  const popup = page.getByTestId('recording-settings');
  await popup.getByTestId('recording-on').click();
  await popup.getByTestId('recording-done').click();
  await popup.waitFor({ state: 'detached' });
  await page.getByTestId('recording-pill').waitFor({ state: 'detached' });
}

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

async function ensureSidebar(page: Page): Promise<void> {
  if (!(await page.getByTestId('sidebar').isVisible())) {
    await page.getByTestId('toggle-sidebar').click();
    await expect(page.getByTestId('sidebar')).toBeVisible();
  }
}

/** Switches this profile out of 2.0 Simple view so full-sidebar and title-bar controls are shown (persists in SQLite). */
export async function fullSidebar(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const api = (window as unknown as { switchboard: NightportApi }).switchboard;
    const r = await api.settings.setSimpleView({ enabled: false });
    if (!r.ok) throw new Error(r.error);
    window.dispatchEvent(new CustomEvent('nightport:simple-view', { detail: false }));
  });
  await ensureSidebar(page);
  await expect(page.getByTestId('sidebar-more-toggle')).toHaveAttribute('aria-expanded', 'true');
}

/** Something in the menu of a talk that is going: "Pause after this round", "Stop without an answer". */
export async function talkMenu(page: Page, item: 'huddle-pause' | 'huddle-stop'): Promise<void> {
  await page.getByTestId('huddle-menu').click();
  await page.getByTestId(item).click();
}

/** A first message in the open chat, and its answer: an empty chat has no Changes and Preview yet. */
export async function beginChat(page: Page): Promise<void> {
  await page.getByTestId('composer').fill('hello there');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('copy-reply').last()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('toggle-changes')).toBeVisible();
}

/** Opens a fold of a page ("More choices", "Who is on it"), when it is shut. */
export async function openFold(page: Page, testId: string): Promise<void> {
  const fold = page.getByTestId(testId);
  if (!(await fold.evaluate((el) => (el as HTMLDetailsElement).open))) await fold.locator('summary').first().click();
}

/** Everything they said in a talk is under a fold: opens it. */
export async function openTalkLog(page: Page): Promise<void> {
  const toggle = page.getByTestId('huddle-log-toggle');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(page.getByTestId('huddle-log')).toBeVisible();
}

/** Opens the Brain (Map of your work) via the 2.0 Library page (or scoped project sidebar), as its plain lists. */
export async function openBrain(page: Page): Promise<void> {
  await ensureSidebar(page);
  const scoped = page.getByTestId('city-button');
  if (await scoped.isVisible()) {
    await scoped.click();
  } else {
    await page.getByTestId('library-button').click();
    await page.getByTestId('library-map').click();
  }
  await expect(page.getByTestId('core-pane')).toBeVisible();
  // The Library's door opens the map itself.
  const asList = page.getByTestId('brain-close-map');
  if (await asList.isVisible()) await asList.click();
  await expect(page.getByTestId('brain-home')).toBeVisible({ timeout: 20_000 });
}

/** Denies a 2.0 PermissionCard (No -> optional reason -> Say no in page dialog). */
export async function denyPermission(scope: Page | Locator, reason?: string): Promise<void> {
  const root = 'page' in scope ? scope.page() : scope;
  await scope.getByTestId('permission-deny').click();
  if (reason !== undefined) await root.getByTestId('permission-message').fill(reason);
  await root.getByTestId('permission-deny-confirm').click();
}

/** Opens the "Do not ask for this again" fold on a 2.0 PermissionCard if closed. */
export async function openPermissionRepeat(scope: Page | Locator): Promise<void> {
  const details = scope.getByTestId('permission-repeat');
  if ((await details.getAttribute('open')) === null) {
    await details.locator('summary').click();
  }
}

/** Picks a permission mode from the 2.0 What-may-it-do popover (or Exact levels when hidden behind it). */
export async function setChatMode(page: Page, mode: string): Promise<void> {
  await page.getByTestId('mode-select').click();
  const direct = page.getByTestId(`pop-mode-${mode}`);
  if (await direct.isVisible().catch(() => false)) {
    await direct.click();
    return;
  }
  await page.getByTestId('pop-mode-exact-levels').click();
  await page.getByTestId(`exact-level-${mode}`).click();
}

/** Opens the 2.0 composer + menu and picks "Add a file". */
export async function attachFile(page: Page): Promise<void> {
  await page.getByTestId('attach').click();
  await page.getByTestId('pop-attach-file').click();
}

/** Opens a chat-more menu action, expanding "More actions" if it is a secondary item. */
export async function openChatMoreAction(page: Page, testId: string): Promise<void> {
  await page.getByTestId('chat-more').click();
  const item = page.getByTestId(testId);
  if (!(await item.isVisible().catch(() => false))) {
    await page.getByRole('menuitem', { name: /More actions/ }).click();
  }
  await item.click();
}

/** Opens built-in Guides (development knowledge) via the 2.0 Library page. */
export async function openGuides(page: Page): Promise<void> {
  await ensureSidebar(page);
  await page.getByTestId('library-button').click();
  await page.getByTestId('library-guides').click();
}

/** Opens Skills via the 2.0 Library page. */
export async function openSkills(page: Page): Promise<void> {
  await ensureSidebar(page);
  await page.getByTestId('library-button').click();
  await page.getByTestId('library-skills').click();
}

/** Opens Practice via the command palette (Help's "Set up again" now opens AI setup). */
export async function openGetStarted(page: Page): Promise<void> {
  await page.keyboard.press('Control+K');
  const input = page.getByTestId('palette-input');
  await input.fill('Practice: try a first change');
  await input.press('Enter');
  await page.getByTestId('practice-page').waitFor();
}

/** Opens Workspace setup for a project via the 2.0 Projects page -> Project Overview. */
export async function openWorkspaceSetup(page: Page, projectId: number): Promise<void> {
  await ensureSidebar(page);
  const back = page.getByTestId('scope-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId('projects-button').click();
  await page.getByTestId(`projects-row-${projectId}`).click();
  await page
    .getByTestId('ov-workspace-setup')
    .or(page.getByTestId('ov-game-studio'))
    .or(page.getByTestId('ov-studio-upgrade-review'))
    .first()
    .click();
  // Set up this project asks the short questions first; all of the choices are behind More choices.
  const all = page.getByTestId('set-up-more');
  await all.or(page.getByTestId('game-studio-dialog')).first().waitFor();
  if (await all.isVisible()) await all.click();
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
  const chip = page.getByTestId('new-chat-project-chip');
  await expect(chip).toBeVisible({ timeout: 15_000 });
  await chip.click();
  const option = page.getByTestId(`pop-project-${projectId}`);
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.getByTestId('pop-project')).toHaveCount(0);
  if (provider) {
    await page.getByTestId('model-button').click();
    await page.getByTestId(`pop-ai-${provider}`).click();
    await expect(page.getByTestId('pop-ai')).toHaveCount(0);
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

/**
 * The app with every button in its sidebar and top bar, as after More: what 2.0 puts away until somebody asks is
 * where the specs from before it press.
 */
export async function launchFull(...how: Parameters<typeof launch>): ReturnType<typeof launch> {
  const opened = await launch(...how);
  const saved = await opened.page.evaluate(() => window.switchboard.settings.setSimpleView({ enabled: false }));
  if (!saved.ok) throw new Error(saved.error);
  await opened.page.evaluate(() => window.dispatchEvent(new CustomEvent('nightport:simple-view', { detail: false })));
  return opened;
}

/** The page of a project (the first one listed, unless told which), from the list of them. */
export async function openProject(page: Page, projectId?: number): Promise<void> {
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('Projects: every folder');
  await page.getByTestId('palette-input').press('Enter');
  const row =
    projectId === undefined
      ? page.locator('[data-testid^="projects-row-"]')
      : page.getByTestId(`projects-row-${projectId}`);
  await row.first().click();
  await page.getByTestId('project-overview').waitFor();
}

/** The full Checks page of a project: Project page -> Checks dialog -> full Checks page. */
export async function openChecks(page: Page, projectId?: number): Promise<void> {
  await openProject(page, projectId);
  await page.getByTestId('ov-checks').click();
  await page.getByTestId('checks-dialog-page').click();
  await page.getByTestId('checks-pane').waitFor();
}

/** The full set-up window of a project, from its page: Set up this project, then More choices. */
export async function openSetUp(page: Page, projectId?: number): Promise<void> {
  await openProject(page, projectId);
  await page.getByTestId('ov-game-studio').click();
  await page.getByTestId('set-up-more').click();
}

/** What changed keeps branch, staging, commit message and pull request behind "For people who know Git". */
export async function gitFold(page: Page): Promise<void> {
  const fold = page.getByTestId('changes-git');
  await fold.waitFor();
  if (!(await fold.evaluate((el) => (el as HTMLDetailsElement).open))) await fold.locator('summary').first().click();
}
