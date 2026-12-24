// The earned cortex: files chats changed and assets saved in a project, one node per file (repeat
// edits count up, never duplicate), temp files and lockfiles left out, capped per project and in
// all; each file's dot seeded to the same place on the cortex over its project; how fresh and how
// big a dot is; and a file's last change as a compact diff on its card.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { MAX_FILES, buildGraph, fileKindOf, isNoiseFile } from '../../electron/graph/build';
import type { GraphNode } from '../../electron/shared/types';
import { DIFF_MAX, diffOfEdit, nodeDetail } from '../../electron/graph/tools';
import {
  BrainLayout3D,
  CORTEX_DEPTH,
  cortexRecency,
  cortexSizeOf,
  cortexSpot,
  CORTEX_JITTER,
} from '../../src/brain/brainLayout';

let db: DatabaseSync;
let dir: string;
let root: string;
let project: number;
let chatA: number;
let chatB: number;
let history: History;

const edit = (chatId: number, file: string, tool = 'Edit', extra: Record<string, unknown> = {}) =>
  history.addToolEvent({
    chatId,
    provider: 'claude',
    toolUseId: `t${Math.random()}`,
    tool,
    input: { file_path: file, old_string: 'old line', new_string: 'new line', ...extra },
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-cortex-'));
  root = path.join(dir, 'skylark');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'assets', 'models'), { recursive: true });
  mkdirSync(path.join(root, 'assets', 'sfx'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'OfflineCache.ts'), 'export const cache = 1;\n');
  writeFileSync(path.join(root, 'assets', 'models', 'crate.glb'), 'glTF-demo');
  writeFileSync(path.join(root, 'assets', 'sfx', 'click.wav'), 'RIFF-demo');
  writeFileSync(path.join(root, 'assets', 'notes.txt'), 'not media');
  db = openDatabase(':memory:');
  const store = new Store(db);
  history = new History(db);
  project = store.addProject(root, 'Skylark').id;
  chatA = store.createChat(project, 'Builder', 'claude').id;
  chatB = store.createChat(project, 'Reviewer', 'codex').id;
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('earned cortex data', () => {
  it('keeps one node per file however often it changed, counting the edits and the last chat', () => {
    edit(chatA, path.join(root, 'src', 'OfflineCache.ts'));
    edit(chatA, path.join(root, 'src', 'OfflineCache.ts'));
    edit(chatB, path.join(root, 'src', 'offlinecache.ts')); // same file, other case
    const g = buildGraph(db, { docs: false, assets: false });
    const files = g.nodes.filter((n) => n.type === 'file');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ size: 3, fileKind: 'code', lastChatId: chatB, project });
    expect(g.edges.filter((e) => e.kind === 'changed' && e.to === files[0]!.id)).toHaveLength(2);
  });

  it('leaves out temp files, editor swap files and lockfiles', () => {
    for (const f of ['src/x.ts.tmp', 'src/.x.ts.swp', 'package-lock.json', 'Cargo.lock', 'src/notes.bak', 'src/y.ts~'])
      edit(chatA, path.join(root, ...f.split('/')));
    edit(chatA, path.join(root, 'src', 'keep.ts'));
    const g = buildGraph(db, { docs: false, assets: false });
    expect(g.nodes.filter((n) => n.type === 'file').map((n) => n.path)).toEqual(['src/keep.ts']);
    expect(isNoiseFile('yarn.lock')).toBe(true);
    expect(isNoiseFile('src/lock.ts')).toBe(false);
  });

  it('adds the models, pictures and sounds saved in the assets folder, merged with edits of the same file', () => {
    edit(chatA, path.join(root, 'assets', 'models', 'crate.glb'), 'Write', { content: 'x' });
    const g = buildGraph(db, { docs: false, assets: true });
    const files = new Map(g.nodes.filter((n) => n.type === 'file').map((n) => [n.path, n]));
    expect([...files.keys()].sort()).toEqual(['assets/models/crate.glb', 'assets/sfx/click.wav']);
    expect(files.get('assets/models/crate.glb')).toMatchObject({
      fileKind: 'asset_3d',
      lastChatId: chatA,
      saved: true,
      size: 1,
    });
    expect(files.get('assets/sfx/click.wav')).toMatchObject({ fileKind: 'asset_audio', saved: true });
    expect(files.get('assets/sfx/click.wav')!.lastChatId).toBeUndefined();
  });

  it(`keeps at most ${MAX_FILES} files a project, the most recent first`, () => {
    const n = MAX_FILES + 20;
    const stmt = db.prepare(
      "INSERT INTO tool_events (chat_id, provider, tool_use_id, tool, input, decision, created_at) VALUES (?, 'claude', ?, 'Edit', ?, 'auto', ?)",
    );
    for (let i = 0; i < n; i++) {
      const at = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString().replace('T', ' ').slice(0, 19);
      stmt.run(chatA, `bulk${i}`, JSON.stringify({ file_path: path.join(root, 'src', `f${i}.ts`) }), at);
    }
    const g = buildGraph(db, { docs: false, assets: false });
    const files = g.nodes.filter((n) => n.type === 'file');
    expect(files).toHaveLength(MAX_FILES);
    // The oldest 20 are the ones left out.
    expect(files.some((f) => f.path === 'src/f0.ts')).toBe(false);
    expect(files.some((f) => f.path === `src/f${n - 1}.ts`)).toBe(true);
  });

  it('knows a file by its kind', () => {
    expect(fileKindOf('src/a.tsx')).toBe('code');
    expect(fileKindOf('README.md')).toBe('doc');
    expect(fileKindOf('assets/hero.PNG')).toBe('asset_image');
    expect(fileKindOf('assets/theme.ogg')).toBe('asset_audio');
    expect(fileKindOf('assets/ship.fbx')).toBe('asset_3d');
    expect(fileKindOf('Makefile')).toBe('other');
  });
});

