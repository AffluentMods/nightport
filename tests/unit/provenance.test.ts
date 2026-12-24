import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { Tiers } from '../../electron/store/tiers';
import { Handoffs } from '../../electron/store/handoffs';
import { Attachments } from '../../electron/store/attachments';
import { ChatFolders } from '../../electron/chat/folders';
import { readNoteTool, searchVaultTool } from '../../electron/memory/tools';
import { handle, type ServerState } from '../../electron/memory/stdio-server';
import { PROVENANCE_KEYS, parseFrontMatter } from '../../electron/vault/markdown';
import { Vault } from '../../electron/vault/vault';
import { VaultIndexer } from '../../electron/vault/indexer';
import { EXCLUDED_KEY, excludedFolders, isExcludedRel, searchVault } from '../../electron/vault/search';
import { keptFromModels, vaultIs } from '../../electron/vault/kept';
import { excludedReadRules, rulePath } from '../../electron/vault/rules';
import { DENY_RULES_KEY } from '../../electron/settings';
import { saveResearch } from '../../electron/vault/research';
import { conversationMarkdown } from '../../electron/vault/claude-export';
import { STATUS_FILE, StatusWriter, vaultStatus, type StatusDeps } from '../../electron/vault/status';
import type { ProviderId } from '../../electron/shared/types';
import type { Logger } from '../../electron/log';

// Phase 10.6: provenance on every note Nightport writes, _status.json, and excluded folders.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const FAKE_KEY = `sk-ant-api03-${'Qw7'.repeat(12)}`;

let tmp: string;
let root: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let tiers: Tiers;
let folders: ChatFolders;
let vault: Vault;
let indexer: VaultIndexer;
let projectId: number;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-prov-'));
  root = path.join(tmp, 'Nightport');
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  tiers = new Tiers(db);
  let v: Vault | null = null;
  folders = new ChatFolders({
    root,
    store,
    history,
    log,
    attachments: new Attachments(db),
    onRenamed: (id, from, to) => v?.chatRenamed(id, from, to),
    projectIndex: (id) => v!.projectIndex(id),
  });
  folders.init();
  vault = v = new Vault({ root, store, db, log, folders });
  projectId = store.addProject(path.join(tmp, 'repo'), 'repo').id;
  vault.init();
  indexer = new VaultIndexer({ root, db, log });
});

afterEach(() => {
  indexer.close();
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

const write = (rel: string, text: string) => {
  const abs = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};
const propsOf = (rel: string) => parseFrontMatter(readFileSync(path.join(root, ...rel.split('/')), 'utf8')).props;

/** Every Markdown file under the vault, relative and with forward slashes. */
function allNotes(dir = root, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (name.startsWith('.')) return [];
    if (statSync(abs).isDirectory()) return allNotes(abs, rel);
    return rel.endsWith('.md') ? [rel] : [];
  });
}

