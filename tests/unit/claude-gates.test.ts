// Steps Nightport decides on by itself, in a Claude chat. On Auto, Claude Code allows most steps without
// asking, so its hook has to send these to Nightport. The stand-in for Claude Code below does the same:
// what the hook lets pass runs at once, what it makes ask goes to canUseTool.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { ANDROID_ACT_TOOLS, ANDROID_LOCK, ANDROID_READ_TOOLS, ANDROID_SERVER } from '../../electron/android/policy';
import { ANDROID_BRIDGE_KEY, AndroidService } from '../../electron/android/service';
import { CREW_TOOLS } from '../../electron/chat/crew';
import { ChatManager } from '../../electron/chat/manager';
import { ResourceLockManager } from '../../electron/chat/resource-lock';
import type { Logger } from '../../electron/log';
import type { ChatEvent, Provider, StartOptions } from '../../electron/providers/types';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { ClaudeSession } from '../../electron/subscriptions/claude';
import { type ChatPermissionMode, PERMISSION_MODES } from '../../electron/shared/types';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const android = (name: string) => `mcp__${ANDROID_SERVER}__${name}`;
const TRUSTED = ['switchboard', 'lab', 'browser'];

interface Hooked {
  hookSpecificOutput?: { permissionDecision: 'ask' | 'deny'; permissionDecisionReason: string };
}
type Options = {
  hooks: { PreToolUse: { hooks: ((i: unknown, id: undefined, o: unknown) => Promise<Hooked>)[] }[] };
  canUseTool(tool: string, input: unknown, o: unknown): Promise<{ behavior: 'allow' | 'deny'; message?: string }>;
};

/** A session on a stand-in for Claude Code, and a way to take a step as Claude Code does on Auto. */
function claudeCode(opts: StartOptions) {
  let options: Options | null = null;
  const query = (a: { prompt: AsyncIterable<unknown>; options: unknown }) => {
    options = a.options as Options;
    async function* turns() {
      for await (const _ of a.prompt) yield* [];
    }
    return Object.assign(turns(), {
      interrupt: async () => undefined,
      setModel: async () => undefined,
      setPermissionMode: async () => undefined,
      applyFlagSettings: async () => undefined,
      supportedModels: async () => [],
      close: () => undefined,
    });
  };
  const session = new ClaudeSession(
    opts,
    { log, appVersion: 'test', loadSdk: async () => ({ query }) as never },
    () => undefined,
  );
  let n = 0;
  const signal = new AbortController().signal;
  const hook = async (tool: string, input: unknown = {}, more: object = {}): Promise<Hooked> => {
    await vi.waitFor(() => expect(options).not.toBeNull());
    const event = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, ...more };
    return options!.hooks.PreToolUse[0]!.hooks[0]!(event, undefined, { signal });
  };
  const step = async (tool: string, input: unknown): Promise<{ ran: boolean; message?: string }> => {
    const said = (await hook(tool, input)).hookSpecificOutput;
    if (!said) return { ran: true };
    if (said.permissionDecision === 'deny') return { ran: false, message: said.permissionDecisionReason };
    const id = `step-${++n}`;
    const answer = await options!.canUseTool(tool, input, {
      requestId: id,
      toolUseID: id,
      signal,
      decisionReason: said.permissionDecisionReason,
    });
    return { ran: answer.behavior === 'allow', message: answer.message };
  };
  return { session, hook, step };
}

const startOptions = (permissionMode: ChatPermissionMode, more: Partial<StartOptions> = {}): StartOptions => ({
  cwd: path.join(os.tmpdir(), 'demo'),
  permissionMode,
  denyRules: [],
  readOnly: false,
  scope: { projectId: 1, chatId: 1 },
  preamble: '',
  trustedServers: () => TRUSTED,
  onEvent: () => undefined,
  ...more,
});

