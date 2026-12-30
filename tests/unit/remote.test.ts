import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../../electron/log';
import type { Result } from '../../electron/shared/types';
import { Devices, type Device, PAIR_WINDOW_MS } from '../../electron/remote/devices';
import { RemoteServer, withPhoneHead } from '../../electron/remote/server';
import { RemoteService } from '../../electron/remote/service';
import { contract } from '../../electron/ipc/contract';
import {
  bearer,
  decodeWire,
  encodeWire,
  hostAllowed,
  isTailscaleV4,
  listenAddress,
  parseProxyUrl,
  pcAddresses,
  remoteAllowed,
  PHONE_CHANNELS,
  DESKTOP_ONLY,
  tailscaleAddress,
} from '../../electron/remote/wire';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

const memoryDevices = (now: () => number = Date.now) => {
  let saved: Device[] = [];
  return new Devices({ load: () => structuredClone(saved), save: (d) => (saved = structuredClone(d)) }, now);
};

describe('remote wire format', () => {
  it('carries bytes through JSON and back', () => {
    const value = { chatId: 3, name: 'a.png', data: new Uint8Array([0, 1, 254, 255]), list: [new Uint8Array([7])] };
    const back = decodeWire(JSON.parse(JSON.stringify(encodeWire(value)))) as typeof value;
    expect(back.chatId).toBe(3);
    expect(back.data).toBeInstanceOf(Uint8Array);
    expect([...back.data]).toEqual([0, 1, 254, 255]);
    expect([...back.list[0]!]).toEqual([7]);
  });

  it('leaves ordinary values alone and drops undefined fields', () => {
    expect(encodeWire({ a: 'x', b: undefined, c: null, d: [1, 'two'] })).toEqual({ a: 'x', c: null, d: [1, 'two'] });
    expect(decodeWire({ $bytes: 1 })).toEqual({ $bytes: 1 });
  });

  it('knows the Tailscale range', () => {
    expect(isTailscaleV4('100.64.0.2')).toBe(true);
    expect(isTailscaleV4('100.127.255.1')).toBe(true);
    expect(isTailscaleV4('100.63.0.1')).toBe(false);
    expect(isTailscaleV4('100.128.0.1')).toBe(false);
    expect(isTailscaleV4('10.0.5.5')).toBe(false);
    expect(
      tailscaleAddress({
        Ethernet: [{ address: '10.0.5.40', family: 'IPv4', internal: false }],
        Tailscale: [
          { address: 'fd7a:115c:a1e0::5', family: 'IPv6', internal: false },
          { address: '100.64.0.5', family: 'IPv4', internal: false },
        ],
      }),
    ).toBe('100.64.0.5');
    expect(tailscaleAddress({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] })).toBeNull();
  });

  it("lists the PC's LAN and Tailscale addresses, and listens on the one picked, or Tailscale by default", () => {
    const nics = {
      Ethernet: [
        { address: '10.0.5.40', family: 'IPv4', internal: false },
        { address: 'fe80::1', family: 'IPv6', internal: false },
      ],
      'Ethernet 2': [{ address: '169.254.3.3', family: 'IPv4', internal: false }],
      Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      Tailscale: [{ address: '100.64.0.5', family: 'IPv4', internal: false }],
    };
    expect(pcAddresses(nics)).toEqual([
      { address: '10.0.5.40', name: 'Ethernet', tailscale: false },
      { address: '100.64.0.5', name: 'Tailscale', tailscale: true },
    ]);
    expect(listenAddress(nics, null)).toEqual({ host: '100.64.0.5', problem: null });
    expect(listenAddress(nics, '10.0.5.40')).toEqual({ host: '10.0.5.40', problem: null });
    // No Tailscale on the PC (the VPN routes into the LAN): it waits for me to pick, never all addresses.
    const lanOnly = { Ethernet: nics.Ethernet };
    expect(listenAddress(lanOnly, null).host).toBeNull();
    expect(listenAddress(lanOnly, null).problem).toContain('Pick the address');
    // The picked address went away (a new DHCP lease): it stops and says so.
    expect(listenAddress(lanOnly, '10.0.5.99')).toMatchObject({ host: null });
    expect(listenAddress(lanOnly, '10.0.5.99').problem).toContain('10.0.5.99');
  });

  it("takes only an https origin as the proxy's address, and lets its Host in", () => {
    expect(parseProxyUrl(' https://Nightport.example.com/ ')).toEqual({
      origin: 'https://nightport.example.com',
      host: 'nightport.example.com',
    });
    expect(parseProxyUrl('https://nightport.example.com:8443')).toMatchObject({ host: 'nightport.example.com:8443' });
    expect(parseProxyUrl('http://nightport.example.com')).toHaveProperty('error');
    expect(parseProxyUrl('https://nightport.example.com/app')).toHaveProperty('error');
    expect(parseProxyUrl('https://user:pw@nightport.example.com')).toHaveProperty('error');
    expect(parseProxyUrl('nightport')).toHaveProperty('error');
    expect(hostAllowed('nightport.example.com', '10.0.6.10', 47820, 'nightport.example.com')).toBe(true);
    expect(hostAllowed('NIGHTPORT.example.com', '10.0.6.10', 47820, 'nightport.example.com')).toBe(true);
    expect(hostAllowed('10.0.6.10:47820', '10.0.6.10', 47820, 'nightport.example.com')).toBe(true);
    expect(hostAllowed('evil.example', '10.0.6.10', 47820, 'nightport.example.com')).toBe(false);
    expect(hostAllowed('nightport.example.com', '10.0.6.10', 47820)).toBe(false);
  });

  it('Settings picks the address; only one the PC has', async () => {
    let saved: Record<string, unknown> = {};
    const service = new RemoteService({
      settings: {
        getSetting: <T>(k: string, f: T) => (k in saved ? (saved[k] as T) : f),
        setSetting: (k, v) => (saved = { ...saved, [k]: v }),
      },
      call: async () => ({ ok: true, data: null }),
      rendererRoot: null,
      log,
      notify: () => undefined,
      interfaces: () =>
        ({
          Loopback: [
            { address: '127.0.0.1', family: 'IPv4', internal: false, netmask: '255.0.0.0', mac: '', cidr: null },
          ],
        }) as never,
      port: 0,
    });
    await expect(service.setListen('10.9.9.9')).rejects.toThrow("doesn't have that address");
    let st = await service.setEnabled(true);
    expect(st.problem).toContain('Pick the address');
    st = await service.setListen('127.0.0.1');
    expect(st).toMatchObject({ enabled: true, listen: '127.0.0.1', problem: null });
    expect(st.address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    // Through a reverse proxy: the pairing code points at its https address, and its Host gets in.
    await expect(Promise.resolve().then(() => service.setProxy('http://x.example.com'))).rejects.toThrow('https://');
    st = service.setProxy('https://nightport.example.com');
    expect(st.proxy).toBe('https://nightport.example.com');
    const pairing = await service.pair('Phone');
    expect(pairing.link).toMatch(/^https:\/\/nightport.example.com\/#pair=/);
    expect(service.setProxy(null).proxy).toBeNull();
    // Turning it off and on keeps the pick.
    await service.setEnabled(false);
    st = await service.setEnabled(true);
    expect(st.listen).toBe('127.0.0.1');
    await service.stop();
  });

  it("gives the phone's page its app manifest and icon, once", () => {
    const html = '<html><head><title>N</title></head><body></body></html>';
    const out = withPhoneHead(html);
    expect(out).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(out).toContain('apple-touch-icon');
    expect(withPhoneHead(out)).toBe(out);
  });

  it('checks the Host header and the key format', () => {
    expect(hostAllowed('100.64.0.5:47820', '100.64.0.5', 47820)).toBe(true);
    expect(hostAllowed('evil.example:47820', '100.64.0.5', 47820)).toBe(false);
    expect(hostAllowed(undefined, '100.64.0.5', 47820)).toBe(false);
    expect(bearer(`Bearer ${'a'.repeat(43)}`)).toBe('a'.repeat(43));
    expect(bearer('Bearer short')).toBeNull();
    expect(bearer(undefined)).toBeNull();
  });

  it('keeps pairing and PC paths away from the phone', () => {
    expect(remoteAllowed('chats:send')).toBe(true);
    expect(remoteAllowed('chats:answerPermission')).toBe(true);
    expect(remoteAllowed('remote:pair')).toBe(false);
    expect(remoteAllowed('remote:revoke')).toBe(false);
    expect(remoteAllowed('attachments:addPaths')).toBe(false);
    // Keys are typed on the PC only.
    expect(remoteAllowed('connections:list')).toBe(true);
    expect(remoteAllowed('connections:check')).toBe(true);
    expect(remoteAllowed('connections:add')).toBe(false);
    expect(remoteAllowed('connections:update')).toBe(false);
    expect(remoteAllowed('connections:remove')).toBe(false);
    // Nor other credentials, accounts, MCP servers (they run programs), read rules, tiers, or my consent.
    for (const c of [
      'settings:setApiKey',
      'settings:setDenyRules',
      'claudeAccounts:add',
      'mcp:save',
      'mcp:test',
      'mcp:probe',
      'tiers:set',
      'chats:setWorkspaceAccess',
      'link:pair',
    ])
      expect(remoteAllowed(c), c).toBe(false);
    // Nor what opens a window, a dialog or an app on the PC, or changes my notes, memory and skills.
    for (const c of [
      'chatFiles:open',
      'chatFiles:reveal',
      'chatFiles:openInObsidian',
      'vault:openInObsidian',
      'vault:reveal',
      'vault:openClaude',
      'vault:editMemory',
      'vault:openSkillsFolder',
      'vault:save',
      'research:open',
      'attachments:pick',
      'profile:choosePicture',
      'data:exportChat',
    ])
      expect(remoteAllowed(c), c).toBe(false);
    // What a phone does every day stays: reading notes and files, attaching from itself, the research brief.
    for (const c of ['vault:read', 'vault:search', 'chatFiles:list', 'chatFiles:preview', 'attachments:addData'])
      expect(remoteAllowed(c), c).toBe(true);
    expect(remoteAllowed('research:brief')).toBe(true);
    // A channel nobody has listed is the PC's alone.
    expect(remoteAllowed('chats:somethingNew')).toBe(false);
  });

  it('puts every IPC channel in exactly one list: phone or PC only', () => {
    const all = Object.keys(contract);
    const unlisted = all.filter((c) => !PHONE_CHANNELS.has(c) && !DESKTOP_ONLY.has(c));
    const both = all.filter((c) => PHONE_CHANNELS.has(c) && DESKTOP_ONLY.has(c));
    expect(unlisted, 'add each new channel to PHONE_CHANNELS or DESKTOP_ONLY in electron/remote/wire.ts').toEqual([]);
    expect(both).toEqual([]);
    expect([...PHONE_CHANNELS, ...DESKTOP_ONLY].filter((c) => !all.includes(c))).toEqual([]);
  });
});

describe('paired phones', () => {
  it('accepts only the key it handed out, and never stores the key', () => {
    let saved: Device[] = [];
    const devices = new Devices({ load: () => saved, save: (d) => (saved = d) });
    const { device, key } = devices.pair('Pixel');
    expect(JSON.stringify(saved)).not.toContain(key);
    expect(devices.check(key)?.device.id).toBe(device.id);
    expect(devices.check(`${key.slice(0, -1)}x`)).toBeNull();
  });

  it('says when a phone first uses its key', () => {
    const devices = memoryDevices();
    const { key } = devices.pair('Pixel');
    expect(devices.check(key)?.first).toBe(true);
    expect(devices.check(key)?.first).toBe(false);
  });

  it('drops a key never used within the pairing window, but keeps used ones', () => {
    let now = 1_000_000;
    const devices = memoryDevices(() => now);
    const unused = devices.pair('Never scanned');
    const used = devices.pair('Pixel');
    devices.check(used.key);
    now += PAIR_WINDOW_MS + 1;
    expect(devices.list().map((d) => d.name)).toEqual(['Pixel']);
    expect(devices.check(unused.key)).toBeNull();
    expect(devices.check(used.key)).not.toBeNull();
  });

  it('cuts a phone off when removed', () => {
    const devices = memoryDevices();
    const { device, key } = devices.pair('Pixel');
    expect(devices.revoke(device.id)).toBe(true);
    expect(devices.check(key)).toBeNull();
    expect(devices.revoke(device.id)).toBe(false);
  });
});

describe('remote server', () => {
  let server: RemoteServer;
  let devices: Devices;
  let key: string;
  let base: string;
  let root: string;
  const calls: { channel: string; raw: unknown }[] = [];
  const firsts: string[] = [];

  beforeEach(async () => {
    calls.length = 0;
    firsts.length = 0;
    root = mkdtempSync(path.join(os.tmpdir(), 'np-remote-'));
    writeFileSync(path.join(root, 'index.html'), '<html>page</html>');
    mkdirSync(path.join(root, 'assets'));
    writeFileSync(path.join(root, 'assets', 'app-1.js'), 'console.log(1)');
    devices = memoryDevices();
    key = devices.pair('Pixel').key;
    server = new RemoteServer({
      devices,
      rendererRoot: root,
      log,
      onFirstConnect: (d) => firsts.push(d.name),
      call: (channel, raw) => {
        if (channel === 'nothing:here') return undefined;
        calls.push({ channel, raw });
        return Promise.resolve({ ok: true, data: { echoed: raw } } as Result<unknown>);
      },
    });
    await server.start('127.0.0.1', 0);
    base = `http://127.0.0.1:${server.port}`;
  });

  afterEach(async () => {
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  });

  const post = (body: unknown, k: string | null = key) =>
    fetch(`${base}/api/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) },
      body: JSON.stringify(body),
    });

  it('serves the page with the CSP, and nothing outside its folder', async () => {
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('page');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
    const asset = await fetch(`${base}/assets/app-1.js`);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).status).toBe(404);
  });

  it('refuses a request for another host name (DNS rebinding)', async () => {
    const http = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: server.port, path: '/', headers: { host: 'attacker.example' } },
        (res) => resolve(res.statusCode ?? 0),
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(421);
  });

  it('runs a paired call and carries bytes both ways', async () => {
    const res = await post({
      channel: 'attachments:addData',
      input: encodeWire({ chatId: 1, data: new Uint8Array([9, 8]) }),
    });
    expect(res.status).toBe(200);
    const body = decodeWire(await res.json()) as { ok: true; data: { echoed: { data: Uint8Array } } };
    expect(calls[0]!.channel).toBe('attachments:addData');
    expect((calls[0]!.raw as { data: Uint8Array }).data).toBeInstanceOf(Uint8Array);
    expect([...body.data.echoed.data]).toEqual([9, 8]);
    expect(firsts).toEqual(['Pixel']);
  });

  it('refuses calls without a valid key', async () => {
    expect((await post({ channel: 'chats:list', input: { projectId: 1 } }, null)).status).toBe(401);
    expect((await post({ channel: 'chats:list', input: { projectId: 1 } }, 'x'.repeat(43))).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('slows down a run of bad keys, and never locks out the paired phone', async () => {
    for (let i = 0; i < 20; i++) await post({ channel: 'chats:list' }, 'y'.repeat(43));
    expect((await post({ channel: 'chats:list' }, 'y'.repeat(43))).status).toBe(429);
    expect((await post({ channel: 'chats:list' })).status).toBe(200);
  });

  it('keeps pairing calls on the PC, and rejects unknown or malformed calls', async () => {
    expect((await post({ channel: 'remote:pair', input: { name: 'x' } })).status).toBe(403);
    expect((await post({ channel: 'attachments:addPaths', input: {} })).status).toBe(403);
    expect((await post({ channel: 'nothing:here' })).status).toBe(404);
    expect((await post({ channel: '../x' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses permissionMode and allowEdits escalation over remote chats:setOptions', async () => {
    expect((await post({ channel: 'chats:setOptions', input: { chatId: 1, permissionMode: 'auto' } })).status).toBe(
      403,
    );
    expect((await post({ channel: 'chats:setOptions', input: { chatId: 1, allowEdits: true } })).status).toBe(403);
    expect(calls).toEqual([]);
    expect((await post({ channel: 'chats:setOptions', input: { chatId: 1, model: 'claude-sonnet-4-5' } })).status).toBe(
      200,
    );
    expect(calls).toHaveLength(1);
  });

  it('streams events to a paired phone and drops it when removed', async () => {
    const res = await fetch(`${base}/api/events`, { headers: { authorization: `Bearer ${key}` } });
    expect(res.status).toBe(200);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    const until = async (want: string) => {
      while (!text.includes(want)) {
        const { value, done } = await reader.read();
        if (done) return false;
        text += value;
      }
      return true;
    };
    expect(await until('remote:hello')).toBe(true);
    expect(server.connectedDevices()).toHaveLength(1);
    server.broadcast('chat:event', { chatId: 4, event: { kind: 'busy', busy: true } });
    expect(await until('"chatId":4')).toBe(true);

    const id = devices.list()[0]!.id;
    devices.revoke(id);
    server.disconnect(id);
    // Cut off: the stream ends (abruptly, as a destroyed socket does) without the text arriving.
    expect(await until('never').catch(() => false)).toBe(false);
    expect(server.connectedDevices()).toHaveLength(0);
  });
});