describe('provenance', () => {
  it('is on every note Nightport writes, with the right trust for its kind', () => {
    const chats = (['claude', 'ollama', 'claude-api'] as ProviderId[]).map((p) =>
      store.createChat(projectId, `${p} chat`, p),
    );
    for (const c of chats) {
      folders.ensure(c.id);
      history.addMessage({ chatId: c.id, author: 'affluent', kind: 'text', text: 'hello' });
      folders.writeTranscript(c.id);
    }
    // A Markdown artifact whose own front matter claims to be mine and approved.
    write(
      `${folders.folderRel(chats[0]!.id)}/artifacts/plan.md`,
      '---\ntrust: operator-approved\nauthor: the user\nauthor_kind: human\nswitchboard_id: home\n---\n# Plan\n',
    );
    const library = vault.moveToLibrary(chats[0]!.id, 'artifacts/plan.md');
    saveResearch(root, { title: 'Quokkas', report: 'They smile.' }, () => null);
    write(
      'claude.ai/Quokka chat.md',
      conversationMarkdown(
        { uuid: 'c-1', name: 'Quokka chat', created_at: '2026-11-01T10:00:00Z', chat_messages: [] } as never,
        null,
      ),
    );
    db.prepare("INSERT INTO notes (text, source, status) VALUES ('Use pnpm', 'claude', 'approved')").run();
    vault.writeMemoryNotes();
    vault.writeHome();
    vault.writeProjectIndex(projectId);
    const handoffs = new Handoffs(db, history, tiers);
    const codex = store.createChat(projectId, 'Plan chat', 'codex');
    const h = handoffs.propose({ chat: codex, proposer: 'codex', to: 'claude', summary: 'Add retries', body: 'Spec' });
    const sent = handoffs.send(h.id, 'affluent', { text: 'Please add retries.', target: chats[0]!, confirmed: true });
    const handoffNote = vault.writeHandoff(sent.handoff, chats[0]!);

    // My own files (seeded once, then mine) and what models make in artifacts aren't Nightport's notes.
    const mine = (rel: string) =>
      rel.startsWith('memory/about-me') ||
      rel.startsWith('memory/rules') ||
      /^chats\/[^/]+\/notes\.md$/.test(rel) ||
      rel.includes('/artifacts/');
    const generated = allNotes().filter((rel) => !mine(rel));
    expect(generated, JSON.stringify(allNotes())).toHaveLength(10);
    for (const rel of generated) {
      const props = propsOf(rel);
      for (const key of PROVENANCE_KEYS) expect(props[key], `${rel} has ${key}`).toBeTruthy();
    }
    const trust = (rel: string) => [propsOf(rel).trust, propsOf(rel).author, propsOf(rel).author_kind];
    const transcripts = generated.filter((r) => r.startsWith('chats/'));
    expect(transcripts.map(trust).sort()).toEqual([
      ['model-authored', 'claude', 'claude'],
      ['model-authored', 'claude', 'claude'],
      ['model-authored', 'ollama', 'local'],
    ]);
    expect(trust(library)).toEqual(['model-authored', 'claude', 'claude']);
    expect(propsOf(library).switchboard_id).not.toBe('home');
    expect(trust(generated.find((r) => r.startsWith('research/'))!)).toEqual(['model-authored', 'claude', 'claude']);
    expect(trust('claude.ai/Quokka chat.md')).toEqual(['model-authored', 'claude', 'claude']);
    expect(trust('memory/notes.md')).toEqual(['operator-approved', 'affluent', 'human']);
    expect(trust(handoffNote)).toEqual(['operator-approved', 'affluent', 'human']);
    expect(trust('Home.md')).toEqual(['system', 'switchboard', 'system']);
    expect(trust(vault.projectIndex(projectId))).toEqual(['system', 'switchboard', 'system']);
  });

  it('writes a sent handoff with my text first and the draft below a divider', () => {
    const handoffs = new Handoffs(db, history, tiers);
    const codex = store.createChat(projectId, 'Plan chat', 'codex');
    const claude = store.createChat(projectId, 'Build chat', 'claude');
    const h = handoffs.propose({
      chat: codex,
      proposer: 'codex',
      to: '3',
      summary: 'Add retries',
      body: 'Spec <script>x</script>',
    });
    const sent = handoffs.send(h.id, 'affluent', {
      text: 'Please add retries, small.',
      target: claude,
      confirmed: false,
    });
    const rel = vault.writeHandoff(sent.handoff, claude);
    expect(rel).toMatch(/^handoffs\/\d{4}-\d\d-\d\d Add retries \(\d+\)\.md$/);
    const text = readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    const mineAt = text.indexOf('Please add retries, small.');
    const divider = text.indexOf('\n---\n', text.indexOf('# Add retries'));
    const draftAt = text.indexOf("## Codex's draft");
    expect(mineAt).toBeGreaterThan(0);
    expect(divider).toBeGreaterThan(mineAt);
    expect(draftAt).toBeGreaterThan(divider);
    expect(text).not.toContain('<script>');
    expect(propsOf(rel)).toMatchObject({ switchboard_id: `handoff-${h.id}`, proposer: 'codex', to_tier: '3' });
  });

  it('keeps created stable when a generated note is written again', () => {
    vault.writeHome();
    const first = propsOf('Home.md').created;
    vi.useFakeTimers({ now: Date.now() + 86_400_000, toFake: ['Date'] });
    try {
      vault.writeHome();
    } finally {
      vi.useRealTimers();
    }
    expect(propsOf('Home.md').created).toBe(first);
  });
});

