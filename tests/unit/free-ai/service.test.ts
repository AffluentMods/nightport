import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FreeModel } from '../../../electron/free-ai/catalog';
import { Stop } from '../../../electron/free-ai/problems';
import { FreeAi, type FreeAiDeps, isNewer, isOffline, keptFrom, systemFits } from '../../../electron/free-ai/service';
import { UNREAD } from '../../../electron/free-ai/verify';
import type { FreeAiSize, FreeAiState, FreeAiStatus } from '../../../electron/shared/free-ai';
import { type PretendOllama, pretendOllama, pretendProgram } from '../../fakes/pretend-ollama.mjs';

const NAME = process.platform === 'win32' ? 'ollama-windows-amd64.zip' : 'ollama-darwin.tgz';
const MODELS: Record<FreeAiSize, FreeModel> = {
  small: { size: 'small', model: 'tiny:1b', name: 'Tiny', bytes: 800_000 },
  large: { size: 'large', model: 'big:9b', name: 'Big', bytes: 900_000 },
};
const PC = { memory: 32e9, card: 24.5e9, shared: false };
const log = { file: '', info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const SOON = { timeout: 8000, interval: 5 };

let maker: PretendOllama;
let root: string;
let models: string;
let saved: unknown;
let all: FreeAi[];
let states: FreeAiStatus[];
let ready: string[];
let order: string[];

beforeEach(async () => {
  maker = await pretendOllama({ name: NAME, program: pretendProgram(NAME) });
  root = path.join(mkdtempSync(path.join(tmpdir(), 'free-ai-')), 'free-ai');
  models = path.join(root, '..', 'models');
  saved = undefined;
  [all, states, ready, order] = [[], [], [], []];
});
afterEach(async () => {
  for (const f of all) f.close();
  await maker.close();
});

/** Reads the signature the pretend program carries. */
const check = async (dir: string) => {
  order.push('check');
  const exe = readdirSync(dir).find((n) => n.startsWith('ollama'))!;
  const by = /^MZ signed by (.*)\n/.exec(readFileSync(path.join(dir, exe)).toString('latin1'))?.[1];
  if (by !== 'Ollama Inc.') throw new Stop('notSigned', String(by));
};

function open(o: Partial<FreeAiDeps> = {}): FreeAi {
  const f = new FreeAi({
    root,
    log,
    get: () => structuredClone(saved),
    set: (v) => (saved = structuredClone(v)),
    onChange: (s) => states.push(structuredClone(s)),
    onReady: (m) => ready.push(m),
    onRemoved: (m) => ready.push(`-${m}`),
    base: maker.base,
    releases: maker.releases,
    net: { plainHost: maker.host, stallMs: 1500 },
    models: MODELS,
    program: { name: NAME, bytes: maker.size(), unpacked: 500_000 },
    computer: async () => PC,
    space: async () => ({ free: 50e9, disk: '1' }),
    installed: async () => null,
    modelsDir: models,
    check,
    tryOut: async () => Boolean(order.push('run')),
    server: {
      start: () => {
        order.push('start');
        maker.start();
      },
      stop: () => maker.stop(),
      close: () => maker.stop(),
      endLeftOver: async () => undefined,
      get running() {
        return maker.running && order.includes('start');
      },
    },
    waits: [30],
    startMs: 3000,
    ...o,
  });
  all.push(f);
  return f;
}
const until = (f: FreeAi, ...want: FreeAiState[]) =>
  vi.waitFor(() => expect(want, JSON.stringify(f.status().problem)).toContain(f.status().state), SOON);
const copyThere = () => existsSync(path.join(root, 'copy.json'));
const copyVersion = () =>
  (JSON.parse(readFileSync(path.join(root, 'copy.json'), 'utf8')) as { version: string }).version;
const inside = (dir: string) => (existsSync(path.join(root, dir)) ? readdirSync(path.join(root, dir)) : []);
const digests = () => (saved as { job: { digests: string[] } | null } | undefined)?.job?.digests ?? [];

describe('somebody with nothing installed', () => {
  it('is offered two sizes, and nothing is fetched or run before one is pressed', async () => {
    const f = open();
    await f.boot();
    const s = await f.look();
    expect(s).toMatchObject({ state: 'idle', program: 'none', size: null });
    expect(s.choices.map((c) => [c.size, c.fit, c.installed])).toEqual([
      ['small', 'fits', false],
      ['large', 'fits', false],
    ]);
    expect(s.choices[0]!.download).toBe(800_000 + maker.size());
    expect(maker.seen).toMatchObject({ served: 0, pulls: 0, starts: 0 });
  });

  it('gets the program, checks it before it runs, then the model, with one bar for both', async () => {
    const f = open();
    await f.look();
    f.get('small');
    await until(f, 'ready');
    expect(order.slice(0, 3)).toEqual(['check', 'run', 'start']);
    expect(ready).toEqual(['tiny:1b']);
    const working = states.filter((s) => s.state === 'working' && s.step);
    expect([...new Set(working.map((s) => s.step))]).toEqual(['program', 'check', 'start', 'model', 'wake']);
    const got = working.map((s) => s.received);
    expect(got).toEqual([...got].sort((a, b) => a - b));
    expect(working.at(-1)!.total).toBe(800_000 + maker.size());
    expect(inside('download')).toEqual([]);
    expect(saved).toEqual({ job: null, size: 'small', seal: expect.stringMatching(/^v1\.2\.3-\w+ [0-9a-f]{64}$/) });
    const s = await f.look();
    expect(s).toMatchObject({ state: 'ready', program: 'own', version: '1.2.3' });
    expect(s.choices[0]).toMatchObject({ installed: true, download: 0 });
  });

  it('is ready only once the model has answered, however long the first time takes', async () => {
    const faults = maker.faults as { sleepy?: number };
    faults.sleepy = 400;
    const f = open();
    f.get('small');
    while (f.status().step !== 'wake') await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 150));
    expect(f.status()).toMatchObject({ state: 'working', step: 'wake' });
    expect(ready).toEqual([]);
    await until(f, 'ready');
    faults.sleepy = 0;
    expect((maker.seen as { chats?: number }).chats).toBe(1);
  });

  it('stops at a wrong signature with a plain reason: it never ran, and it is deleted', async () => {
    maker.release('v1.2.3', pretendProgram(NAME, { signer: 'Somebody Else' }));
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem).toMatchObject({ code: 'notSigned', button: 'Download it again' });
    expect(order).toEqual(['check']);
    expect(inside('download')).toEqual([]);
    expect(inside('program')).toEqual([]);
    expect(copyThere()).toBe(false);
  });

  it('stops at a file that is not the published one before it is unpacked', async () => {
    maker.faults.checksum = 'a'.repeat(64);
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('damaged');
    expect(order).toEqual([]);
    delete maker.faults.checksum;
    f.resume();
    await until(f, 'ready');
  });

  it('never follows a redirect to another address', async () => {
    maker.faults.redirectTo = 'https://downloads.example.com/ollama.zip';
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('notSigned');
    expect(order).toEqual([]);
  });

  it('sends people to the maker where no safe download exists, and goes on by itself once it runs', async () => {
    const f = open({ program: null });
    f.get('small');
    await until(f, 'byHand');
    expect(maker.seen.served).toBe(0);
    maker.start();
    await until(f, 'ready');
    expect(copyThere()).toBe(false);
  });
});

