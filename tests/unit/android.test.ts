import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  ANDROID_ACT_TOOLS,
  ANDROID_LOCK,
  ANDROID_READ_TOOLS,
  SCRCPY_CODEC_H264,
  SCRCPY_PTS_CONFIG_FLAG,
  SCRCPY_PTS_KEYFRAME_FLAG,
  androidToolOf,
  buildScrcpyBackPacket,
  buildScrcpyKeyPacket,
  buildScrcpyRotatePacket,
  buildScrcpyTextPacket,
  buildScrcpyTouchPacket,
  classifyAndroidTool,
  describeAndroidCard,
  isValidAvdName,
  isValidPackageName,
  isValidSerial,
  parseAdbDevices,
  parseH264SpsCodec,
  parseLogcatOutput,
  parseScrcpyCodecMeta,
  parseScrcpyPacketHeader,
  resolveAndroidKeycode,
} from '../../electron/android/policy';
import { type AndroidToolchain, findAndroidTools } from '../../electron/android/tools';
import { ANDROID_BRIDGE_KEY, AndroidService, type AndroidServiceDeps } from '../../electron/android/service';
import { ResourceLockManager } from '../../electron/chat/resource-lock';
import { ChatManager } from '../../electron/chat/manager';
import { CHECK_MS, MISS_MS } from '../../electron/providers/find';
import { FakeProvider } from '../../electron/providers/fake';
import { denyRules } from '../../electron/settings';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import type { Logger } from '../../electron/log';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