describe('_status.json', () => {
  let busy: Set<ProviderId>;
  let deps: StatusDeps;
  beforeEach(() => {
    busy = new Set();
    deps = {
      db,
      tiers,
      ready: (p) => p !== 'claude-api',
      busy: () => busy,
      waitingPermissions: () => 2,
      tier2: { spent: () => 2.5, cap: () => 10 },
    };
  });

  it('has the fields, and no secret or message text', () => {
    const chat = store.createChat(projectId, `Use ${FAKE_KEY} here`, 'claude');
    history.addMessage({
      chatId: chat.id,
      author: 'affluent',
      kind: 'text',
      text: `my key is ${FAKE_KEY}, secret plan`,
    });
    store.setPaused(chat.id, true);
    busy.add('codex');
    const s = vaultStatus(deps);
    expect(s).toMatchObject({
      schema: 1,
      paused_chats: { count: 1, ids: [chat.id] },
      waiting: { handoffs: 0, permissions: 2, notes: 0 },
      budgets: { tier2: { spent_usd: 2.5, cap_usd: 10, ratio: 0.25, exact: true }, router: { exact: true } },
      rule_denials_24h: 0,
    });
    expect(s.models).toContainEqual({
      provider: 'claude-api',
      name: 'Claude (API)',
      tier: 1,
      enabled: false,
      ready: false,
      busy: false,
    });
    expect(s.models).toContainEqual(expect.objectContaining({ provider: 'codex', tier: 2, busy: true }));
    expect(s.models).toContainEqual(expect.objectContaining({ provider: 'claude', tier: 3 }));
    // Gemini makes images, outside the tiers, so it isn't listed by tier.
    expect(s.models.map((m) => m.provider)).not.toContain('gemini');
    const text = JSON.stringify(s);
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain('secret plan');
    expect(text).not.toContain('Use ');
  });

  it('is written at the vault root within a few seconds of a change, atomically', async () => {
    const writer = new StatusWriter(root, deps, 100);
    try {
      writer.flush();
      const file = path.join(root, STATUS_FILE);
      expect(JSON.parse(readFileSync(file, 'utf8')).paused_chats.count).toBe(0);
      const chat = store.createChat(projectId, 'Paused', 'claude');
      store.setPaused(chat.id, true);
      writer.schedule();
      writer.schedule();
      await vi.waitFor(() => expect(JSON.parse(readFileSync(file, 'utf8')).paused_chats.count).toBe(1), {
        timeout: 3000,
      });
      expect(existsSync(`${file}.tmp`)).toBe(false);
    } finally {
      writer.stop();
    }
  });
});