describe('a connection that comes and goes', () => {
  it('goes on where the program was cut off', async () => {
    maker.faults.cutAfter = 200_000;
    const f = open();
    f.get('small');
    await until(f, 'ready');
    expect(states.some((s) => s.state === 'waiting')).toBe(true);
    expect(maker.seen.ranges).toHaveLength(2);
    expect(maker.seen.ranges[1]).toBeGreaterThan(0);
  });

  it('starts the file again when nobody can say it is the same one', async () => {
    maker.faults.cutAfter = 200_000;
    maker.faults.noTag = true;
    const f = open();
    f.get('small');
    await until(f, 'ready');
    expect(maker.seen.ranges).toEqual([0, 0]);
  });

  it('goes on with the model, also when Ollama says the internet is gone', async () => {
    maker.faults.cutPull = true;
    const f = open({ waits: [150] });
    f.get('small');
    await vi.waitFor(() => expect(maker.faults.cutPull).toBeUndefined(), SOON);
    maker.faults.pullError = 'pull model manifest: Get "https://registry": dial tcp: lookup registry: no such host';
    await until(f, 'ready');
    expect(maker.seen.pulls).toBe(3);
  });

  it('counts a server that says nothing any more as a lost connection', async () => {
    const f = open({ net: { plainHost: maker.host, stallMs: 60 } });
    maker.faults.slow = 300;
    f.get('small');
    await until(f, 'waiting');
    maker.faults.slow = 0;
    await until(f, 'ready');
  });

  it('gives up on what is not the connection, and says so', async () => {
    Object.assign(maker.faults, { pullError: 'something odd', always: true });
    const f = open({ waits: [1] });
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('other');
    expect(maker.seen.pulls).toBe(6);
    maker.faults.pullError = undefined;
    f.resume();
    await until(f, 'ready');
  });
});