describe("what Claude Code's hook sends to Nightport", () => {
  it.each(PERMISSION_MODES)('every Android step, looking included, in %s', async (mode) => {
    const { hook, session } = claudeCode(startOptions(mode));
    // One Nightport doesn't know is its gate's to refuse, not Claude Code's to allow.
    for (const name of [...ANDROID_READ_TOOLS, ...ANDROID_ACT_TOOLS, 'adb_shell'])
      expect((await hook(android(name))).hookSpecificOutput, name).toMatchObject({
        permissionDecision: 'ask',
        permissionDecisionReason: 'Nightport decides on each step on an Android device.',
      });
    // A subagent's steps come through the same hook.
    expect(await hook(android('tap'), {}, { agent_id: 'sub-1' })).toHaveProperty('hookSpecificOutput');
    expect(await hook('mcp__android_device_notes__read')).toEqual(
      mode === 'auto' ? { hookSpecificOutput: expect.objectContaining({ permissionDecision: 'ask' }) } : {},
    );
    session.close();
  });

  it.each(PERMISSION_MODES)('a huddle and a request to Ask Nightport, in %s', async (mode) => {
    const { hook, session } = claudeCode(startOptions(mode));
    for (const tool of [CREW_TOOLS.huddle, CREW_TOOLS.askAssistant])
      expect((await hook(tool)).hookSpecificOutput, tool).toMatchObject({ permissionDecision: 'ask' });
    for (const tool of [CREW_TOOLS.list, 'Read', 'Bash']) expect(await hook(tool), tool).toEqual({});
    session.close();
  });

  it('a tool server I added, on Auto only, and not once I trust it', async () => {
    const trusted = [...TRUSTED];
    const { hook, session } = claudeCode(startOptions('auto', { trustedServers: () => trusted }));
    expect((await hook('mcp__painter__paint')).hookSpecificOutput).toMatchObject({ permissionDecision: 'ask' });
    expect(await hook('mcp__lab__run_tool')).toEqual({});
    for (const mode of PERMISSION_MODES.filter((m) => m !== 'auto')) {
      await session.setPermissionMode(mode);
      expect(await hook('mcp__painter__paint'), mode).toEqual({});
    }
    await session.setPermissionMode('auto');
    trusted.push('painter');
    expect(await hook('mcp__painter__paint')).toEqual({});
    session.close();
  });
});

