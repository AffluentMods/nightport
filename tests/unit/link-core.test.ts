import { beforeEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { LinkCore, type EventSink, type LinkApi, type LinkCall } from '../../electron/link/core';
import { riskOf } from '../../electron/shared/risk';
import { phoneInput, phoneOutput, phonePath, phonePermission, phoneText } from '../../electron/link/phone-safe';
import { LINK_DEVICES_KEY, LinkService } from '../../electron/link/service';
import { Devices, LINK_KEY_LAPSE_MS, type Device } from '../../electron/remote/devices';
import type { Result, UiEvent } from '../../electron/shared/types';

const otherSecrets = new Map<string, string | null>();

// The Desktop link with no transport: the routes as plain functions of (deviceId, call), limits
// counted per phone, events kept with no server listening, and what leaves the PC filtered.
const PC_ID = '11111111-1111-4111-8111-111111111111';
let stored: Device[];
let clock: number;
let devices: Devices;
let core: LinkCore;
let seen: string[];

const api: LinkApi = {
  hello: () => ({ pcName: 'Demo PC' }),
  projects: async () => [{ id: '1', name: 'Demo' }],
  chats: async (projectId) => [{ projectId }],
  messages: async (chatId, before, limit) => ({ chatId, before, limit }),
  send: async (chatId, body) => {
    seen.push(`send ${chatId}`);
    return { chatId, body };
  },
  stop: async (chatId) => void seen.push(`stop ${chatId}`),
  permission: async () => null,
  createChat: async (body) => body,
  upload: async (chatId, name, mime, data) => ({ chatId, name, mime, bytes: data.length }),
  huddles: async () => [],
  huddleSay: async () => null,
  huddleFinish: async () => null,
  startHuddle: async () => {
    throw new Error('internal detail');
  },
  profiles: async () => ({}),
  brain: async () => ({}),
  brainNode: async (id) => ({ id }),
  brainAsk: async () => ({}),
  file: async (id, o) => ({
    name: o.preview ? 'p.jpg' : `${id}.bin`,
    mime: 'application/octet-stream',
    data: Buffer.alloc(o.remote ? 3 : 5),
  }),
  broadcast: async (body) => body,
  files: async (chatId) => [{ chatId }],
};

beforeEach(() => {
  stored = [];
  clock = 1_800_000_000_000;
  seen = [];
  devices = new Devices(
    { load: () => structuredClone(stored), save: (d) => void (stored = structuredClone(d)) },
    () => clock,
    LINK_KEY_LAPSE_MS,
  );
  core = new LinkCore({
    devices,
    api,
    log: { info: () => undefined, warn: () => undefined },
    pcName: () => 'Demo PC',
    pcId: () => PC_ID,
    now: () => clock,
  });
});

/** Pairs a phone through the core, from an address. */
function pair(source = '192.0.2.10', name = 'Demo phone'): { deviceId: string; deviceKey: string } {
  const r = core.pair(source, { token: core.newToken().value, deviceName: name, platform: 'android' });
  expect(r.status).toBe(200);
  return (r.body as { data: { deviceId: string; deviceKey: string } }).data;
}

const get = (p: string, query: Record<string, string> = {}): LinkCall => ({ method: 'GET', path: p, query });
const post = (p: string, body?: unknown): LinkCall => ({ method: 'POST', path: p, json: async () => body });

function sink(): EventSink & { lines: Record<string, unknown>[]; ended: boolean; behind: number } {
  const s = {
    lines: [] as Record<string, unknown>[],
    ended: false,
    behind: 0,
    write: (line: string) => void s.lines.push(JSON.parse(line) as Record<string, unknown>),
    backlog: () => s.behind,
    end: () => void (s.ended = true),
    destroy: () => void (s.ended = true),
  };
  return s;
}

describe('the link core: routes as plain functions of (deviceId, call)', () => {
  it('answers a call with the status and body the contract names, with no server at all', async () => {
    const { deviceId } = pair();
    expect(await core.handle(deviceId, get('/api/v1/hello'))).toEqual({
      status: 200,
      body: { ok: true, data: { pcName: 'Demo PC', mayApproveAway: true, samePhone: true } },
    });
    expect(await core.handle(deviceId, get('/api/v1/chats/7/messages', { limit: '5' }))).toEqual({
      status: 200,
      body: { ok: true, data: { chatId: '7', before: null, limit: 5 } },
    });
    expect((await core.handle(deviceId, post('/api/v1/chats/7/send', { text: 'hi' }))).status).toBe(200);
    // A route without a body never asks for one.
    const stop: LinkCall = {
      method: 'POST',
      path: '/api/v1/chats/7/stop',
      json: async () => {
        throw new Error('a body was read');
      },
    };
    expect((await core.handle(deviceId, stop)).status).toBe(200);
    expect(seen).toEqual(['send 7', 'stop 7']);
    // Unknown routes, a failing handler, and a phone that isn't paired.
    expect(await core.handle(deviceId, get('/api/v1/nope'))).toMatchObject({
      status: 404,
      body: { code: 'not_found' },
    });
    const failed = await core.handle(deviceId, post('/api/v1/chats/7/huddle', {}));
    expect(failed).toEqual({
      status: 500,
      body: { ok: false, error: 'Something went wrong on your computer.', code: 'failed' },
    });
    expect(await core.handle('000000000000', get('/api/v1/hello'))).toMatchObject({
      status: 401,
      body: { code: 'unpaired' },
    });
  });

  it('takes a file through the same call shape, and checks it is what it says', async () => {
    const { deviceId } = pair();
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
    const upload = (mime: string, data: Buffer | null): LinkCall => ({
      method: 'POST',
      path: '/api/v1/attachments',
      query: { chatId: '7', name: 'shot.png' },
      upload: { mime, read: async () => data },
    });
    expect(await core.handle(deviceId, upload('image/png', png))).toEqual({
      status: 200,
      body: { ok: true, data: { chatId: '7', name: 'shot.png', mime: 'image/png', bytes: png.length } },
    });
    expect(await core.handle(deviceId, upload('image/png', Buffer.from('not a png')))).toMatchObject({ status: 400 });
    expect(await core.handle(deviceId, upload('image/png', null))).toMatchObject({
      status: 413,
      body: { code: 'too_large' },
    });
  });

  it('counts calls per phone, not per address: one busy phone does not slow another', async () => {
    const a = pair('192.0.2.10', 'Phone A');
    const b = pair('192.0.2.10', 'Phone B');
    for (let i = 0; i < 120; i++) expect((await core.handle(a.deviceId, get('/api/v1/hello'))).status).toBe(200);
    expect(await core.handle(a.deviceId, get('/api/v1/hello'))).toMatchObject({
      status: 429,
      body: { code: 'rate_limited' },
    });
    // The same address, another phone: its own minute.
    expect((await core.handle(b.deviceId, get('/api/v1/hello'))).status).toBe(200);
    clock += 61_000;
    expect((await core.handle(a.deviceId, get('/api/v1/hello'))).status).toBe(200);
  });

  it('caps the calls one phone has in progress at once', async () => {
    const { deviceId } = pair();
    let release = () => undefined as void;
    const held = new Promise<void>((r) => (release = r));
    const slow: LinkCall = {
      method: 'POST',
      path: '/api/v1/chats/7/send',
      json: async () => {
        await held;
        return { text: 'hi' };
      },
    };
    const open = Array.from({ length: 16 }, () => core.handle(deviceId, slow));
    expect(await core.handle(deviceId, get('/api/v1/hello'))).toMatchObject({ status: 429 });
    release();
    for (const r of await Promise.all(open)) expect(r.status).toBe(200);
    expect((await core.handle(deviceId, get('/api/v1/hello'))).status).toBe(200);
  });

  it('pairing failures lock out the source they came from, since there is no phone yet', () => {
    for (let i = 0; i < 5; i++) {
      core.newToken();
      expect(core.pair('192.0.2.66', { token: 'wrong', deviceName: 'x', platform: 'ios' }).status).toBe(401);
    }
    const good = core.newToken().value;
    expect(core.pair('192.0.2.66', { token: good, deviceName: 'x', platform: 'ios' }).status).toBe(429);
    // The code was not spent by the locked-out try, and another source is not locked out.
    expect(core.pair('192.0.2.67', { token: good, deviceName: 'Demo phone', platform: 'ios' }).status).toBe(200);
  });

  it('wrong keys count against the source, or against the phone id when a front already knows it', () => {
    const a = pair('192.0.2.10', 'Phone A');
    const b = pair('192.0.2.10', 'Phone B');
    for (let i = 0; i < 10; i++) expect(() => core.authenticate('x'.repeat(43), '192.0.2.99')).toThrow(/not paired/);
    expect(() => core.authenticate('x'.repeat(43), '192.0.2.99')).toThrow(/Too many tries/);
    // A paired phone still gets in from that source.
    expect(core.authenticate(a.deviceKey, '192.0.2.99').id).toBe(a.deviceId);
    // By phone id (no address to count against): ten wrong keys for A lock A's id for a minute, not B's.
    for (let i = 0; i < 10; i++)
      expect(() => core.authenticateDevice(a.deviceId, 'y'.repeat(43))).toThrow(/not paired/);
    expect(() => core.authenticateDevice(a.deviceId, a.deviceKey)).toThrow(/Too many tries/);
    expect(core.authenticateDevice(b.deviceId, b.deviceKey).id).toBe(b.deviceId);
    // One phone's key is never good for another phone's id.
    expect(() => core.authenticateDevice(b.deviceId, a.deviceKey)).toThrow(/not paired/);
    clock += 61_000;
    expect(core.authenticateDevice(a.deviceId, a.deviceKey).id).toBe(a.deviceId);
  });
});

describe('the link core: events and the replay buffer', () => {
  it('publishes and keeps events with no server listening, and replays what a phone missed', () => {
    const { deviceId } = pair();
    core.publish('7', { kind: 'busy', busy: true });
    core.publish('7', { kind: 'text-delta', text: 'Hel' });
    const first = sink();
    core.subscribe(deviceId, null, first);
    // No `since`: start over.
    expect(first.lines).toEqual([{ seq: core.lastSeq, kind: 'reset' }]);
    core.publish('7', { kind: 'text-delta', text: 'lo' });
    expect(first.lines[1]).toMatchObject({ chatId: '7', event: { kind: 'text-delta', text: 'lo' } });
    const after = first.lines[1]!.seq as number;
    core.publish('7', { kind: 'busy', busy: false });
    // A reconnect replaces the old stream and gets only what came after `since`.
    const second = sink();
    core.subscribe(deviceId, after, second);
    expect(first.ended).toBe(true);
    expect(second.lines).toEqual([
      { seq: after + 1, chatId: '7', event: { kind: 'busy', busy: false } },
      // And what it may do now, as that may have changed while it was away.
      { chatId: null, event: { kind: 'rights', mayApproveAway: true } },
    ]);
    expect(core.watching).toBe(1);
  });

  it('tells a phone at once when its switch is turned, and no other phone', () => {
    const a = pair('192.0.2.10', 'Phone A');
    const b = pair('192.0.2.10', 'Phone B');
    const sa = sink();
    const sb = sink();
    core.subscribe(a.deviceId, null, sa);
    core.subscribe(b.deviceId, null, sb);
    const seq = core.lastSeq;
    for (const on of [false, true]) {
      devices.setApproveRemote(a.deviceId, on);
      core.tellRights(a.deviceId);
      expect(sa.lines.at(-1)).toEqual({ chatId: null, event: { kind: 'rights', mayApproveAway: on } });
    }
    expect(sb.lines).toHaveLength(1);
    // Nothing to replay: a phone that comes back is told how it is then.
    expect(core.lastSeq).toBe(seq);
    devices.setApproveRemote(a.deviceId, false);
    const back = sink();
    core.subscribe(a.deviceId, seq, back);
    expect(back.lines).toEqual([{ chatId: null, event: { kind: 'rights', mayApproveAway: false } }]);
  });

  it('drops a phone that falls too far behind, and sends a big event as a reload', () => {
    const { deviceId } = pair();
    const s = sink();
    core.subscribe(deviceId, null, s);
    core.publish('7', { kind: 'message', text: 'x'.repeat(300_000) });
    expect(s.lines[1]).toMatchObject({ chatId: '7', event: { kind: 'reload' } });
    s.behind = 3 * 1024 * 1024;
    core.publish('7', { kind: 'busy', busy: true });
    expect(s.ended).toBe(true);
    expect(core.watching).toBe(0);
  });

  it('removing a phone goes through the core: its key stops, its stream ends, and every front is told', async () => {
    const a = pair('192.0.2.10', 'Phone A');
    const b = pair('192.0.2.10', 'Phone B');
    const sa = sink();
    const sb = sink();
    core.subscribe(a.deviceId, null, sa);
    core.subscribe(b.deviceId, null, sb);
    const told: string[] = [];
    const off = core.onRevoke((id) => void told.push(id));
    expect(core.revoke(a.deviceId)).toBe(true);
    expect(told).toEqual([a.deviceId]);
    expect(sa.ended).toBe(true);
    expect(sb.ended).toBe(false);
    expect(await core.handle(a.deviceId, get('/api/v1/hello'))).toMatchObject({ status: 401 });
    expect(() => core.authenticate(a.deviceKey, '192.0.2.10')).toThrow(/not paired/);
    // Removing it again says it wasn't paired; a hook that was let go is not called.
    expect(core.revoke(a.deviceId)).toBe(false);
    off();
    core.revoke(b.deviceId);
    expect(told).toEqual([a.deviceId, a.deviceId]);
  });
});

describe('what leaves the PC for a phone', () => {
  const home = 'C:\\Users\\demo';

  it('an absolute path becomes its folder and name, never the drive or the home folder', () => {
    expect(phonePath('C:\\Users\\demo\\projects\\harbor\\src\\dock.ts', home)).toBe('src/dock.ts');
    expect(phonePath('C:\\Users\\demo', home)).toBe('your computer');
    expect(phonePath('C:\\Users\\someone\\notes.txt')).toBe('notes.txt');
    expect(phonePath('/home/demo/harbor/README.md')).toBe('harbor/README.md');
    expect(phonePath('\\\\nas\\share\\builds\\out.zip')).toBe('builds/out.zip');
    expect(phoneText('Wrote C:\\Users\\demo\\projects\\harbor\\src\\dock.ts.', 200, home)).toBe('Wrote src/dock.ts.');
    expect(phoneText('cat /home/demo/harbor/README.md and /etc/hosts')).toBe('cat harbor/README.md and etc/hosts');
    // A web address is not a path on the PC.
    expect(phoneText('see https://example.test/docs/setup/page')).toBe('see https://example.test/docs/setup/page');
  });

  it("a tool's input is cut to what a card shows: paths short, anything like a key hidden, long text cut", () => {
    const fake = ['sk', 'demo'].join('-') + 'a'.repeat(24);
    const input = phoneInput(
      {
        file_path: 'C:\\Users\\demo\\projects\\harbor\\src\\dock.ts',
        command: `curl -H "x: ${fake}" https://example.test/a`,
        env: { DEMO_VALUE: 'anything' },
        api_token: 'anything',
        content: 'y'.repeat(5000),
        old_string: 'w'.repeat(5000),
        nested: { a: { b: { c: { d: 1 } } } },
      },
      home,
    ) as Record<string, unknown>;
    // Each long field is cut to 2,000 characters; two of them are still over the cap for the
    // whole, so it becomes one summary line of at most the cap.
    expect(Object.keys(input)).toEqual(['summary']);
    expect((input.summary as string).length).toBeLessThanOrEqual(4001);
    const small = phoneInput(
      {
        file_path: 'C:\\Users\\demo\\projects\\harbor\\src\\dock.ts',
        command: `curl -H "x: ${fake}" https://example.test/a`,
        env: { DEMO_VALUE: 'anything' },
        api_token: 'anything',
        nested: { a: { b: { c: { d: 1 } } } },
      },
      home,
    );
    expect(small).toEqual({
      file_path: 'src/dock.ts',
      command: 'curl -H "x: [hidden]" https://example.test/a',
      env: '[hidden]',
      api_token: '[hidden]',
      nested: { a: { b: '[more]' } },
    });
    expect(JSON.stringify(small)).not.toContain('Users');
  });

  it("a tool's output and a permission request are filtered the same way", () => {
    const out = phoneOutput(`ok ${'z'.repeat(5000)} C:\\Users\\demo\\projects\\harbor\\a.txt`, home);
    expect(out.length).toBeLessThanOrEqual(4001);
    // A commit id is left alone; a long run that mixes capitals, small letters and digits is not.
    const sha = 'a1b2c3d4e5'.repeat(4);
    expect(phoneOutput(`commit ${sha}`)).toBe(`commit ${sha}`);
    expect(phoneOutput(`value ${'aB3dE6gH9k'.repeat(5)} end`)).toBe('value [hidden] end');
    expect(phoneOutput('saved to C:\\Users\\demo\\projects\\harbor\\a.txt', home)).toBe('saved to harbor/a.txt');
    expect(
      phonePermission(
        {
          requestId: 'r1',
          toolUseId: 't1',
          tool: 'Write',
          input: { file_path: 'C:\\Users\\demo\\projects\\harbor\\a.txt', content: 'hello' },
          description: 'Write C:\\Users\\demo\\projects\\harbor\\a.txt',
          canRemember: true,
          risk: { label: 'Deletes files', once: true },
          file: 'C:\\Users\\demo\\projects\\harbor\\a.txt',
        },
        home,
      ),
    ).toEqual({
      requestId: 'r1',
      toolUseId: 't1',
      tool: 'Write',
      input: { file_path: 'harbor/a.txt', content: 'hello' },
      description: 'Write harbor/a.txt',
      canRemember: true,
      risk: { label: 'Deletes files', once: true },
      file: 'harbor/a.txt',
    });
  });

  it('a phone from before 2.0 gets the warning label it knows', () => {
    const sent = (command: string) =>
      phonePermission({
        requestId: 'r1',
        toolUseId: 't1',
        tool: 'Bash',
        input: { command },
        canRemember: false,
        risk: riskOf({ command }) ?? undefined,
      }).risk;
    expect(riskOf({ command: 'shutdown /s /t 0' })?.label).toBe('Changes this computer');
    expect(sent('shutdown /s /t 0')).toEqual({ label: 'Changes this PC', once: true });
    expect(sent('rm -rf build')).toEqual({ label: 'Deletes files', once: true });
  });

  it("a card has room for a long command, and one that still doesn't fit is the PC's to allow", () => {
    const card = (tool: string, input: unknown) =>
      phonePermission({ requestId: 'r1', toolUseId: 't1', tool, input, canRemember: false }, home) as {
        input: { command?: string };
        answerOnPc?: boolean;
      };
    const end = ' && rm -rf build';
    const long = card('Bash', { command: `echo ${'y '.repeat(8000)}${end}` });
    expect(long.input.command).toContain(end);
    expect(long.answerOnPc).toBeUndefined();
    // Its end isn't on the card: a yes to it from the phone would be to something nobody read.
    const longer = card('Bash', { command: `echo ${'y '.repeat(12_000)}${end}` });
    expect(longer.input.command).not.toContain(end);
    expect(longer.answerOnPc).toBe(true);
    // So is a tool server's call with more names, items or levels than fit.
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, i]));
    expect(card('mcp__demo__run', many)).toMatchObject({ answerOnPc: true, input: { '...': '[1 more]' } });
    expect(card('mcp__demo__run', { steps: Array(101).fill('go') }).answerOnPc).toBe(true);
    expect(card('mcp__demo__run', { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }).answerOnPc).toBe(true);
    // A long file says what it does without all of its text.
    expect(card('Write', { file_path: 'a.txt', content: 'y '.repeat(12_000) }).answerOnPc).toBeUndefined();
  });
});