describe('Android policy, ADB parsers, and scrcpy binary framing', () => {
  it('classifies tools strictly by Nightport allowlists and blocks shell/system/store tools', () => {
    for (const t of ANDROID_READ_TOOLS) expect(classifyAndroidTool(t)).toBe('read');
    for (const t of ANDROID_ACT_TOOLS) expect(classifyAndroidTool(t)).toBe('act');
    for (const t of ['adb_shell', 'shell', 'root', 'uninstall', 'pull_file', 'play_publish', 'mystery']) {
      expect(classifyAndroidTool(t)).toBe('blocked');
    }
    expect(androidToolOf('mcp__android_device__tap')).toBe('tap');
    expect(androidToolOf('mcp__roblox_studio__execute_luau')).toBeNull();
    expect(androidToolOf('Bash')).toBeNull();
  });

  it('validates AVD names, device serials, package names, and safe keycodes', () => {
    expect(isValidAvdName('nightport_phone')).toBe(true);
    expect(isValidAvdName('Pixel_3a_API_36')).toBe(true);
    expect(isValidAvdName('../bad;rm')).toBe(false);
    expect(isValidSerial('emulator-5554')).toBe(true);
    expect(isValidSerial('192.168.1.50:5555')).toBe(true);
    expect(isValidSerial('bad serial')).toBe(false);
    expect(isValidPackageName('com.affluentlabs.mygame')).toBe(true);
    expect(isValidPackageName('notapackage')).toBe(false);
    expect(isValidPackageName('com.bad;id')).toBe(false);
    expect(resolveAndroidKeycode('home')).toBe(3);
    expect(resolveAndroidKeycode('KEYCODE_BACK')).toBe(4);
    expect(resolveAndroidKeycode('UNKNOWN_KEY')).toBeNull();
  });

  it('parses adb devices -l and logcat output', () => {
    const devices = parseAdbDevices(
      [
        'List of devices attached',
        'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
        'R5CT123456A            unauthorized usb:1-1 transport_id:2',
        '',
      ].join('\n'),
    );
    expect(devices).toEqual([
      {
        serial: 'emulator-5554',
        state: 'device',
        model: 'sdk gphone64 x86 64',
        product: 'sdk_gphone64_x86_64',
        isEmulator: true,
      },
      {
        serial: 'R5CT123456A',
        state: 'unauthorized',
        model: null,
        product: null,
        isEmulator: false,
      },
    ]);

    const parsed = parseLogcatOutput(
      [
        '--------- beginning of main',
        '12-09 08:01:02.123  1234  1234 W Unity   : Slow frame 38ms',
        '12-09 08:01:03.456  1234  1234 E AndroidRuntime: NullPointerException in MainActivity',
        'I/Flutter (  555): Hot reload complete',
      ].join('\n'),
    );
    expect(parsed.errors).toBe(1);
    expect(parsed.warnings).toBe(1);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[1]).toMatchObject({ level: 'E', tag: 'AndroidRuntime' });
  });

  it('encodes and decodes scrcpy 2.x/5.x metadata, packet headers, SPS codec, and control messages', () => {
    const metaBuf = Buffer.alloc(12);
    metaBuf.writeUInt32BE(SCRCPY_CODEC_H264, 0);
    metaBuf.writeUInt32BE(720, 4);
    metaBuf.writeUInt32BE(1280, 8);
    expect(parseScrcpyCodecMeta(metaBuf)).toEqual({
      codecId: SCRCPY_CODEC_H264,
      width: 720,
      height: 1280,
      headerBytes: 12,
      flags: 0,
    });

    const meta5Buf = Buffer.alloc(16);
    meta5Buf.writeUInt32BE(SCRCPY_CODEC_H264, 0);
    meta5Buf.writeUInt32BE(0x80000000, 4);
    meta5Buf.writeUInt32BE(432, 8);
    meta5Buf.writeUInt32BE(960, 12);
    expect(parseScrcpyCodecMeta(meta5Buf)).toEqual({
      codecId: SCRCPY_CODEC_H264,
      width: 432,
      height: 960,
      headerBytes: 16,
      flags: 0x80000000,
    });

    const hdrBuf = Buffer.alloc(12);
    hdrBuf.writeBigUInt64BE(SCRCPY_PTS_CONFIG_FLAG | SCRCPY_PTS_KEYFRAME_FLAG | 42_000n, 0);
    hdrBuf.writeUInt32BE(512, 8);
    expect(parseScrcpyPacketHeader(hdrBuf)).toEqual({
      isConfig: true,
      isKeyframe: true,
      ptsUs: 42_000,
      size: 512,
    });

    // Annex-B SPS NALU (00 00 00 01 67 64 00 28 -> avc1.640028)
    const sps = Uint8Array.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x28, 0xac]);
    expect(parseH264SpsCodec(sps)).toBe('avc1.640028');
    expect(parseH264SpsCodec(Uint8Array.from([1, 2, 3]))).toBe('avc1.42e01f');

    const touch = buildScrcpyTouchPacket({ action: 0, x: 300, y: 600, width: 1080, height: 1920 });
    expect(touch.length).toBe(32);
    expect(touch.readUInt8(0)).toBe(2);
    expect(touch.readUInt8(1)).toBe(0);
    expect(touch.readInt32BE(10)).toBe(300);
    expect(touch.readInt32BE(14)).toBe(600);
    expect(touch.readUInt16BE(18)).toBe(1080);
    expect(touch.readUInt16BE(20)).toBe(1920);
    expect(touch.readUInt16BE(22)).toBe(0xffff);

    const key = buildScrcpyKeyPacket(0, 4);
    expect(key.length).toBe(14);
    expect(key.readUInt8(0)).toBe(0);
    expect(key.readInt32BE(2)).toBe(4);

    const txt = buildScrcpyTextPacket('hi');
    expect(txt.length).toBe(7);
    expect(txt.readUInt8(0)).toBe(1);
    expect(txt.readUInt32BE(1)).toBe(2);

    expect(buildScrcpyRotatePacket()).toEqual(Buffer.from([11]));
    expect(buildScrcpyBackPacket(1)).toEqual(Buffer.from([4, 1]));
    expect(describeAndroidCard('tap', { x: 100, y: 200 })).toContain('Tap on the Android screen (tap)');
  });

  it('discovers Android SDK and WinGet scrcpy tools cleanly without hardcoded user paths', async () => {
    const sdk = path.join('C:', 'Sdk', 'Android');
    const wingetScrcpy = path.join(
      'C:',
      'Local',
      'Microsoft',
      'WinGet',
      'Packages',
      'Genymobile.scrcpy_abc',
      'scrcpy-win64-v5.0.1',
    );
    const files = new Set([
      sdk,
      path.join(sdk, 'platform-tools', 'adb.exe'),
      path.join(sdk, 'emulator', 'emulator.exe'),
      path.join('C:', 'Local', 'Microsoft', 'WinGet', 'Packages'),
      path.join(wingetScrcpy, 'scrcpy.exe'),
      path.join(wingetScrcpy, 'scrcpy-server'),
    ]);
    const found = await findAndroidTools({
      platform: 'win32',
      env: { ANDROID_SDK_ROOT: sdk, LOCALAPPDATA: path.join('C:', 'Local'), PATH: '' },
      exists: (p) => files.has(p),
      readDir: (p) => {
        if (p.endsWith('Packages')) return ['Genymobile.scrcpy_abc'];
        if (p.endsWith('Genymobile.scrcpy_abc')) return ['scrcpy-win64-v5.0.1'];
        return [];
      },
    });
    expect(found.sdkRoot).toBe(sdk);
    expect(found.adb).toBe(path.join(sdk, 'platform-tools', 'adb.exe'));
    expect(found.emulator).toBe(path.join(sdk, 'emulator', 'emulator.exe'));
    expect(found.scrcpyServer).toBe(path.join(wingetScrcpy, 'scrcpy-server'));
  });
});

