import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import {
  Deliverables,
  MAX_PENDING_PER_CHAT,
  approvedMessage,
  changesNote,
  checkFiles,
  commitOf,
  playtestOf,
  submittedText,
  type NewDeliverable,
} from '../../electron/chat/deliverables';
import { CREW_TOOLS, CREW_TOOL_DEFS, PIPE_CREW_TOOLS, submitArgs, type CrewTools } from '../../electron/chat/crew';
import { ChatSeat } from '../../electron/chat/seat';
import { CrewBridge, crewRequest } from '../../electron/chat/crew-bridge';
import type { ChatEvent } from '../../electron/providers/types';
import { contract, parseInput } from '../../electron/ipc/contract';

// The review feed (Milestone 2): a chat hands work in with submit_for_review; it always starts pending
// and only the user decides it. A playtest attaches to the build it tested. Approve is not Allow.

let db: DatabaseSync;
let store: Store;
let projectId: number;
let chatId: number;
let otherChatId: number;
let tmp: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-deliv-'));
  projectId = store.addProject(path.join(tmp, 'repo'), 'Stack Market').id;
  chatId = store.createChat(projectId, 'Builder', 'codex').id;
  otherChatId = store.createChat(projectId, 'Lead', 'claude').id;
});

afterEach(() => {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

const base = (over: Partial<NewDeliverable> = {}): NewDeliverable => ({
  projectId,
  chatId,
  kind: 'build',
  title: 'Slice build: crates stack and sell',
  summary: 'Press Play.',
  files: [],
  commitSha: '3f9a2c1',
  branch: 'nightport/builder',
  checks: null,
  ...over,
});

const play = {
  checks: [
    { name: 'Both players joined', passed: true, detail: null },
    { name: 'Restart keeps coins', passed: false, detail: 'Coins reset' },
  ],
  consoleErrors: 1,
  consoleWarnings: 2,
  firstError: 'Shop:12: attempt to index nil',
  players: 2,
  screenshot: null,
  tools: { studio: '1.0' },
};

describe('the deliverables store', () => {
  it('a new deliverable always starts pending, with its project, chat and model', () => {
    const d = new Deliverables(db).create(base());
    expect(d).toMatchObject({
      status: 'pending',
      reviewerNote: null,
      projectName: 'Stack Market',
      chatTitle: 'Builder',
      provider: 'codex',
      kind: 'build',
      commitSha: '3f9a2c1',
      branch: 'nightport/builder',
      checks: null,
    });
    // The table itself refuses any other status, and starts each row pending.
    expect(() => db.prepare("UPDATE deliverables SET status = 'published' WHERE id = ?").run(d.id)).toThrow();
  });

  it('lists newest first, filtered by project, status and chat', () => {
    const r = new Deliverables(db);
    const a = r.create(base({ title: 'first' }));
    const b = r.create(base({ title: 'second', chatId: otherChatId, kind: 'design_doc', commitSha: null }));
    const other = store.addProject(path.join(tmp, 'ferry'), 'Lantern Ferry').id;
    const otherChat = store.createChat(other, 'Lead', 'claude').id;
    const c = r.create(base({ title: 'third', projectId: other, chatId: otherChat }));
    r.decide(a.id, 'approved');
    expect(r.list().map((d) => d.id)).toEqual([c.id, b.id, a.id]);
    expect(r.list({ projectId }).map((d) => d.id)).toEqual([b.id, a.id]);
    expect(r.list({ status: 'pending' }).map((d) => d.id)).toEqual([c.id, b.id]);
    expect(r.list({ chatId: otherChatId }).map((d) => d.id)).toEqual([b.id]);
    expect(r.waitingCount()).toBe(2);
  });

  it('approve records the OK and an optional note; changes asked needs a note; each decides once', () => {
    const r = new Deliverables(db);
    const a = r.create(base());
    expect(r.decide(a.id, 'approved', '  Looks right.  ')).toMatchObject({
      status: 'approved',
      reviewerNote: 'Looks right.',
    });
    expect(() => r.decide(a.id, 'changes_asked', 'More crates')).toThrow('already approved');
    const b = r.create(base());
    expect(() => r.decide(b.id, 'changes_asked', '   ')).toThrow('Say what should change');
    expect(r.decide(b.id, 'changes_asked', 'Make crates stack to 20.')).toMatchObject({
      status: 'changes_asked',
      reviewerNote: 'Make crates stack to 20.',
    });
    expect(() => r.decide(b.id, 'approved')).toThrow('already sent back');
    expect(() => r.decide(9999, 'approved')).toThrow('no longer exists');
  });

  it('a playtest attaches to its build (no new row, verdict kept); failed checks stay after approval', () => {
    const r = new Deliverables(db);
    const d = r.create(base());
    r.decide(d.id, 'approved');
    const after = r.attachPlaytest(d.id, play, new Date('2026-12-08T20:00:00Z'));
    expect(r.list()).toHaveLength(1);
    expect(after.status).toBe('approved');
    expect(after.checks).toMatchObject({ consoleErrors: 1, consoleWarnings: 2, players: 2, at: '2026-12-08 20:00:00' });
    expect(after.checks!.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual(['Restart keeps coins']);
    // A design doc has no playtest.
    const doc = r.create(base({ kind: 'design_doc', commitSha: null }));
    expect(() => r.attachPlaytest(doc.id, play)).toThrow('attaches to a build');
  });

  it(`holds up to ${MAX_PENDING_PER_CHAT} waiting per chat`, () => {
    const r = new Deliverables(db);
    for (let i = 0; i < MAX_PENDING_PER_CHAT; i++) r.create(base({ title: `b${i}` }));
    expect(() => r.create(base())).toThrow(`already has ${MAX_PENDING_PER_CHAT} deliverables waiting`);
    // Another chat is unaffected.
    expect(r.create(base({ chatId: otherChatId })).status).toBe('pending');
  });

  it('wait out of sight while their chat is archived, and go with it when it is deleted forever', () => {
    const r = new Deliverables(db);
    const d = r.create(base());
    store.archiveChat(chatId);
    expect(r.list()).toEqual([]);
    expect(r.waitingCount()).toBe(0);
    expect(r.get(d.id).status).toBe('pending');
    store.deleteChatForever(chatId);
    expect(() => r.get(d.id)).toThrow('no longer exists');
  });
});

describe('what a deliverable points at', () => {
  it('files: relative to the working folder, inside the roots, existing; duplicates go', () => {
    const repo = path.join(tmp, 'repo');
    const own = path.join(tmp, 'chat-folder');
    mkdirSync(path.join(repo, 'docs'), { recursive: true });
    mkdirSync(path.join(own, 'artifacts'), { recursive: true });
    writeFileSync(path.join(repo, 'docs', 'design.md'), '# Doc');
    writeFileSync(path.join(own, 'artifacts', 'shot.png'), 'png');
    writeFileSync(path.join(tmp, 'outside.txt'), 'no');
    const roots = [repo, own];
    expect(
      checkFiles(['docs/design.md', path.join(own, 'artifacts', 'shot.png'), 'docs/../docs/design.md'], repo, roots),
    ).toEqual([path.join(repo, 'docs', 'design.md'), path.join(own, 'artifacts', 'shot.png')]);
    expect(() => checkFiles(['../outside.txt'], repo, roots)).toThrow('outside this chat');
    expect(() => checkFiles([path.join(tmp, 'outside.txt')], repo, roots)).toThrow('outside this chat');
    expect(() => checkFiles(['docs/missing.md'], repo, roots)).toThrow("isn't a file on disk");
    expect(() => checkFiles(['docs'], repo, roots)).toThrow("isn't a file on disk");
    expect(() => checkFiles(Array(51).fill('docs/design.md'), repo, roots)).toThrow('At most 50');
  });

  it('commit: 7 to 64 hex digits, lowercased', () => {
    expect(commitOf(undefined)).toBeNull();
    expect(commitOf('3F9A2C1')).toBe('3f9a2c1');
    expect(() => commitOf('3f9a')).toThrow('commit must be');
    expect(() => commitOf('main; rm -rf /')).toThrow('commit must be');
  });

  it('playtest: named checks with a pass or fail, counts as whole numbers', () => {
    expect(playtestOf({ checks: [{ name: ' Joined ', passed: true, detail: ' ' }], players: 2 })).toEqual({
      checks: [{ name: 'Joined', passed: true, detail: null }],
      consoleErrors: null,
      consoleWarnings: null,
      firstError: null,
      players: 2,
      screenshot: null,
      tools: {},
    });
    expect(() => playtestOf({ checks: 'all good' })).toThrow('checks must be');
    expect(() => playtestOf({ checks: [{ name: 'x' }] })).toThrow('passed: true or false');
    expect(() => playtestOf({ checks: [], consoleErrors: -1 })).toThrow('consoleErrors');
    expect(() => playtestOf({ checks: [], players: 101 })).toThrow('players');
  });
});

describe('submit_for_review, the crew tool', () => {
  it('is on the pipe and in the tool server list, and its arguments are checked', () => {
    expect(PIPE_CREW_TOOLS).toContain('submit_for_review');
    expect(CREW_TOOLS.review).toBe('mcp__switchboard__submit_for_review');
    const def = CREW_TOOL_DEFS.find((t) => t.name === 'submit_for_review')!;
    expect(def.inputSchema.required).toEqual(['kind', 'title']);
    // There is no status or verdict among its inputs.
    expect(Object.keys(def.inputSchema.properties)).not.toContain('status');
    expect(() => submitArgs({ kind: 'game', title: 'x' })).toThrow('kind must be');
    expect(() => submitArgs({ kind: 'build', title: ' ' })).toThrow('title must be');
    expect(() => submitArgs({ kind: 'design_doc', title: 'Doc', playtest: { checks: [] } })).toThrow(
      'Only a build carries a playtest',
    );
  });

  it('never carries a verdict a model sends', () => {
    const a = submitArgs({ kind: 'build', title: '  Slice   build ', status: 'approved', verdict: 'approved' });
    expect(a).toEqual({ kind: 'build', title: 'Slice build', summary: '', files: [] });
    expect(a).not.toHaveProperty('status');
  });

  it('over the pipe it runs without a card, as this chat', async () => {
    const bridge = new CrewBridge();
    await bridge.start();
    const events: ChatEvent[] = [];
    const got: { from: number; title: string }[] = [];
    const tools: CrewTools = {
      list: async () => '',
      usage: async () => '',
      remind: () => '',
      schedule: () => '',
      rename: () => '',
      queue: () => '',
      message: async () => '',
      startHelper: async () => '',
      startHuddle: () => '',
      submitForReview: async (from, a) => {
        got.push({ from, title: a.title });
        return 'Handed in';
      },
    };
    const seat = new ChatSeat({ bridge, link: { tools } }, 42, (e) => events.push(e));
    try {
      const key = seat.register();
      const r = await crewRequest(bridge.address, key, 'submit_for_review', {
        kind: 'design_doc',
        title: 'Design doc: Stack Market',
        status: 'approved',
      });
      expect(r).toMatchObject({ ok: true, text: 'Handed in' });
      expect(got).toEqual([{ from: 42, title: 'Design doc: Stack Market' }]);
      expect(events.filter((e) => e.kind === 'permission')).toEqual([]);
    } finally {
      seat.close();
      bridge.close();
    }
  });
});

/** The two long dash characters, by code so no file holds them. */
const LONG_DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe('what the chat hears', () => {
  it('approval is an OK on the work only, never an allow; changes come as the user words', () => {
    const r = new Deliverables(db);
    const d = r.decide(r.create(base()).id, 'approved', 'Ship it to me for a play.');
    const m = approvedMessage(d);
    expect(m).toContain(`the user approved your build "Slice build: crates stack and sell" (deliverable ${d.id})`);
    expect(m).toContain('it allows no tool, upload, publish or merge');
    expect(m).toContain('any card still waiting in this chat still needs its own answer');
    expect(m).toContain("the user's note with it:\nShip it to me for a play.");
    const c = r.decide(r.create(base({ kind: 'design_doc' })).id, 'changes_asked', 'Cut the boats.');
    expect(changesNote(c)).toBe(
      `the user asked for changes on the design doc "Slice build: crates stack and sell" (deliverable ${c.id}); their note follows as their message.`,
    );
    expect(submittedText(r.create(base()))).toContain("is in the user's review feed, waiting");
  });

  it('no dashes of the long kinds in anything it says', () => {
    const r = new Deliverables(db);
    const d = r.decide(r.create(base()).id, 'approved');
    for (const t of [approvedMessage(d), changesNote(d), submittedText(d)]) expect(t).not.toMatch(LONG_DASHES);
  });
});

describe('the deliverables IPC channels', () => {
  it('exist with checked input; Ask for changes needs a note; a verdict cannot be sent as input', () => {
    for (const ch of [
      'deliverables:list',
      'deliverables:get',
      'deliverables:approve',
      'deliverables:requestChanges',
      'deliverables:attachPlaytest',
      'deliverables:pendingCards',
      'deliverables:answeredCards',
    ])
      expect(Object.keys(contract)).toContain(ch);
    expect(parseInput('deliverables:list', { status: 'pending', projectId: 1 }).success).toBe(true);
    expect(parseInput('deliverables:list', { status: 'published' }).success).toBe(false);
    expect(parseInput('deliverables:approve', { id: 1 }).success).toBe(true);
    expect(parseInput('deliverables:approve', { id: 1, allow: true }).success).toBe(false);
    expect(parseInput('deliverables:requestChanges', { id: 1, note: '  ' }).success).toBe(false);
    expect(parseInput('deliverables:requestChanges', { id: 1, note: 'More crates.' }).success).toBe(true);
    expect(
      parseInput('deliverables:attachPlaytest', { id: 1, checks: [{ name: 'Joined', passed: true }], players: 2 })
        .success,
    ).toBe(true);
    expect(parseInput('deliverables:attachPlaytest', { id: 1, checks: [], status: 'approved' }).success).toBe(false);
    expect(parseInput('deliverables:pendingCards', undefined).success).toBe(true);
  });
});