describe('a file card', () => {
  it('shows the last change as a diff, who made it, and whether the file is still there', () => {
    edit(chatA, path.join(root, 'src', 'OfflineCache.ts'), 'Edit', {
      old_string: 'const cache = 1;',
      new_string: 'const cache = 2;',
    });
    const g = buildGraph(db, { docs: false, assets: false });
    const id = g.nodes.find((n) => n.type === 'file')!.id;
    const d = nodeDetail(db, id)!;
    expect(d.file).toMatchObject({ kind: 'code', edits: 1, lastChatId: chatA, lastAgent: 'Builder · Claude' });
    expect(d.file!.diff).toBe('- const cache = 1;\n+ const cache = 2;');
    expect(d.exists).toBe(true);
    // The phone gets no diff.
    expect(nodeDetail(db, id, { includePreview: false })!.file!.diff).toBeNull();
  });

  it('says a file is gone when it was moved or deleted', () => {
    edit(chatA, path.join(root, 'src', 'Gone.ts'));
    const g = buildGraph(db, { docs: false, assets: false });
    const d = nodeDetail(db, g.nodes.find((n) => n.type === 'file')!.id)!;
    expect(d.exists).toBe(false);
    expect(d.file!.lastChatId).toBe(chatA);
  });

  it('makes a compact diff of each kind of edit, at most 4 KB', () => {
    expect(
      diffOfEdit(
        'MultiEdit',
        JSON.stringify({
          edits: [
            { old_string: 'a', new_string: 'b' },
            { old_string: 'c', new_string: 'd' },
          ],
        }),
        'x.ts',
      ),
    ).toBe('- a\n+ b\n@@\n- c\n+ d');
    expect(diffOfEdit('Write', JSON.stringify({ content: 'one\ntwo' }), 'x.ts')).toBe('+ one\n+ two');
    const patch =
      '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Update File: src/b.ts\n@@\n-p\n+q\n*** End Patch';
    const mine = diffOfEdit('apply_patch', JSON.stringify({ input: patch }), 'src/b.ts')!;
    expect(mine).toContain('src/b.ts');
    expect(mine).not.toContain('src/a.ts');
    const big = diffOfEdit('Write', JSON.stringify({ content: 'x'.repeat(10_000) }), 'x.ts')!;
    expect(big.length).toBeLessThanOrEqual(DIFF_MAX);
    expect(diffOfEdit('Edit', 'not json', 'x.ts')).toBeNull();
  });

  it("never shows another file's part of a patch when two files share a name", () => {
    const changes = {
      changes: [
        { path: 'src/b/myindex.ts', diff: 'OTHER' },
        { path: 'src/a/index.ts', diff: 'MINE' },
      ],
    };
    expect(diffOfEdit('file_change', JSON.stringify(changes), 'src/a/index.ts')).toBe('MINE');
    const twins =
      '*** Begin Patch\n*** Update File: src/a/util.ts\n@@\n-x\n+y\n*** Update File: src/b/util.ts\n@@\n-p\n+q\n*** End Patch';
    const mine = diffOfEdit('apply_patch', JSON.stringify({ input: twins }), 'src/b/util.ts')!;
    expect(mine).toContain('src/b/util.ts');
    expect(mine).not.toContain('src/a/util.ts');
    // A patch that only touched other files says nothing, rather than showing their change.
    expect(diffOfEdit('apply_patch', JSON.stringify({ input: twins }), 'src/c/util.ts')).toBeNull();
  });
});