describe('the paired phones', () => {
  it("a link phone's key lapses after 90 days unused; a list without a lapse keeps it", () => {
    const { deviceId, deviceKey } = pair();
    expect(devices.check(deviceKey)?.first).toBe(true);
    clock += LINK_KEY_LAPSE_MS - 60_000;
    expect(devices.check(deviceKey)?.device.id).toBe(deviceId);
    // Used again: the 90 days start over.
    clock += LINK_KEY_LAPSE_MS - 60_000;
    expect(devices.check(deviceKey)).not.toBeNull();
    clock += LINK_KEY_LAPSE_MS + 1;
    expect(devices.check(deviceKey)).toBeNull();
    expect(devices.list()).toEqual([]);
    // The browser phone access's list has no lapse.
    let kept: Device[] = [];
    const forever = new Devices({ load: () => structuredClone(kept), save: (d) => void (kept = d) }, () => clock);
    const p = forever.pair('Browser phone');
    forever.check(p.key);
    clock += 10 * LINK_KEY_LAPSE_MS;
    expect(forever.check(p.key)).not.toBeNull();
  });

  it('"May approve from outside my network" is on for a new phone, stored with it, and can be turned off', () => {
    const { deviceId } = pair();
    expect(devices.get(deviceId)).toMatchObject({ approveRemote: true });
    expect(devices.setApproveRemote(deviceId, false)).toBe(true);
    expect(devices.list()[0]).toMatchObject({ id: deviceId, approveRemote: false });
    expect(stored[0]).toMatchObject({ approveRemote: false });
    expect(devices.setApproveRemote('000000000000', true)).toBe(false);
    // A phone paired before the switch existed counts as on.
    stored = [{ id: 'aaaaaaaaaaaa', name: 'Older phone', hash: '00', created: clock, lastSeen: clock }];
    expect(devices.get('aaaaaaaaaaaa')).toMatchObject({ approveRemote: true });
  });
});