describe('pause, restart, cancel, remove', () => {
  const inTheMiddle = () => vi.waitFor(() => expect(maker.seen.served).toBeGreaterThan(100_000), SOON);

  it('goes on by itself after Nightport was closed in the middle', async () => {
    maker.faults.slow = 15;
    const first = open();
    first.get('small');
    await inTheMiddle();
    first.close();
    const second = open();
    expect(second.status()).toMatchObject({ state: 'paused', size: 'small' });
    maker.faults.slow = 0;
    await second.boot();
    await until(second, 'ready');
    expect(maker.seen.ranges[1]).toBeGreaterThan(0);
  });

  it('stays paused over a restart until it is pressed', async () => {
    maker.faults.slow = 15;
    const first = open();
    first.get('small');
    await inTheMiddle();
    await first.pause();
    expect(first.status().state).toBe('paused');
    first.close();
    const asked = maker.seen.ranges.length;
    const second = open();
    await second.boot();
    await second.look();
    expect(second.status().state).toBe('paused');
    expect(maker.seen.ranges).toHaveLength(asked);
    maker.faults.slow = 0;
    second.resume();
    await until(second, 'ready');
  });

  it('leaves nothing behind when it is stopped while the program comes', async () => {
    maker.faults.slow = 15;
    const f = open();
    f.get('small');
    await inTheMiddle();
    expect(await f.cancel()).toMatchObject({ state: 'idle', size: null, received: 0 });
    expect(inside('download')).toEqual([]);
    expect(saved).toEqual({ job: null, size: null, seal: null });
  });

  it('takes the pieces of the model and the unused program along when stopped later, and nothing else', async () => {
    const f = open();
    f.get('small');
    maker.faults.slow = 30;
    await vi.waitFor(() => expect(digests()).toHaveLength(1), SOON);
    const mine = digests()[0]!.replace(':', '-');
    const other = `sha256-${'b'.repeat(64)}`;
    mkdirSync(path.join(models, 'blobs'), { recursive: true });
    for (const n of [`${mine}-partial`, `${mine}-partial-3`, other]) writeFileSync(path.join(models, 'blobs', n), 'x');
    await f.cancel();
    expect(readdirSync(path.join(models, 'blobs'))).toEqual([other]);
    expect(copyThere()).toBe(false);
    expect(maker.running).toBe(false);
  });

  it('keeps a piece that a model on this computer uses', async () => {
    const f = open();
    f.get('small');
    maker.faults.slow = 30;
    await vi.waitFor(() => expect(digests()).toHaveLength(1), SOON);
    const digest = digests()[0]!;
    const at = path.join(models, 'manifests', 'registry.ollama.ai', 'library', 'mine');
    mkdirSync(at, { recursive: true });
    mkdirSync(path.join(models, 'blobs'), { recursive: true });
    writeFileSync(path.join(at, 'latest'), JSON.stringify({ layers: [{ digest }] }));
    const blob = path.join(models, 'blobs', digest.replace(':', '-'));
    writeFileSync(blob, 'x');
    await f.cancel();
    expect(existsSync(blob)).toBe(true);
  });

  it('removes the model, and the program with the last one', async () => {
    const f = open();
    f.get('small');
    await until(f, 'ready');
    await f.look();
    f.get('large');
    await vi.waitFor(() => expect(ready).toHaveLength(2), SOON);
    await f.look();
    await f.remove('small');
    expect(copyThere()).toBe(true);
    expect(await f.remove('large')).toMatchObject({ state: 'idle', program: 'none' });
    expect(copyThere()).toBe(false);
    expect(maker.seen.deleted).toEqual(['tiny:1b', 'big:9b']);
    expect(ready).toEqual(['tiny:1b', 'big:9b', '-tiny:1b', '-big:9b']);
  });

  it('refuses a second size while one comes', async () => {
    maker.faults.slow = 15;
    const f = open();
    f.get('small');
    expect(() => f.get('large')).toThrow('Another AI is being downloaded');
    await expect(f.remove('small')).rejects.toThrow('being downloaded');
  });
});