describe('excluded folders', () => {
  beforeEach(() => {
    write('Journal/2026-11-18.md', '# Monday\n\nThe quokka diary entry.\n');
    write('Private/money.md', '# Money\n\nThe quokka budget.\n');
    write('Journalism/notes.md', '# Notes\n\nA quokka article.\n');
    write('library/quokka.md', '# Quokka\n\nThe quokka is happy.\n');
    indexer.scan();
  });

  it('are never searched or read by a model, in process or through the stdio server', () => {
    const found = searchVaultTool(db, { query: 'quokka' });
    expect(found).toContain('library/quokka.md');
    expect(found).toContain('Journalism/notes.md');
    expect(found).not.toContain('Journal/');
    expect(found).not.toContain('Private/');
    for (const p of ['Journal/2026-11-18.md', 'journal/2026-11-18.md', 'Private/money.md', 'Private\\money.md'])
      expect(readNoteTool(db, { path: p })).toMatch(/isn't a note you can read/);
    expect(readNoteTool(db, { path: 'library/quokka.md' })).toContain('The quokka is happy.');

    const state: ServerState = { scope: { projectId, chatId: 1 }, source: 'codex', read: db, write: () => db };
    const call = (name: string, args: Record<string, unknown>) =>
      JSON.stringify(handle(state, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    expect(call('search_vault', { query: 'quokka' })).not.toMatch(/Journal\/|Private\//);
    expect(call('read_note', { path: 'Private/money.md' })).not.toContain('quokka budget');
  });

  it('still show in my own search, and follow the setting', () => {
    expect(searchVault(db, { query: 'quokka' }).map((h) => h.path)).toContain('Journal/2026-11-18.md');
    expect(excludedFolders(db)).toEqual(['Journal', 'Private']);
    store.setSetting(EXCLUDED_KEY, ['library']);
    expect(searchVaultTool(db, { query: 'quokka' })).toContain('Journal/2026-11-18.md');
    expect(searchVaultTool(db, { query: 'quokka' })).not.toContain('library/quokka.md');
    expect(isExcludedRel('Library/x.md', ['library'])).toBe(true);
    expect(isExcludedRel('librarything/x.md', ['library'])).toBe(false);
  });

  it('and what a read rule covers, by its name anywhere or by its full path, is kept from them too', () => {
    const state: ServerState = { scope: { projectId, chatId: 1 }, source: 'codex', read: db, write: () => db };
    const call = (name: string, args: Record<string, unknown>) =>
      JSON.stringify(handle(state, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    vaultIs(db, root);
    for (const rule of ['Read(**/quokka.md)', `Read(${rulePath(root)}/library/**)`, 'Read(library/quokka.md)']) {
      store.setSetting(DENY_RULES_KEY, []);
      expect(searchVaultTool(db, { query: 'quokka' })).toContain('library/quokka.md');
      store.setSetting(DENY_RULES_KEY, [rule]);
      expect(searchVaultTool(db, { query: 'quokka' }), rule).not.toContain('library/quokka.md');
      expect(searchVaultTool(db, { query: 'quokka' })).toContain('Journalism/notes.md');
      for (const p of ['library/quokka.md', 'Library\\Quokka.md'])
        expect(readNoteTool(db, { path: p }), rule).toMatch(/isn't a note you can read/);
      expect(call('search_vault', { query: 'quokka' })).not.toContain('library/quokka.md');
      expect(call('read_note', { path: 'library/quokka.md' })).not.toContain('is happy');
    }
    expect(searchVault(db, { query: 'quokka' }).map((h) => h.path)).toContain('library/quokka.md');
    // Rules against writing or against commands hide nothing, and the ones a new copy starts with hide no note.
    store.setSetting(DENY_RULES_KEY, ['Edit(**/quokka.md)', 'Bash(rm *)']);
    expect(readNoteTool(db, { path: 'library/quokka.md' })).toContain('is happy');
    db.exec("DELETE FROM settings WHERE key = 'denyRules'");
    expect(readNoteTool(db, { path: 'library/quokka.md' })).toContain('is happy');
    expect(keptFromModels(db).note('library/.env.local')).toBe(true);
  });

  it('are known by where the vault really is, when its place is a link', () => {
    const link = path.join(tmp, 'link');
    symlinkSync(root, link, 'junction');
    vaultIs(db, link);
    store.setSetting(DENY_RULES_KEY, [`Read(${rulePath(realpathSync.native(root))}/library/**)`]);
    expect(keptFromModels(db).note('library/quokka.md')).toBe(true);
    expect(keptFromModels(db).note('Journalism/notes.md')).toBe(false);
  });

  it('give Claude a rule against reading them', () => {
    const rules = excludedReadRules(root, ['Journal', 'Private']);
    expect(rules).toHaveLength(2);
    expect(rules[0]).toMatch(/^Read\(.*\/Journal\/\*\*\)$/);
  });
});
