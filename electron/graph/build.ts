// The knowledge graph: everything Nightport knows, as nodes and the real links between them, so a
// model can find what it needs for a project in one or two calls and I can see it as a map.
//
// Nodes: projects, sidebar folders, chats, vault notes, each project's own docs (README, CLAUDE.md,
// docs\*.md...), the code files chats changed, tags and my approved memory notes.
// Edges are only links that exist: a chat is in a project and a folder; a note belongs to a chat or
// links to another note (resolved as Obsidian does); a note carries a tag; a chat changed a file; a
// handoff I sent, a side-by-side run, a helper; a memory a chat taught.
//
// No Electron imports: the stdio MCP server (plain Node) builds it too. Note text comes from the
// vault index (already redacted); project docs are read from disk, bounded, and redacted here.
import type { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { GraphEdge, GraphEdgeKind, GraphNode, GraphNodeType, KnowledgeGraph } from '../shared/types';
import { folderColorOf } from '../shared/types';
import { LinkResolver, linkTargets, tagsOf, withoutCode, countWords } from '../vault/links';
import { parseFrontMatter, fromSqlUtc, tagSlug } from '../vault/markdown';
import { excludedFolders, isExcludedRel } from '../vault/search';
import { isHiddenRel, isTranscriptRel } from '../vault/layout';
import { redactText } from '../store/redact';

/** Docs read from each project's folder: these names at the top, and Markdown in docs\ (one level). */
const ROOT_DOCS =
  /^(readme|claude|agents|gemini|handoff|contributing|architecture|changelog|todo|plan|notes)(\.[a-z]+)?\.md$/i;
const DOC_DIRS = ['docs', 'doc', '.github'];
const MAX_DOCS = 30;
const MAX_DOC_BYTES = 400_000;
/** The code files shown per project: the ones chats changed most. */
const MAX_FILES = 60;
const GIST = 280;

export interface GraphText {
  /** Full text of a node, for the tools: a note's or a doc's, redacted. */
  body: Map<string, string>;
}

export interface BuiltGraph extends KnowledgeGraph, GraphText {
  byId: Map<string, GraphNode>;
  /** Edges by node, both directions. */
  adj: Map<string, GraphEdge[]>;
}

const ms = (s: string | null | undefined) => (s ? fromSqlUtc(s).getTime() : 0);
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** The headings of a Markdown text, "## Setup" as "Setup" with its depth, for an outline. */
export function outlineOf(text: string, max = 40): { depth: number; text: string }[] {
  const out: { depth: number; text: string }[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ depth: m[1]!.length, text: clip(m[2]!, 120) });
    if (out.length >= max) break;
  }
  return out;
}

/** The first paragraph of prose, skipping front matter, headings, badges and comments. */
export function leadOf(text: string, n = GIST): string {
  const { body } = parseFrontMatter(text);
  // Code blocks and comments go; inline code stays as its words.
  const clean = body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?(^\1[^\n]*$|(?![\s\S]))/gm, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const para of clean.split(/\r?\n\s*\r?\n/)) {
    const p = para
      .split(/\r?\n/)
      .filter((l) => !/^\s*(#|>?\s*!\[|\[!\[|<|---|\||- \[[ x]\])/.test(l))
      .join(' ')
      .trim();
    if (p.length >= 25) return clip(p.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, ''), n);
  }
  return '';
}

/** The agent files first (CLAUDE.md, AGENTS.md), then the README, the other top docs, then docs\. */
export const docRank = (p: string) =>
  /^(claude|agents|gemini)\.md$/i.test(p)
    ? 0
    : /^readme/i.test(p)
      ? 1
      : /^handoff/i.test(p)
        ? 2
        : p.includes('/')
          ? 4
          : 3;

