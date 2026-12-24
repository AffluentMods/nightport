// Perf harness: drives a built app (NP_APP_DIR, default this checkout) on a heavy seeded profile
// and writes what it measured to NP_OUT as JSON. Set NP_PROFILE=1 to also save CPU profiles of the
// renderer and the main process next to it, with their hottest functions summarized.
// Run: npx playwright test -c playwright.perf.config.ts
import { test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HEAVY_CHATS, lastMarker, seedHeavy } from './heavy-seed';

const APP_DIR = process.env.NP_APP_DIR ?? path.resolve(__dirname, '..', '..');
const OUT = process.env.NP_OUT ?? path.join(tmpdir(), 'np-perf-result.json');
const PROFILE = process.env.NP_PROFILE === '1';

type Stats = { n: number; p50: number; p95: number; max: number; sum: number };
const stats = (xs: number[]): Stats => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0);
  const r = (v: number) => Math.round(v * 10) / 10;
  return {
    n: s.length,
    p50: r(at(0.5)),
    p95: r(at(0.95)),
    max: r(s.at(-1) ?? 0),
    sum: r(s.reduce((a, b) => a + b, 0)),
  };
};

async function launchApp(userData: string): Promise<{ app: ElectronApplication; page: Page; ms: number }> {
  const env = { ...process.env, SWITCHBOARD_USER_DATA: userData, SWITCHBOARD_FAKE_PROVIDERS: '1' } as Record<
    string,
    string
  >;
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  const app = await electron.launch({ args: ['.'], cwd: APP_DIR, env });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60_000 });
  return { app, page, ms: Date.now() - t0 };
}

/** Renderer: long tasks, Event Timing entries, and our own key-to-next-frame latency. */
async function installRenderer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    if (w.__perf) return;
    const perf = { lt: [] as number[], ev: [] as number[], key: [] as number[] };
    w.__perf = perf;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) perf.lt.push(e.duration);
    }).observe({ type: 'longtask' });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (/key|input|pointer|click/.test(e.name)) perf.ev.push(e.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    window.addEventListener(
      'keydown',
      (e) => {
        const t0 = e.timeStamp;
        requestAnimationFrame(() => setTimeout(() => perf.key.push(performance.now() - t0), 0));
      },
      true,
    );
  });
}

async function takeRenderer(page: Page): Promise<{ lt: number[]; ev: number[]; key: number[] }> {
  return page.evaluate(() => {
    const p = (window as unknown as { __perf: { lt: number[]; ev: number[]; key: number[] } }).__perf;
    const out = { lt: [...p.lt], ev: [...p.ev], key: [...p.key] };
    p.lt.length = 0;
    p.ev.length = 0;
    p.key.length = 0;
    return out;
  });
}

/** Main: an event-loop delay histogram, and every invoke handler and window send counted and timed. */
async function installMain(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    const g = globalThis as unknown as Record<string, unknown>;
    if (g.__np) return;
    const { monitorEventLoopDelay } = process.getBuiltinModule('node:perf_hooks') as typeof import('node:perf_hooks');
    const eld = monitorEventLoopDelay({ resolution: 10 });
    eld.enable();
    type S = { n: number; sync: number; wall: number; maxSync: number; maxWall: number };
    const ipc: Record<string, S> = {};
    const sends: Record<string, { n: number; bytes: number }> = {};
    g.__np = { eld, ipc, sends };
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })
      ._invokeHandlers;
    for (const [ch, fn] of handlers) {
      const wrapped = (...a: unknown[]) => {
        const t = performance.now();
        const s = (ipc[ch] ??= { n: 0, sync: 0, wall: 0, maxSync: 0, maxWall: 0 });
        s.n++;
        let r: unknown;
        try {
          r = fn(...a);
        } finally {
          const d = performance.now() - t;
          s.sync += d;
          s.maxSync = Math.max(s.maxSync, d);
        }
        return Promise.resolve(r).finally(() => {
          const d = performance.now() - t;
          s.wall += d;
          s.maxWall = Math.max(s.maxWall, d);
        });
      };
      handlers.set(ch, wrapped);
    }
    for (const win of BrowserWindow.getAllWindows()) {
      const wc = win.webContents;
      const send = wc.send.bind(wc);
      wc.send = (ch: string, ...args: unknown[]) => {
        const s = (sends[ch] ??= { n: 0, bytes: 0 });
        s.n++;
        try {
          s.bytes += JSON.stringify(args).length;
        } catch {
          /* not JSON */
        }
        send(ch, ...args);
      };
    }
  });
}

