import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Profiles } from '../../electron/store/profiles';
import {
  KEYS_ARE_TYPED,
  PROPOSAL_TTL_MS,
  applyProposal,
  carriesSecret,
  checkProposal,
  markProposal,
  pendingProposals,
  proposeSetupTool,
  refusedFolder,
  setupStateText,
} from '../../electron/setup/bridge';
import { collectSetupState } from '../../electron/setup/bridge-state';
import { handle, toolsFor, type ServerState } from '../../electron/memory/stdio-server';

// "Let your AI set it up": get_setup_state never carries a key, and propose_setup records a
// proposal that changes nothing until it is approved, refuses keys and bad folders, and expires.

let dir: string;
let dataDir: string;
let projectDir: string;
let db: DatabaseSync;
let profiles: Profiles;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-setup-bridge-'));
  dataDir = path.join(dir, 'data');
  projectDir = path.join(dir, 'demo-game');
  mkdirSync(path.join(dataDir, 'keys'), { recursive: true });
  mkdirSync(projectDir);
  db = openDatabase(':memory:');
  profiles = new Profiles(db, 'public', (id) => id === 'never');
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('propose_setup refuses keys', () => {
  it('a key-named field, or a value that looks like a key, anywhere in the arguments', () => {
    expect(carriesSecret({ profiles: [{ name: 'A', connection: 'x', model: 'm', apiKey: 'abc' }] })).toBe(true);
    expect(carriesSecret({ reason: 'use sk-ant-api03-abcdefghijklmnop for it' })).toBe(true);
    expect(carriesSecret({ crew: { name: 'Docs', members: ['A'] } })).toBe(false);
    const r = checkProposal(
      { profiles: [{ name: 'Fast', connection: 'Ollama', model: 'llama3.1', token: 't' }] },
      dataDir,
    );
    expect(r).toEqual({ ok: false, message: KEYS_ARE_TYPED });
    expect(proposeSetupTool(db, { reason: 'key: sk-proj-0123456789abcdefghij' }, 'codex', dataDir)).toBe(
      KEYS_ARE_TYPED,
    );
    // Nothing was recorded.
    expect(pendingProposals(db)).toEqual([]);
  });
});

describe('propose_setup checks folders', () => {
  it('refuses a relative path, a missing folder and a file', () => {
    expect(checkProposal({ projects: ['code/game'] }, dataDir)).toMatchObject({
      ok: false,
      message: expect.stringContaining("isn't a full path"),
    });
    expect(checkProposal({ projects: [path.join(dir, 'nope')] }, dataDir)).toMatchObject({
      ok: false,
      message: expect.stringContaining('There is no folder'),
    });
    const file = path.join(dir, 'a.txt');
    writeFileSync(file, 'x');
    expect(checkProposal({ projects: [file] }, dataDir)).toMatchObject({
      ok: false,
      message: expect.stringContaining('There is no folder'),
    });
  });

  it("refuses system folders, a drive root and Nightport's data folder", () => {
    expect(refusedFolder('C:\\Windows\\System32', null, 'win32')).toBe('a system folder');
    expect(refusedFolder('C:\\Program Files\\Game', null, 'win32')).toBe('a system folder');
    // Whichever system this runs on.
    expect(refusedFolder('D:\\', null, 'win32')).toBe('a drive or filesystem root');
    expect(refusedFolder('/', null, 'linux')).toBe('a drive or filesystem root');
    expect(refusedFolder(path.parse(process.cwd()).root, null)).toBe('a drive or filesystem root');
    expect(refusedFolder('/etc/nginx', null, 'linux')).toBe('a system folder');
    expect(
      refusedFolder(
        'C:\\Users\\me\\AppData\\Roaming\\Nightport\\vault',
        'C:\\Users\\me\\AppData\\Roaming\\Nightport',
        'win32',
      ),
    ).toBe("Nightport's own data folder");
    expect(refusedFolder('C:\\code\\game', 'C:\\Users\\me\\AppData\\Roaming\\Nightport', 'win32')).toBeNull();
    expect(checkProposal({ projects: [path.join(dataDir, 'keys')] }, dataDir)).toMatchObject({
      ok: false,
      message: expect.stringContaining("Nightport's own data folder"),
    });
  });

  it('refuses an empty proposal and a wrong shape', () => {
    expect(checkProposal({}, dataDir)).toMatchObject({ ok: false, message: expect.stringContaining('at least one') });
    expect(checkProposal({ crew: { name: 'X', members: [] } }, dataDir)).toMatchObject({ ok: false });
    expect(checkProposal({ profiles: [{ name: 'A', connection: 'c', model: 'm', extra: 1 }] }, dataDir)).toMatchObject({
      ok: false,
    });
  });
});

