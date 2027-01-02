// The automatic run: the three stories at three widths, then every button that can be reached.
//   npx vite build -c vite.demo.config.mts && node demo/tests/run.mjs [folder for pictures]
// It fails on a page error, a refused or failed request, a request to another address, a page that fell over, a story
// that doesn't get to its end, and anything left in the browser's storage.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openDemo } from './open.mjs';

const OUT = process.argv[2];
if (OUT) mkdirSync(OUT, { recursive: true });
const WIDTHS = [1440, 1024, 390];
const problems = [];
const check = (ok, what) => {
  if (!ok) problems.push(what);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};
const size = (width) => ({ width, height: width < 500 ? 844 : 900 });

/** Presses Skip ahead until the story waits for the visitor or is over. */
async function skip(page) {
  const b = page.getByTestId('demo-skip');
  for (let n = 0; n < 40 && (await b.isVisible()); n++) {
    await b.click({ timeout: 1000 }).catch(() => undefined);
    await page.waitForTimeout(150);
  }
}

/** A yes on the card. Where the command does not fit on a small screen, the app shows all of it first and asks there. */
async function allow(page) {
  await page.getByTestId('permission-allow').first().click();
  const all = page.getByTestId('permission-all');
  await page.waitForTimeout(200);
  if (await all.isVisible()) await all.getByTestId('permission-allow').click();
}

/** What lies on top of each of the bar's buttons that isn't that button: empty when all can be pressed. */
const covered = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#demo-bar button, #demo-bar a')]
      .filter((b) => b.offsetParent !== null || b.getClientRects().length)
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
      .map((b) => b.textContent),
  );

/** The app's question is open: it is inside the app's part, its buttons can be pressed, and so can the bar's. */
async function questionOpen(page, at) {
  const where = await page.evaluate(() => {
    const d = document.querySelector('dialog[open]');
    const bar = document.getElementById('demo-bar').getBoundingClientRect();
    const r = d.getBoundingClientRect();
    return {
      fills: Math.round(r.top) === 0 && Math.abs(r.bottom - bar.top) < 2 && Math.round(r.width) === innerWidth,
      own: [...d.querySelectorAll('button')].every((b) => {
        const q = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2));
      }),
      focus: d.contains(document.activeElement),
    };
  });
  const under = await covered(page);
  check(where.fills && where.own && where.focus, `${at}: the question fills the app's part (${JSON.stringify(where)})`);
  check(under.length === 0, `${at}: the bar can be pressed while it is open ${under.join(', ')}`);
}