/** Project docs worth reading, relative to the project with forward slashes. */
export function projectDocs(root: string): string[] {
  const out: string[] = [];
  const list = (dir: string) => {
    try {
      return readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  for (const e of list(root)) if (e.isFile() && ROOT_DOCS.test(e.name)) out.push(e.name);
  for (const d of DOC_DIRS)
    for (const e of list(path.join(root, d)))
      if (e.isFile() && /\.md$/i.test(e.name) && !/^(pull_request_template|issue_template)/i.test(e.name))
        out.push(`${d}/${e.name}`);
  return out.sort((a, b) => docRank(a) - docRank(b) || a.localeCompare(b)).slice(0, MAX_DOCS);
}

function readDoc(root: string, rel: string): { text: string; mtime: number } | null {
  try {
    const abs = path.join(root, ...rel.split('/'));
    const st = statSync(abs);
    if (!st.isFile() || st.size > MAX_DOC_BYTES) return null;
    return { text: redactText(readFileSync(abs, 'utf8')).value, mtime: st.mtimeMs };
  } catch {
    return null;
  }
}

/** The files an edit tool touched, from its input. Claude's Edit/Write/MultiEdit/NotebookEdit, and paths lists. */
export function editedPaths(tool: string, input: string): string[] {
  if (!/^(Edit|Write|MultiEdit|NotebookEdit|apply_patch|file_change|edit_file|write_file|replace)$/i.test(tool))
    return [];
  try {
    const v = JSON.parse(input) as Record<string, unknown>;
    const out: string[] = [];
    for (const k of ['file_path', 'notebook_path', 'path', 'absolute_path'])
      if (typeof v[k] === 'string') out.push(v[k] as string);
    for (const k of ['changes', 'files'])
      if (Array.isArray(v[k]))
        for (const c of v[k] as unknown[])
          if (c && typeof c === 'object' && typeof (c as { path?: unknown }).path === 'string')
            out.push((c as { path: string }).path);
    return out;
  } catch {
    return [];
  }
}

/** A path inside a project, relative and with forward slashes, or null when it is outside. */
export function relInside(root: string, file: string): string | null {
  const r = path.win32.isAbsolute(root) ? path.win32 : path.posix;
  const rel = r.relative(r.resolve(root), r.resolve(r.isAbsolute(file) ? file : r.join(root, file)));
  if (!rel || rel.startsWith('..') || r.isAbsolute(rel)) return null;
  const fwd = rel.split(r.sep).join('/');
  if (fwd.split('/').some((s) => s.startsWith('.') || s === 'node_modules')) return null;
  return fwd;
}

interface Options {
  /** Read each project's docs from disk (on by default; tests turn it off). */
  docs?: boolean;
}

export function buildGraph(db: DatabaseSync, opts: Options = {}): BuiltGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const body = new Map<string, string>();
  const byId = new Map<string, GraphNode>();
  const add = (n: GraphNode) => {
    if (byId.has(n.id)) return byId.get(n.id)!;
    byId.set(n.id, n);
    nodes.push(n);
    return n;
  };
  const seen = new Set<string>();
  const link = (from: string, to: string, kind: GraphEdgeKind, weight = 1) => {
    if (from === to || !byId.has(from) || !byId.has(to)) return;
    const key = `${from}>${to}>${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind, weight });
  };

  // Projects and the sidebar's folders.
  const projects = db
    .prepare('SELECT id, name, path, created_at FROM projects WHERE archived_at IS NULL ORDER BY id')
    .all() as unknown as { id: number; name: string; path: string; created_at: string }[];
  for (const p of projects)
    add({
      id: `p:${p.id}`,
      type: 'project',
      label: p.name,
      sub: p.path,
      project: p.id,
      time: ms(p.created_at),
      size: 0,
    });
  let folders: { id: number; name: string; color: string | null }[] = [];
  try {
    folders = db
      .prepare('SELECT id, name, color FROM project_folders ORDER BY ord, id')
      .all() as unknown as typeof folders;
  } catch {
    // An older database without folders (or colors).
  }
  const folderColor = new Map(folders.map((f) => [f.id, folderColorOf(f.id, f.color)]));
  for (const f of folders)
    add({
      id: `fo:${f.id}`,
      type: 'folder',
      label: f.name,
      sub: 'Sidebar folder',
      time: 0,
      size: 0,
      folder: f.id,
      color: folderColor.get(f.id),
    });

  // Chats: size, model, when, and what was asked first (the gist).
  const chats = db
    .prepare(
      `SELECT c.id, c.project_id, c.title, c.provider, c.model, c.created_at, c.group_id, c.list_folder_id,
              c.helper_of, c.folder, m.last_at, m.words, m.messages,
              (SELECT text FROM messages WHERE chat_id = c.id AND author = 'affluent' AND kind = 'text'
                ORDER BY COALESCE(ord, id), id LIMIT 1) AS first_ask
         FROM chats c
         JOIN projects p ON p.id = c.project_id AND p.archived_at IS NULL
         LEFT JOIN (
           SELECT chat_id, MAX(created_at) AS last_at, COUNT(*) AS messages,
                  SUM(CASE WHEN length(trim(text)) = 0 THEN 0
                           ELSE length(trim(text)) - length(replace(trim(text), ' ', '')) + 1 END) AS words
             FROM messages WHERE kind IN ('text', 'review') GROUP BY chat_id
         ) m ON m.chat_id = c.id
        WHERE c.archived_at IS NULL AND c.temp = 0 ORDER BY c.id`,
    )
    .all() as unknown as {
    id: number;
    project_id: number;
    title: string;
    provider: string;
    model: string | null;
    created_at: string;
    group_id: string | null;
    list_folder_id: number | null;
    helper_of: number | null;
    folder: string | null;
    last_at: string | null;
    words: number | null;
    messages: number | null;
    first_ask: string | null;
  }[];
  for (const c of chats) {
    const created = ms(c.created_at);
    add({
      id: `c:${c.id}`,
      type: 'chat',
      label: c.title,
      sub: [c.model ?? c.provider, `${c.messages ?? 0} messages`].join(' · '),
      project: c.project_id,
      provider: c.provider,
      time: Math.max(created, ms(c.last_at)),
      size: c.words ?? 0,
      gist: c.first_ask ? clip(redactText(c.first_ask).value, GIST) : undefined,
      chatId: c.id,
      ...(c.list_folder_id && folderColor.has(c.list_folder_id)
        ? { folder: c.list_folder_id, color: folderColor.get(c.list_folder_id) }
        : {}),
    });
    link(`c:${c.id}`, `p:${c.project_id}`, 'in');
    if (c.list_folder_id) link(`c:${c.id}`, `fo:${c.list_folder_id}`, 'filed');
  }
  for (const c of chats) if (c.helper_of) link(`c:${c.id}`, `c:${c.helper_of}`, 'helper');
  const groups = new Map<string, number[]>();
  for (const c of chats) if (c.group_id) groups.set(c.group_id, [...(groups.get(c.group_id) ?? []), c.id]);
  for (const ids of groups.values()) for (const id of ids.slice(1)) link(`c:${ids[0]}`, `c:${id}`, 'compare');
  try {
    const handoffs = db
      .prepare(
        `SELECT chat_id AS "from", target_chat_id AS "to", COUNT(*) AS n FROM handoffs
          WHERE status = 'sent' AND target_chat_id IS NOT NULL GROUP BY chat_id, target_chat_id`,
      )
      .all() as unknown as { from: number; to: number; n: number }[];
    for (const h of handoffs) link(`c:${h.from}`, `c:${h.to}`, 'handoff', h.n);
  } catch {
    // No handoffs table in an old database.
  }

  // Vault notes: everything the index holds, minus excluded folders; transcripts are the chat itself.
  const excluded = excludedFolders(db);
  const notes = db
    .prepare('SELECT path, kind, title, chat_id, mtime_ms, text FROM vault_files ORDER BY path')
    .all() as unknown as {
    path: string;
    kind: string;
    title: string;
    chat_id: number | null;
    mtime_ms: number;
    text: string;
  }[];
  const shownNotes = notes.filter((n) => !isHiddenRel(n.path) && !isExcludedRel(n.path, excluded));
  const projectByTag = new Map<string, number>();
  for (const p of projects) projectByTag.set(tagSlug(p.name).toLowerCase(), p.id);
  const resolver = new LinkResolver(shownNotes.map((n) => n.path));
  const notesByPath = new Map(shownNotes.map((n) => [n.path.toLowerCase(), n]));
  /** A chat's transcript stands for the chat; a project's index note for the project. */
  const projectOfNote = (rel: string) => {
    const m = /^projects\/([^/]+)\.md$/i.exec(rel);
    return m ? projects.find((p) => p.name.toLowerCase() === m[1]!.toLowerCase()) : undefined;
  };
  const nodeOfNote = (rel: string): string => {
    const n = notesByPath.get(rel.toLowerCase());
    if (n && isTranscriptRel(n.path) && n.chat_id && byId.has(`c:${n.chat_id}`)) return `c:${n.chat_id}`;
    const owner = projectOfNote(rel);
    return owner ? `p:${owner.id}` : `n:${n?.path ?? rel}`;
  };
  const tagged: [string, string][] = [];
  const pending: [string, string[]][] = [];
  for (const n of shownNotes) {
    const id = nodeOfNote(n.path);
    const { props, body: text } = parseFrontMatter(n.text);
    if (id.startsWith('n:')) {
      add({
        id,
        type: 'note',
        label: n.title,
        sub: n.path,
        kind: n.kind,
        time: n.mtime_ms,
        size: countWords(n.text),
        gist: leadOf(n.text) || undefined,
        path: n.path,
        chatId: n.chat_id ?? undefined,
      });
      body.set(id, n.text);
      if (n.chat_id) link(id, `c:${n.chat_id}`, 'of');
    }
    pending.push([
      id,
      linkTargets(props, text)
        .map((t) => resolver.resolve(t, n.path) ?? '')
        .filter(Boolean),
    ]);
    for (const t of tagsOf(props, withoutCode(text))) {
      const tag = t.slice(1).toLowerCase();
      // Nightport's own tags are structure, already edges: project/<slug> says which project.
      const pm = /^project\/(.+)$/.exec(tag);
      if (pm) {
        const pid = projectByTag.get(pm[1]!);
        if (pid && id.startsWith('n:')) link(id, `p:${pid}`, 'about');
        continue;
      }
      if (tag.startsWith('switchboard') || tag.startsWith('model/')) continue;
      // A color like #ff00ff in a design note isn't a tag anyone meant.
      if (/^[0-9a-f]{3,8}$/.test(tag)) continue;
      tagged.push([id, tag]);
    }
  }
  for (const [from, targets] of pending)
    for (const t of targets) {
      const to = nodeOfNote(t);
      if (byId.has(to)) link(from, to, 'links');
    }
  const tagCount = new Map<string, number>();
  for (const [, t] of tagged) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  for (const [id, t] of tagged) {
    add({
      id: `t:${t}`,
      type: 'tag',
      label: `#${t}`,
      sub: `${tagCount.get(t)} notes`,
      time: 0,
      size: tagCount.get(t)!,
    });
    link(id, `t:${t}`, 'tagged');
  }

  // My approved memory notes, and the chat that taught each.
  try {
    const memos = db
      .prepare("SELECT id, project_id, chat_id, text, created_at FROM notes WHERE status = 'approved' ORDER BY id")
      .all() as unknown as {
      id: number;
      project_id: number | null;
      chat_id: number | null;
      text: string;
      created_at: string;
    }[];
    for (const m of memos) {
      const id = `m:${m.id}`;
      add({
        id,
        type: 'memory',
        label: clip(m.text, 60),
        sub: 'Approved memory',
        time: ms(m.created_at),
        size: m.text.length,
        gist: clip(m.text, GIST),
      });
      body.set(id, m.text);
      if (m.project_id) link(id, `p:${m.project_id}`, 'about');
      if (m.chat_id) link(`c:${m.chat_id}`, id, 'taught');
    }
  } catch {
    // No notes table.
  }

  // Each project's own docs, from its folder.
  if (opts.docs !== false)
    for (const p of projects) {
      if (!p.path || p.path.endsWith('.workspace')) continue;
      for (const rel of projectDocs(p.path)) {
        const doc = readDoc(p.path, rel);
        if (!doc) continue;
        const id = `d:${p.id}:${rel}`;
        const fm = parseFrontMatter(doc.text);
        const heading = outlineOf(fm.body, 1)[0]?.text;
        add({
          id,
          type: 'doc',
          label: rel,
          sub: heading ? clip(heading, 80) : `${p.name} doc`,
          project: p.id,
          time: doc.mtime,
          size: countWords(doc.text),
          gist: leadOf(doc.text) || undefined,
          path: rel,
        });
        body.set(id, doc.text);
        link(id, `p:${p.id}`, 'in');
      }
    }

  // The code files chats changed, per project (the ones changed most).
  const touches = new Map<
    string,
    { project: number; rel: string; n: number; last: number; chats: Map<number, number> }
  >();
  const roots = new Map(projects.map((p) => [p.id, p.path]));
  const chatProject = new Map(chats.map((c) => [c.id, c.project_id]));
  const events = db
    .prepare(
      `SELECT chat_id, tool, input, created_at FROM tool_events
        WHERE tool IN ('Edit','Write','MultiEdit','NotebookEdit','apply_patch','file_change','edit_file','write_file','replace')
        ORDER BY id`,
    )
    .all() as unknown as { chat_id: number; tool: string; input: string; created_at: string }[];
  for (const e of events) {
    const pid = chatProject.get(e.chat_id);
    const root = pid ? roots.get(pid) : undefined;
    if (!pid || !root) continue;
    for (const f of editedPaths(e.tool, e.input)) {
      const rel = relInside(root, f);
      if (!rel) continue;
      const key = `${pid}:${rel}`;
      const t = touches.get(key) ?? { project: pid, rel, n: 0, last: 0, chats: new Map() };
      t.n++;
      t.last = Math.max(t.last, ms(e.created_at));
      t.chats.set(e.chat_id, (t.chats.get(e.chat_id) ?? 0) + 1);
      touches.set(key, t);
    }
  }
  const perProject = new Map<number, (typeof touches extends Map<string, infer V> ? V : never)[]>();
  for (const t of touches.values()) perProject.set(t.project, [...(perProject.get(t.project) ?? []), t]);
  for (const list of perProject.values())
    for (const t of list.sort((a, b) => b.n - a.n || b.last - a.last).slice(0, MAX_FILES)) {
      const docId = `d:${t.project}:${t.rel}`;
      const id = byId.has(docId) ? docId : `f:${t.project}:${t.rel}`;
      if (!byId.has(id))
        add({
          id,
          type: 'file',
          label: t.rel.split('/').pop()!,
          sub: t.rel,
          project: t.project,
          time: t.last,
          size: t.n,
          path: t.rel,
        });
      for (const [chat, n] of t.chats) link(`c:${chat}`, id, 'changed', n);
    }

  // Degree, for sizing and ranking.
  const adj = new Map<string, GraphEdge[]>();
  for (const e of edges)
    for (const k of [e.from, e.to]) {
      const list = adj.get(k) ?? [];
      list.push(e);
      adj.set(k, list);
    }
  for (const n of nodes) n.degree = adj.get(n.id)?.length ?? 0;
  for (const p of projects) {
    const n = byId.get(`p:${p.id}`)!;
    n.size = (adj.get(n.id) ?? []).length;
    // A project sits in the folder most of its chats are filed in, and takes its color; its docs and
    // files take it too.
    const votes = new Map<number, number>();
    for (const c of chats)
      if (c.project_id === p.id && c.list_folder_id && folderColor.has(c.list_folder_id))
        votes.set(c.list_folder_id, (votes.get(c.list_folder_id) ?? 0) + 1);
    const top = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    if (top) {
      n.folder = top[0];
      n.color = folderColor.get(top[0]);
      for (const x of nodes)
        if ((x.type === 'doc' || x.type === 'file') && x.project === p.id) {
          x.folder = top[0];
          x.color = n.color;
        }
    }
  }
  return { nodes, edges, generatedAt: Date.now(), body, byId, adj };
}

/** Node types in the order the tools and the map list them. */
export const NODE_TYPES: readonly GraphNodeType[] = [
  'project',
  'chat',
  'doc',
  'note',
  'file',
  'memory',
  'tag',
  'folder',
];

// One graph per database, rebuilt at most every few seconds: the tools are called in bursts.
const TTL = 5_000;
const cache = new WeakMap<DatabaseSync, { at: number; g: BuiltGraph }>();

export function graphOf(db: DatabaseSync, opts: Options = {}): BuiltGraph {
  const hit = cache.get(db);
  const now = Date.now();
  if (hit && now - hit.at < TTL) return hit.g;
  const g = buildGraph(db, opts);
  cache.set(db, { at: now, g });
  return g;
}

/** Forget the cached graph (after a change the page should see at once). */
export function invalidateGraph(db: DatabaseSync): void {
  cache.delete(db);
}