describe('a proposal waits for approval', () => {
  it('is recorded as pending with every change in words, and nothing is made yet', () => {
    const conn = profiles.addConnection({ kind: 'ollama', label: 'Home Ollama' });
    const text = proposeSetupTool(
      db,
      {
        profiles: [{ name: 'Drafter', connection: 'Home Ollama', model: 'llama3.1' }],
        crew: { name: 'Docs crew', members: ['Drafter'] },
        projects: [projectDir],
        reason: 'A crew for the docs',
      },
      'codex',
      dataDir,
    );
    expect(text).toContain('Sent to Nightport as proposal');
    expect(text).toContain(`Add the project folder ${projectDir}`);
    const [p] = pendingProposals(db);
    expect(p).toMatchObject({ source: 'codex', projects: [projectDir] });
    expect(profiles.listProfiles()).toEqual([]);

    // Approved: the profile, then the crew on it, then the project.
    const added: string[] = [];
    const made = applyProposal(p!, {
      connections: () => profiles.listConnections(),
      profiles: () => profiles.listProfiles(),
      addProfile: (i) => profiles.addProfile(i),
      saveCrew: (i) => profiles.saveCrew(i),
      addProject: (d) => {
        added.push(d);
        return { name: path.basename(d) };
      },
    });
    expect(made).toEqual([
      'Made the profile "Drafter".',
      'Made the crew "Docs crew".',
      `Added the project "demo-game" (${projectDir}).`,
    ]);
    expect(profiles.listProfiles().map((x) => [x.name, x.connectionId, x.model])).toEqual([
      ['Drafter', conn.id, 'llama3.1'],
    ]);
    expect(profiles.listCrews().map((c) => c.name)).toEqual(['Docs crew']);
    expect(added).toEqual([projectDir]);
    expect(markProposal(db, p!.id, 'approved')).toBe(true);
    expect(markProposal(db, p!.id, 'denied')).toBe(false);
    expect(pendingProposals(db)).toEqual([]);
  });

  it('makes nothing when a connection is missing or a crew names an unknown profile', () => {
    proposeSetupTool(db, { profiles: [{ name: 'A', connection: 'Nowhere', model: 'm' }] }, 'codex', dataDir);
    const [p] = pendingProposals(db);
    const deps = {
      connections: () => profiles.listConnections(),
      profiles: () => profiles.listProfiles(),
      addProfile: (i: Parameters<Profiles['addProfile']>[0]) => profiles.addProfile(i),
      saveCrew: (i: Parameters<Profiles['saveCrew']>[0]) => profiles.saveCrew(i),
      addProject: () => ({ name: 'x' }),
    };
    expect(() => applyProposal(p!, deps)).toThrow(/no connection called "Nowhere"/);
    profiles.addConnection({ kind: 'ollama', label: 'Local' });
    proposeSetupTool(
      db,
      { profiles: [{ name: 'B', connection: 'Local', model: 'm' }], crew: { name: 'C', members: ['B', 'Ghost'] } },
      'codex',
      dataDir,
    );
    const [q] = pendingProposals(db);
    expect(() => applyProposal(q!, deps)).toThrow(/"Ghost", which isn't a profile/);
    expect(profiles.listProfiles()).toEqual([]);
  });

  it('is denied without a trace but its own row, and expires after a day', () => {
    proposeSetupTool(db, { projects: [projectDir] }, 'gemini', dataDir);
    const [p] = pendingProposals(db);
    expect(markProposal(db, p!.id, 'denied')).toBe(true);
    expect(pendingProposals(db)).toEqual([]);
    proposeSetupTool(db, { projects: [projectDir] }, 'gemini', dataDir);
    const later = Date.now() + PROPOSAL_TTL_MS + 1000;
    expect(pendingProposals(db, later)).toEqual([]);
    expect(markProposal(db, pendingProposals(db)[0]!.id, 'approved', later)).toBe(false);
  });
});

describe('get_setup_state', () => {
  it('lists connections, profiles, crews and projects with whether a key is stored, and never a key', async () => {
    const conn = profiles.addConnection({ kind: 'anthropic', label: 'Work key' });
    writeFileSync(path.join(dataDir, 'keys', `conn-${conn.id}.key`), 'ENCRYPTED-BYTES-NOT-READ');
    db.prepare('INSERT INTO projects (path, name) VALUES (?, ?)').run(projectDir, 'demo-game');
    const state = await collectSetupState(db, {
      dataDir,
      vaultRoot: path.join(dir, 'vault'),
      edition: 'public',
      detectClients: async () => [{ id: 'codex', name: 'Codex', found: true, connected: false, detail: 'Installed' }],
      probeOllama: async () => ['llama3.1'],
    });
    const text = setupStateText(state);
    const json = JSON.parse(text) as Record<string, unknown>;
    expect(json.connections).toEqual([
      { id: conn.id, label: 'Work key', kind: 'anthropic', hasKey: true, address: null },
    ]);
    expect(json.projects).toEqual([{ name: 'demo-game', path: projectDir }]);
    expect(json.ollamaModels).toEqual(['llama3.1']);
    expect(json.voice).toBe('not set up');
    expect(text).not.toContain('ENCRYPTED-BYTES');
  });
});

describe('the stdio server offers both tools', () => {
  it('lists them when it can record proposals, and answers propose_setup', async () => {
    const state: ServerState = {
      scope: null,
      source: 'claude-desktop',
      read: db,
      write: () => db,
      dataDir,
      proposals: () => db,
    };
    expect(toolsFor(state).map((t) => t.name)).toEqual(expect.arrayContaining(['get_setup_state', 'propose_setup']));
    const res = (await handle(state, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'propose_setup', arguments: { projects: [projectDir] } },
    })) as { result: { content: { text: string }[] } };
    expect(res.result.content[0]!.text).toContain('Sent to Nightport as proposal');
    expect(pendingProposals(db)).toHaveLength(1);
  });
});