describe('AndroidService: emulator lifecycle, gated MCP bridge, and ChatManager integration', () => {
  let tmp: string;
  let locks: ResourceLockManager;
  let settings: Map<string, unknown>;
  let chats: Map<number, { holderLabel: string; worktreePath: string }>;
  let android: AndroidService;
  let frames: unknown[];

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-android-'));
    writeFileSync(path.join(tmp, 'app-debug.apk'), 'fake-apk');
    locks = new ResourceLockManager();
    settings = new Map<string, unknown>([[ANDROID_BRIDGE_KEY, true]]);
    chats = new Map([
      [1, { holderLabel: 'Builder', worktreePath: tmp }],
      [2, { holderLabel: 'Playtester', worktreePath: tmp }],
    ]);
    frames = [];
    const deps: AndroidServiceDeps = {
      log,
      version: 'test',
      locks,
      chatInfo: (id) => chats.get(id) ?? null,
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      setSetting: (k, v) => void settings.set(k, v),
      onFrame: (f) => frames.push(f),
    };
    android = new AndroidService(deps, { fake: true });
  });

  afterEach(async () => {
    await android.dispose();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('starts a fake AVD, streams frames, routes controls, and stops cleanly', async () => {
    const started = await android.startEmulator({ avd: 'nightport_phone' });
    expect(started.serial).toBe('emulator-5554');
    expect(started.status.devices).toHaveLength(1);

    const streamed = await android.startStream('emulator-5554');
    expect(streamed.streamingSerial).toBe('emulator-5554');
    expect(frames.some((f) => (f as { kind?: string }).kind === 'png')).toBe(true);

    await android.tap('emulator-5554', 120, 240);
    await android.pressKey('emulator-5554', 'BACK');
    await android.rotate('emulator-5554');
    expect(android.fakeActions.map((a) => a.op)).toContain('tap');
    expect(android.fakeActions.map((a) => a.op)).toContain('press_key');
    expect(android.fakeActions.map((a) => a.op)).toContain('rotate');

    const logs = await android.logcat({ serial: 'emulator-5554' });
    expect(logs.entries.length).toBeGreaterThan(0);

    const stopped = await android.stopEmulator('emulator-5554');
    expect(stopped.devices).toHaveLength(0);
    expect(stopped.streamingSerial).toBeNull();
  });

  it('loopback MCP server enforces Bearer auth, rejects Origin, runs read tools without card, and arms acting tools only on Allow', async () => {
    await android.startEmulator({ avd: 'nightport_phone' });
    await android.start();
    const srv = android.server()!;
    expect(srv).toMatchObject({ name: 'android_device', transport: 'http', trustReadOnly: false });
    expect((await fetch(srv.url!, { method: 'POST', body: '{}' })).status).toBe(401);
    expect(
      (
        await fetch(srv.url!, {
          method: 'POST',
          body: '{}',
          headers: { ...srv.headers, Origin: 'https://evil.example' },
        })
      ).status,
    ).toBe(403);

    const client = new Client({ name: 'test-client', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url!), { requestInit: { headers: srv.headers } }),
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.some((t) => t.name === 'screenshot')).toBe(true);
      expect(tools.some((t) => t.name === 'tap')).toBe(true);
      expect(tools.some((t) => t.name === 'adb_shell')).toBe(false);

      // Read tool works without card or lock.
      const shot = (await client.callTool({ name: 'screenshot', arguments: {} })) as {
        content: { type: string }[];
        isError?: boolean;
      };
      expect(shot.isError).toBeFalsy();
      expect(shot.content.some((c) => c.type === 'image')).toBe(true);
      expect(locks.get(ANDROID_LOCK).state).toBe('free');

      // Acting tool without approval is refused.
      const unapproved = (await client.callTool({ name: 'tap', arguments: { x: 50, y: 60 } })) as { isError?: boolean };
      expect(unapproved.isError).toBe(true);

      // Gate opens a card: still refused BEFORE Allow!
      const gate = await android.act(1, 'mcp__android_device__tap', { x: 50, y: 60 });
      expect(gate?.kind).toBe('card');
      const whilePending = (await client.callTool({ name: 'tap', arguments: { x: 50, y: 60 } })) as {
        isError?: boolean;
      };
      expect(whilePending.isError).toBe(true);

      // Second chat is refused while chat 1 holds the android lock.
      const busy = await android.act(2, 'mcp__android_device__tap', { x: 1, y: 1 });
      expect(busy).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('Builder is using it') });

      // Allow arms for exactly one call.
      if (gate?.kind === 'card') gate.decide(true);
      const ok = (await client.callTool({ name: 'tap', arguments: { x: 50, y: 60 } })) as { isError?: boolean };
      expect(ok.isError).toBeFalsy();
      const replay = (await client.callTool({ name: 'tap', arguments: { x: 50, y: 60 } })) as { isError?: boolean };
      expect(replay.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it('refuses install_apk outside the chat workspace; in ChatManager, Auto lets emulator steps go and asks once for a phone', async () => {
    await android.startEmulator({ avd: 'nightport_phone' });
    const outside = await android.act(1, 'mcp__android_device__install_apk', { apkPath: '../escape.apk' });
    expect(outside).toMatchObject({
      kind: 'refuse',
      reason: expect.stringContaining('inside this chat project folder'),
    });
    const wrongExt = await android.act(1, 'mcp__android_device__install_apk', { apkPath: 'README.md' });
    expect(wrongExt).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('.apk') });

    const db: DatabaseSync = openDatabase(':memory:');
    const store = new Store(db);
    const claude = new FakeProvider('claude');
    const manager = new ChatManager({
      store,
      history: new History(db),
      providers: { claude },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => denyRules(store),
      emit: () => undefined,
      notify: () => undefined,
      onTurnEnded: (chatId, stopped) => locks.releaseForChat(chatId, { force: stopped }),
      androidAct: (id, tool, input) => android.act(id, tool, input),
    });
    try {
      const project = store.addProject(tmp, 'MobileGame');
      const id = store.createChat(project.id, 'Builder', 'claude').id;
      chats.set(id, { holderLabel: 'Builder', worktreePath: tmp });
      manager.send(id, 'hello');
      await vi.waitFor(() => expect(manager.isBusy(id)).toBe(false));
      await manager.setOptions(id, { permissionMode: 'default' });
      const session = claude.sessions.at(-1)!;
      vi.spyOn(session, 'answerPermission').mockReturnValue(true);
      const emit = (e: unknown) => (session as unknown as { emit(e: unknown): void }).emit(e);
      const step = (requestId: string, tool: string, input: Record<string, unknown>) =>
        emit({ kind: 'permission', request: { requestId, toolUseId: requestId, tool, input, canRemember: true } });
      const waiting = () => manager.snapshot(id).pending;

      // Off Auto an acting step waits for its card, which can't be remembered.
      step('a-1', 'mcp__android_device__install_apk', { apkPath: 'app-debug.apk' });
      await vi.waitFor(() => expect(waiting()).toHaveLength(1));
      expect(waiting()[0]).toMatchObject({ canRemember: false });
      expect(locks.get(ANDROID_LOCK).state).toBe('held');
      // Deny frees the lock immediately and never arms dispatch.
      manager.answerPermission(id, 'a-1', { allow: false, message: 'not yet' });
      expect(locks.get(ANDROID_LOCK).state).toBe('free');
      expect((await android.dispatch('install_apk', { apkPath: 'app-debug.apk' })).isError).toBe(true);

      // On Auto an emulator step goes without a card, approved for that one call.
      await manager.setOptions(id, { permissionMode: 'auto' });
      step('a-2', 'mcp__android_device__tap', { x: 10, y: 20 });
      await vi.waitFor(async () => expect((await android.dispatch('tap', { x: 10, y: 20 })).isError).toBeFalsy());
      expect(waiting()).toHaveLength(0);
      expect((await android.dispatch('tap', { x: 10, y: 20 })).isError).toBe(true);

      // A phone on USB asks once per chat on Auto: the card says so, and my yes covers later steps on it.
      const phone = 'R58M123ABCD';
      android.addFakePhone(phone, 'Demo Phone');
      step('p-1', 'mcp__android_device__screenshot', { serial: phone });
      await vi.waitFor(() => expect(waiting()).toHaveLength(1));
      expect(waiting()[0]!.description).toContain('On your real phone');
      expect(waiting()[0]!.description).toContain("won't ask again for this phone");
      manager.answerPermission(id, 'p-1', { allow: true });
      expect((await android.dispatch('screenshot', { serial: phone })).isError).toBeFalsy();
      step('p-2', 'mcp__android_device__tap', { serial: phone, x: 3, y: 4 });
      await vi.waitFor(async () =>
        expect((await android.dispatch('tap', { serial: phone, x: 3, y: 4 })).isError).toBeFalsy(),
      );
      expect(waiting()).toHaveLength(0);

      // That yes is for that phone alone: another one asks on its own card, named or not, and a yes to
      // the first phone's cards never answers the second's.
      const other = 'R58M999ZZZZ';
      android.addFakePhone(other, 'Other Phone');
      step('p-o1', 'mcp__android_device__tap', { serial: other, x: 3, y: 4 });
      await vi.waitFor(() => expect(waiting().map((p) => p.requestId)).toEqual(['p-o1']));
      expect(waiting()[0]!.description).toContain(`Other Phone (${other})`);
      expect((await android.dispatch('tap', { serial: other, x: 3, y: 4 })).isError).toBe(true);
      const third = 'R58M777YYYY';
      android.addFakePhone(third, 'Third Phone');
      step('p-t1', 'mcp__android_device__screenshot', { serial: third });
      step('p-o2', 'mcp__android_device__screenshot', { serial: other });
      await vi.waitFor(() => expect(waiting()).toHaveLength(3));
      manager.answerPermission(id, 'p-o1', { allow: true });
      expect(waiting().map((p) => p.requestId)).toEqual(['p-t1']);
      manager.answerPermission(id, 'p-t1', { allow: false });
      step('p-4', 'mcp__android_device__tap', { serial: phone, x: 8, y: 8 });
      await vi.waitFor(async () =>
        expect((await android.dispatch('tap', { serial: phone, x: 8, y: 8 })).isError).toBeFalsy(),
      );
      expect(waiting()).toHaveLength(0);

      // Off Auto takes the yes back, also when no step came in between.
      await manager.setOptions(id, { permissionMode: 'default' });
      await manager.setOptions(id, { permissionMode: 'auto' });
      step('p-5', 'mcp__android_device__tap', { serial: phone, x: 9, y: 9 });
      await vi.waitFor(() => expect(waiting().map((p) => p.requestId)).toEqual(['p-5']));
      manager.answerPermission(id, 'p-5', { allow: true });

      // Off Auto the phone asks at every step again, and so does the emulator.
      await manager.setOptions(id, { permissionMode: 'default' });
      step('p-3', 'mcp__android_device__screenshot', { serial: phone });
      await vi.waitFor(() => expect(waiting()).toHaveLength(1));
      expect(waiting()[0]!.description).toContain('asks at every step');
      manager.answerPermission(id, 'p-3', { allow: false });
      step('a-4', 'mcp__android_device__tap', { x: 5, y: 5 });
      await vi.waitFor(() => expect(waiting()).toHaveLength(1));
      manager.answerPermission(id, 'a-4', { allow: false });
    } finally {
      manager.closeAll();
      db.close();
    }
  });

  it('a phone on USB is allowed, with a card for every step, looking included; an emulator reads freely', async () => {
    await android.startEmulator({ avd: 'nightport_phone' });
    const phone = 'R58M123ABCD';
    android.addFakePhone(phone, 'Demo Phone');

    // With no device named, the emulator is the one used, and looking at it needs no card.
    expect(await android.act(1, 'mcp__android_device__screenshot', {})).toEqual({ kind: 'read' });
    expect((await android.dispatch('screenshot', {})).isError).toBeFalsy();

    // Looking at the phone: a card that names it and is asked every time; nothing runs before a yes.
    const look = await android.act(1, 'mcp__android_device__screenshot', { serial: phone });
    expect(look).toMatchObject({
      kind: 'card',
      phone,
      description: expect.stringContaining(`On your real phone, Demo Phone (${phone})`),
    });
    expect((await android.dispatch('screenshot', { serial: phone })).isError).toBe(true);
    if (look?.kind === 'card') look.decide(true);
    expect((await android.dispatch('screenshot', { serial: phone })).isError).toBeFalsy();
    // One yes, one look: the next one asks again.
    const again = await android.dispatch('screenshot', { serial: phone });
    expect(again.isError).toBe(true);
    expect(JSON.stringify(again.content)).toContain('every step on a phone');

    // adb takes a description where a serial goes, and that could be another phone each time: not a serial.
    for (const serial of ['model:Demo_Phone', 'usb:1-1', 'R58M999ZZZZ']) {
      for (const tool of ['screenshot', 'tap'])
        expect(await android.act(1, `mcp__android_device__${tool}`, { serial, x: 1, y: 1 })).toMatchObject({
          kind: 'refuse',
          reason: expect.stringContaining(`No device with the serial ${serial}`),
        });
      expect((await android.dispatch('screenshot', { serial })).isError).toBe(true);
    }

    // A no runs nothing and frees the device.
    const tap = await android.act(1, 'mcp__android_device__tap', { serial: phone, x: 1, y: 1 });
    expect(tap).toMatchObject({ kind: 'card', phone });
    if (tap?.kind === 'card') tap.decide(false);
    expect((await android.dispatch('tap', { serial: phone, x: 1, y: 1 })).isError).toBe(true);
    expect(locks.get(ANDROID_LOCK).state).toBe('free');

    // A phone is not an emulator to stop; an emulator's card names no phone.
    expect(await android.act(1, 'mcp__android_device__stop_emulator', { serial: phone })).toMatchObject({
      kind: 'refuse',
      reason: expect.stringContaining('is a phone, not an emulator'),
    });
    const emuTap = await android.act(1, 'mcp__android_device__tap', { x: 1, y: 1 });
    expect(emuTap).toMatchObject({ kind: 'card' });
    expect(emuTap && 'phone' in emuTap && emuTap.phone).toBeFalsy();
    if (emuTap?.kind === 'card') emuTap.decide(false);

    // The list a chat gets shows both, so it can name the phone.
    const listed = JSON.stringify((await android.dispatch('list_devices', {})).content);
    expect(listed).toContain(phone);
    expect(listed).toContain('emulator-');
  });

  describe('programs started for a step', () => {
    const phone = 'R58M123ABCD';
    const emulator = 'emulator-5554';
    let lines: string[];
    let avd: string;
    let ran: string[];
    let real: AndroidService;
    let looks: number;
    let started: boolean;
    let shotMs: number;
    beforeEach(() => {
      looks = 0;
      started = true;
      shotMs = 0;
      lines = [`${emulator} device product:sdk model:sdk`];
      avd = 'Pixel_A';
      ran = [];
      const ok = (stdout: string) => ({ ok: true, code: 0, stdout, stderr: '' });
      const png = Buffer.alloc(24);
      real = new AndroidService(
        {
          log,
          version: 'test',
          locks,
          chatInfo: (id) => chats.get(id) ?? null,
          getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
          setSetting: (k, v) => void settings.set(k, v),
        },
        {
          findTools: () => {
            looks++;
            return {
              sdkRoot: 'sdk',
              adb: 'adb',
              emulator: 'emulator',
              scrcpy: null,
              scrcpyServer: null,
              scrcpyVersion: null,
            };
          },
          execText: async (_exe, args) => {
            ran.push(args.join(' '));
            if (!started) return { ok: false, code: null, stdout: '', stderr: '' };
            if (args[0] === '-list-avds') return ok('Pixel_A\nPixel_B\n');
            if (args[0] === 'devices') return ok(['List of devices attached', ...lines].join('\n'));
            if (args.includes('avd')) return ok(`${avd}\nOK\n`);
            return ok('');
          },
          now: () => Date.now(),
          execBuf: async (_exe, args) => {
            ran.push(args.join(' '));
            if (shotMs) await new Promise((r) => setTimeout(r, shotMs));
            return { ok: true, code: 0, stdout: png, stderr: '' };
          },
        },
      );
    });
    afterEach(() => real.dispose());
    const act = (tool: string, input: Record<string, unknown> = {}) =>
      real.act(1, `mcp__android_device__${tool}`, input);
    const since = async (step: () => Promise<unknown>) => {
      ran = [];
      await step();
      return ran;
    };

    it("looks up what is plugged in at each step, and an emulator's name once while it runs", async () => {
      const look = async () => {
        expect(await act('screenshot')).toEqual({ kind: 'read' });
        expect((await real.dispatch('screenshot', {})).isError).toBeFalsy();
      };
      const name = `-s ${emulator} emu avd name`;
      const shot = `-s ${emulator} exec-out screencap -p`;
      expect(await since(look)).toEqual(['devices -l', name, 'devices -l', shot]);
      expect(await since(look)).toEqual(['devices -l', 'devices -l', shot]);
      expect(real.status().devices).toMatchObject([{ serial: emulator, avdName: 'Pixel_A' }]);

      // Another emulator on the same port, after the first was seen offline: its name is read again.
      lines = [`${emulator} offline`];
      expect(await act('screenshot')).toMatchObject({ kind: 'refuse' });
      expect(real.status().devices).toMatchObject([{ state: 'offline', avdName: null }]);
      lines = [`${emulator} device product:sdk model:sdk`];
      avd = 'Pixel_B';
      expect(await since(look)).toEqual(['devices -l', name, 'devices -l', shot]);
      expect(real.status().devices).toMatchObject([{ avdName: 'Pixel_B' }]);

      // A chat's own list, and stopping an emulator, read everything again.
      avd = 'Pixel_A';
      expect(await since(() => real.dispatch('list_devices', {}))).toEqual(['-list-avds', 'devices -l', name]);
      expect(real.status()).toMatchObject({ avds: ['Pixel_A', 'Pixel_B'], devices: [{ avdName: 'Pixel_A' }] });
      expect(await since(async () => act('stop_emulator'))).toContain(name);
    });

    it('looks for the tools once for many steps, and again after a while or when adb is gone', async () => {
      const clock = vi.spyOn(Date, 'now');
      try {
        const start = Date.now();
        clock.mockImplementation(() => start);
        for (let i = 0; i < 5; i++) await act('screenshot');
        // The one when the service was made.
        expect(looks).toBe(1);
        clock.mockImplementation(() => start + 31_000);
        await act('screenshot');
        await act('screenshot');
        expect(looks).toBe(2);
        started = false;
        await act('screenshot');
        started = true;
        await act('screenshot');
        expect(looks).toBe(3);
      } finally {
        clock.mockRestore();
      }
    });

    it('rests between two pictures of the live view as long as the last one took', async () => {
      await real.refresh();
      vi.useFakeTimers();
      try {
        const shots = () => ran.filter((r) => r.includes('screencap')).length;
        await real.startStream(emulator);
        expect(shots()).toBe(1);
        await vi.advanceTimersByTimeAsync(219);
        expect(shots()).toBe(1);
        shotMs = 3000;
        await vi.advanceTimersByTimeAsync(1);
        expect(shots()).toBe(2);
        await vi.advanceTimersByTimeAsync(5990);
        expect(shots()).toBe(2);
        await vi.advanceTimersByTimeAsync(10);
        expect(shots()).toBe(3);
        // A phone that hangs doesn't stop the view for longer than this.
        shotMs = 60_000;
        await vi.advanceTimersByTimeAsync(6000);
        expect(shots()).toBe(4);
        await vi.advanceTimersByTimeAsync(70_000);
        expect(shots()).toBe(5);
        real.stopStream();
      } finally {
        vi.useRealTimers();
      }
    });

    it('still asks for a phone that took the place of the emulator between the look at the card and the step', async () => {
      expect(await act('screenshot')).toEqual({ kind: 'read' });
      lines = [`${phone} device product:p model:Demo_Phone`];
      const swapped = await since(async () => {
        const r = await real.dispatch('screenshot', {});
        expect(r.isError).toBe(true);
        expect(JSON.stringify(r.content)).toContain('every step on a phone');
      });
      expect(swapped).toEqual(['devices -l']);
      // Every step on it asks, looking included, and a yes is for one look on that phone alone.
      for (let i = 0; i < 2; i++) {
        const card = await act('screenshot');
        expect(card).toMatchObject({ kind: 'card', phone });
        expect((await real.dispatch('screenshot', {})).isError).toBe(true);
        if (card?.kind === 'card') card.decide(true);
        expect((await real.dispatch('screenshot', {})).isError).toBeFalsy();
        expect((await real.dispatch('screenshot', {})).isError).toBe(true);
      }
      const card = await act('screenshot');
      if (card?.kind === 'card') card.decide(true);
      lines = ['R58M999ZZZZ device product:p model:Other_Phone'];
      const other = await real.dispatch('screenshot', {});
      expect(other.isError).toBe(true);
      expect(JSON.stringify(other.content)).toContain('The device changed');
    });
  });

  describe('the Android tools on this PC', () => {
    const NONE = { sdkRoot: null, adb: null, emulator: null, scrcpy: null, scrcpyServer: null, scrcpyVersion: null };
    let looks: number;
    let here: Partial<AndroidToolchain>;
    let service: AndroidService;
    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const install = (name: string) => {
      const file = path.join(tmp, name);
      writeFileSync(file, '');
      return file;
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      looks = 0;
      here = { sdkRoot: tmp, adb: install('adb'), emulator: install('emulator'), scrcpyServer: install('server') };
      service = new AndroidService(
        {
          log,
          version: 'test',
          locks,
          chatInfo: () => null,
          getSetting: <T>(_k: string, f: T) => f,
          setSetting: () => undefined,
        },
        {
          findTools: async () => {
            looks++;
            return { ...NONE, ...here };
          },
          execText: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }),
        },
      );
    });
    afterEach(async () => {
      vi.useRealTimers();
      await service.dispose();
    });

    it('are looked for once, not at every step, and the first status waits for that look', async () => {
      expect((await service.firstStatus()).adbFound).toBe(true);
      for (let i = 0; i < 5; i++) {
        await service.refresh(true);
        later(CHECK_MS + 1);
      }
      expect(looks).toBe(1);
      expect(service.status()).toMatchObject({ adbFound: true, emulatorFound: true, scrcpyFound: true });
    });

    it('are looked for again when one is gone', async () => {
      await service.refresh();
      rmSync(here.adb!);
      here = { ...here, adb: install('adb-moved') };
      later(CHECK_MS + 1);
      await service.refresh(true);
      expect(looks).toBe(2);
      here = { ...here, adb: null };
      rmSync(path.join(tmp, 'adb-moved'));
      later(CHECK_MS + 1);
      expect((await service.refresh(true)).adbFound).toBe(false);
    });

    it('a missing one is noticed soon after it is installed, and at once on "look again"', async () => {
      const adb = here.adb;
      here = { ...here, adb: null };
      expect((await service.lookAgain()).adbFound).toBe(false);
      here = { ...here, adb };
      expect((await service.refresh()).adbFound).toBe(false);
      expect(looks).toBe(2);
      expect((await service.lookAgain()).adbFound).toBe(true);
      here = { ...here, emulator: null };
      expect((await service.lookAgain()).emulatorFound).toBe(false);
      here = { ...here, emulator: adb };
      later(MISS_MS + 1);
      expect((await service.refresh()).emulatorFound).toBe(true);
    });
  });

  it('uses no em dashes or en dashes in Android modules or DevicePane', () => {
    const dash = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    for (const rel of [
      'electron/android/policy.ts',
      'electron/android/tools.ts',
      'electron/android/service.ts',
      'src/components/DevicePane.tsx',
    ]) {
      expect(readFileSync(path.join(__dirname, '../..', rel), 'utf8')).not.toMatch(dash);
    }
  });
});