describe('an Ollama that is here already', () => {
  it('is used as it is: nothing is downloaded but the model', async () => {
    maker.start();
    maker.models.add('mine:7b');
    const f = open({ installed: async () => 'C:/somewhere/ollama.exe' });
    expect(await f.look()).toMatchObject({ program: 'other', version: '1.2.3' });
    expect(f.status().choices[0]!.download).toBe(800_000);
    f.get('small');
    await until(f, 'ready');
    expect(maker.seen.served).toBe(0);
    await f.look();
    await f.remove('small');
    expect([...maker.models]).toEqual(['mine:7b']);
    expect(maker.running).toBe(true);
  });

  it('is started when it is not running', async () => {
    const f = open({ installed: async () => 'C:/somewhere/ollama.exe' });
    f.get('small');
    await until(f, 'ready');
    expect(order).toEqual(['start']);
    expect(maker.seen.served).toBe(0);
  });

  it('says so when it is too old', async () => {
    maker.start();
    maker.faults.pullError = 'The model you are attempting to pull requires a newer version of Ollama.';
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('tooOld');
  });

  it('leaves another program at its place alone', async () => {
    maker.start();
    maker.faults.notOllama = true;
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('portTaken');
    expect(maker.seen.served).toBe(0);
  });
});

describe('the copy Nightport got', () => {
  const withSmall = async () => {
    const f = open();
    f.get('small');
    await until(f, 'ready');
    await f.look();
    return f;
  };

  it('runs again when Nightport starts', async () => {
    (await withSmall()).close();
    expect(maker.running).toBe(false);
    const f = open();
    await f.boot();
    expect(maker.running).toBe(true);
    expect(await f.look()).toMatchObject({ state: 'ready', program: 'own' });
  });

  it('is replaced by a newer version only when asked, and only once that is checked', async () => {
    const f = await withSmall();
    maker.release('v1.3.0', pretendProgram(NAME, { signer: 'Somebody Else' }));
    expect((await f.checkNewer()).newer).toBe('1.3.0');
    f.update();
    await until(f, 'failed');
    expect(copyVersion()).toBe('v1.2.3');
    expect(maker.running).toBe(true);
    maker.release('v1.3.0', pretendProgram(NAME));
    f.resume();
    await until(f, 'ready');
    expect(copyVersion()).toBe('v1.3.0');
    expect(inside('program')).toHaveLength(1);
  });

  it('is renewed by itself when a model needs a newer one', async () => {
    const f = await withSmall();
    maker.release('v1.3.0', pretendProgram(NAME));
    maker.faults.pullError = 'this model requires a newer version of Ollama';
    f.get('large');
    await vi.waitFor(() => expect(ready).toContain('big:9b'), SOON);
    expect(copyVersion()).toBe('v1.3.0');
  });
});

describe('room on the disk', () => {
  it('says what it needs before it downloads, and goes on once there is room', async () => {
    let free = 300_000_000;
    const f = open({ space: async () => ({ free, disk: '1' }) });
    expect((await f.look()).choices[0]).toMatchObject({ fit: 'room' });
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem).toMatchObject({
      code: 'room',
      title: 'There is not enough room',
      button: 'I made room, try again',
    });
    expect(f.status().problem!.text).toContain('300 MB free');
    expect(maker.seen.served).toBe(0);
    free = 50e9;
    f.resume();
    await until(f, 'ready');
  });

  it('keeps what is here when the disk fills up in the middle', async () => {
    maker.faults.pullError = 'write blob: no space left on device';
    const f = open();
    f.get('small');
    await until(f, 'failed');
    expect(f.status().problem?.code).toBe('room');
    expect(f.status().received).toBeGreaterThanOrEqual(maker.size());
    const { served } = maker.seen;
    f.resume();
    await until(f, 'ready');
    expect(maker.seen.served).toBe(served);
  });
});