async function stories(width, yes) {
  const d = await openDemo(size(width));
  const { page } = d;
  const t = (id) => page.getByTestId(id);
  const shot = async (name) => {
    if (!OUT || !yes) return;
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT, `${width}-${name}.png`) });
  };
  const says = (words) => page.locator('#demo-bar .demo-line').filter({ hasText: words }).waitFor({ timeout: 9000 });
  const decide = async () => {
    if (yes) return allow(page);
    await t('permission-deny').first().click();
    await t('permission-deny-confirm').click();
  };
  /** The bar's own next step; in the second round from another page, as someone who looked around. */
  const act = async () => {
    if (!yes) {
      await page.evaluate(() => window.__demo.open('home'));
      await t('home').waitFor();
    }
    await t('demo-act').click();
  };
  const at = `${width}, ${yes ? 'Allow' : 'Deny'}`;
  try {
    await page.waitForTimeout(700);
    if (yes)
      check(
        d.seen.bytes < 2_000_000,
        `${width}: first load is ${(d.seen.bytes / 1e6).toFixed(2)} MB in ${d.seen.requests} requests`,
      );
    await shot('0-home');

    await t('demo-change').click();
    await page.waitForTimeout(2600);
    await shot('1a-working');
    await skip(page);
    await t('permission-card').first().waitFor();
    await shot('1b-asks');
    await decide();
    await skip(page);
    await says('read what changed');
    await shot('1c-done');
    await act();
    await page.locator('.diff-view').first().waitFor();
    await shot('1d-changes');
    // The app's own greys: an older build target turns them reddish.
    const ground = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d');
      c.fillStyle = getComputedStyle(document.querySelector('[data-testid="changes-pane"]')).backgroundColor;
      c.fillRect(0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data];
    });
    check(ground[2] > ground[0], `${at}: the Changes panel has the app's bluish grey (${ground.join(', ')})`);
    await act();
    await t('undo-go').click();
    await t('undo-bring-back').waitFor();
    await shot('1e-undo');
    await t('undo-close').click();
    await says('files are back');
    await t('changes-pane').getByText('Nothing changed', { exact: true }).waitFor();
    await shot('1e-undone');
    check(true, `${at}: story 1, a change`);

    await t('demo-compare').click();
    await t('compare-task').waitFor();
    await shot('2a-form');
    await t('compare-run').waitFor({ timeout: 9000 });
    await shot('2b-working');
    await skip(page);
    await t('compare-verdict').waitFor({ timeout: 12_000 });
    await shot('2c-side-by-side');
    await page.locator('[data-testid^="compare-chat-"]').last().click();
    await page.getByText('a small table of accented letters').waitFor();
    await act();
    await t('compare-diffs').first().waitFor();
    await shot('2d-lines');
    await page
      .locator('[data-testid^="compare-keep-"]')
      .nth(yes ? 0 : 1)
      .click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).waitFor();
    await shot('2d-question');
    await questionOpen(page, at);
    // Behind it nothing answers, and Escape is a no.
    await page.mouse.click(5, 300);
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    check(await t('compare-diffs').first().isVisible(), `${at}: a no keeps both answers`);
    const keep = page.locator('[data-testid^="compare-keep-"]').nth(yes ? 0 : 1);
    await keep.click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).click();
    await says('Kept');
    await t('compare-archive-rest').click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Put away and delete their changes' }).click();
    await t('compare-archive-rest').waitFor({ state: 'detached' });
    await shot('2e-kept');
    check(true, `${at}: story 2, two AIs`);

    // Another story from the bar while a question is open: the question goes, and nothing is left over the story.
    await t('demo-compare').click();
    await t('compare-run').waitFor({ timeout: 9000 });
    await skip(page);
    await t('compare-verdict').waitFor({ timeout: 12_000 });
    await page.locator('[data-testid^="compare-keep-"]').first().click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).waitFor();

    await act();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    await t('compare-diffs').first().waitFor();
    check(true, `${at}: the bar's next step closes the question first`);
    await page.locator('[data-testid^="compare-keep-"]').first().click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).waitFor();
    await t('demo-team').click();
    await page.waitForTimeout(1500);
    check((await page.locator('dialog[open]').count()) === 0, `${at}: starting a story closes the question`);
    await skip(page);
    await t('permission-card').first().waitFor({ timeout: 9000 });
    await shot('3a-asks');
    check(!/Codex|ChatGPT/.test(await t('permission-card').first().innerText()), `${at}: no card the app never shows`);
    await decide();
    await skip(page);
    await says('Done. Open a builder');
    await shot('3b-done');
    if (!(await t('team-tasks').isVisible())) await t('team-toggle').click();
    await t('team-tasks').locator('.team-task-main').first().click();
    await t('team-tasks').locator('.team-task-who').first().click();
    await t('team-open-lead').waitFor();
    await shot('3c-builder');
    check(true, `${at}: story 3, a team`);

    // What someone types gets the friendly line.
    await t('composer').fill('Can you build me a game?');
    await t('composer').press('Enter');
    await page.getByText('no AI reads what you type here').first().waitFor();
    await shot('4-typed');
    check(true, `${at}: a typed message is answered`);

    const left = await page.evaluate(async () => {
      const f = document.createElement('iframe');
      document.body.append(f);
      const own = f.contentWindow;
      const n = own.localStorage.length + own.sessionStorage.length + document.cookie.length;
      f.remove();
      return n + (await indexedDB.databases()).length + (await caches.keys()).length;
    });
    check(left === 0, `${at}: nothing is kept in the browser`);
  } catch (e) {
    if (OUT) await page.screenshot({ path: path.join(OUT, `${width}-stopped.png`) });
    check(false, `${at}: ${e.message.split('\n').slice(0, 4).join(' ')}`);
  }
  const wrong = await d.close();
  check(wrong.length === 0, `${at}: no error and nothing refused ${wrong.join(' | ')}`);
}

// ---- Every button that can be reached ----

/** Buttons of one place, by what they say; the bar's own and the ones that leave the place are pressed elsewhere. */
const BUTTONS =
  'button:visible, [role="menuitem"]:visible, [role="tab"]:visible, [role="switch"]:visible, summary:visible';
const nameOf = (b) =>
  b.evaluate((e) =>
    e.closest('#demo-bar')
      ? ''
      : [
          e.dataset.testid ?? '',
          (e.getAttribute('aria-label') ?? e.textContent ?? e.title ?? '').trim().slice(0, 50),
          e.disabled ? 'off' : '',
        ]
          .join('/')
          .replace(/\d+/g, 'N'),
  );

/** The page's own rules hold without the site's help, and without JavaScript there are words and two ways on. */
async function page_() {
  const d = await openDemo(size(1440));
  const made = await d.page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.__ran = true';
    document.head.append(s);
    return window.__ran === true;
  });
  check(!made, 'the page refuses a script written into it');
  await d.page.goto(d.page.url().replace(/\/$/, '/index.html'));
  const plain = await (await d.page.context().browser().newContext({ javaScriptEnabled: false })).newPage();
  await plain.goto(d.page.url());
  const ways = await plain.locator('.no-script a').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
  check(ways.join() === '/,/download', `without JavaScript: ${ways.join(' and ')}`);
  if (OUT) await plain.screenshot({ path: path.join(OUT, 'no-script.png') });
  await d.close();
}

