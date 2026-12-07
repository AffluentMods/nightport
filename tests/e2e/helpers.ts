import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(__dirname, '..', '..');
export const APP_URL = 'app://switchboard/index.html';

export function tempDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/** Launches the built, unpackaged app (`.vite/build/main.cjs`) with its own data folder. */
export async function launch(
  userData: string,
  extraEnv: Record<string, string> = {},
  /** Chromium switches (a fake microphone, say). */
  extraArgs: string[] = [],
): Promise<{ app: ElectronApplication; page: Page }> {
  const env = { ...process.env, SWITCHBOARD_USER_DATA: userData, ...extraEnv } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', ...extraArgs], cwd: ROOT, env });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="sidebar"]');
  return { app, page };
}

/** Nightport's confirm dialog: waits for it, returns what it says, and picks its action. */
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