describe('the copy before each start', () => {
  const exe = NAME.includes('windows') ? 'ollama.exe' : 'ollama';
  const dir = () => path.join(root, 'program', inside('program')[0]!);
  /** Installed and ready, and then Nightport and it are closed. */
  const installed = async () => {
    const f = open();
    f.get('small');
    await until(f, 'ready');
    f.close();
    maker.stop();
    order = [];
  };

  it('starts as it was checked, without the long check again', async () => {
    await installed();
    utimesSync(path.join(dir(), exe), new Date(0), new Date(0));
    writeFileSync(path.join(dir(), '.DS_Store'), 'looked into');
    await open().boot();
    expect(order).toEqual(['start']);
  });

  const tamper: [string, () => void][] = [
    [
      'the program is another one of the same size and time',
      () => {
        const file = path.join(dir(), exe);
        const { atime, mtime } = statSync(file);
        const bytes = readFileSync(file);
        bytes[bytes.length - 1]! ^= 1;
        writeFileSync(file, bytes);
        utimesSync(file, atime, mtime);
      },
    ],
    ['a library was put beside it', () => writeFileSync(path.join(dir(), 'version.dll'), 'MZ')],
    ['a file is gone', () => rmSync(path.join(dir(), 'lib', 'readme.txt'))],
    ['the program is gone', () => rmSync(path.join(dir(), exe))],
    [
      'a folder in it is a link to another one',
      () => {
        renameSync(path.join(dir(), 'lib'), path.join(root, 'elsewhere'));
        symlinkSync(path.join(root, 'elsewhere'), path.join(dir(), 'lib'), 'junction');
      },
    ],
  ];
  it.each(tamper)('does not start when %s, says so, and gets it again', async (_what, change) => {
    await installed();
    change();
    const f = open();
    await f.boot();
    expect(order).toEqual([]);
    expect(f.status()).toMatchObject({ state: 'failed', problem: { code: 'changed', button: 'Get it again' } });
    // Nothing else starts it either.
    await f.remove('small');
    expect(order).toEqual([]);
    expect(f.status().problem?.code).toBe('changed');
    // The model stays: only the program comes again.
    const pulls = maker.seen.pulls;
    f.resume();
    await until(f, 'ready');
    expect(order).toEqual(['check', 'run', 'start']);
    expect(maker.seen.pulls).toBe(pulls);
    expect(inside('program')).toHaveLength(1);
  });

  it('from before this was kept: is checked once as a new one is, and then goes on', async () => {
    await installed();
    delete (saved as { seal?: string }).seal;
    const f = open();
    await f.boot();
    expect(order).toEqual(['check', 'start']);
    f.close();
    maker.stop();
    order = [];
    await open().boot();
    expect(order).toEqual(['start']);
  });

  it('from before this was kept, and not its maker’s any more: does not start', async () => {
    await installed();
    delete (saved as { seal?: string }).seal;
    writeFileSync(path.join(dir(), exe), 'MZ signed by Somebody Else\n');
    const f = open();
    await f.boot();
    expect(order).toEqual(['check']);
    expect(f.status().problem?.code).toBe('changed');
  });

  it('is not called changed when Windows only doesn’t say who signed it', async () => {
    await installed();
    delete (saved as { seal?: string }).seal;
    const f = open({
      check: async () => {
        throw new Stop('notSigned', `${UNREAD}: blocked`);
      },
    });
    await f.boot();
    expect(order).toEqual([]);
    expect(f.status().problem).toBeNull();
    expect(copyThere()).toBe(true);
  });
});

describe('small parts', () => {
  it('refuses a size this computer is too weak for', async () => {
    const f = open({ computer: async () => ({ memory: 16e9, card: null, shared: false }) });
    const s = await f.look();
    expect(s.choices.map((c) => c.fit)).toEqual(['fits', 'weak']);
    expect(() => f.get('large')).toThrow(/^Needs 32 GB /);
  });

  it('reads only what it wrote itself', () => {
    expect(keptFrom('x')).toEqual({ job: null, size: null, seal: null });
    expect(keptFrom({ size: 'small', seal: 'anything' }).seal).toBeNull();
    expect(keptFrom({ job: { size: 'huge' }, size: 'small' })).toEqual({ job: null, size: 'small', seal: null });
    expect(keptFrom({ job: { size: 'small', version: '../evil', got: { program: -1 } } }).job).toMatchObject({
      version: null,
      got: { program: 0, model: 0 },
    });
  });

  it('knows a lost connection from a fault', () => {
    expect(isOffline(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND x') }))).toBe(true);
    expect(isOffline(new Error('something odd'))).toBe(false);
  });

  it('knows which systems the program runs on, and which version is newer', () => {
    expect(systemFits('win32', '10.0.26300')).toBe(true);
    expect(systemFits('win32', '10.0.19041')).toBe(false);
    expect(systemFits('darwin', '22.6.0')).toBe(false);
    expect(systemFits('darwin', '25.1.0')).toBe(true);
    expect(isNewer('v0.41.0', 'v0.40.26')).toBe(true);
    expect(isNewer('v0.40.26', 'v0.40.26')).toBe(false);
  });
});
