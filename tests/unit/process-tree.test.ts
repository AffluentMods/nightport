import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CrewBridge, crewRequest } from '../../electron/chat/crew-bridge';
import { Server } from '../../electron/free-ai/program';
import { connectMcp } from '../../electron/mcp/connect';
import { isOwn, plainName } from '../../electron/own-programs';
import {
  appFamily,
  chatFamily,
  endChatFamily,
  endSparing,
  endTree,
  Family,
  inFamily,
  listPrograms,
  psRows,
  whenNoted,
} from '../../electron/process-tree';

// Real programs, with others under them: what Nightport starts has to end as a whole, and nothing else with it.

vi.setConfig({ testTimeout: 130_000 });
const WIN = process.platform === 'win32';
const dir = mkdtempSync(path.join(os.tmpdir(), 'np-tree-'));
const script = (name: string, text: string) => {
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return file;
};
const HOLD = 'setInterval(() => {}, 1000);';
const sleeper = script(
  'sleeper.cjs',
  `require('node:fs').writeFileSync(process.argv[2], String(process.pid)); ${HOLD}`,
);
/** Starts a sleeper of its own; with `leaves` it ends and leaves that one running. */
const parent = script(
  'parent.cjs',
  `const c = require('node:child_process').spawn(process.execPath, [${JSON.stringify(sleeper)}, process.argv[2]], { stdio: 'ignore', detached: process.argv[3] === 'leaves' });
   if (process.argv[3] === 'leaves') { c.unref(); c.on('spawn', () => setTimeout(() => process.exit(0), 300)); } else { ${HOLD} }`,
);

const made: number[] = [];
let n = 0;
const note = () => path.join(dir, `pid-${++n}`);
const pidIn = async (file: string): Promise<number> => {
  await vi.waitFor(() => expect(existsSync(file) && readFileSync(file, 'utf8')).toMatch(/^\d+$/), 20_000);
  const pid = Number(readFileSync(file, 'utf8'));
  made.push(pid);
  return pid;
};
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = (...pids: number[]) => vi.waitFor(() => expect(pids.filter(runs)).toEqual([]), 10_000);
const node = (...args: string[]) => {
  const c = spawn(process.execPath, args, { stdio: 'ignore', windowsHide: true });
  made.push(c.pid!);
  return c;
};

afterAll(() => {
  for (const pid of made) if (runs(pid)) process.kill(pid, 'SIGKILL');
});