async function pressAll(width) {
  const d = await openDemo(size(width));
  const { page } = d;
  page.on('dialog', (x) => void x.dismiss());
  const t = (id) => page.getByTestId(id);
  const story = (id) => async () => {
    await t(`demo-${id}`).click();
    await page.waitForTimeout(400);
    await skip(page);
  };
  const go = (page_) => async () => {
    await page.evaluate((p) => window.__demo.open(p), page_);
  };
  /** Each place is gone to again before a press that left it. */
  const places = {
    'story 1, asking': story('change'),
    'story 1, done': async () => {
      await story('change')();
      await allow(page);
      await skip(page);
      await t('demo-act').click();
      await page.locator('.diff-view').first().waitFor();
    },
    'story 2, done': async () => {
      await story('compare')();
      await t('compare-verdict').waitFor({ timeout: 12_000 });
    },
    'story 3, asking': story('team'),
    'story 3, done': async () => {
      await story('team')();
      await allow(page);
      await skip(page);
    },
    ...Object.fromEntries(
      [
        'home',
        'needs',
        'brain',
        'skills',
        'assets',
        'reminders',
        'notes',
        'usage',
        'tasks',
        'get_started',
        'projects',
        'library',
        'team',
        'practice',
        'settings',
        'guides',
        'tools',
        'help',
      ].map((p) => [p, go(p)]),
    ),
  };
  const pressed = new Set();
  const unanswered = new Set();
  const fresh = async () => {
    for (const c of await page.evaluate(() => [...window.__demo.unanswered])) unanswered.add(c);
    await page.reload();
    await t('demo-change').waitFor();
    await page.getByTestId('home').waitFor();
  };
  const some = process.env.DEMO_PLACES?.split(',');
  for (const [name, enter] of Object.entries(places)) {
    if (some && !some.includes(name)) continue;
    let misses = 0;
    for (let n = 0; n < 150 && misses < 2; n++) {
      try {
        await fresh();
        await enter();
        await page.waitForTimeout(350);
        // Opening a place is no reason to be told that something needs the app.
        if (!name.startsWith('story') && (await page.locator('#demo-bar.is-note').count()))
          problems.push(`${width}, ${name}: asks for the app just by opening`);
        // A chain of new buttons: what a press opened is pressed next, until nothing new is there.
        let more = true;
        let deep = 0;
        let any = false;
        while (more && deep++ < 60) {
          more = false;
          for (const b of await page.locator(BUTTONS).all()) {
            const key = await nameOf(b).catch(() => '');
            if (!key || pressed.has(key)) continue;
            pressed.add(key);
            if (key.endsWith('/off')) continue;
            const before = d.wrong.length;
            const ok = await b.click({ timeout: 1200 }).then(
              () => true,
              () => false,
            );
            if (!ok) continue;
            more = any = true;
            await page.waitForTimeout(120);
            const look = () =>
              page.evaluate(() => ({
                empty: (document.getElementById('root')?.innerText ?? '').trim().length < 20,
                banner: document.querySelector('[data-testid="error-banner"]')?.innerText ?? '',
                // An error inside a page: a red line, or a part that says it could not be read.
                red: [
                  ...document.querySelectorAll(
                    '#root [role="alert"], #root .ui-notice.tone-danger, #root .ui-page-state.is-failed, #root .error, #root .error-text',
                  ),
                ]
                  .filter((e) => e.checkVisibility())
                  .map((e) => e.innerText.trim().replace(/\s+/g, ' ').slice(0, 160))
                  .filter(Boolean),
                fell: /Something went wrong|This page hit a problem|couldn't be shown/.test(document.body.innerText),
              }));
            let state = await look();
            // A page that is fetched on its first visit has nothing to show for a moment.
            for (let w = 0; w < 20 && state.empty; w++) {
              await page.waitForTimeout(150);
              state = await look();
            }
            for (const w of d.wrong.slice(before)) problems.push(`${width}, ${name}, after "${key}": ${w}`);
            if (state.banner) problems.push(`${width}, ${name}, after "${key}": the page says ${state.banner}`);
            for (const text of state.red) problems.push(`${width}, ${name}, after "${key}": in red: ${text}`);
            if (state.empty || state.fell) {
              problems.push(
                `${width}, ${name}, after "${key}": ${state.empty ? 'an empty page' : 'the page fell over'}`,
              );
              if (OUT) await page.screenshot({ path: path.join(OUT, `fell-${width}-${problems.length}.png`) });
            }
            break;
          }
        }
        misses = any ? 0 : misses + 1;
      } catch (e) {
        problems.push(`${width}, ${name}: ${e.message.split('\n').slice(0, 3).join(' ')}`);
        misses = 9;
      }
    }
    console.log(`     ${width}, ${name}: ${pressed.size} buttons so far`);
  }
  console.log(`     not answered by the demo: ${[...unanswered].sort().join(', ')}`);
  const wrong = await d.close();
  check(wrong.length === 0, `${width}: ${pressed.size} different buttons pressed, ${wrong.length} errors`);
}

