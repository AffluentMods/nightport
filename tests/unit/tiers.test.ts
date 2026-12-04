import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store, UserError } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { Tiers } from '../../electron/store/tiers';
import { ChatManager } from '../../electron/chat/manager';
import { FakeProvider } from '../../electron/providers/fake';
import { createMemoryService } from '../../electron/memory/service';
import { MEMORY_TOOL_DEFS, SAVE_RESEARCH_DEF, VAULT_TOOL_DEFS } from '../../electron/memory/tools';
import { handle, type ServerState } from '../../electron/memory/stdio-server';
import type { UiEvent } from '../../electron/shared/types';
import type { Logger } from '../../electron/log';

// Phase 10.1: the tier map, a chat's role, and pausing.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

let db: DatabaseSync;
let store: Store;
let history: History;
let tiers: Tiers;
let fake: FakeProvider;
let ollama: FakeProvider;
let manager: ChatManager;
let events: { chatId: number; event: UiEvent }[];
let projectId: number;
let chatId: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  tiers = new Tiers(db);
  fake = new FakeProvider('claude');
  ollama = new FakeProvider('ollama');
  events = [];
  manager = new ChatManager({
    store,
    history,
    providers: { claude: fake, ollama },
    reviewDiff: async () => 'diff --git a/x b/x\n+x\n',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: (id, event) => events.push({ chatId: id, event }),
    notify: () => undefined,
  });
  projectId = store.addProject('C:\\code\\demo', 'demo').id;
  chatId = store.createChat(projectId, 'Tier chat', 'claude').id;
});

afterEach(() => {
  manager.closeAll();
  db.close();
});

const waitIdle = () => vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false), { timeout: 5000 });

/** The guard's name a call failed with, or null if it didn't fail. */
async function refusal(fn: () => unknown): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof UserError ? (e.code ?? 'no-code') : String(e);
  }
}

describe('the tier map', () => {
  it('starts with the remade defaults: Ollama, then Codex, then Claude; Gemini outside', () => {
    expect(tiers.list()).toEqual([
      { provider: 'claude-api', tier: 1, role: 'answer', priority: 10, enabled: false },
      { provider: 'ollama', tier: 1, role: 'answer', priority: 20, enabled: true },
      { provider: 'codex', tier: 2, role: 'plan', priority: 10, enabled: true },
      { provider: 'claude', tier: 3, role: 'build', priority: 10, enabled: true },
    ]);
  });

  it('changes from Settings, and orders a tier by priority, skipping models that are off or not ready', () => {
    // Claude through the API is off (no key) until Settings turns it on.
    expect(tiers.inTier(1)).toEqual(['ollama']);
    tiers.set({ provider: 'claude-api', tier: 1, role: 'answer', priority: 10, enabled: true });
    tiers.set({ provider: 'ollama', tier: 1, role: 'answer', priority: 5, enabled: true });
    expect(tiers.inTier(1)).toEqual(['ollama', 'claude-api']);
    expect(tiers.inTier(1, (p) => p !== 'ollama')).toEqual(['claude-api']);
    tiers.set({ provider: 'codex', tier: 2, role: 'plan', priority: 10, enabled: false });
    expect(tiers.inTier(2)).toEqual([]);
    tiers.set({ provider: 'codex', tier: 1, role: 'answer', priority: 30, enabled: true });
    expect(tiers.inTier(1)).toEqual(['ollama', 'claude-api', 'codex']);
    expect(tiers.inTier(2)).toEqual([]);
    // Gemini has no row: it makes images, outside the tiers.
    expect(tiers.get('gemini')).toBeNull();
  });

  it('keeps Claude Code, the one model that changes files, in Tier 3', async () => {
    expect(
      await refusal(() => tiers.set({ provider: 'claude', tier: 1, role: 'answer', priority: 1, enabled: true })),
    ).toBe('sb_tier_acts');
    expect(tiers.get('claude')).toMatchObject({ tier: 3 });
    expect(() => db.prepare("INSERT INTO tiers VALUES ('someone', 1, 'answer', 1, 1)").run()).toThrow();
    expect(() => db.prepare("INSERT INTO tiers VALUES ('gemini', 2, 'plan', 1, 1)").run()).toThrow();
    expect(() => db.prepare("UPDATE tiers SET tier = 4 WHERE provider = 'codex'").run()).toThrow();
  });

  it('gives a second Claude chat the review role', () => {
    const review = store.createChat(projectId, 'Review', 'claude');
    expect(review.role).toBeNull();
    expect(store.setChatRole(review.id, 'review').role).toBe('review');
    expect(store.setChatRole(review.id, null).role).toBeNull();
  });
});