type MainTake = {
  eld: { mean: number; p99: number; max: number };
  ipc: Record<string, { n: number; sync: number; wall: number; maxSync: number; maxWall: number }>;
  sends: Record<string, { n: number; bytes: number }>;
};
async function takeMain(app: ElectronApplication): Promise<MainTake> {
  return app.evaluate(() => {
    const np = (globalThis as unknown as Record<string, any>).__np;
    const h = np.eld;
    const r = (v: number) => Math.round((v / 1e6) * 10) / 10;
    const out = {
      eld: { mean: r(h.mean), p99: r(h.percentile(99)), max: r(h.max) },
      ipc: JSON.parse(JSON.stringify(np.ipc)),
      sends: JSON.parse(JSON.stringify(np.sends)),
    };
    h.reset();
    for (const k of Object.keys(np.ipc)) delete np.ipc[k];
    for (const k of Object.keys(np.sends)) delete np.sends[k];
    return out;
  });
}

async function cpuSeconds(app: ElectronApplication): Promise<Record<string, number>> {
  return app.evaluate(({ app }) => {
    const out: Record<string, number> = {};
    for (const m of app.getAppMetrics()) {
      const key = m.type === 'Tab' ? 'renderer' : m.type;
      const c = (m.cpu as unknown as { cumulativeCPUUsage?: number }).cumulativeCPUUsage ?? 0;
      out[key] = (out[key] ?? 0) + c;
    }
    return out;
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** CPU % per process type over `ms` (100 = one core). */
async function cpuOver(app: ElectronApplication, ms: number): Promise<Record<string, number>> {
  const a = await cpuSeconds(app);
  await pause(ms);
  const b = await cpuSeconds(app);
  const out: Record<string, number> = {};
  for (const k of Object.keys(b)) out[k] = Math.round((((b[k]! - (a[k] ?? 0)) * 1000) / ms) * 1000) / 10;
  return out;
}

const summarizeIpc = (m: MainTake, top = 12) =>
  Object.entries(m.ipc)
    .sort((a, b) => b[1].sync - a[1].sync)
    .slice(0, top)
    .map(([ch, s]) => ({
      ch,
      n: s.n,
      syncMs: Math.round(s.sync),
      maxSyncMs: Math.round(s.maxSync),
      maxWallMs: Math.round(s.maxWall),
    }));
const summarizeSends = (m: MainTake) =>
  Object.entries(m.sends)
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 8)
    .map(([ch, s]) => ({ ch, n: s.n, kb: Math.round(s.bytes / 1024) }));

function rendererSummary(r: { lt: number[]; ev: number[]; key: number[] }) {
  return { longTasks: stats(r.lt), eventTiming: stats(r.ev), keyToFrame: stats(r.key) };
}

/** Hottest functions of a V8 CPU profile, by self time. */
function hot(profile: any, top = 25) {
  const samples: number[] = profile.samples ?? [];
  const total = (profile.endTime - profile.startTime) / 1000;
  const per = samples.length ? total / samples.length : 0;
  const counts = new Map<number, number>();
  for (const s of samples) counts.set(s, (counts.get(s) ?? 0) + 1);
  const self = new Map<string, number>();
  for (const n of profile.nodes) {
    const c = counts.get(n.id) ?? 0;
    if (!c) continue;
    const f = n.callFrame;
    const key = `${f.functionName || '(anon)'} ${String(f.url).split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + c * per);
  }
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([k, ms]) => `${Math.round(ms)}ms ${k}`);
}

test('perf harness', async () => {
  test.setTimeout(900_000);
  const result: Record<string, unknown> = { appDir: APP_DIR, at: new Date().toISOString() };
  const save = () => writeFileSync(OUT, JSON.stringify(result, null, 2));
  const userData = mkdtempSync(path.join(tmpdir(), 'np-perf-data-'));
  result.userData = userData;
  {
    const { app } = await launchApp(userData);
    await app.close();
  }
  const ids = seedHeavy(userData);
  const { app, page, ms } = await launchApp(userData);
  result.startupToSidebarMs = ms;
  await installMain(app);
  await installRenderer(page);
  const cdp = await page.context().newCDPSession(page);
  const profiles = new Map<string, any>();
  const startProfile = async (name: string) => {
    if (!PROFILE) return;
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
    await app.evaluate(async () => {
      const g = globalThis as unknown as Record<string, any>;
      const { Session } = process.getBuiltinModule('node:inspector') as typeof import('node:inspector');
      const s = (g.__prof ??= new Session());
      try {
        s.connect();
      } catch {
        /* connected */
      }
      const post = (m: string, p?: object) =>
        new Promise((res, rej) => s.post(m, p ?? {}, (e: unknown, r: unknown) => (e ? rej(e) : res(r))));
      await post('Profiler.enable');
      await post('Profiler.setSamplingInterval', { interval: 200 });
      await post('Profiler.start');
    });
    profiles.set(name, null);
  };
  const stopProfile = async (name: string) => {
    if (!PROFILE) return;
    const { profile } = await cdp.send('Profiler.stop');
    const main = await app.evaluate(async () => {
      const s = (globalThis as unknown as Record<string, any>).__prof;
      return new Promise((res, rej) =>
        s.post('Profiler.stop', {}, (e: unknown, r: { profile: unknown }) => (e ? rej(e) : res(r.profile))),
      );
    });
    const base = OUT.replace(/\.json$/, '');
    writeFileSync(`${base}-${name}-renderer.cpuprofile`, JSON.stringify(profile));
    writeFileSync(`${base}-${name}-main.cpuprofile`, JSON.stringify(main));
    (result.profiles as Record<string, unknown>) ??= {};
    (result.profiles as Record<string, unknown>)[name] = { renderer: hot(profile), main: hot(main) };
  };

  // 1. Settle after start (vault index, graph warmup), then idle with the window in front.
  await pause(15_000);
  await takeMain(app);
  await takeRenderer(page);
  await startProfile('idle');
  const idleCpu = await cpuOver(app, 20_000);
  await stopProfile('idle');
  const idleMain = await takeMain(app);
  result.idleForeground = {
    cpuPercent: idleCpu,
    eld: idleMain.eld,
    ipc: summarizeIpc(idleMain),
    sends: summarizeSends(idleMain),
    renderer: rendererSummary(await takeRenderer(page)),
  };
  save();

  // 2. Switching between the big chats (first open each, then a second round).
  const openChat = async (i: number) => {
    const row = page.getByTestId(`chat-${ids.heavy[i]}`).first();
    await row.scrollIntoViewIfNeeded();
    const t0 = Date.now();
    await row.click();
    // A native XPath check each frame: Playwright's text locators would cost more than the page.
    await page.waitForFunction(
      (m) =>
        document.evaluate(`//*[contains(text(), '${m}')]`, document.body, null, XPathResult.BOOLEAN_TYPE, null)
          .booleanValue,
      lastMarker(i),
      { timeout: 30_000, polling: 'raf' },
    );
    // And the frame after it drew.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    return Date.now() - t0;
  };
  await takeMain(app);
  await startProfile('switch');
  const firstOpen: number[] = [];
  const reopen: number[] = [];
  for (let i = 0; i < HEAVY_CHATS; i++) firstOpen.push(await openChat(i));
  for (let i = 0; i < HEAVY_CHATS; i++) reopen.push(await openChat(i));
  await stopProfile('switch');
  const switchMain = await takeMain(app);
  result.chatSwitch = {
    firstOpenMs: stats(firstOpen),
    reopenMs: stats(reopen),
    renderer: rendererSummary(await takeRenderer(page)),
    eld: switchMain.eld,
    ipc: summarizeIpc(switchMain),
    sends: summarizeSends(switchMain),
  };
  save();

  // 3. Typing in the composer of a big chat.
  await openChat(0);
  await pause(1500);
  await takeRenderer(page);
  await takeMain(app);
  const composer = page.getByTestId('composer');
  await composer.click();
  await startProfile('typing');
  const typeStart = Date.now();
  await page.keyboard.type('The quick brown fox jumps over the lazy dog while I check the latency. '.repeat(3), {
    delay: 25,
  });
  const typeMs = Date.now() - typeStart;
  await pause(1000);
  await stopProfile('typing');
  const typingMain = await takeMain(app);
  result.typing = {
    wallMs: typeMs,
    renderer: rendererSummary(await takeRenderer(page)),
    eld: typingMain.eld,
    ipc: summarizeIpc(typingMain),
  };
  await composer.fill('');
  save();

  // 4. A streaming reply in a big chat, typing in the composer while it streams.
  await takeRenderer(page);
  await takeMain(app);
  await composer.fill('go slow please');
  await page.keyboard.press('Enter');
  try {
    await page.getByText('Thinking about this for a long while.').first().waitFor({ timeout: 20_000 });
  } catch (e) {
    await page.screenshot({ path: OUT.replace(/\.json$/, '-stream-fail.png') });
    throw e;
  }
  await startProfile('stream');
  const streamCpuP = cpuOver(app, 12_000);
  await pause(3000);
  await composer.click();
  await page.keyboard.type('typing while it streams, to see the latency of keys. '.repeat(2), { delay: 25 });
  const streamCpu = await streamCpuP;
  await stopProfile('stream');
  const streamMain = await takeMain(app);
  result.streaming = {
    cpuPercent: streamCpu,
    renderer: rendererSummary(await takeRenderer(page)),
    eld: streamMain.eld,
    ipc: summarizeIpc(streamMain),
    sends: summarizeSends(streamMain),
  };
  await composer.fill('');
  await app.evaluate(() => undefined);
  await page.evaluate((chatId) => (window as any).switchboard.chats.interrupt({ chatId }), ids.heavy[0]);
  await pause(2000);
  save();

  // 4b. Short turns that finish in a big chat (the transcript and folder notes get written).
  await openChat(0);
  await pause(1000);
  await takeRenderer(page);
  await takeMain(app);
  await startProfile('turnEnd');
  const turnMs: number[] = [];
  for (let k = 0; k < 3; k++) {
    const t0 = Date.now();
    await page.evaluate(
      ({ chatId, k }) => (window as any).switchboard.chats.send({ chatId, text: `quick echo number ${k}` }),
      { chatId: ids.heavy[0], k },
    );
    await page.waitForFunction(
      (k) =>
        document.evaluate(
          `//*[contains(text(), 'quick echo number ${k}')]`,
          document.body,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null,
        ).snapshotLength >= 2,
      k,
      { timeout: 30_000 },
    );
    turnMs.push(Date.now() - t0);
    await pause(2500);
  }
  await stopProfile('turnEnd');
  const turnMain = await takeMain(app);
  result.turnEnd = {
    echoVisibleMs: stats(turnMs),
    renderer: rendererSummary(await takeRenderer(page)),
    eld: turnMain.eld,
    ipc: summarizeIpc(turnMain),
  };
  save();

  // 4c. Four other big chats streaming at once while I type in this one.
  await takeRenderer(page);
  await takeMain(app);
  for (let i = 2; i < HEAVY_CHATS; i++)
    await page.evaluate(
      (chatId) => (window as any).switchboard.chats.send({ chatId, text: 'go slow please' }),
      ids.heavy[i],
    );
  await pause(2000);
  await startProfile('multiStream');
  const multiCpuP = cpuOver(app, 12_000);
  await composer.click();
  await page.keyboard.type('typing while four other chats stream in the background. '.repeat(2), { delay: 25 });
  const multiCpu = await multiCpuP;
  await stopProfile('multiStream');
  const multiMain = await takeMain(app);
  result.multiStream = {
    cpuPercent: multiCpu,
    renderer: rendererSummary(await takeRenderer(page)),
    eld: multiMain.eld,
    ipc: summarizeIpc(multiMain),
    sends: summarizeSends(multiMain),
  };
  await composer.fill('');
  for (let i = 2; i < HEAVY_CHATS; i++)
    await page.evaluate((chatId) => (window as any).switchboard.chats.interrupt({ chatId }), ids.heavy[i]);
  await pause(3000);
  save();

  // 5. Pages: Home, Brain, Assets, Skills, each from a chat.
  const pages: Record<string, unknown> = {};
  const targets: [string, string, string][] = [
    ['home', 'home-button', 'home'],
    ['brain', 'city-button', 'core-pane'],
    ['assets', 'artwork-vault-button', 'assets-hub-pane'],
    ['skills', 'settings-nav-skills', 'skills-pane'],
  ];
  for (const [name, button, pane] of targets) {
    await openChat(1);
    await pause(1000);
    await takeRenderer(page);
    await takeMain(app);
    // Skills lives in Settings: open Settings first, then time the Skills section.
    if (name === 'skills') await page.getByTestId('settings-button').click();
    await startProfile(`page-${name}`);
    const t0 = Date.now();
    await page.getByTestId(button).click();
    await page.getByTestId(pane).first().waitFor({ state: 'visible', timeout: 30_000 });
    const visibleMs = Date.now() - t0;
    await pause(4000);
    await stopProfile(`page-${name}`);
    const m = await takeMain(app);
    pages[name] = {
      visibleMs,
      renderer: rendererSummary(await takeRenderer(page)),
      eld: m.eld,
      ipc: summarizeIpc(m, 6),
    };
    if (name === 'brain') {
      // The Brain open and idle: what it costs to leave it on screen.
      (pages[name] as Record<string, unknown>).openIdleCpuPercent = await cpuOver(app, 8000);
    }
    if (name === 'skills') {
      const close = page.getByTestId('settings-close');
      if (await close.isVisible().catch(() => false)) await close.click();
      else await page.keyboard.press('Escape');
    }
  }
  result.pages = pages;
  save();

  // 6. Main handlers called directly with big data (wall time from the renderer, sync time in main).
  await openChat(0);
  await pause(1500);
  await takeMain(app);
  const direct = await page.evaluate(
    async ({ chatId, projectId }) => {
      const sb = (window as any).switchboard;
      const time = async (f: () => Promise<unknown>) => {
        const t = performance.now();
        const r = await f();
        return { ms: Math.round(performance.now() - t), kb: Math.round(JSON.stringify(r ?? null).length / 1024) };
      };
      const out: Record<string, unknown> = {};
      out.snapshotFull = await time(() => sb.chats.snapshot({ chatId }));
      out.snapshotTail = await time(() => sb.chats.snapshot({ chatId, tail: 200 }));
      out.chatsList = await time(() => sb.chats.list({ projectId }));
      out.projectsList = await time(() => sb.projects.list());
      out.chatsActivity = await time(() => sb.chats.activity());
      out.usageReport = await time(() => sb.usage.report());
      out.usageSummary = await time(() => sb.usage.summary());
      out.graphSnapshot = await time(() => sb.graph.snapshot());
      out.search = await time(() => sb.search.query({ query: 'handler store' }));
      return out;
    },
    { chatId: ids.heavy[0], projectId: ids.projectIds[0] },
  );
  const directMain = await takeMain(app);
  result.handlers = { renderer: direct, main: summarizeIpc(directMain, 15) };
  save();

  // 7. Idle with the window in the background (minimized), then hidden.
  await openChat(0);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
  await pause(3000);
  await takeMain(app);
  await startProfile('background');
  const bgCpu = await cpuOver(app, 20_000);
  await stopProfile('background');
  const bgMain = await takeMain(app);
  result.idleBackground = {
    cpuPercent: bgCpu,
    eld: bgMain.eld,
    ipc: summarizeIpc(bgMain),
    sends: summarizeSends(bgMain),
  };
  save();
  await app.close();
});
