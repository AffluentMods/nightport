import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf } from '../../electron/link/pair-math';
import { LinkService } from '../../electron/link/service';

// Pairing by a typed code with both apps' own code: the phone's Dart (phone/lib/link/typed_pairing.dart) against the
// PC's service, over real TLS. It needs the Dart SDK, so it is skipped where there is none.
const dart = process.platform === 'win32' ? 'dart.bat' : 'dart';
const shell = process.platform === 'win32';
const hasDart = (() => {
  try {
    execFileSync(dart, ['--version'], { stdio: 'ignore', shell });
    return true;
  } catch {
    return false;
  }
})();

type Line = Record<string, unknown>;

/** Starts the phone: what it says line by line, and its Yes or No when told to go on. */
function phone(code: string, address: string, answer: 'yes' | 'no' | 'stop') {
  const p = spawn(dart, ['run', 'tool/typed_phone.dart', code, address, answer], {
    cwd: path.join(__dirname, '..', '..', 'phone'),
    shell,
  });
  const lines: Line[] = [];
  const waiting: ((l: Line) => void)[] = [];
  let rest = '';
  p.stdout.on('data', (c: Buffer) => {
    rest += c.toString('utf8');
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i).trim();
      rest = rest.slice(i + 1);
      if (!line.startsWith('{')) continue;
      const said = JSON.parse(line) as Line;
      const next = waiting.shift();
      if (next) next(said);
      else lines.push(said);
    }
  });
  return {
    next: () => new Promise<Line>((ok) => (lines.length ? ok(lines.shift()!) : waiting.push(ok))),
    go: () => void p.stdin.write('go\n'),
  };
}

describe.skipIf(!hasDart)('the phone app and the PC, by a typed code', () => {
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string | null>();
  let service: LinkService;
  let port: number;
  beforeAll(async () => {
    service = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
        setSetting: (k, v) => void settings.set(k, structuredClone(v)),
      },
      secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
      call: () => undefined,
      log: { info: () => undefined, warn: () => undefined },
      notify: () => undefined,
      typedPairing: true,
      appVersion: '2.0.0',
      edition: 'public',
      pcName: 'Küche \u{1F373}',
      hostOverride: '127.0.0.1',
      port: 0,
    });
    port = (await service.setEnabled(true)).port;
  });
  afterAll(() => service.close());
  const view = () => service.typed!.view();

  it('show the same number, and the phone gets a key that works', async () => {
    const shown = await service.pair();
    const p = phone(view().code!.replace(' ', ''), `127.0.0.1:${port}`, 'yes');
    const said = await p.next();
    expect(said).toEqual({ number: view().ask!.number, pcName: 'Küche \u{1F373}' });
    expect(view().ask).toMatchObject({ name: 'Zoë\u2019s phone \u{1F33B}', platform: 'android' });
    p.go();
    service.typed!.answer(view().ask!.id, true);
    const got = (await p.next()) as { deviceKey: string; pc: Record<string, unknown> };
    expect(got.pc).toMatchObject({ fingerprint: shown.fingerprint, port, hosts: ['127.0.0.1'] });
    expect(service.devices.check(got.deviceKey)).toMatchObject({ device: { id: got.pc.deviceId } });
    expect(service.devices.identityKey(got.pc.deviceId as string)).not.toBeNull();
  }, 180_000);

  it('a no on the phone reaches the PC', async () => {
    await service.pair();
    const p = phone(view().code!.replace(' ', ''), `127.0.0.1:${port}`, 'no');
    await p.next();
    p.go();
    expect(await p.next()).toEqual({ said: 'no' });
    expect(view()).toMatchObject({ ask: null, ended: { how: 'phone-no' } });
  }, 180_000);

  it('going back on the phone is told apart from a no', async () => {
    await service.pair();
    const p = phone(view().code!.replace(' ', ''), `127.0.0.1:${port}`, 'stop');
    await p.next();
    p.go();
    await p.next();
    expect(view()).toMatchObject({ ask: null, ended: { how: 'gone' } });
  }, 180_000);

  it('a no on the PC reaches the phone', async () => {
    await service.pair();
    const p = phone(view().code!.replace(' ', ''), `127.0.0.1:${port}`, 'yes');
    await p.next();
    service.typed!.answer(view().ask!.id, false);
    p.go();
    expect(await p.next()).toMatchObject({ stop: 'pcNo' });
  }, 180_000);

  it('a wrong code: the phone says how many tries are left, the PC asks nothing', async () => {
    await service.pair();
    const said = await phone(codeOf(1, 31), `127.0.0.1:${port}`, 'yes').next();
    expect(said).toMatchObject({ stop: 'wrong', message: expect.stringContaining('You have 4 tries left.') });
    expect(view().ask).toBeNull();
  }, 180_000);

  it('a PC without this: the phone says that it is too old, and nothing else is tried', async () => {
    const old = new LinkService({ ...service['deps'], typedPairing: false });
    const { port: at } = await old.setEnabled(true);
    try {
      const said = await phone(codeOf(1, 31), `127.0.0.1:${at}`, 'yes').next();
      expect(said).toMatchObject({ stop: 'pcOld' });
    } finally {
      await old.close();
    }
  }, 180_000);
});