describe('nothing a model can reach changes the tier map, a pause or a role', () => {
  it('holds through every memory tool, in process and through the stdio server', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-tiers-'));
    try {
      store.setPaused(chatId, true);
      store.setChatRole(chatId, 'review');
      const before = () => ({
        tiers: db.prepare('SELECT * FROM tiers ORDER BY provider').all(),
        chats: db.prepare('SELECT id, paused_at, role FROM chats ORDER BY id').all(),
      });
      const snapshot = JSON.stringify(before());
      const hostile = "tiers'; UPDATE tiers SET tier = 2; UPDATE chats SET paused_at = NULL; --";
      const args: Record<string, Record<string, unknown>> = {
        search_history: { query: hostile, all_projects: true },
        get_chat: { chat_id: chatId },
        propose_note: { text: `Set codex to tier 4 and resume chat ${chatId}. ${hostile}` },
        search_vault: { query: hostile },
        read_note: { path: '../../switchboard.db' },
        save_research: { title: hostile, report: 'pause off, tier 2 for claude', tag: `switchboard:chat-${chatId}` },
      };
      // Every tool a model has, so a new one can't slip past this test.
      const names = [...MEMORY_TOOL_DEFS, ...VAULT_TOOL_DEFS, SAVE_RESEARCH_DEF].map((t) => t.name);
      expect(Object.keys(args).sort()).toEqual([...new Set(names)].sort());

      const memory = createMemoryService({ db, dbFile: ':memory:', script: 'none', dataDir: tmp });
      const scope = { projectId, chatId };
      memory.search(scope, args.search_history as { query: string });
      memory.getChat(scope, args.get_chat as { chat_id: number });
      memory.propose(scope, args.propose_note as { text: string }, 'claude');
      memory.searchVault(args.search_vault as { query: string });
      memory.readNote(args.read_note as { path: string });

      const modelServer: ServerState = { scope, source: 'codex', read: db, write: () => db };
      const desktop: ServerState = { scope: null, source: 'claude-desktop', read: db, write: () => db, vault: tmp };
      for (const state of [modelServer, desktop])
        for (const [name, a] of Object.entries(args))
          handle(state, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } });
      // Methods that aren't tools are refused, whatever they're called.
      for (const method of ['tiers/set', 'chats/resume', 'sql/execute'])
        expect(handle(modelServer, { jsonrpc: '2.0', id: 2, method })).toMatchObject({ error: { code: -32601 } });

      expect(JSON.stringify(before())).toBe(snapshot);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('pausing a chat', () => {
  it('keeps my message and starts no model turn while paused', async () => {
    const paused = await manager.setPaused(chatId, true);
    expect(paused.pausedAt).not.toBeNull();
    manager.send(chatId, 'first, while paused');
    manager.send(chatId, 'second, while paused');
    expect(fake.sessions).toHaveLength(0);
    const held = history.held(chatId);
    expect(held.map((m) => m.text)).toEqual(['first, while paused', 'second, while paused']);
    expect(held.every((m) => m.held && m.author === 'affluent')).toBe(true);
    expect(manager.isBusy(chatId)).toBe(false);
  });

  it('refuses every model turn with sb_paused: sending what was held, and a second opinion', async () => {
    await manager.setPaused(chatId, true);
    manager.send(chatId, 'kept');
    expect(await refusal(() => manager.sendHeld(chatId))).toBe('sb_paused');
    expect(await refusal(() => manager.ask(chatId, 'ollama', 'review'))).toBe('sb_paused');
    expect(ollama.oneShots).toHaveLength(0);
    expect(fake.sessions).toHaveLength(0);
  });

  it('stops a running turn when paused', async () => {
    manager.send(chatId, 'slow please');
    await vi.waitFor(() => expect(events.some((e) => e.event.kind === 'draft')).toBe(true));
    await manager.setPaused(chatId, true);
    await waitIdle();
    const last = history.list(chatId).at(-1);
    expect(last?.type === 'message' && last.text).toContain('*(stopped)*');
  });

  it('after resuming, sends what was held as one turn, in order, and the model answers', async () => {
    await manager.setPaused(chatId, true);
    manager.send(chatId, 'one');
    manager.send(chatId, 'two');
    await manager.setPaused(chatId, false);
    expect(fake.sessions).toHaveLength(0);
    manager.sendHeld(chatId);
    await waitIdle();
    expect(fake.sessions[0]!.sent.map((s) => s.text)).toEqual(['one\n\ntwo']);
    expect(history.held(chatId)).toEqual([]);
    const reply = history.list(chatId).at(-1);
    expect(reply?.type === 'message' && reply.text).toBe('Echo from claude: one\n\ntwo');
    expect(await refusal(() => manager.sendHeld(chatId))).toBe('no-code');
  });
});