describe('the link service on the core', () => {
  let settings: Map<string, unknown>;
  let secret: string | null;
  const ok = (data: unknown): Result<unknown> => ({ ok: true, data });
  const make = () =>
    new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
        setSetting: (k, v) => void settings.set(k, structuredClone(v)),
      },
      secrets: {
        // The certificate's key is the one these tests look at; any other secret is kept by its name.
        get: (n) => (n === 'link' ? secret : (otherSecrets.get(n) ?? null)),
        set: (n, v) => void (n === 'link' ? (secret = v) : otherSecrets.set(n, v)),
      },
      call: (channel) =>
        channel === 'chats:activity' || channel === 'profiles:list' ? Promise.resolve(ok([])) : undefined,
      log: { info: () => undefined, warn: () => undefined },
      notify: () => undefined,
      appVersion: '0.0.0',
      edition: 'public',
      // No network address: the link is on, and the HTTPS server cannot listen.
      interfaces: () => ({}),
      port: 0,
    });

  beforeEach(() => {
    settings = new Map();
    secret = null;
  });

  /** A phone on the service's own core. */
  const pairOn = (service: LinkService) => {
    const r = service.core.pair('192.0.2.10', {
      token: service.core.newToken().value,
      deviceName: 'Demo phone',
      platform: 'android',
    });
    return (r.body as { data: { deviceId: string; deviceKey: string } }).data;
  };

  it('the switch in Settings reaches the phone', () => {
    const service = make();
    const { deviceId } = pairOn(service);
    const s = sink();
    service.core.subscribe(deviceId, null, s);
    service.setApproveRemote(deviceId, false);
    expect(s.lines[1]).toEqual({ chatId: null, event: { kind: 'rights', mayApproveAway: false } });
  });

  it('events are published with the link on and no server listening, and with only a relay on', async () => {
    const service = make();
    const { deviceId } = pairOn(service);
    const s = sink();
    service.core.subscribe(deviceId, null, s);
    // Off, and no relay: nothing is published.
    service.chatEvent(7, { kind: 'busy', busy: true });
    expect(s.lines).toHaveLength(1);
    await service.setEnabled(true);
    expect(service.status()).toMatchObject({ enabled: true, listening: false });
    const again = sink();
    service.core.subscribe(deviceId, null, again);
    service.chatEvent(7, { kind: 'busy', busy: true });
    expect(again.lines[1]).toMatchObject({ chatId: '7', event: { kind: 'busy', busy: true } });
    await service.setEnabled(false);
    // The link off, a relay on: still published.
    service.setRelayOn(true);
    const relay = sink();
    service.core.subscribe(deviceId, null, relay);
    service.chatEvent(7, { kind: 'busy', busy: false });
    expect(relay.lines[1]).toMatchObject({ chatId: '7', event: { kind: 'busy', busy: false } });
    await service.close();
  });

  it('tool input, tool output and permission requests leave filtered; permission-resolved says what was decided', async () => {
    const service = make();
    const { deviceId } = pairOn(service);
    await service.setEnabled(true);
    const s = sink();
    service.core.subscribe(deviceId, null, s);
    const file = path.join(os.homedir(), 'projects', 'harbor', 'src', 'dock.ts');
    const tool = (result: string | null) =>
      ({
        kind: 'item',
        item: {
          type: 'tool',
          id: 4,
          ord: 4,
          provider: 'claude',
          toolUseId: 't1',
          tool: 'Read',
          input: { file_path: file },
          decision: 'allowed',
          result,
          ok: result === null ? null : true,
          createdAt: '2026-12-03 10:00:00',
        },
      }) as UiEvent;
    service.chatEvent(7, tool(null));
    service.chatEvent(7, tool(`read ${file}`));
    service.chatEvent(7, {
      kind: 'permission',
      request: {
        requestId: 'r1',
        toolUseId: 't2',
        tool: 'Write',
        input: { file_path: file },
        canRemember: false,
        file,
      },
    });
    // Resolved with what was decided, and resolved with nothing said (its session ended).
    service.chatEvent(7, { kind: 'permission-resolved', requestId: 'r1', toolUseId: 't2', allowed: true });
    service.chatEvent(7, {
      kind: 'permission',
      request: { requestId: 'r2', toolUseId: 't3', tool: 'Bash', input: { command: 'ls' }, canRemember: false },
    });
    service.chatEvent(7, { kind: 'permission-resolved', requestId: 'r2' });
    const events = s.lines.slice(1).map((l) => l.event);
    expect(events).toEqual([
      { kind: 'tool-start', toolUseId: 't1', tool: 'Read', input: { file_path: 'src/dock.ts' } },
      { kind: 'tool-end', toolUseId: 't1', ok: true, output: 'read src/dock.ts' },
      {
        kind: 'permission',
        request: {
          requestId: 'r1',
          toolUseId: 't2',
          tool: 'Write',
          input: { file_path: 'src/dock.ts' },
          canRemember: false,
          file: 'src/dock.ts',
        },
      },
      { kind: 'permission-resolved', requestId: 'r1', toolUseId: 't2', allowed: true },
      {
        kind: 'permission',
        request: { requestId: 'r2', toolUseId: 't3', tool: 'Bash', input: { command: 'ls' }, canRemember: false },
      },
      { kind: 'permission-resolved', requestId: 'r2', toolUseId: 't3', allowed: false },
    ]);
    expect(JSON.stringify(events)).not.toContain(os.homedir());
    await service.close();
  });

  it('making the certificate again keeps the paired phones; removing one and its switch go through the service', async () => {
    let service = make();
    const a = pairOn(service);
    const b = pairOn(service);
    // Settings asks for the state whenever it opens: that alone makes no key.
    expect(service.status().fingerprint).toBeNull();
    expect(secret).toBeNull();
    // As the server does when it starts to listen.
    const serve = (s: LinkService) => (s as unknown as { cert(): { fingerprint: string } }).cert().fingerprint;
    const fp = serve(service);
    expect(service.status().fingerprint).toBe(fp);
    // The key is lost: a new certificate, the same phones.
    secret = null;
    service = make();
    expect(serve(service)).not.toBe(fp);
    expect(service.status().devices.map((d) => d.id)).toEqual([a.deviceId, b.deviceId]);
    expect((settings.get(LINK_DEVICES_KEY) as Device[]).length).toBe(2);
    expect(service.core.authenticate(a.deviceKey, '192.0.2.10').id).toBe(a.deviceId);
    // The switch, as Settings shows it.
    expect(service.status().devices[0]).toMatchObject({ approveRemote: true });
    expect(service.setApproveRemote(a.deviceId, false).devices[0]).toMatchObject({ approveRemote: false });
    expect(() => service.setApproveRemote('000000000000', false)).toThrow('no longer paired');
    // Remove reaches every front through the core's hook.
    const told: string[] = [];
    service.core.onRevoke((id) => void told.push(id));
    service.revoke(a.deviceId);
    expect(told).toEqual([a.deviceId]);
    expect(service.status().devices.map((d) => d.id)).toEqual([b.deviceId]);
    expect(() => service.revoke(a.deviceId)).toThrow('no longer paired');
    await service.close();
  });
});