describe('what Nightport started ends with all it started', () => {
  it('a family ends down to the last one, and a program that is not in it runs on', async () => {
    const [a, b] = [note(), note()];
    const family = new Family();
    family.add(node(parent, a));
    const other = node(parent, b);
    const [mine, theirs] = [await pidIn(a), await pidIn(b)];
    await family.end();
    await gone(mine);
    expect(runs(other.pid!)).toBe(true);
    expect(runs(theirs)).toBe(true);
    endTree(other);
    if (!WIN) process.kill(theirs, 'SIGKILL');
    await gone(other.pid!, theirs);
  });

  it('also what a program left running when it ended: a dev server of a turn that is over', async () => {
    const file = note();
    const family = new Family();
    const root = node(parent, file, 'leaves');
    family.add(root);
    const server = await pidIn(file);
    // Windows still says who started it afterwards; elsewhere it is remembered while its starter runs.
    if (!WIN) await family.remember();
    await vi.waitFor(() => expect(root.exitCode).toBe(0), 10_000);
    expect(runs(server)).toBe(true);
    await family.end();
    await gone(server);
  });

  it('one that saves has time for it, and is ended when it takes too long', async () => {
    const saved = path.join(dir, 'saved');
    const quick = script(
      'quick.cjs',
      `process.stdin.resume().on('end', () => setTimeout(() => { require('node:fs').writeFileSync(process.argv[2], 'all of it'); process.exit(0); }, 400));`,
    );
    const family = new Family(true);
    const child = spawn(process.execPath, [quick, saved], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    const stuck = node('-e', HOLD);
    family.add(child);
    family.add(stuck);
    const from = Date.now();
    const ended = family.end(1500);
    whenNoted(family, () => child.stdin.end());
    await ended;
    expect(readFileSync(saved, 'utf8')).toBe('all of it');
    expect(child.exitCode).toBe(0);
    await gone(stuck.pid!);
    expect(Date.now() - from).toBeLessThan(15_000);
  });

  it("a chat's family is its own, and ends once", async () => {
    const [one, two] = [node('-e', HOLD), node('-e', HOLD)];
    chatFamily(901).add(one);
    chatFamily(902).add(two);
    await endChatFamily(901, 0);
    await gone(one.pid!);
    expect(runs(two.pid!)).toBe(true);
    await endChatFamily(901, 0);
    await endChatFamily(902, 0);
    await gone(two.pid!);
  });

  it('of what a library starts, the first program belongs to the family and no other', async () => {
    const family = new Family();
    let second!: ChildProcess;
    const first = inFamily(family, () => {
      const c = node('-e', HOLD);
      second = node('-e', HOLD);
      return c;
    });
    const outside = node('-e', HOLD);
    expect(family.alive()).toEqual([first]);
    for (const c of [first, second, outside]) c.kill();
  });

  it('an id given out again is not taken for the program that had it before', async () => {
    const family = new Family();
    const child = node('-e', HOLD);
    family.add(child);
    const pid = child.pid!;
    const now = Date.now();
    const rows = [
      { pid, ppid: process.pid, started: now },
      { pid: 9_000_001, ppid: pid, started: now + 5 },
      { pid: 9_000_002, ppid: 9_000_001, started: now + 10 },
      // Older than what it names as its starter: that one only has the id of the real one.
      { pid: 9_000_003, ppid: 9_000_001, started: now - 3_600_000 },
      { pid: process.pid, ppid: pid, started: now + 20 },
    ];
    expect(family.members(rows).map((r) => r.pid)).toEqual([pid, 9_000_001, 9_000_002]);
    child.kill();
    await vi.waitFor(() => expect(child.exitCode ?? child.signalCode).not.toBeNull(), 10_000);
    // The same id as somebody else's program an hour later, with one of its own.
    const later = [
      { pid, ppid: 4, started: now + 3_600_000 },
      { pid: 9_000_004, ppid: pid, started: now + 3_600_005 },
    ];
    expect(family.members(later)).toEqual([]);
  });

  it('the system says what runs', async () => {
    const rows = await listPrograms();
    const me = rows?.find((r) => r.pid === process.pid);
    expect(me?.ppid).toBe(process.ppid);
    expect(Math.abs(me!.started - (Date.now() - process.uptime() * 1000))).toBeLessThan(5000);
  });
});

describe('my own browser and editor are left alone', () => {
  // A real program under another name: node, copied.
  const as = (name: string) => {
    const file = path.join(dir, WIN ? `${name}.exe` : name);
    if (!existsSync(file)) copyFileSync(process.execPath, file);
    if (!WIN) chmodSync(file, 0o755);
    return file;
  };
  // A dev server: opens `name` the way the packages for that do, and runs on with a helper of its own.
  const opens = script(
    'opens.cjs',
    `const { spawn } = require('node:child_process');
     const [name, page, helper, ...more] = process.argv.slice(2);
     spawn(name, [${JSON.stringify(parent)}, page, ...more], { stdio: 'ignore', detached: true }).unref();
     spawn(process.execPath, [${JSON.stringify(sleeper)}, helper], { stdio: 'ignore' }); ${HOLD}`,
  );

  it('a browser a dev server opened lives on with what runs under it; the server and its helper end', async () => {
    const [tab, helper] = [note(), note()];
    const family = new Family();
    const server = node(opens, as('chrome'), tab, helper);
    family.add(server);
    const [under, helps] = [await pidIn(tab), await pidIn(helper)];
    const rows = (await listPrograms())!;
    const browser = rows.find((r) => r.pid === rows.find((x) => x.pid === under)!.ppid)!;
    made.push(browser.pid);
    expect(browser).toMatchObject({ name: 'chrome', own: true, ppid: server.pid });
    await family.end();
    await gone(server.pid!, helps);
    expect([browser.pid, under].filter(runs)).toHaveLength(2);
  });

  it('the same when a check or a setup command is stopped', async () => {
    const [tab, helper] = [note(), note()];
    const server = node(opens, as('notepad'), tab, helper);
    const [under, helps] = [await pidIn(tab), await pidIn(helper)];
    made.push((await listPrograms())!.find((r) => r.pid === under)!.ppid);
    await endSparing(server);
    await gone(server.pid!, helps);
    expect(runs(under)).toBe(true);
  });

  it('a browser a tool runs for itself ends, with its helpers of the same name', async () => {
    const [tab, helper] = [note(), note()];
    const family = new Family();
    family.add(node(opens, as('chrome'), tab, helper, '--headless'));
    const under = await pidIn(tab);
    await pidIn(helper);
    await family.end();
    await gone(under);
    const t = Date.now();
    const rows = [
      { pid: 9_000_010, ppid: 9_000_001, started: t, name: 'chrome', own: false },
      { pid: 9_000_011, ppid: 9_000_010, started: t, name: 'chrome', own: true },
      { pid: 9_000_012, ppid: 9_000_010, started: t, name: 'notepad', own: true },
    ];
    const other = new Family();
    const root = node('-e', HOLD);
    other.add(root);
    const all = [
      { pid: root.pid!, ppid: 1, started: t },
      ...rows.map((r) => (r.ppid === 9_000_001 ? { ...r, ppid: root.pid! } : r)),
    ];
    expect(other.members(all).map((r) => r.pid)).toEqual([root.pid, 9_000_010, 9_000_011]);
    root.kill();
  });

  it('tells them by the name and the command line', () => {
    for (const [file, name] of [
      ['chrome.exe', 'chrome'],
      ['idea64.exe', 'idea'],
      ['notepad++.exe', 'notepad++'],
      ['/Applications/Visual Studio Code.app/Contents/MacOS/Electron', 'visual studio code'],
      ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'google chrome'],
      ['/usr/lib/firefox/firefox', 'firefox'],
    ] as const) {
      expect(plainName(file)).toBe(name);
      expect(isOwn(name, `"${file}"`)).toBe(true);
    }
    const mine = (name: string, line: string) => expect(isOwn(name, line), line).toBe(true);
    const tools = (name: string, line: string) => expect(isOwn(name, line), line).toBe(false);
    const exe = '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"';
    mine('chrome', '');
    mine('chrome', `${exe} --single-argument http://localhost:9323/playwright-report?x=--headless`);
    mine('chrome', `${exe} --profile-directory="Profile 1" https://cdn.test/ms-playwright/a`);
    mine('chrome', `${exe} "--user-data-dir=C:\\Users\\me\\Chrome work" https://playwright.dev/tmp/`);
    mine('firefox', '/usr/lib/firefox/firefox http://localhost:3000');
    tools('chrome', `${exe} --headless=new --disable-gpu`);
    tools('chrome', `${exe} --no-first-run --remote-debugging-pipe`);
    tools('chrome', `${exe} "--user-data-dir=C:\\Users\\me\\AppData\\Local\\Temp\\puppeteer_dev_profile-x"`);
    tools('chrome', `${exe} --user-data-dir=C:\\Users\\me\\AppData\\Local\\ms-playwright\\mcp-chrome-1`);
    tools('chrome', 'C:\\Users\\me\\AppData\\Local\\ms-playwright\\chromium-1\\chrome-win\\chrome.exe --no-sandbox');
    tools('chrome', '/opt/google/chrome/chrome --user-data-dir=/tmp/playwright_chromiumdev_profile-x');
    tools('firefox', 'firefox -no-remote -headless -profile /tmp/x -juggler-pipe');
    mine('blender', 'blender.exe C:\\work\\a-b.blend');
    tools('blender', 'blender.exe -b a.blend -a');
    mine('unity', 'Unity.exe -projectPath C:\\game');
    tools('unity', 'Unity.exe -batchmode -quit -projectPath C:\\game');
    expect(isOwn('node', 'node server.js')).toBe(false);
  });

  it('reads names with spaces from ps', () => {
    expect(
      psRows('  812     1 Thu Dec  3 09:05:01 2026 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n'),
    ).toEqual([{ pid: 812, ppid: 1, started: new Date(2026, 11, 3, 9, 5, 1).getTime(), name: 'google chrome' }]);
  });

  it('reads how much of the processor a program used, as Linux and a Mac write it', () => {
    const line = (time: string) => psRows(`  812     1 ${time} Thu Dec  3 09:05:01 2026 node\n`)[0];
    expect(line('01:02:03')).toMatchObject({ pid: 812, ppid: 1, name: 'node', cpu: 3_723_000 });
    expect(line('1-00:00:10')?.cpu).toBe(86_410_000);
    expect(line('2:03.50')?.cpu).toBe(123_500);
  });

  it('hears from the system how much of the processor this very program used', async () => {
    const rows = await listPrograms(120_000);
    expect(rows?.find((r) => r.pid === process.pid)?.cpu).toBeGreaterThan(0);
  });
});

