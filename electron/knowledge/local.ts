import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { bundledKnowledge, type KnowledgeCatalog } from './catalog';
import type { KnowledgeEntry } from './schema';

// Only explicit profile-side edits. No workspace discovery, network writes or model write tool.
export function revision(e: KnowledgeEntry): string {
  return createHash('sha256').update(JSON.stringify(e)).digest('hex');
}
const cache = new WeakMap<
  DatabaseSync,
  { base: KnowledgeCatalog; stamp: string; day: string; catalog: KnowledgeCatalog }
>();
export function localKnowledge(db: DatabaseSync, base = bundledKnowledge(), now = new Date()): KnowledgeCatalog {
  try {
    const file = db.location();
    if (!file) return base;
    const path = file + '.knowledge.json';
    const st = lstatSync(path, { bigint: true });
    if (!st.isFile() || st.nlink !== 1n || st.size > 524288n) return base;
    const stamp = [st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/');
    const day = now.toISOString().slice(0, 10);
    const saved = cache.get(db);
    if (saved && saved.base === base && saved.stamp === stamp && saved.day === day) return saved.catalog;
    const rows: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(rows) || rows.length > 256) return base;
    const entries = new Map(base.entries);
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const { id, baseRevision, before, after, source, reviewed } = row;
      const e = base.entries.get(id);
      if (!e || entries.get(id) !== e || baseRevision !== revision(e)) continue;
      if (
        typeof before !== 'string' ||
        !before.trim() ||
        e.body.indexOf(before) < 0 ||
        e.body.indexOf(before) !== e.body.lastIndexOf(before)
      )
        continue;
      if (typeof after !== 'string' || !after.trim() || after.length > 12000 || after === before) continue;
      if (
        typeof reviewed !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(reviewed) ||
        reviewed > day ||
        reviewed < e.reviewed
      )
        continue;
      if (!Number.isFinite(Date.parse(reviewed)) || new Date(reviewed).toISOString().slice(0, 10) !== reviewed)
        continue;
      if (typeof source !== 'string' || source.length > 400 || !/^(https:\/\/)[^\s]+$/.test(source)) continue;
      try {
        const url = new URL(source);
        if (url.username || url.password || !url.hostname.includes('.')) continue;
      } catch {
        continue;
      }
      // A single correction cannot renew the rest of the guide or inherit test proof.
      entries.set(id, {
        ...e,
        title: '[Local] ' + e.title,
        body: e.body.replace(before, () => after),
        summary: 'Local correction ' + reviewed + '. ' + e.summary,
        sources: [source, ...e.sources.filter((s) => s !== source)],
        evidence: 'draft',
      });
    }
    const catalog = { entries, problems: base.problems };
    cache.set(db, { base, stamp, day, catalog });
    return catalog;
  } catch {
    return base;
  }
}