/** The three stories by keyboard alone, and still for someone who asked for less motion. */
async function keyboard(width) {
  const d = await openDemo({ ...size(width), reducedMotion: 'reduce' });
  const { page } = d;
  const key = async (name) => {
    await page.keyboard.press(name);
    await page.waitForTimeout(60);
  };
  const focus = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.dataset.testid || '');
  await key('Tab');
  check((await focus()) === 'demo-jump', `keyboard, ${width}: the first Tab is the way to the bar (${await focus()})`);
  check(
    await page.evaluate(() => {
      const r = document.getElementById('demo-jump').getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id === 'demo-jump';
    }),
    `keyboard, ${width}: it can be seen`,
  );
  if (OUT) await page.screenshot({ path: path.join(OUT, `${width}-jump.png`) });
  await key('Enter');
  check((await focus()) === 'demo-bar', `keyboard, ${width}: Enter goes to the bar (${await focus()})`);
  await key('Tab');
  check((await focus()) === 'demo-change', `keyboard, ${width}: the next Tab is its first button (${await focus()})`);
  const reach = async (testId) => {
    for (let n = 0; n < 220; n++) {
      if (await page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, testId)) return true;
      await page.keyboard.press('Tab');
    }
    return false;
  };
  for (const id of ['change', 'compare', 'team']) {
    check(await reach(`demo-${id}`), `keyboard: Tab gets to ${id}`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    if (id === 'compare') {
      await page.getByTestId('compare-run').waitFor({ timeout: 9000 });
      await page.getByTestId('compare-verdict').waitFor({ timeout: 60_000 });
      const keep = await page.locator('[data-testid^="compare-keep-"]').first().getAttribute('data-testid');
      check(await reach(keep), `keyboard, ${width}: Tab gets to Keep this one`);
      await key('Enter');
      await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).waitFor();
      await questionOpen(page, `keyboard, ${width}`);
      for (let n = 0; n < 5; n++) await key('Tab');
      check(
        await page.evaluate(() => document.querySelector('dialog[open]').contains(document.activeElement)),
        `keyboard, ${width}: Tab stays in the question`,
      );
      await key('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      check((await focus()) === keep, `keyboard, ${width}: Escape goes back to Keep this one (${await focus()})`);
      await key('Enter');
      await page.locator('dialog[open]').getByRole('button', { name: 'Keep this one' }).waitFor();
      for (let n = 0; n < 5; n++) {
        if ((await page.evaluate(() => document.activeElement.textContent)).includes('Keep this one')) break;
        await key('Tab');
      }
      await key('Enter');
      await page.locator('#demo-bar .demo-line').filter({ hasText: 'Kept' }).waitFor({ timeout: 9000 });
      check(true, `keyboard, ${width}: story 2 to its end`);
      continue;
    }
    await page.getByTestId('permission-card').first().waitFor({ timeout: 40_000 });
    check(await reach('permission-allow'), `keyboard: Tab gets to Allow in ${id}`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    if (await page.getByTestId('permission-all').isVisible()) {
      check(await reach('permission-allow'), `keyboard: Tab gets to the yes under the whole command in ${id}`);
      await page.keyboard.press('Enter');
    }
    await page.getByTestId('permission-card').first().waitFor({ state: 'detached', timeout: 9000 });
  }
  const moving = await page.evaluate(
    () =>
      document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getTiming().duration > 50).length,
  );
  check(moving === 0, `reduced motion: ${moving} animations still run`);
  const wrong = await d.close();
  check(wrong.length === 0, `keyboard: no error ${wrong.join(' | ')}`);
}

const only = process.env.DEMO_ONLY ?? 'page,stories,keyboard,buttons';
if (only.includes('page')) await page_();
if (only.includes('stories')) for (const w of WIDTHS) for (const yes of [true, false]) await stories(w, yes);
if (only.includes('keyboard')) for (const w of [1440, 390]) await keyboard(w);
if (only.includes('buttons'))
  for (const w of process.env.DEMO_WIDTHS?.split(',').map(Number) ?? WIDTHS) await pressAll(w);
console.log(problems.length ? `\n${problems.length} problems:\n${[...new Set(problems)].join('\n')}` : '\nAll good.');
process.exit(problems.length ? 1 : 0);