describe('a tool server from Settings', () => {
  it('behind another program, and deaf to its input closing, it is gone after the connection closes', async () => {
    const file = note();
    const server = script(
      'server.cjs',
      `require('node:fs').writeFileSync(${JSON.stringify(file)}, String(process.pid)); ${HOLD}
       require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
         const m = JSON.parse(l);
         if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: {}, serverInfo: { name: 'made-up', version: '1' } } }));
       });`,
    );
    const live = await connectMcp(
      {
        name: 'made-up',
        transport: 'stdio',
        ...(WIN
          ? { command: 'cmd', args: ['/c', 'node', server] }
          : { command: 'sh', args: ['-c', `node "${server}"; true`] }),
        env: {},
      } as never,
      { version: '1' },
    );
    const pid = await pidIn(file);
    await live.close();
    await gone(pid);
  });
});

describe('the free AI', () => {
  it('the server Nightport started ends with it and with the model it runs; one that ran before stays', async () => {
    const [mine, theirs] = [note(), note()];
    const before = node(parent, theirs);
    const log = { info: () => undefined, warn: () => undefined } as never;
    const server = new Server({
      root: dir,
      log,
      run: (async () => ({ ok: false, out: '' })) as never,
      onGone: () => undefined,
      // In place of `ollama serve`: a program with another one under it, as it has for each model.
      spawn: ((_exe: string, _args: string[], o: object) =>
        spawn(process.execPath, [parent, mine], o as never)) as never,
    });
    server.start(process.execPath, '127.0.0.1:9', true);
    const [model, other] = [await pidIn(mine), await pidIn(theirs)];
    // As at quit: the clean-up begins, and everything is told to stop.
    const ended = appFamily.end();
    server.close();
    await ended;
    await gone(model);
    expect(server.running).toBe(false);
    expect([before.pid!, other].filter(runs)).toHaveLength(2);
    for (const pid of [other, before.pid!]) process.kill(pid, 'SIGKILL');
  });
});

describe.skipIf(WIN)("the pipe's socket on macOS and Linux", () => {
  it('is in a folder only this account may open, and goes with it', async () => {
    const bridge = new CrewBridge();
    await bridge.start();
    const folder = path.dirname(bridge.address);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(path.dirname(folder)).toBe(os.tmpdir());
    const key = bridge.register(async (tool) => `did ${tool}`);
    expect(await crewRequest(bridge.address, key, 'list_chats', {})).toEqual({ ok: true, text: 'did list_chats' });
    bridge.close();
    expect(existsSync(folder)).toBe(false);
  });
});
