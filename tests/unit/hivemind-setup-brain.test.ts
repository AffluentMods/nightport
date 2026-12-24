import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SetupService } from '../../electron/setup/service';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { invalidateGraph } from '../../electron/graph/build';
import { nodeDetail } from '../../electron/graph/tools';
import { BrainLayout3D, type BrainHull } from '../../src/brain/brainLayout';
import type { KnowledgeGraph } from '../../electron/shared/types';

describe('SetupService (Connect AIs & local tools)', () => {
  it('detects clients, uses real server command+args, and requires native confirmation before linking', async () => {
    const settings = new Map<string, unknown>();
    let confirmed = false;
    const ran: { executable: string; args: string[] }[] = [];
    const serverArgs = [
      'C:\\Nightport\\stdio-server.cjs',
      '--desktop',
      '--db',
      'C:\\np\\db.sqlite',
      '--vault',
      'C:\\np\\vault',
    ];
    const svc = new SetupService({
      getServerCommand: () => ({ command: 'node', args: serverArgs }),
      getSetting: <T>(k: string, fb: T) => (settings.has(k) ? (settings.get(k) as T) : fb),
      setSetting: (k, v) => settings.set(k, v),
      confirmConnect: async () => confirmed,
      findExecutable: (id) => (id === 'claude' ? 'C:\\bin\\claude.exe' : null),
      probeOllama: async () => ['qwen3:8b'],
      runCommand: async (cmd) => {
        ran.push(cmd);
        return { ok: true };
      },
    });

    expect(svc.state().done).toBe(false);
    svc.markDone(true);
    expect(svc.state().done).toBe(true);

    const clients = await svc.detectClients();
    expect(clients.find((c) => c.id === 'claude')?.found).toBe(true);
    expect(clients.find((c) => c.id === 'ollama')?.connected).toBe(true);
    expect(clients.find((c) => c.id === 'ollama')?.detail).toContain('qwen3:8b');

    for (const id of ['claude', 'codex', 'gemini', 'cursor', 'other'] as const) {
      const paste = svc.pasteText(id);
      expect(paste.prompt).toContain('nightport');
      expect(paste.prompt).toContain('stdio-server.cjs');
      expect(paste.prompt).toContain('--desktop');
    }

    // Declining native dialog runs nothing.
    const declined = await svc.connectClient('claude');
    expect(declined.connected).toBe(false);
    expect(ran).toHaveLength(0);

    // Confirming native dialog runs CLI mcp add with exact command + args.
    confirmed = true;
    const ok = await svc.connectClient('claude');
    expect(ok.connected).toBe(true);
    expect(ran).toHaveLength(1);
    expect(ran[0]!.args).toEqual(['mcp', 'add', 'nightport', '--', 'node', ...serverArgs]);
  });

  it('looks for them once for everyone who asks together, and anew when I say so or linked one', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'np-setup-'));
    try {
      let looks = 0;
      const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
      const svc = new SetupService({
        getServerCommand: () => ({ command: 'node', args: [] }),
        getSetting: <T>(_k: string, fb: T) => fb,
        setSetting: () => undefined,
        confirmConnect: async () => true,
        homeDir: dir,
        env: {
          PATH: `${path.join(dir, 'none')}${path.delimiter}${dir}`,
          LOCALAPPDATA: dir,
          APPDATA: dir,
          ProgramFiles: dir,
        },
        probeOllama: async () => {
          looks++;
          return [];
        },
        runCommand: async () => {
          writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { nightport: {} } }));
          return { ok: true };
        },
      });
      const state = async (again?: boolean) => {
        const c = (await svc.detectClients(again)).find((x) => x.id === 'claude')!;
        return [c.found, c.connected];
      };
      expect(await Promise.all([state(), state(), state()])).toEqual(Array(3).fill([false, false]));
      expect(looks).toBe(1);
      writeFileSync(claude, '');
      expect(await state()).toEqual([false, false]);
      expect(await state(true)).toEqual([true, false]);
      expect((await svc.connectClient('claude')).connected).toBe(true);
      expect(await state()).toEqual([true, true]);
      expect(looks).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Brain containment & file preview security', () => {
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-brain-preview-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps every BrainLayout3D node strictly inside a conservative cortical hull', () => {
    const buf = readFileSync(path.resolve(__dirname, '../../src/brain/icbm152.bin'));
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const nv = view.getUint32(4, true);
    const posI16 = new Int16Array(buf.buffer, buf.byteOffset + 20, nv * 3);
    const cosT = Math.cos(-0.16);
    const sinT = Math.sin(-0.16);
    let maxAbsX = 0;
    let maxAbsZ = 0;
    for (let i = 0; i < nv; i++) {
      const x = posI16[i * 3]! / 16000;
      const y = posI16[i * 3 + 1]! / 16000;
      const z = posI16[i * 3 + 2]! / 16000;
      const rz = y * sinT + z * cosT;
      if (Math.abs(x) > maxAbsX) maxAbsX = Math.abs(x);
      if (Math.abs(rz) > maxAbsZ) maxAbsZ = Math.abs(rz);
    }

    const hull: BrainHull = {
      cx: -0.34,
      cy: 0.06,
      cz: 0,
      maxRadius: () => 0.42,
    };
    const graph: KnowledgeGraph = {
      generatedAt: 0,
      nodes: [
        { id: 'p:1', type: 'project', label: 'Alpha', project: 1, time: 0, size: 10 },
        { id: 'p:2', type: 'project', label: 'Beta', project: 2, time: 0, size: 10 },
        ...Array.from({ length: 40 }, (_, i) => ({
          id: `f:1:file-${i}.ts`,
          type: 'file' as const,
          label: `file-${i}.ts`,
          project: i % 2 === 0 ? 1 : 2,
          time: 0,
          size: 2,
        })),
      ],
      edges: Array.from({ length: 40 }, (_, i) => ({
        from: `f:1:file-${i}.ts`,
        to: i % 2 === 0 ? 'p:1' : 'p:2',
        kind: 'changed' as const,
        weight: 1,
      })),
    };
    const layout = new BrainLayout3D(graph);
    layout.settle(160);
    layout.setHull(hull);
    for (const n of layout.nodes) {
      expect(Math.abs(n.x)).toBeLessThanOrEqual(maxAbsX);
      expect(Math.abs(n.z)).toBeLessThanOrEqual(maxAbsZ);
    }
  });

  it('nodeDetail bounds reads to 64 KB, blocks secrets and deny rules, and strips preview for remote callers', () => {
    const projDir = path.join(dir, 'repo');
    mkdirSync(projDir, { recursive: true });
    writeFileSync(path.join(projDir, 'README.md'), '# Hello Brain\n\nBody text.\n');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    writeFileSync(path.join(projDir, 'shot.png'), png);
    writeFileSync(path.join(projDir, '.env'), 'SECRET_KEY=super-secret-value\n');
    writeFileSync(path.join(projDir, 'credentials.json'), '{"client_secret":"abc"}');
    writeFileSync(path.join(projDir, 'release.keystore'), 'keybytes');
    writeFileSync(path.join(projDir, 'private.txt'), 'custom denied');
    writeFileSync(path.join(projDir, 'big.log'), 'A'.repeat(120_000));

    const db = openDatabase(':memory:');
    try {
      const store = new Store(db);
      const history = new History(db);
      const p = store.addProject(projDir, 'Demo');
      const c = store.createChat(p.id, 'Main', 'claude');
      for (const [idx, fname] of [
        'shot.png',
        '.env',
        'credentials.json',
        'release.keystore',
        'private.txt',
        'big.log',
      ].entries()) {
        history.addToolEvent({
          chatId: c.id,
          provider: 'claude',
          toolUseId: `t${idx}`,
          tool: 'Write',
          input: { file_path: path.join(projDir, fname) },
        });
      }
      invalidateGraph(db);

      const doc = nodeDetail(db, `d:${p.id}:README.md`);
      expect(doc?.preview?.kind).toBe('markdown');
      if (doc?.preview?.kind === 'markdown') expect(doc.preview.text).toContain('# Hello Brain');

      // Remote caller receives neither preview nor absPath.
      const remoteDoc = nodeDetail(db, `d:${p.id}:README.md`, { includePreview: false });
      expect(remoteDoc?.preview).toBeNull();
      expect(remoteDoc?.absPath).toBeNull();

      const img = nodeDetail(db, `f:${p.id}:shot.png`);
      expect(img?.preview?.kind).toBe('image');

      // .env is excluded at graph build time (null node) or hidden by preview rules.
      expect(nodeDetail(db, `f:${p.id}:.env`)?.preview ?? null).toBeNull();

      const credPrev = nodeDetail(db, `f:${p.id}:credentials.json`)?.preview;
      expect(credPrev?.kind).toBe('none');
      if (credPrev?.kind === 'none') expect(credPrev.reason).toContain('safety rules');
      expect(nodeDetail(db, `f:${p.id}:release.keystore`)?.preview?.kind).toBe('none');
      expect(nodeDetail(db, `f:${p.id}:private.txt`, { denyRules: ['Read(**/private.txt)'] })?.preview?.kind).toBe(
        'none',
      );

      // Shared file inside another known root (vault or second registered project) is allowed when readGuard permits it;
      // a junction pointing to an unknown folder outside all known places is refused with a plain sentence.
      const sharedVault = path.join(dir, 'shared-vault');
      const outsideDir = path.join(dir, 'outside-unknown');
      mkdirSync(sharedVault, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(path.join(sharedVault, 'shared.md'), '# Shared across chats\n');
      writeFileSync(path.join(outsideDir, 'secret-outside.txt'), 'nope');
      symlinkSync(sharedVault, path.join(projDir, 'linked-shared'), 'junction');
      symlinkSync(outsideDir, path.join(projDir, 'linked-outside'), 'junction');
      history.addToolEvent({
        chatId: c.id,
        provider: 'claude',
        toolUseId: 't-shared',
        tool: 'Write',
        input: { file_path: path.join(projDir, 'linked-shared', 'shared.md') },
      });
      history.addToolEvent({
        chatId: c.id,
        provider: 'claude',
        toolUseId: 't-outside',
        tool: 'Write',
        input: { file_path: path.join(projDir, 'linked-outside', 'secret-outside.txt') },
      });
      invalidateGraph(db);

      const sharedRes = nodeDetail(db, `f:${p.id}:linked-shared/shared.md`, { vaultRoot: sharedVault });
      expect(sharedRes?.preview?.kind).toBe('markdown');
      if (sharedRes?.preview?.kind === 'markdown') expect(sharedRes.preview.text).toContain('Shared across chats');

      const outsideRes = nodeDetail(db, `f:${p.id}:linked-outside/secret-outside.txt`, { vaultRoot: sharedVault });
      expect(outsideRes?.preview?.kind).toBe('none');
      if (outsideRes?.preview?.kind === 'none') expect(outsideRes.preview.reason).toContain('outside your projects');

      const big = nodeDetail(db, `f:${p.id}:big.log`);
      expect(big?.preview?.kind).toBe('text');
      if (big?.preview?.kind === 'text') {
        expect(big.preview.text.length).toBeLessThanOrEqual(64 * 1024);
        expect(big.preview.size).toBe(120_000);
      }
    } finally {
      db.close();
    }
  });
});
