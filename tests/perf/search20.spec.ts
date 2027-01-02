// How quick the box at the top and the Search page are on the heavy profile (heavy-seed.ts): from a key to
// the rows on screen. Run: npx playwright test -c playwright.perf.config.ts search20
import { expect, test, _electron as electron, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { seedHeavy } from './heavy-seed';

const ROUNDS = 12;
const line = (name: string, xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]!);
  return `${name}: half within ${at(0.5)} ms, slowest ${at(1)} ms (${s.length} times)`;
};

/** Types into a field and waits, in the page itself, until the rows are there. */
const typed = (page: Page, field: string, words: string, found: string) =>
  page.evaluate(
    async ({ field, words, found }) => {
      const input = document.querySelector<HTMLInputElement>(`[data-testid="${field}"]`)!;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const put = (v: string) => {
        set.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      put('');
      await new Promise((r) => setTimeout(r, 500));
      const t0 = performance.now();
      put(words);
      while (!document.querySelector(found)) {
        if (performance.now() - t0 > 10_000) throw new Error(`Nothing for ${words} at ${found}`);
        await new Promise((r) => requestAnimationFrame(r));
      }
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      return performance.now() - t0;
    },
    { field, words, found },
  );

test('search on 150 chats, 14,400 messages and 300 notes', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'np-search20-'));
  const env = { ...process.env, SWITCHBOARD_USER_DATA: userData, SWITCHBOARD_FAKE_PROVIDERS: '1' } as Record<
    string,
    string
  >;
  delete env.ELECTRON_RUN_AS_NODE;
  const start = () => electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..', '..'), env });
  // The first start makes the database the seed goes into.
  const first = await start();
  await (await first.firstWindow()).waitForSelector('[data-testid="sidebar"]', { timeout: 60_000 });
  await first.close();
  seedHeavy(userData);
  const app = await start();
  const out: string[] = [];
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60_000 });
    await page.waitForTimeout(3000);

    const title = await page.evaluate(async () => {
      const p = await window.switchboard.projects.list();
      if (!p.ok) throw new Error(p.error);
      const r = await window.switchboard.chats.list({ projectId: p.data[0]!.id });
      if (!r.ok) throw new Error(r.error);
      return r.data[0]!.title;
    });
    const word = title.split(' ')[0]!;

    const open: number[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      open.push(
        await page.evaluate(async () => {
          const t0 = performance.now();
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
          while (!document.querySelector('[data-testid="palette"] [role="option"]'))
            await new Promise((r) => requestAnimationFrame(r));
          return performance.now() - t0;
        }),
      );
    }
    out.push(line('The box opens', open));

    const times = async (name: string, field: string, words: string, found: string) => {
      const xs: number[] = [];
      for (let i = 0; i < ROUNDS; i++) xs.push(await typed(page, field, words, found));
      out.push(line(name, xs));
    };
    await times('Box, a chat by name', 'palette-input', word, '[data-testid="palette-group-chats"]');
    await times('Box, an old name (Huddle)', 'palette-input', 'huddle', '[data-testid="palette-group-do"]');
    await times('Box, a typing mistake', 'palette-input', 'notifcation', '[data-testid="palette-group-settings"]');
    await times('Box, messages and notes', 'palette-input', 'handler', '[data-testid="palette-group-found"]');

    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Shift+F');
    await expect(page.getByTestId('search-input')).toBeVisible();
    await times('Search page, messages', 'search-input', 'handler', '[data-testid="search-results"]');
  } finally {
    await app.close();
  }
  writeFileSync(process.env.NP_OUT ?? path.join(tmpdir(), 'np-search20.txt'), out.join('\n'));
  console.log(out.join('\n'));
});
