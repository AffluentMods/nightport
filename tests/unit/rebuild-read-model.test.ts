import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const id = 'backend/data-modelling/rebuild-read-model';
const query = 'rebuild a read model beside the old one by replaying events';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['backend'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'how to rebuild a CQRS projection without downtime',
      'replay the event log into a new view',
      'switch read models after catching up',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['checkpoint', 'rollback', 'BEGIN IMMEDIATE', 'side effects']) expect(text).toContain(word);
  }
});

it(id + ' keeps reads live, resumes after rollback and refuses unsafe switches', () => {
  const body = knowledgeFor({}, bundledKnowledge()).read({ ids: [id] }).entries[0]!.body;
  const blocks = Array.from(body.matchAll(/```sql\n([\s\S]*?)```/g), (m) => m[1]!.trim());
  expect(blocks).toHaveLength(4);
  const dir = mkdtempSync(join(tmpdir(), 'np-read-model-'));
  const path = join(dir, 'stock.db');
  let db = new DatabaseSync(path);
  try {
    db.exec(blocks[0]!);
    function transaction(index: number, params: Record<string, string>, interrupt = false) {
      const [begin, sql, end] = blocks[index]!.split(';');
      db.exec(begin!);
      const result = db.prepare(sql!).run(params);
      if (!interrupt) db.exec(end!);
      return result.changes;
    }
    const advance = (target: string) => transaction(1, { target });
    const read = () => db.prepare(blocks[2]!).get()!.qty;
    const flip = (from = 'A', to = 'B') => transaction(3, { old: from, new: to });
    expect(advance('A')).toBe(1);
    advance('A');
    advance('B');
    expect(read()).toBe(7);
    db.exec('INSERT INTO events VALUES(3,5)');
    advance('A');
    expect(read()).toBe(12);
    expect(flip()).toBe(0);
    transaction(1, { target: 'B' }, true);
    db.close();
    db = new DatabaseSync(path);
    expect(db.prepare("SELECT qty,checkpoint FROM stock WHERE version='B'").get()).toMatchObject({
      qty: 10,
      checkpoint: 1,
    });
    advance('B');
    advance('B');
    expect(advance('B')).toBe(0);
    db.exec("UPDATE stock SET qty=99 WHERE version='B'");
    expect(flip()).toBe(0);
    expect(read()).toBe(12);
    db.exec("UPDATE stock SET qty=12 WHERE version='B'");
    expect(flip()).toBe(1);
    expect(flip()).toBe(0);
    db.exec('INSERT INTO events VALUES(5,2)');
    expect(advance('B')).toBe(0);
    expect(flip('B', 'A')).toBe(0);
    db.exec('INSERT INTO events VALUES(4,-1)');
    advance('B');
    advance('B');
    expect(read()).toBe(13);
    expect(flip('B', 'A')).toBe(0);
    advance('A');
    advance('A');
    expect(flip('B', 'A')).toBe(1);
    expect(read()).toBe(13);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
