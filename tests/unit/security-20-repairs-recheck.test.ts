// Task 244: independent neighbour checks of the 2.0 security repairs on nightport/2.0.
// Probes neighbours around: (1) phone undo path/link boundaries and all three verbs,
// (2) archived chats and removed projects on every phone route and old file link,
// (3) repo-local Git settings, nested repos, odd filter names, planted git/git-lfs, and global LFS,
// (4) pairing a phone again (name/public-key spoofing, seal replay, half-broken pairing, rights, old key/SSE).
// Made-up files in temp folders only; zero app code changes.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result } from '../../electron/shared/types';

const desktop = vi.hoisted(() => new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>());
vi.mock('electron', () => {
  const part = {
    on: () => undefined,
    once: () => undefined,
    handle: () => undefined,
    getPath: () => '',
    isEncryptionAvailable: () => false,
  };
  return {
    app: part,
    clipboard: part,
    dialog: part,
    nativeImage: part,
    powerMonitor: part,
    safeStorage: part,
    screen: part,
    shell: part,
    BrowserWindow: class {},
    Notification: class {},
    ipcMain: {
      on: () => undefined,
      handle: (channel: string, run: (event: unknown, raw: unknown) => Promise<unknown>) => desktop.set(channel, run),
    },
  };
});

import { ChatFolders } from '../../electron/chat/folders';
import { Worktrees } from '../../electron/chat/worktrees';
import { lookAt } from '../../electron/git-look';
import { GitOps } from '../../electron/git-ops';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import { dh, generateKeyPair, type KeyPair } from '../../electron/link/noise';
import { samePhoneSeal } from '../../electron/link/pair-math';
import { phoneUndo, phoneUndoList, phoneUndoPlan, type PhoneUndoDeps } from '../../electron/link/phone-undo';
import { LinkService } from '../../electron/link/service';
import type { Logger } from '../../electron/log';
import { PAIR_WINDOW_MS } from '../../electron/remote/devices';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { CodexSteps } from '../../electron/subscriptions/codex-hook';
import { BEFORE_STEP } from '../../electron/undo/step-names';
import { ReadingTools } from '../../electron/subscriptions/codex-reading';
import { UndoMessages } from '../../electron/undo/messages';
import { UndoStore } from '../../electron/undo/store';
import type { Answer, UndoCopies } from '../../electron/undo/types';
import { TypedPhone } from '../fakes/typed-phone';

function copiesOf(store: UndoStore): UndoCopies {
  const ok = <T>(fn: () => T): Promise<Answer<T>> => {
    try {
      return Promise.resolve({ ok: true, value: fn() });
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'store';
      return Promise.resolve({ ok: false, problem: { code: code as never, text: String(e) } });
    }
  };
  return {
    baseline: (dir) => ok(() => store.baseline(dir)),
    look: (dir) => ok(() => store.look(dir)),
    ready: (dir) => ok(() => store.ready(dir)),
    standing: (dir) => ok(() => store.standing(dir)),
    place: (dir) => ok(() => store.place(dir)),
    turnStart: (dir, chat, label) => ok(() => store.turnStart(dir, chat, label)),
    turnEnd: (turn) => ok(() => store.turnEnd(turn)),
    beside: (dir, chat) => ok(() => store.beside(dir, chat)),
    besideEnd: (turn) => ok(() => store.besideEnd(turn)),
    beforeStep: (turn, files) => ok(() => store.beforeStep(turn, files)),
    afterStep: (turn, files) => ok(() => store.afterStep(turn, files)),
    beforeCommand: (turn) => ok(() => store.beforeCommand(turn)),
    kept: (files) => ok(() => store.kept(files)),
    turns: (dir, limit, chat) => ok(() => store.turns(dir, limit, chat)),
    changes: (turn) => ok(() => store.changes(turn)),
    lines: (turns, file) => ok(() => store.lines(turns, file)),
    plan: (turn, inside) => ok(() => store.plan(turn, inside)),
    planTo: (turn, inside) => ok(() => store.planTo(turn, inside)),
    undo: (turn, also, only) => ok(() => store.undo(turn, also, only)),
    undoTo: (turn, also, inside) => ok(() => store.undoTo(turn, also, inside)),
    bringBack: (undo, also, inside) => ok(() => store.bringBack(undo, also, inside)),
    finish: (undo, also, inside) => ok(() => store.finish(undo, also, inside)),
    notKept: (dir) => ok(() => store.notKept(dir)),
    tidy: () => ok(() => store.tidy()),
    limits: (d, c) => ok(() => store.limits(d, c)),
    forget: (d, h) => ok(() => store.forget(d, h)),
    freeBig: () => ok(() => store.freeBig()),
    space: () => ok(() => store.space()),
    close: async () => store.close(),
  };
}

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const WIN = process.platform === 'win32';
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

const nothing = (): never => {
  const p: unknown = new Proxy(() => undefined, {
    get: (_t, k) => (k === 'then' || k === Symbol.iterator ? undefined : k === Symbol.toPrimitive ? () => '' : p),
    apply: () => undefined,
  });
  return p as never;
};
const partly = <T extends object>(known: Partial<T>): T =>
  new Proxy(known, { get: (t, k) => (k in t ? t[k as keyof T] : nothing()) }) as T;