describe('a Claude chat and an Android device, from the hook to the step', () => {
  const phone = 'R58M123ABCD';
  let tmp: string;
  let db: DatabaseSync;
  let store: Store;
  let device: AndroidService;
  let locks: ResourceLockManager;
  let manager: ChatManager;
  let id: number;
  let code: ReturnType<typeof claudeCode>;
  let asked: string[];
  let onlyReads: boolean;

  beforeEach(async () => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-claude-gates-'));
    db = openDatabase(':memory:');
    store = new Store(db);
    locks = new ResourceLockManager();
    asked = [];
    onlyReads = false;
    device = new AndroidService(
      {
        log,
        version: 'test',
        locks,
        chatInfo: () => ({ holderLabel: 'Builder', worktreePath: tmp }),
        getSetting: <T>(k: string, f: T) => (k === ANDROID_BRIDGE_KEY ? (true as T) : f),
        setSetting: () => undefined,
        onFrame: () => undefined,
      },
      { fake: true },
    );
    await device.startEmulator({ avd: 'demo_phone' });
    device.addFakePhone(phone, 'Demo Phone');
    const claude = {
      id: 'claude',
      models: async () => [],
      start: (opts: StartOptions) => {
        const onEvent = (e: ChatEvent) => {
          if (e.kind === 'permission') asked.push(e.request.tool);
          opts.onEvent(e);
        };
        code = claudeCode({ ...opts, onEvent });
        return code.session;
      },
    } as unknown as Provider;
    manager = new ChatManager({
      store,
      history: new History(db),
      providers: { claude },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => [],
      emit: () => undefined,
      notify: () => undefined,
      onlyReads: () => onlyReads,
      trustedMcpServers: () => TRUSTED,
      androidAct: (chat, tool, input) => device.act(chat, tool, input),
    });
    id = store.createChat(store.addProject(tmp, 'demo').id, 'Builder', 'claude').id;
  });

  afterEach(async () => {
    manager.closeAll();
    await device.dispose();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  const begin = async (mode: ChatPermissionMode) => {
    await manager.setOptions(id, { permissionMode: mode });
    manager.send(id, 'try the app');
    await vi.waitFor(() => expect(code).toBeDefined());
  };
  const cards = () => manager.snapshot(id).pending;
  /** The step as Claude Code takes it: asked as the hook says, then called on the device's server. */
  const take = async (name: string, args: Record<string, unknown>) => {
    const gate = await code.step(android(name), args);
    if (!gate.ran) return { ok: false, text: gate.message ?? '' };
    const r = await device.dispatch(name, args);
    return { ok: !r.isError, text: JSON.stringify(r.content) };
  };

  it.each(['auto', 'fullAuto'] as const)('%s: an emulator goes by itself, a phone asks once', async (mode) => {
    await begin(mode);
    expect(await take('tap', { x: 10, y: 20 })).toMatchObject({ ok: true });
    expect(await take('screenshot', {})).toMatchObject({ ok: true });
    expect(await take('stop_app', { packageName: 'com.example.demo' })).toMatchObject({ ok: true });
    expect(cards()).toEqual([]);
    // Each step asked Nightport exactly once.
    expect(asked).toEqual(['tap', 'screenshot', 'stop_app'].map(android));

    const look = take('screenshot', { serial: phone });
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0]).toMatchObject({ canRemember: false });
    expect(cards()[0]!.description).toContain("won't ask again for this phone");
    manager.answerPermission(id, cards()[0]!.requestId, { allow: true });
    expect(await look).toMatchObject({ ok: true });
    expect(await take('tap', { serial: phone, x: 1, y: 2 })).toMatchObject({ ok: true });
    expect(cards()).toEqual([]);
    expect(asked).toHaveLength(5);
  });

  it('a no to the phone runs nothing', async () => {
    await begin('auto');
    const look = take('screenshot', { serial: phone });
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    manager.answerPermission(id, cards()[0]!.requestId, { allow: false });
    expect(await look).toMatchObject({ ok: false });
    expect(locks.get(ANDROID_LOCK).state).toBe('free');
  });

  it.each(['default', 'acceptEdits', 'plan'] as const)(
    '%s: an acting step waits for its card, a look at an emulator does not',
    async (mode) => {
      await begin(mode);
      expect(await take('screenshot', {})).toMatchObject({ ok: true });
      for (let i = 1; i <= 2; i++) {
        const tap = take('tap', { x: 1, y: 1 });
        await vi.waitFor(() => expect(cards()).toHaveLength(1));
        manager.answerPermission(id, cards()[0]!.requestId, { allow: true });
        expect(await tap).toMatchObject({ ok: true });
      }
    },
  );

  it('a guest of a huddle for ideas gets no step and no card, on Auto too', async () => {
    onlyReads = true;
    await begin('auto');
    for (const [name, args] of [
      ['tap', { x: 1, y: 1 }],
      ['screenshot', {}],
      ['screenshot', { serial: phone }],
    ] as const)
      expect(await take(name, args)).toMatchObject({ ok: false, text: expect.stringContaining('huddle is for ideas') });
    expect(cards()).toEqual([]);
  });

  it('a step Nightport was never asked about says so, and blames nobody', async () => {
    for (const [name, args] of [
      ['tap', { x: 1, y: 1 }],
      ['screenshot', { serial: phone }],
    ] as const) {
      const r = await device.dispatch(name, args);
      expect(r.isError).toBe(true);
      const text = JSON.stringify(r.content);
      expect(text).toContain('This is not a no from the user');
      expect(text).toContain('the question never reached Nightport');
      expect(text).toContain('stop trying and tell the user');
    }
  });

  it('a huddle on Auto waits for its card, in words of its own', async () => {
    await begin('auto');
    const asks = code.step(CREW_TOOLS.huddle, { topic: 'Is it ready?' });
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0]!.description).toBe('Opening a huddle asks every time, in every mode: it starts other chats.');
    manager.answerPermission(id, cards()[0]!.requestId, { allow: false });
    expect(await asks).toMatchObject({ ran: false });
  });

  it('a tool server I added asks once on Auto', async () => {
    await begin('auto');
    const first = code.step('mcp__painter__paint', {});
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0]).toMatchObject({ mcpServer: 'painter', canRemember: false });
    manager.answerPermission(id, cards()[0]!.requestId, { allow: true, server: 'once' });
    expect(await first).toMatchObject({ ran: true });
    expect(await code.step('mcp__painter__frame', {})).toMatchObject({ ran: true });
    expect(cards()).toEqual([]);
  });
});
