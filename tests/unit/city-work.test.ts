import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { cityWork } from '../../electron/city-work';
import type { ProviderId } from '../../electron/shared/types';

// What the City draws: every chat with its project, its size and its real links, never what was said.

describe("the City's feed", () => {
  let db: DatabaseSync;
  let store: Store;
  let a: number;
  let b: number;
  const chat = (projectId: number, title: string, provider: ProviderId, created = '2026-11-01 10:00:00') =>
    Number(
      db
        .prepare('INSERT INTO chats (project_id, title, provider, created_at) VALUES (?, ?, ?, ?)')
        .run(projectId, title, provider, created).lastInsertRowid,
    );
  const say = (chatId: number, text: string, at = '2026-11-02 10:00:00', kind = 'text') =>
    db
      .prepare('INSERT INTO messages (chat_id, author, kind, text, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(chatId, 'affluent', kind, text, at);

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new Store(db);
    a = store.addProject('C:\\code\\alpha', 'Alpha').id;
    b = store.addProject('C:\\code\\beta', 'Beta').id;
  });

  it("leaves out temporary chats: a huddle's stand-ins and the assistant's scratch chat", () => {
    const real = chat(a, 'Parser', 'claude');
    say(real, 'fix the parser');
    const scratch = store.createTempChat(a, 'Assistant', '.huddles/assistant-1', {
      provider: 'claude',
      claudeAccount: null,
      profileId: null,
    });
    say(scratch.id, 'set up a folder');
    const titles = cityWork(db).chats.map((c) => c.title);
    expect(titles).toContain('Parser');
    expect(titles).not.toContain('Assistant');
  });

  it('says which model profile a chat is on, so Home can call it by its name', () => {
    const own = chat(a, 'Changelog', 'api');
    chat(a, 'Parser', 'claude');
    db.prepare('UPDATE chats SET profile_id = ? WHERE id = ?').run('p1', own);
    expect(cityWork(db).chats.map((c) => c.profileId)).toEqual(['p1', null]);
  });

  it('sizes every chat by its words and messages, and dates it by its last message', () => {
    const c = chat(a, 'Plan', 'claude');
    say(c, 'the secret plan is here', '2026-11-02 10:00:00');
    say(c, '  three more words  ', '2026-11-05 09:30:00');
    say(c, 'a note to myself', '2026-11-06 09:30:00', 'note');
    say(c, '', '2026-11-04 00:00:00');
    db.prepare('INSERT INTO usage_events (chat_id, provider, input_tokens, output_tokens) VALUES (?, ?, ?, ?)').run(
      c,
      'claude',
      1200,
      300,
    );
    const snap = cityWork(db);
    expect(snap.projects.map((p) => p.name)).toEqual(['Alpha', 'Beta']);
    expect(snap.chats).toHaveLength(1);
    expect(snap.chats[0]).toMatchObject({
      id: c,
      projectId: a,
      title: 'Plan',
      provider: 'claude',
      words: 8,
      messages: 3,
      tokens: 1500,
      starred: false,
      memories: 0,
    });
    expect(snap.chats[0]!.createdAt).toBe(Date.parse('2026-11-01T10:00:00Z'));
    expect(snap.chats[0]!.lastAt).toBe(Date.parse('2026-11-05T09:30:00Z'));
    // Sizes, never words: no message text leaves the database.
    expect(JSON.stringify(snap)).not.toContain('secret');
  });

  it('links only what is real: handoffs I sent and comparisons of one prompt', () => {
    const plan = chat(a, 'Plan', 'claude');
    const review = chat(a, 'Review', 'codex');
    const other = chat(b, 'Other', 'gemini');
    const h = db.prepare(
      `INSERT INTO handoffs (chat_id, proposer, from_tier, target_tier, summary, draft, status, target_chat_id)
       VALUES (?, 'codex', 2, 3, 's', 'd', ?, ?)`,
    );
    h.run(plan, 'sent', review);
    h.run(plan, 'draft', other);
    h.run(review, 'rejected', other);
    db.prepare("UPDATE chats SET group_id = 'g' WHERE id IN (?, ?)").run(review, other);
    expect(cityWork(db).links).toEqual([
      { from: plan, to: review, kind: 'handoff' },
      { from: review, to: other, kind: 'compare' },
    ]);
  });

  it('counts the memories each chat taught, and the notes waiting for my OK', () => {
    const c = chat(a, 'Plan', 'claude');
    const n = db.prepare('INSERT INTO notes (project_id, text, source, status, chat_id) VALUES (?, ?, ?, ?, ?)');
    n.run(null, 'x', 'claude', 'approved', c);
    n.run(a, 'y', 'claude', 'approved', c);
    n.run(null, 'z', 'affluent', 'approved', null);
    n.run(null, 'w', 'claude', 'pending', c);
    n.run(null, 'v', 'claude', 'rejected', c);
    const snap = cityWork(db);
    expect(snap.chats[0]!.memories).toBe(2);
    expect(snap.memory).toEqual({ approved: 3, pending: 1, global: 2 });
  });

  it('leaves out archived chats and projects, and links to them', () => {
    const keep = chat(a, 'Keep', 'claude');
    const gone = chat(a, 'Gone', 'claude');
    const hidden = chat(b, 'Hidden', 'claude');
    db.prepare("UPDATE chats SET archived_at = datetime('now') WHERE id = ?").run(gone);
    db.prepare("UPDATE projects SET archived_at = datetime('now') WHERE id = ?").run(b);
    db.prepare(
      `INSERT INTO handoffs (chat_id, proposer, from_tier, target_tier, summary, draft, status, target_chat_id)
       VALUES (?, 'codex', 2, 3, 's', 'd', 'sent', ?)`,
    ).run(keep, gone);
    const snap = cityWork(db);
    expect(snap.chats.map((c) => c.id)).toEqual([keep]);
    expect(snap.projects.map((p) => p.id)).toEqual([a]);
    expect(snap.links).toEqual([]);
    expect(hidden).toBeGreaterThan(0);
  });
});