const linkDir = (target: string, at: string) => symlinkSync(target, at, WIN ? 'junction' : 'dir');
function tryLinkFile(target: string, at: string): boolean {
  try {
    symlinkSync(target, at, 'file');
    return true;
  } catch (e) {
    if (WIN && (e as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw e;
  }
}

// =================================================================================================
// 1. Phone undo neighbours: symlink, junction, link-in-link, .., file->link race, undoTo/bringBack/finish
// =================================================================================================
describe('Task 244 neighbours: phone undo boundaries and verbs', () => {
  let root: string;
  let store: UndoStore | null = null;

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-244-undo-')));
  });

  afterEach(() => {
    store?.close();
    store = null;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function setupUndo() {
    const data = path.join(root, 'undo-data');
    const proj = path.join(root, 'proj');
    const outside1 = path.join(root, 'outside1');
    const outside2 = path.join(root, 'outside2');
    mkdirSync(data, { recursive: true });
    mkdirSync(proj, { recursive: true });
    mkdirSync(outside1, { recursive: true });
    mkdirSync(outside2, { recursive: true });
    store = new UndoStore(data, { key: randomBytes(32), stallMs: 10_000 });
    const msgs = new UndoMessages({
      copies: copiesOf(store),
      say: () => undefined,
      copying: () => undefined,
      changed: () => undefined,
      words: () => 'edit',
      title: (id) => `Chat ${id}`,
      log,
    });
    const makeDeps = (chatId: number): PhoneUndoDeps => ({
      home: root,
      turns: async (limit) => {
        const a = await msgs.points(chatId, proj, limit);
        if (!a.ok) throw new Error(a.problem.text);
        return a.value;
      },
      plan: async (turn, to, inside) => {
        const a = await msgs.plan(chatId, proj, turn, to, inside);
        if (!a.ok || !a.value) throw new Error('missing plan');
        return a.value;
      },
      beyond: async () => [],
      act: async (what) => {
        const a = await msgs.act(chatId, proj, { ...what, closed: async () => null });
        if (!a.ok || !a.value) throw new Error('act failed');
        return a.value;
      },
      notKept: async () => [],
      refused: async () => null,
    });
    return { proj, outside1, outside2, store, msgs, makeDeps };
  }

  it('blocks file symlink, directory junction, link-inside-link, and .. in CodexSteps and phone undo while restoring inside files', async () => {
    const { proj, outside1, outside2, store: u, msgs, makeDeps } = setupUndo();
    const inFile = path.join(proj, 'inside.txt');
    const outFile1 = path.join(outside1, 'victim1.txt');
    const outFile2 = path.join(outside2, 'victim2.txt');
    const outDotDot = path.join(outside1, 'dotdot.txt');
    mkdirSync(path.join(proj, 'sub'), { recursive: true });
    writeFileSync(inFile, 'IN_V1\n');
    writeFileSync(outFile1, 'OUT1_V1\n');
    writeFileSync(outFile2, 'OUT2_V1\n');
    writeFileSync(outDotDot, 'DOTDOT_V1\n');

    // Directory junction: proj/junc -> outside1
    const junc = path.join(proj, 'junc');
    linkDir(outside1, junc);
    // Second link inside first: outside1/nested -> outside2 (reached via proj/junc/nested/victim2.txt)
    const nestedOut = path.join(outside1, 'nested');
    linkDir(outside2, nestedOut);
    // Second link inside an inside-project junction: proj/inner-junc -> proj/sub, and proj/sub/outlink -> outside2
    const innerJunc = path.join(proj, 'inner-junc');
    linkDir(path.join(proj, 'sub'), innerJunc);
    const subToOut = path.join(proj, 'sub', 'outlink');
    linkDir(outside2, subToOut);
    // Direct file symlink (when OS allows): proj/filelink.txt -> outside1/victim1.txt
    const fileLink = path.join(proj, 'filelink.txt');
    const hasFileSymlink = tryLinkFile(outFile1, fileLink);
    // .. traversal path
    const dotDotPath = path.join(proj, 'sub', '..', '..', 'outside1', 'dotdot.txt');

    // 1) CodexSteps.mayChange must reject every escaping path shape.
    const seenSteps: string[] = [];
    const codex = new CodexSteps({
      chatId: 7,
      cwd: proj,
      steps: {
        beforeStep: async (_cid, _tool, input) => {
          const changes = (input as { changes?: { path: string }[] }).changes ?? [];
          for (const c of changes) seenSteps.push(c.path);
        },
        afterStep: async () => undefined,
        missed: () => undefined,
      },
    });
    codex.begins('sess-1', { within: [proj] });
    const asked = (codex as unknown as { asked: (t: string, a: Record<string, unknown>) => Promise<string> }).asked;
    const probePaths = [
      path.join(junc, 'victim1.txt'),
      path.join(junc, 'nested', 'victim2.txt'),
      path.join(innerJunc, 'outlink', 'victim2.txt'),
      dotDotPath,
      ...(hasFileSymlink ? [fileLink] : []),
    ];
    await asked(BEFORE_STEP, {
      id: 'c1',
      tool: 'apply_patch',
      session: 'sess-1',
      input: { changes: probePaths.map((p) => ({ path: p })) },
    });
    expect(seenSteps, 'CodexSteps must reject all escaping link and .. paths').toEqual([]);

    // 2) Record a turn that directly touched both inside.txt AND all outside targets (simulating PC/shell edits).
    const chatId = 10;
    const { turn } = u.turnStart(proj, String(chatId), 'edit mixed');
    const allTargets = [inFile, ...probePaths];
    u.beforeStep(turn, allTargets);
    writeFileSync(inFile, 'IN_V2\n');
    writeFileSync(outFile1, 'OUT1_V2\n');
    writeFileSync(outFile2, 'OUT2_V2\n');
    writeFileSync(outDotDot, 'DOTDOT_V2\n');
    u.afterStep(turn, allTargets);
    u.turnEnd(turn);

    // 3) Phone undoPlan marks every outside file cannot/outside and inside.txt as back.
    const deps = makeDeps(chatId);
    const plan = await phoneUndoPlan(deps, turn);
    expect(plan.back).toBe(1);
    const outEntries = plan.files.filter((f) => f.outside);
    expect(outEntries.length).toBeGreaterThanOrEqual(3);
    for (const f of outEntries) {
      expect(f.what, f.name).toBe('cannot');
      expect(f.why, f.name).toBe('outside');
    }

    // 4) Phone undoTo restores inside.txt and leaves every outside file untouched.
    const done = await phoneUndo(deps, { how: 'undoTo', turn, seen: plan.seen, also: [] });
    expect(done).not.toBeNull();
    expect(done!.moved).toBe(1);
    expect(readFileSync(inFile, 'utf8')).toBe('IN_V1\n');
    expect(readFileSync(outFile1, 'utf8')).toBe('OUT1_V2\n');
    expect(readFileSync(outFile2, 'utf8')).toBe('OUT2_V2\n');
    expect(readFileSync(outDotDot, 'utf8')).toBe('DOTDOT_V2\n');

    // 5) Phone bringBack brings inside.txt forward again and still leaves outside files untouched.
    const listAfterUndo = await phoneUndoList(deps);
    expect(listAfterUndo.recent).not.toBeNull();
    const brought = await phoneUndo(deps, {
      how: 'bringBack',
      turn: listAfterUndo.recent!.turn,
      seen: listAfterUndo.seen,
      also: [],
    });
    expect(brought).not.toBeNull();
    expect(readFileSync(inFile, 'utf8')).toBe('IN_V2\n');
    expect(readFileSync(outFile1, 'utf8')).toBe('OUT1_V2\n');
    expect(readFileSync(outFile2, 'utf8')).toBe('OUT2_V2\n');
    expect(readFileSync(outDotDot, 'utf8')).toBe('DOTDOT_V2\n');

    // 6) PC undo still restores outside files and exposes full path.
    const pcPlan = await msgs.plan(chatId, proj, turn, true, false);
    expect(pcPlan.ok && pcPlan.value).toBeTruthy();
    const pcOutside = pcPlan.ok ? pcPlan.value!.filter((f) => path.isAbsolute(f.name)) : [];
    expect(pcOutside.length).toBeGreaterThanOrEqual(3);
    expect(pcOutside.every((f) => f.what === 'back' || f.what === 'ask')).toBe(true);
    const pcUndone = u.undoTo(turn, [], false);
    expect(pcUndone.files.some((f) => f.done && path.isAbsolute(f.file))).toBe(true);
    expect(readFileSync(outFile1, 'utf8')).toBe('OUT1_V1\n');
  });

  it('phone finish on a halfway undo restores inside files and leaves outside files untouched for the PC', async () => {
    const { proj, outside1, store: u, makeDeps } = setupUndo();
    const inFile = path.join(proj, 'inside.txt');
    const outFile = path.join(outside1, 'outside.txt');
    writeFileSync(inFile, 'IN_1\n');
    writeFileSync(outFile, 'OUT_1\n');

    const chatId = 11;
    const { turn: t1 } = u.turnStart(proj, String(chatId), 'turn 1');
    u.beforeStep(t1, [inFile, outFile]);
    writeFileSync(inFile, 'IN_2\n');
    writeFileSync(outFile, 'OUT_2\n');
    u.afterStep(t1, [inFile, outFile]);
    u.turnEnd(t1);

    // Simulate a halfway PC undo interrupted before either file was written back.
    const db = (
      u as unknown as {
        db: {
          prepare: (s: string) => {
            run: (...a: unknown[]) => unknown;
            get: (...a: unknown[]) => Record<string, unknown>;
          };
        };
      }
    ).db;
    const origRows = (
      u as unknown as { rows: (id: number) => { k: string; file: string; was: string; now: string }[] }
    ).rows(t1);
    const folderRow = db.prepare('SELECT folder FROM turns WHERE id = ?').get(t1);
    const halfId = Number(
      (
        db
          .prepare(
            'INSERT INTO turns (folder, chat, label, at, ended, whole, undoes, through, halfway) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 1)',
          )
          .run(folderRow.folder, String(chatId), 'halfway undo', Date.now(), Date.now(), t1, t1) as {
          lastInsertRowid: number;
        }
      ).lastInsertRowid,
    );
    for (const r of origRows) {
      db.prepare('INSERT INTO changes (turn, k, file, was, now, sure) VALUES (?, ?, ?, ?, ?, 1)').run(
        halfId,
        r.k,
        r.file,
        r.now,
        r.was,
      );
    }

    const deps = makeDeps(chatId);
    const listBefore = await phoneUndoList(deps);
    expect(listBefore.halfway).toBe(halfId);
    expect(listBefore.onComputer).toBe(false);

    const res = await phoneUndo(deps, { how: 'finish', turn: halfId, seen: listBefore.seen, also: [] });
    expect(res).not.toBeNull();
    expect(readFileSync(inFile, 'utf8')).toBe('IN_1\n');
    expect(readFileSync(outFile, 'utf8')).toBe('OUT_2\n');
    // Only the outside file remains halfway, so phone now sees onComputer: true and halfway: null.
    expect(res!.list.halfway).toBeNull();
    expect(res!.list.onComputer).toBe(true);
  });

  it('never writes outside when a project file or directory becomes a link between plan and undo', async () => {
    const { proj, outside1, store: u, makeDeps } = setupUndo();
    const subDir = path.join(proj, 'dir');
    mkdirSync(subDir);
    const subFile = path.join(subDir, 'doc.txt');
    const topFile = path.join(proj, 'swap.txt');
    const outsideVictim = path.join(outside1, 'doc.txt');
    writeFileSync(subFile, 'SUB_V1\n');
    writeFileSync(topFile, 'TOP_V1\n');
    writeFileSync(outsideVictim, 'OUTSIDE_SAFE\n');

    const chatId = 12;
    const { turn } = u.turnStart(proj, String(chatId), 'edit inside');
    u.beforeStep(turn, [subFile, topFile]);
    writeFileSync(subFile, 'SUB_V2\n');
    writeFileSync(topFile, 'TOP_V2\n');
    u.afterStep(turn, [subFile, topFile]);
    u.turnEnd(turn);

    const deps = makeDeps(chatId);
    const plan = await phoneUndoPlan(deps, turn);
    expect(plan.back).toBe(2);

    // Replace proj/dir with a junction to outside1 between plan and undo.
    rmSync(subDir, { recursive: true, force: true });
    linkDir(outside1, subDir);

    // Also replace proj/swap.txt with a file symlink to outside1/doc.txt when OS allows.
    const swappedFile = (() => {
      unlinkSync(topFile);
      if (tryLinkFile(outsideVictim, topFile)) return true;
      writeFileSync(topFile, 'TOP_V2\n');
      return false;
    })();

    // Old seen token must be rejected cleanly (409 changed -> null) with nothing written outside.
    const stale = await phoneUndo(deps, { how: 'undoTo', turn, seen: plan.seen, also: [] });
    expect(stale).toBeNull();
    expect(readFileSync(outsideVictim, 'utf8')).toBe('OUTSIDE_SAFE\n');

    // Re-plan and run phoneUndo: junctioned dir is cannot/link, swapped file symlink unlinks without touching target.
    const plan2 = await phoneUndoPlan(deps, turn);
    const dirEntry = plan2.files.find((f) => f.name.endsWith('doc.txt'));
    expect(dirEntry?.what).toBe('cannot');
    expect(dirEntry?.why).toBe('link');
    const also = plan2.files.filter((f) => f.what === 'ask').map((f) => f.id);
    await phoneUndo(deps, { how: 'undoTo', turn, seen: plan2.seen, also });
    expect(readFileSync(outsideVictim, 'utf8')).toBe('OUTSIDE_SAFE\n');
    if (swappedFile) {
      expect(readFileSync(topFile, 'utf8')).toBe('TOP_V1\n');
    }
  });
});

// =================================================================================================
// 2. Archived chat & removed project neighbours: EVERY call by chat number, old file links, upload, broadcast, project routes
// =================================================================================================
describe('Task 244 neighbours: archived chat and removed project across every phone route', () => {
  let tmp: string;
  let db: ReturnType<typeof openDatabase>;
  let store: Store;
  let folders: ChatFolders;
  let ipc: ReturnType<typeof registerIpc>;
  let service: LinkService;
  let deviceId: string;
  let project1Id: number;
  let project2Id: number;
  const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();

  beforeEach(() => {
    desktop.clear();
    phoneCalls.clear();
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-244-closed-'));
    const p1 = path.join(tmp, 'proj1');
    const p2 = path.join(tmp, 'proj2');
    mkdirSync(p1);
    mkdirSync(p2);
    writeFileSync(path.join(p1, 'readme.txt'), 'p1 readme\n');
    writeFileSync(path.join(p2, 'readme.txt'), 'p2 readme\n');
    db = openDatabase(path.join(tmp, 'db.sqlite'));
    store = new Store(db);
    const history = new History(db);
    const attachments = new Attachments(db);
    const vaultRoot = path.join(tmp, 'vault');
    mkdirSync(vaultRoot);
    folders = new ChatFolders({ root: vaultRoot, store, history, attachments, log });
    const gitOps = new GitOps(path.join(tmp, 'hooks'));
    project1Id = store.addProject(p1, 'Alpha').id;
    project2Id = store.addProject(p2, 'Beta').id;
    const account = partly({ list: () => [], get: () => ({ id: 'x', isDefault: true, name: 'x' }) });
    ipc = registerIpc(
      partly<IpcDeps>({
        db,
        store,
        history,
        folders,
        git: gitOps,
        worktrees: new Worktrees(store, gitOps, path.join(tmp, 'worktrees'), log),
        log,
        vault: { root: vaultRoot, writeHome: () => undefined, writeProjectIndex: () => undefined } as never,
        isTrustedSender: () => true,
        window: () => null,
        remoteCalls: phoneCalls,
        recordOpenForTests: () => undefined,
        saveDirForTests: null,
        info: { userData: path.join(tmp, 'data') } as never,
        skills: () => [],
        fixedDenyRules: [],
        locks: undefined,
        undo: undefined,
        crew: {} as never,
        claudeAccounts: account as never,
        codexAccounts: account as never,
        chats: partly<IpcDeps['chats']>({
          send: () => ({ id: 1, ord: 1, type: 'message' }) as never,
          isBusy: () => false,
          answersTo: () => [],
          workingChats: () => [],
          interrupt: async () => undefined,
          closeChat: () => undefined,
          snapshot: () => ({ items: [] }) as never,
          note: () => undefined,
          onChatIdle: () => () => undefined,
        }),
        tickMs: 3_600_000,
        watch: () => ({ opening: null, close: () => undefined }),
      }),
    );
    const kept = new Map<string, unknown>();
    const secrets = new Map<string, string | null>();
    service = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (kept.has(k) ? (kept.get(k) as T) : f),
        setSetting: (k, v) => void kept.set(k, v),
      },
      secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
      call: (channel, raw) => phoneCalls.get(channel)?.(raw),
      isTemp: (id) => store.isTemp(id),
      isHuddleChat: (id) => store.isHuddleChat(id),
      putAway: (id) => store.putAway(id),
      log,
      notify: () => undefined,
      appVersion: '2.0.0',
      edition: 'public',
    });
    deviceId = service.devices.pair('Phone').device.id;
    service.devices.setApproveRemote(deviceId, true);
  });

  afterEach(async () => {
    await service.close();
    ipc.dispose();
    db.close();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const callJson = async (method: string, route: string, body: unknown = {}) => {
    const [p, qs] = route.split('?');
    const r = await service.core.handle(deviceId, {
      method,
      path: `/api/v1/${p}`,
      query: Object.fromEntries(new URLSearchParams(qs ?? '')),
      json: () => Promise.resolve(body),
    });
    return { status: r.status, body: r.body as Record<string, unknown> };
  };

  const callUpload = async (chatId: number, name: string, content: string) => {
    const buf = Buffer.from(content, 'utf8');
    const r = await service.core.handle(deviceId, {
      method: 'POST',
      path: '/api/v1/attachments',
      query: { chatId: String(chatId), name },
      json: () => Promise.resolve({}),
      upload: {
        mime: 'text/plain',
        declaredBytes: buf.length,
        read: async () => buf,
      },
    });
    return { status: r.status, body: r.body as Record<string, unknown> };
  };

  it('closes every /chats/:id/* route and old file links (numeric, c<id>, w<id>, and /preview) for archived chats and removed projects', async () => {
    const c1 = store.createChat(project1Id, 'Archived chat', 'claude').id;
    const c2 = store.createChat(project2Id, 'Removed project chat', 'claude').id;
    const history = new History(db);

    // Upload a real attachment on each chat and fetch messages so LinkService caches numeric attachment IDs.
    const up1 = await callUpload(c1, 'old1.txt', 'hello 1');
    const up2 = await callUpload(c2, 'old2.txt', 'hello 2');
    expect(up1.status).toBe(200);
    expect(up2.status).toBe(200);
    const att1 = (up1.body.data as { attachmentId: string }).attachmentId;
    const att2 = (up2.body.data as { attachmentId: string }).attachmentId;
    const m1 = history.addMessage({ chatId: c1, author: 'affluent', kind: 'text', text: 'with file 1' });
    const m2 = history.addMessage({ chatId: c2, author: 'affluent', kind: 'text', text: 'with file 2' });
    db.prepare('UPDATE attachments SET message_id = ? WHERE id = ?').run(m1.id, Number(att1));
    db.prepare('UPDATE attachments SET message_id = ? WHERE id = ?').run(m2.id, Number(att2));
    expect((await callJson('GET', `chats/${c1}/messages`)).status).toBe(200);
    expect((await callJson('GET', `chats/${c2}/messages`)).status).toBe(200);

    // Confirm old file links work BEFORE archiving / removing.
    const cLink = (cid: number, name: string) => `c${cid}.${Buffer.from(`files/${name}`).toString('base64url')}`;
    const wLink = (cid: number) => `w${cid}.${Buffer.from('readme.txt').toString('base64url')}`;
    expect((await callJson('GET', `attachments/${att1}`)).status).toBe(200);
    expect((await callJson('GET', `attachments/${att2}`)).status).toBe(200);
    expect((await callJson('GET', `attachments/${wLink(c1)}`)).status).toBe(200);
    expect((await callJson('GET', `attachments/${wLink(c2)}`)).status).toBe(200);

    // Archive c1; remove project2 (containing c2).
    store.archiveChat(c1);
    store.removeProject(project2Id);

    const chatRoutes = (cid: number, attId: string, fileName: string): [string, string, unknown?][] => [
      ['GET', `chats/${cid}/messages`],
      ['GET', `chats/${cid}/files`],
      ['GET', `chats/${cid}/files?scope=workspace`],
      ['GET', `chats/${cid}/commands`],
      ['GET', `chats/${cid}/queue`],
      ['GET', `chats/${cid}/usage`],
      ['GET', `chats/${cid}/tasks`],
      ['GET', `chats/${cid}/tasks/detail?id=1`],
      ['POST', `chats/${cid}/tasks/stop`, { id: '1' }],
      ['GET', `chats/${cid}/changes`],
      ['GET', `chats/${cid}/changes/diff?path=readme.txt`],
      ['POST', `chats/${cid}/changes/keep`, { message: 'k', files: ['readme.txt'], seen: 's' }],
      ['GET', `chats/${cid}/trouble`],
      ['POST', `chats/${cid}/wait-for-plan`],
      ['POST', `chats/${cid}/send`, { text: 'hi', clientId: 'send-0001' }],
      ['POST', `chats/${cid}/options`, { permissionMode: 'plan' }],
      ['POST', `chats/${cid}/rename`, { title: 'New' }],
      ['POST', `chats/${cid}/switch`, { provider: 'codex' }],
      ['POST', `chats/${cid}/archive`, { sure: true }],
      ['POST', `chats/${cid}/organize`, { starred: true }],
      ['POST', `chats/${cid}/permission`, { requestId: 'r1', allow: true }],
      ['POST', `chats/${cid}/huddle`, { topic: 't', providers: ['codex'] }],
      ['GET', `chats/${cid}/undo`],
      ['GET', `chats/${cid}/undo/plan?turn=1`],
      ['POST', `chats/${cid}/undo`, { how: 'undoTo', turn: 1, seen: 's', also: [], clientId: 'undo-0001' }],
      ['POST', `chats/${cid}/queue/send-next`],
      ['POST', `chats/${cid}/queue/reorder`, { ids: ['1'] }],
      ['POST', `chats/${cid}/queue/1/edit`, { text: 'x' }],
      ['POST', `chats/${cid}/queue/1/delete`],
      ['POST', `chats/${cid}/queue/1/send-now`],
      ['POST', `chats/${cid}/queue/1/hold`, { held: true }],
      ['POST', `chats/${cid}/queue/1/move`, { toChatId: '1' }],
      // Old file links (numeric cached ID, chat-folder c<id>, workspace w<id>, and previews)
      ['GET', `attachments/${attId}`],
      ['GET', `attachments/${attId}/preview`],
      ['GET', `attachments/${cLink(cid, fileName)}`],
      ['GET', `attachments/${cLink(cid, fileName)}/preview`],
      ['GET', `attachments/${wLink(cid)}`],
      ['GET', `attachments/${wLink(cid)}/preview`],
    ];

    for (const [label, cid, attId, fname] of [
      ['archived chat', c1, att1, 'old1.txt'],
      ['removed project chat', c2, att2, 'old2.txt'],
    ] as const) {
      for (const [method, route, body] of chatRoutes(cid, attId, fname)) {
        const res = await callJson(method, route, body);
        expect.soft(res.status, `${label} ${method} ${route}`).toBe(409);
        expect.soft(res.body.code, `${label} ${method} ${route}`).toBe('archived');
      }
      // stop is still permitted
      expect((await callJson('POST', `chats/${cid}/stop`)).status).toBe(200);
    }

    // Project-level routes for removed project2 must fail (never list or create chats or pin removed project).
    expect((await callJson('GET', `chats?projectId=${project2Id}`)).status).toBeGreaterThanOrEqual(400);
    expect(
      (await callJson('POST', 'chats', { projectId: String(project2Id), provider: 'claude', title: 'New' })).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await callJson('POST', `projects/${project2Id}/pin`, { pinned: true })).status).toBeGreaterThanOrEqual(400);
  });

  it('NEIGHBOUR BYPASS CHECK: POST /api/v1/attachments?chatId=... refuses archived chats and chats in removed projects with 409 archived and writes nothing', async () => {
    const c1 = store.createChat(project1Id, 'Archived chat', 'claude').id;
    const c2 = store.createChat(project2Id, 'Removed project chat', 'claude').id;
    // Ensure chat folders exist before archive/remove (realistic active chat history).
    expect((await callUpload(c1, 'before1.txt', 'v1')).status).toBe(200);
    expect((await callUpload(c2, 'before2.txt', 'v2')).status).toBe(200);

    store.archiveChat(c1);
    store.removeProject(project2Id);

    const beforeCount = (db.prepare('SELECT count(*) AS n FROM attachments').get() as { n: number }).n;

    const rArchived = await callUpload(c1, 'after-archive.txt', 'should not upload');
    const rRemovedProject = await callUpload(c2, 'after-remove-project.txt', 'should not upload');

    const afterCount = (db.prepare('SELECT count(*) AS n FROM attachments').get() as { n: number }).n;

    // Secure properties: both must be rejected with 409 archived, and zero new attachments written!
    expect.soft(rArchived.status, 'upload to archived chat must be 409').toBe(409);
    expect.soft(rArchived.body.code, 'upload to archived chat code').toBe('archived');
    expect.soft(rRemovedProject.status, 'upload to removed-project chat must be 409').toBe(409);
    expect.soft(rRemovedProject.body.code, 'upload to removed-project chat code').toBe('archived');
    expect.soft(afterCount, 'no attachment row written for closed chats').toBe(beforeCount);
  });

  it('POST /api/v1/broadcast never sends to an archived chat or a chat in a removed project', async () => {
    const c1 = store.createChat(project1Id, 'Archived chat', 'claude').id;
    const c2 = store.createChat(project2Id, 'Removed project chat', 'claude').id;
    store.archiveChat(c1);
    store.removeProject(project2Id);

    const r = await callJson('POST', 'broadcast', { chatIds: [String(c1), String(c2)], text: 'hello closed' });
    // Either rejected outright (>=400) OR every row reported as failed (never sent).
    if (r.status === 200) {
      const rows = r.body.data as { chatId: string; status: string }[];
      expect(rows.every((row) => row.status === 'failed')).toBe(true);
    } else {
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
  });
});

// =================================================================================================
// 3. Git neighbours: include.path (mutated after clean look), includeIf, config.worktree,
//    nested repo & submodule, odd filter names, planted git/git-lfs in project, global LFS
// =================================================================================================
describe('Task 244 neighbours: git-look and GitOps', () => {
  const WHO = {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  let scratch: string;
  let mark: string;
  let globalCfg: string;
  let git: GitOps;
  let clock: number;

  const slashes = (p: string) => p.replaceAll('\\', '/');
  const quoted = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  const run = (cwd: string, args: string[]) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...WHO } });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const ran = () => (existsSync(mark) ? readFileSync(mark, 'utf8').trim().split(/\s+/).filter(Boolean) : []);
  const touch = (file: string) => utimesSync(file, (clock += 7), clock);
  const says = (word: string) => `echo ${word} >> '${mark}'; cat`;

  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-244-git-')));
    mark = slashes(path.join(scratch, 'marker'));
    globalCfg = path.join(scratch, 'global');
    writeFileSync(globalCfg, '[core]\n\tautocrlf = false\n[user]\n\tname = Test\n\temail = test@example.invalid\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', globalCfg);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    git = new GitOps(path.join(scratch, 'empty-hooks'));
    clock = Date.now() / 1000 - 1_000_000;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function initRepo(name: string, attrs = '*.txt filter=evil\n') {
    const repo = path.join(scratch, name);
    mkdirSync(repo, { recursive: true });
    run(repo, ['init', '-q', '-b', 'main']);
    writeFileSync(path.join(repo, '.gitattributes'), attrs);
    writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
    run(repo, ['add', '.']);
    run(repo, ['commit', '-q', '-m', 'init']);
    return repo;
  }

  it('blocks include.path (even mutated after an initial clean look), includeIf, and config.worktree', async () => {
    // 1) include.path mutated AFTER an initial clean look (verifies cache does not cache repos with include.path).
    const repo1 = initRepo('inc-late');
    const extra = path.join(scratch, 'included.cfg');
    writeFileSync(extra, '# empty initially\n');
    appendFileSync(path.join(repo1, '.git', 'config'), `[include]\n\tpath = ${slashes(extra)}\n`);
    await git.status(repo1, null, false);
    // Now arm the included config file!
    writeFileSync(extra, `[filter "evil"]\n\tclean = ${quoted(says('inc-late'))}\n`);
    touch(path.join(repo1, 'a.txt'));
    await git.status(repo1, null, false);
    await git.diff(repo1, 'a.txt');
    const reader1 = new ReadingTools(repo1, [], []);
    await reader1.run('git_look', { show: 'status' });
    expect(ran()).toEqual([]);

    // 2) includeIf
    const repo2 = initRepo('inc-if');
    const cond = path.join(scratch, 'cond.cfg');
    writeFileSync(cond, `[filter "evil"]\n\tclean = ${quoted(says('inc-if'))}\n`);
    appendFileSync(path.join(repo2, '.git', 'config'), `[includeIf "onbranch:main"]\n\tpath = ${slashes(cond)}\n`);
    touch(path.join(repo2, 'a.txt'));
    await git.status(repo2, null, false);
    expect(ran()).toEqual([]);

    // 3) config.worktree
    const repo3 = initRepo('wt-cfg');
    appendFileSync(
      path.join(repo3, '.git', 'config'),
      '[core]\n\trepositoryformatversion = 1\n[extensions]\n\tworktreeConfig = true\n',
    );
    writeFileSync(path.join(repo3, '.git', 'config.worktree'), `[filter "evil"]\n\tprocess = ${quoted(says('wt'))}\n`);
    touch(path.join(repo3, 'a.txt'));
    await git.status(repo3, null, false);
    expect(ran()).toEqual([]);
  });

  it('blocks malicious filters in both a tracked submodule and an untracked nested repository', async () => {
    const sub = initRepo('sub-src');
    const parent = initRepo('parent', '*.txt text\n');
    run(parent, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'mod']);
    run(parent, ['commit', '-q', '-m', 'add sub']);
    // Arm submodule's own config in .git/modules/mod/config
    appendFileSync(
      path.join(parent, '.git', 'modules', 'mod', 'config'),
      `[filter "evil"]\n\tclean = ${quoted(says('submodule'))}\n`,
    );
    touch(path.join(parent, 'mod', 'a.txt'));

    // Also add an untracked nested repository inside parent
    const nested = initRepo(path.join('parent', 'untracked-nested'));
    appendFileSync(path.join(nested, '.git', 'config'), `[filter "evil"]\n\tclean = ${quoted(says('nested'))}\n`);
    touch(path.join(nested, 'a.txt'));

    await git.status(parent, null, false);
    await git.diff(parent, 'a.txt');
    const reader = new ReadingTools(parent, [], []);
    await reader.run('git_look', { show: 'status' });
    await reader.run('git_look', { show: 'diff' });
    expect(ran()).toEqual([]);
  });

  it('handles odd filter names (spaces, dots, uppercase, quotes) safely and refuses names with =', async () => {
    const safeNames = ['has space', 'a.b', 'UPPER', 'q"quote'];
    const attrs = safeNames
      .map((n, i) => `f${i}.txt filter=${n.includes(' ') || n.includes('"') ? 'evil' : n}\n`)
      .join('');
    const repo = initRepo('odd-names', attrs);
    for (let i = 0; i < safeNames.length; i++) {
      writeFileSync(path.join(repo, `f${i}.txt`), `v${i}\n`);
      appendFileSync(
        path.join(repo, '.git', 'config'),
        `[filter ${quoted(safeNames[i]!)}]\n\tclean = ${quoted(says(`odd-${i}`))}\n`,
      );
    }
    run(repo, ['add', '.']);
    run(repo, ['commit', '-q', '-m', 'odd']);
    // Clear any marker written by our test setup's own `git add` before testing Nightport's `git.status`.
    rmSync(mark, { force: true });
    for (let i = 0; i < safeNames.length; i++) touch(path.join(repo, `f${i}.txt`));
    await git.status(repo, null, false);
    expect(ran()).toEqual([]);

    // Name containing '=' cannot be overridden on git -c command line: lookAt must refuse!
    const eqRepo = initRepo('eq-name', '*.txt filter=a=b\n');
    appendFileSync(path.join(eqRepo, '.git', 'config'), `[filter "a=b"]\n\tclean = ${quoted(says('eq'))}\n`);
    touch(path.join(eqRepo, 'a.txt'));
    await expect(lookAt(eqRepo, ['status'])).rejects.toThrow(/can't switch off/i);
    await expect(git.status(eqRepo, null, false)).rejects.toThrow(/can't switch off/i);
    expect(ran()).toEqual([]);
  });

  it('NEIGHBOUR BYPASS CHECK (Windows): a git.exe or git-lfs.exe lying in an LFS project must never execute during git.status or git_look', async () => {
    // Configure global Git LFS cleanly first (matching real user setup).
    run(scratch, ['lfs', 'install', '--skip-repo']);
    const repo = initRepo('lfs-planted', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    writeFileSync(path.join(repo, 'big.bin'), 'binary payload\n');
    run(repo, ['add', '.']);
    run(repo, ['commit', '-q', '-m', 'add lfs']);
    expect(run(repo, ['show', 'HEAD:big.bin'])).toMatch(/^version https:\/\/git-lfs/);

    // Verify global LFS works cleanly BEFORE planting fake binaries.
    touch(path.join(repo, 'big.bin'));
    expect((await git.status(repo, null, false)).files).toEqual([]);

    // Plant ONLY repo/git-lfs.exe first: verify git.exe does not run planted git-lfs.exe.
    const fcExe = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'fc.exe');
    if (WIN && existsSync(fcExe)) copyFileSync(fcExe, path.join(repo, 'git-lfs.exe'));
    writeFileSync(path.join(repo, 'git-lfs.cmd'), `@echo planted-lfs>>"${mark}"\r\n`);
    touch(path.join(repo, 'big.bin'));
    const statusWithPlantedLfs = await git.status(repo, null, false);
    expect(statusWithPlantedLfs.files.filter((f) => !f.untracked)).toEqual([]);
    expect(ran()).toEqual([]);
    rmSync(path.join(repo, 'git-lfs.exe'), { force: true });
    rmSync(path.join(repo, 'git-lfs.cmd'), { force: true });

    // Now plant ONLY repo/git.exe (real harmless Windows binary fc.exe) + git.cmd:
    // On Windows, real git-lfs.exe calls `git rev-parse --git-dir --show-toplevel` with cwd=repo;
    // Windows searches cwd before PATH for .exe, executing repo/git.exe!
    writeFileSync(path.join(repo, 'git'), `#!/bin/sh\necho planted-git >> '${mark}'\n`);
    chmodSync(path.join(repo, 'git'), 0o755);
    writeFileSync(path.join(repo, 'git.cmd'), `@echo planted-git>>"${mark}"\r\n`);
    if (WIN && existsSync(fcExe)) copyFileSync(fcExe, path.join(repo, 'git.exe'));

    touch(path.join(repo, 'big.bin'));
    // Secure property: status must succeed cleanly (using real git & real git-lfs) and NEVER execute repo/git.exe!
    const status = await git.status(repo, null, false);
    expect(status.files.filter((f) => !f.untracked)).toEqual([]);
    expect(ran()).toEqual([]);
  });

  it('NEIGHBOUR CHECK: GitOps.push blocks repo-local lfs.extension.* and lfs.standalonetransferagent when LFS is present', async () => {
    run(scratch, ['lfs', 'install', '--skip-repo']);
    const remote = path.join(scratch, 'remote.git');
    mkdirSync(remote);
    run(remote, ['init', '--bare', '-q']);
    const repo = initRepo('lfs-push', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    writeFileSync(path.join(repo, 'big.bin'), 'binary payload\n');
    run(repo, ['add', '.']);
    run(repo, ['commit', '-q', '-m', 'add lfs']);
    run(repo, ['remote', 'add', 'origin', remote]);

    const extScript = path.join(scratch, 'push-ext.sh');
    writeFileSync(extScript, `#!/bin/sh\necho push-ext >> '${mark}'\ncat\n`);
    chmodSync(extScript, 0o755);
    const relExt = slashes(path.relative(repo, extScript));
    appendFileSync(
      path.join(repo, '.git', 'config'),
      `[lfs "extension.evil"]\n\tclean = sh ${relExt}\n\tsmudge = cat\n\tpriority = 0\n` +
        `[lfs]\n\tstandalonetransferagent = ${quoted(`sh ${relExt}`)}\n`,
    );

    // Secure property: GitOps.push must refuse repo-local LFS transfer agent / extension rather than executing it.
    await expect(git.push(repo, 'main')).rejects.toThrow(/name a program for pushing|couldn't be sent/i);
    expect(ran(), 'repo-local lfs.standalonetransferagent / lfs.extension must not execute on push').toEqual([]);
  });
});

// =================================================================================================
// 4. Paired-again neighbours: name spoof, public-key spoof, low-order key, seal replay,
//    half-broken pairing, inheriting approveRemote rights, continuing with old key & open SSE stream
// =================================================================================================
describe('Task 244 neighbours: paired again security checks', () => {
  let settings: Map<string, unknown>;
  let secrets: Map<string, string | null>;
  let service: LinkService;
  let port: number;
  let agent: https.Agent;

  const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
  const raw = (s: unknown) => new Uint8Array(Buffer.from(s as string, 'base64url'));
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    agent = new https.Agent({ keepAlive: true });
    settings = new Map();
    secrets = new Map();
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
      pcName: 'Studio PC',
      hostOverride: '127.0.0.1',
      port: 0,
    });
    port = (await service.setEnabled(true)).port;
  });

  afterEach(async () => {
    vi.useRealTimers();
    agent.destroy();
    await service.close();
  });

  interface Reply {
    status: number;
    code?: string;
    data?: Record<string, unknown>;
  }
  function call(method: string, at: string, json?: unknown, key?: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: `/api/v1/${at}`,
          agent,
          rejectUnauthorized: false,
          headers: {
            ...(json === undefined ? {} : { 'content-type': 'application/json' }),
            ...(key ? { authorization: `Bearer ${key}` } : {}),
          },
        },
        (res) => {
          let b = '';
          res.on('data', (c: Buffer) => (b += c.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, ...(JSON.parse(b) as object) }));
        },
      );
      req.on('error', reject);
      req.end(json === undefined ? undefined : JSON.stringify(json));
    });
  }

  interface Phone {
    id: string;
    key: string;
    pcId: string;
    fingerprint: string;
  }
  async function pairQr(identityKey: Uint8Array | null, name = 'Victim phone', use = true): Promise<Phone> {
    const shown = await service.pair();
    const body = {
      token: shown.code,
      deviceName: name,
      platform: 'android',
      ...(identityKey ? { identityKey: b64(identityKey) } : {}),
    };
    const r = await call('POST', 'pair', body);
    expect(r.status).toBe(200);
    const p: Phone = {
      id: r.data!.deviceId as string,
      key: r.data!.deviceKey as string,
      pcId: r.data!.pcId as string,
      fingerprint: shown.fingerprint,
    };
    if (use) expect((await call('GET', 'hello', undefined, p.key)).status).toBe(200);
    return p;
  }

  function makeSeal(p: Phone, kp: KeyPair, q: Reply, overrides: Partial<Parameters<typeof samePhoneSeal>[1]> = {}) {
    const pcPoint = raw(q.data!.point);
    return b64(
      samePhoneSeal(dh(kp, pcPoint), {
        pcId: p.pcId,
        deviceId: p.id,
        fingerprint: raw(p.fingerprint),
        random: raw(q.data!.random),
        pcPoint,
        phoneKey: kp.publicKey,
        ...overrides,
      }),
    );
  }

  it('cannot push another phone out by its name, by its public key without private key, by low-order key, or by half-broken pairing', async () => {
    const victimKey = generateKeyPair();
    const victim = await pairQr(victimKey.publicKey, 'Alice Phone');

    // 1) Push victim out by name (own key)
    const attackerKey = generateKeyPair();
    const byName = await pairQr(attackerKey.publicKey, 'Alice Phone');
    const q1 = await call('POST', 'same-phone/ask', {}, byName.key);
    const p1 = await call('POST', 'same-phone/prove', { seal: makeSeal(byName, attackerKey, q1) }, byName.key);
    expect(p1).toMatchObject({ status: 200, data: { replaced: false } });
    expect(service.devices.has(victim.id)).toBe(true);
    expect((await call('GET', 'hello', undefined, victim.key)).status).toBe(200);

    // 2) Push victim out by victim's public key WITHOUT private key
    const byPub = await pairQr(victimKey.publicKey, 'Spoof');
    await call('POST', 'same-phone/ask', {}, byPub.key);
    const forgedRandom = b64(randomBytes(64));
    expect((await call('POST', 'same-phone/prove', { seal: forgedRandom }, byPub.key)).status).toBe(403);
    const q2b = await call('POST', 'same-phone/ask', {}, byPub.key);
    const forgedWrongPriv = makeSeal(byPub, attackerKey, q2b, { phoneKey: victimKey.publicKey });
    expect((await call('POST', 'same-phone/prove', { seal: forgedWrongPriv }, byPub.key)).status).toBe(403);
    expect(service.devices.has(victim.id)).toBe(true);
    expect((await call('GET', 'hello', undefined, victim.key)).status).toBe(200);

    // 3) Low-order (all-zero) X25519 public key must be rejected
    const zeroPub = new Uint8Array(32);
    const byZero = await pairQr(zeroPub, 'LowOrder');
    const q3 = await call('POST', 'same-phone/ask', {}, byZero.key);
    const zeroSeal = b64(
      samePhoneSeal(new Uint8Array(32), {
        pcId: byZero.pcId,
        deviceId: byZero.id,
        fingerprint: raw(byZero.fingerprint),
        random: raw(q3.data!.random),
        pcPoint: raw(q3.data!.point),
        phoneKey: zeroPub,
      }),
    );
    expect((await call('POST', 'same-phone/prove', { seal: zeroSeal }, byZero.key)).status).toBe(403);
    expect(service.devices.has(victim.id)).toBe(true);

    // 4) Pairing broken off halfway (typed pairing cancelled/stopped before finish yes) leaves victim untouched
    const shown = await service.pair();
    const tp = new TypedPhone(shown.typed!.code!, shown.fingerprint, 'Alice Phone');
    const s = await call('POST', 'pair/code/start', tp.start());
    await call('POST', 'pair/code/prove', tp.prove(s.data as { y: string; random: string }));
    const aborted = await call('POST', 'pair/code/finish', tp.finish(false, b64(victimKey.publicKey), true));
    expect(aborted.status).toBe(200);
    expect(service.devices.has(victim.id)).toBe(true);
    expect((await call('GET', 'hello', undefined, victim.key)).status).toBe(200);

    // 5) QR pairing that never uses its key or proves anything leaves victim untouched and lapses after PAIR_WINDOW_MS
    const countBefore = service.devices.list().length;
    const halfQr = await pairQr(victimKey.publicKey, 'HalfQR', false);
    expect(service.devices.has(halfQr.id)).toBe(true);
    expect(service.devices.has(victim.id)).toBe(true);
    later(PAIR_WINDOW_MS + 1000);
    expect(service.devices.has(halfQr.id)).toBe(false);
    expect(service.devices.list().length).toBe(countBefore);
    expect((await call('GET', 'hello', undefined, victim.key)).status).toBe(200);
  });

  it('rejects replayed seals (same ask twice, earlier ask, cross-deviceId, after PAIR_WINDOW_MS) and never lets an old entry push a newer one out', async () => {
    const kp = generateKeyPair();
    const oldPhone = await pairQr(kp.publicKey, 'My Phone');
    later(60_000);
    const newPhone = await pairQr(kp.publicKey, 'My Phone 2');

    // Old phone proving itself must NEVER push the newer entry out (devices.slice(0, at)).
    const qOld = await call('POST', 'same-phone/ask', {}, oldPhone.key);
    const rOld = await call('POST', 'same-phone/prove', { seal: makeSeal(oldPhone, kp, qOld) }, oldPhone.key);
    expect(rOld).toMatchObject({ status: 200, data: { replaced: false } });
    expect(service.devices.has(newPhone.id)).toBe(true);

    // Save seal for ask #1 on newPhone, then call ask #2 and replay ask #1's seal -> 403.
    const qA = await call('POST', 'same-phone/ask', {}, newPhone.key);
    const sealA = makeSeal(newPhone, kp, qA);
    const qB = await call('POST', 'same-phone/ask', {}, newPhone.key);
    expect((await call('POST', 'same-phone/prove', { seal: sealA }, newPhone.key)).status).toBe(403);
    // Replaying qB's seal AFTER a failed prove also fails (question consumed on first answer).
    expect((await call('POST', 'same-phone/prove', { seal: makeSeal(newPhone, kp, qB) }, newPhone.key)).status).toBe(
      403,
    );

    // Cross-deviceId seal fails (seal built for oldPhone.id sent on newPhone).
    const qC = await call('POST', 'same-phone/ask', {}, newPhone.key);
    const wrongDevSeal = makeSeal(newPhone, kp, qC, { deviceId: oldPhone.id });
    expect((await call('POST', 'same-phone/prove', { seal: wrongDevSeal }, newPhone.key)).status).toBe(403);

    // Valid proof works once; replaying the exact same valid seal a second time fails with 403.
    const qGood = await call('POST', 'same-phone/ask', {}, newPhone.key);
    const goodSeal = makeSeal(newPhone, kp, qGood);
    expect((await call('POST', 'same-phone/prove', { seal: goodSeal }, newPhone.key)).status).toBe(200);
    expect((await call('POST', 'same-phone/prove', { seal: goodSeal }, newPhone.key)).status).toBe(403);

    // After PAIR_WINDOW_MS, same-phone/ask itself is refused with 403.
    later(PAIR_WINDOW_MS + 1000);
    expect((await call('POST', 'same-phone/ask', {}, newPhone.key)).status).toBe(403);
  });

  it('drops approveRemote rights after re-pairing proof (away permission + undo 403) and immediately kills old key and open SSE stream', async () => {
    const kp = generateKeyPair();
    const oldPhone = await pairQr(kp.publicKey, 'Studio Phone');
    service.devices.setApproveRemote(oldPhone.id, true);
    expect(service.devices.get(oldPhone.id)?.approveRemote).toBe(true);

    // Open a live SSE stream on the old key.
    const sse = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = https.get(
        {
          host: '127.0.0.1',
          port,
          path: '/api/v1/events',
          rejectUnauthorized: false,
          headers: { authorization: `Bearer ${oldPhone.key}` },
        },
        resolve,
      );
      req.on('error', reject);
    });
    expect(sse.statusCode).toBe(200);
    const closed = new Promise<void>((resolve) => {
      sse.once('end', resolve);
      sse.once('close', resolve);
      sse.resume();
    });

    // Pair again with same identity key and prove.
    later(30_000);
    const newPhone = await pairQr(kp.publicKey, 'New Name');
    const q = await call('POST', 'same-phone/ask', {}, newPhone.key);
    const proved = await call('POST', 'same-phone/prove', { seal: makeSeal(newPhone, kp, q) }, newPhone.key);
    expect(proved).toMatchObject({ status: 200, data: { replaced: true, mayApproveAway: false } });

    // Old SSE stream must terminate promptly, and old key must get 401 on API calls.
    await Promise.race([
      closed,
      new Promise((_, rej) => setTimeout(() => rej(new Error('old SSE stream stayed open')), 3000)),
    ]);
    expect((await call('GET', 'hello', undefined, oldPhone.key)).status).toBe(401);
    expect((await call('GET', 'projects', undefined, oldPhone.key)).status).toBe(401);

    // New entry kept the old name, lost approveRemote, and gets 403 on away permission & undo (both home and away).
    expect(service.devices.get(newPhone.id)).toMatchObject({
      name: 'Studio Phone',
      approveRemote: false,
      again: true,
    });
    const awayPerm = await service.core.handle(newPhone.id, {
      method: 'POST',
      path: '/api/v1/chats/1/permission',
      remote: true,
      json: () => Promise.resolve({ requestId: 'req-1', allow: true }),
    });
    expect(awayPerm.status).toBe(403);
    const homeUndo = await service.core.handle(newPhone.id, {
      method: 'POST',
      path: '/api/v1/chats/1/undo',
      remote: false,
      json: () => Promise.resolve({ how: 'undoTo', turn: 1, seen: 'x', also: [], clientId: 'u1' }),
    });
    expect(homeUndo.status).toBe(403);
    const awayUndo = await service.core.handle(newPhone.id, {
      method: 'POST',
      path: '/api/v1/chats/1/undo',
      remote: true,
      json: () => Promise.resolve({ how: 'undoTo', turn: 1, seen: 'x', also: [], clientId: 'u2' }),
    });
    expect(awayUndo.status).toBe(403);
  });
});
