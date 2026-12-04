import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { NightportApi } from '../../electron/shared/types';
import { launch, tempDir } from './helpers';

declare global {
  interface Window {
    switchboard: NightportApi;
  }
}

// Run only against a public build (NIGHTPORT_EDITION=public npx electron-forge package). The private
// build's own suite covers everything else; this checks the public one has none of its parts.
test.skip(process.env.NIGHTPORT_EDITION !== 'public', 'needs the public build');

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  // Real providers, not fakes: the public build must have no subscription models at all.
  ({ app, page } = await launch(tempDir('np-public-data-'), {}));
});

test.afterAll(async () => {
  await app?.close();
});

test('first-run setup shows on a fresh install and stays up until its profile is made', async () => {
  const setup = page.getByTestId('first-run-onboarding');
  await expect(setup).toBeVisible();
  await setup.getByTestId('onboard-provider-ollama').click();
  await setup.getByTestId('onboard-profile-name').fill('Local helper');
  await setup.getByTestId('onboard-submit-btn').click();
  // No Ollama runs here, so its check fails quietly; the profile is still made, then setup closes.
  await expect(setup).toHaveCount(0, { timeout: 15_000 });
  const profiles = await page.evaluate(() => window.switchboard.profiles.list());
  expect(profiles.ok && profiles.data.map((p) => p.name)).toEqual(['Local helper']);
  // With a connection saved, it doesn't come back.
  await page.reload();
  await page.waitForSelector('[data-testid="sidebar"]');
  await expect(setup).toHaveCount(0);
});

test('the public build is the public edition, with no subscription sign-ins or lab', async () => {
  expect(await page.evaluate(() => window.switchboard.edition())).toEqual({ ok: true, data: 'public' });
  const accounts = await page.evaluate(() => window.switchboard.claudeAccounts.list({ status: false }));
  expect(accounts).toEqual({ ok: true, data: [] });
  const added = await page.evaluate(() => window.switchboard.claudeAccounts.add({ name: 'Work' }));
  expect(added).toMatchObject({ ok: false, error: expect.stringContaining('not part of this edition') });
  const statuses = await page.evaluate(() => window.switchboard.providers.status());
  const ids = statuses.ok ? statuses.data.map((s) => s.id) : [];
  expect(ids).not.toContain('claude');
  expect(ids).not.toContain('codex');
  expect(ids).not.toContain('gemini');
  // Only API kinds can be added.
  const sub = await page.evaluate(() =>
    window.switchboard.connections.add({ kind: 'claude-subscription' as never, label: 'x', baseUrl: null }),
  );
  expect(sub.ok).toBe(false);
  const conn = await page.evaluate(() =>
    window.switchboard.connections.add({ kind: 'ollama', label: 'Local', baseUrl: null }),
  );
  expect(conn).toMatchObject({ ok: true, data: { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' } });
});