describe('earned cortex placement', () => {
  const hub = { x: -0.42, y: 0.2, z: 0.3 };
  const centre = { x: -0.34, y: 0.06, z: 0 }; // the left half's middle without the real hull

  it('puts a file in the same place every time', () => {
    expect(cortexSpot('f:1:src/a.ts', hub, null, 0.6)).toEqual(cortexSpot('f:1:src/a.ts', hub, null, 0.6));
    expect(cortexSpot('f:1:src/a.ts', hub, null, 0.6)).not.toEqual(cortexSpot('f:1:src/b.ts', hub, null, 0.6));
  });

  it("keeps a project's files within its spread of the project's direction, on the outer side", () => {
    const dir0 = (() => {
      const d = { x: hub.x - centre.x, y: hub.y - centre.y, z: hub.z - centre.z };
      const l = Math.hypot(d.x, d.y, d.z);
      return { x: d.x / l, y: d.y / l, z: d.z / l };
    })();
    const spread = 0.6;
    for (let i = 0; i < 200; i++) {
      const p = cortexSpot(`f:1:src/f${i}.ts`, hub, null, spread);
      const v = { x: p.x - centre.x, y: p.y - centre.y, z: p.z - centre.z };
      const l = Math.hypot(v.x, v.y, v.z);
      const cos = (v.x * dir0.x + v.y * dir0.y + v.z * dir0.z) / l;
      expect(Math.acos(Math.min(1, cos))).toBeLessThanOrEqual(spread + 0.2);
      expect(p.x).toBeLessThan(centre.x + 0.08 * l + 1e-6); // the left half's outer side
    }
  });

  it('turns a dot only a little off the region point it is over', () => {
    expect(CORTEX_JITTER).toBeLessThan(0.1);
  });

  it("adding files to a project moves nothing else: files don't size its region", () => {
    const base: GraphNode[] = [];
    for (const p of [1, 2]) {
      base.push({ id: `p:${p}`, type: 'project', label: `demo-${p}`, project: p, time: 0, size: 1 });
      for (let c = 0; c < 6; c++)
        base.push({
          id: `c:${p}${c}`,
          type: 'chat',
          label: `chat ${c}`,
          project: p,
          chatId: p * 10 + c,
          time: 0,
          size: 5,
        });
    }
    const files: GraphNode[] = Array.from({ length: 500 }, (_, i) => ({
      id: `f:1:src/f${i}.ts`,
      type: 'file' as const,
      label: `f${i}.ts`,
      project: 1,
      time: 0,
      size: 1,
    }));
    const without = new BrainLayout3D({ nodes: base, edges: [] });
    const withFiles = new BrainLayout3D({ nodes: [...base, ...files], edges: [] });
    for (const n of without.nodes) {
      const m = withFiles.nodes[withFiles.index.get(n.id)!]!;
      expect([m.x, m.y, m.z]).toEqual([n.x, n.y, n.z]);
    }
  });

  it('lays files on the cortex, and the rest of the graph as before', () => {
    edit(chatA, path.join(root, 'src', 'OfflineCache.ts'));
    edit(chatA, path.join(root, 'src', 'Other.ts'));
    const g = buildGraph(db, { docs: false, assets: false });
    const a = new BrainLayout3D(g);
    const b = new BrainLayout3D(g);
    const files = a.nodes.filter((n) => n.node.type === 'file');
    expect(files).toHaveLength(2);
    for (const f of files) {
      const other = b.nodes[b.index.get(f.id)!]!;
      expect([other.x, other.y, other.z]).toEqual([f.x, f.y, f.z]);
      expect(f.regionKey).toBe(`p:${project}`);
    }
    expect(CORTEX_DEPTH).toBeGreaterThan(0.85);
    expect(CORTEX_DEPTH).toBeLessThanOrEqual(0.92);
  });
});

describe('earned cortex dots', () => {
  const now = Date.UTC(2026, 11, 12, 12);
  it('glow fully for 15 minutes after a change, then ease to a quarter by a day', () => {
    expect(cortexRecency(now - 5 * 60_000, now)).toBe(1);
    expect(cortexRecency(now - 15 * 60_000, now)).toBe(1);
    const sixHours = cortexRecency(now - 6 * 3_600_000, now);
    expect(sixHours).toBeLessThan(1);
    expect(sixHours).toBeGreaterThan(0.25);
    expect(cortexRecency(now - 2 * 864e5, now)).toBe(0.25);
    expect(cortexRecency(0, now)).toBe(0.25);
  });

  it('grow a little with edits, never past 1.8x', () => {
    expect(cortexSizeOf(1)).toBe(1);
    expect(cortexSizeOf(8)).toBeGreaterThan(cortexSizeOf(2));
    expect(cortexSizeOf(100_000)).toBeLessThanOrEqual(1.8);
  });
});
