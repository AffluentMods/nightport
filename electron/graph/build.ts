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
// vault index (already redacted); project docs are read from disk, bounded, and redacted (disk.ts).
//
// A build reads names, times and counts. What takes long to read (texts, a history's edits, the
// project folders) is read once and kept until it changes: disk.ts, edits.ts, parsed.ts, chat-stats.ts.
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { GraphEdge, GraphEdgeKind, GraphNode, GraphNodeType, KnowledgeGraph } from '../shared/types';
import { folderColorOf } from '../shared/types';
import { fileKindOf } from '../shared/file-kinds';
import { LinkResolver } from '../vault/links';
import { parseFrontMatter, fromSqlUtc, tagSlug } from '../vault/markdown';
import { keptFromModels } from '../vault/kept';
import { isHiddenRel, isTranscriptRel, isWorkingKind } from '../vault/layout';
import { redactText } from '../store/redact';
import { chatMessageStats } from '../store/chat-stats';
import { assetsNow, docsNow, lastLook } from './disk';
import { type PlacedFile, chatEdits, placedFiles } from './edits';
import { keepNotes, noteFacts } from './parsed';

/** The files shown per project (changed by chats, or saved assets): the most recent first. */
export const MAX_FILES = 500;
/** And across every project, so one big project can't drown the others out. */
export const MAX_FILES_TOTAL = 5000;
export { fileKindOf } from '../shared/file-kinds';

/** Scratch and generated files that would only be noise: editor swap files, temp files and lockfiles. */
export function isNoiseFile(rel: string): boolean {
  const name = rel.split('/').pop()!.toLowerCase();
  return (
    /\.(tmp|temp|swp|swo|swx|bak|orig|rej)$/.test(name) ||
    name.endsWith('~') ||
    name.startsWith('.#') ||
    /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|cargo\.lock|poetry\.lock|composer\.lock|gemfile\.lock|podfile\.lock|pubspec\.lock|go\.sum|.*\.lock)$/.test(
      name,
    )
  );
}

const GIST = 280;

export interface GraphText {
  /** Full text of a doc or a memory, for the tools, redacted. A note's stays in the vault index until it is asked for. */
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
  /** Read each project's saved assets (its assets folder) from disk; follows `docs` unless set. */
  assets?: boolean;
  /** Take both as they were last found, without a look at the disk (current.ts looks before it builds). */
  looked?: boolean;
}

/** The gist of each chat's first ask, kept between builds with the ask it came from. */
const gists = new WeakMap<DatabaseSync, Map<number, { ask: string; gist: string }>>();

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

  // Chats: size, model, when, and what was asked first (the gist). The sizes come from
  // chatMessageStats, which reads again only the chats whose messages changed.
  const stats = chatMessageStats(db);
  const chatRows = db
    .prepare(
      `SELECT c.id, c.project_id, c.title, c.provider, c.model, c.created_at, c.group_id, c.list_folder_id,
              c.helper_of, c.folder
         FROM chats c
         JOIN projects p ON p.id = c.project_id AND p.archived_at IS NULL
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
  }[];
  const chats = chatRows.map((c) => {
    const s = stats.get(c.id);
    return {
      ...c,
      last_at: s?.lastAt ?? null,
      words: s?.words ?? null,
      messages: s?.messages ?? null,
      first_ask: s?.firstAsk ?? null,
    };
  });
  const hadGists = gists.get(db);
  const gistsNow = new Map<number, { ask: string; gist: string }>();
  gists.set(db, gistsNow);
  const gistOf = (chat: number, ask: string) => {
    const had = hadGists?.get(chat);
    const known = had?.ask === ask ? had : { ask, gist: clip(redactText(ask).value, GIST) };
    gistsNow.set(chat, known);
    return known.gist;
  };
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
      gist: c.first_ask ? gistOf(c.id, c.first_ask) : undefined,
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

  // Vault notes: everything the index holds, minus what is kept from models and chats' working files
  // (attachments and artifacts, vault/layout.ts isWorkingKind); transcripts are the chat itself.
  const closed = keptFromModels(db);
  const notes = db
    .prepare('SELECT id, path, kind, title, chat_id, mtime_ms, size FROM vault_files ORDER BY path')
    .all() as unknown as {
    id: number;
    path: string;
    kind: string;
    title: string;
    chat_id: number | null;
    mtime_ms: number;
    size: number;
  }[];
  keepNotes(
    db,
    notes.map((n) => n.path),
  );
  const shownNotes = notes.filter((n) => !isHiddenRel(n.path) && !closed.note(n.path) && !isWorkingKind(n.kind));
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
    const facts = noteFacts(db, n);
    if (id.startsWith('n:')) {
      add({
        id,
        type: 'note',
        label: n.title,
        sub: n.path,
        kind: n.kind,
        time: n.mtime_ms,
        size: facts.words,
        gist: facts.lead || undefined,
        path: n.path,
        chatId: n.chat_id ?? undefined,
      });
      if (n.chat_id) link(id, `c:${n.chat_id}`, 'of');
    }
    pending.push([id, facts.targets.map((t) => resolver.resolve(t, n.path) ?? '').filter(Boolean)]);
    for (const t of facts.tags) {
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
      for (const doc of opts.looked ? (lastLook(p.path)?.docs ?? []) : docsNow(p.path)) {
        if (closed.file(path.join(p.path, ...doc.rel.split('/')), doc.real)) continue;
        const id = `d:${p.id}:${doc.rel}`;
        add({
          id,
          type: 'doc',
          label: doc.rel,
          sub: doc.heading ? clip(doc.heading, 80) : `${p.name} doc`,
          project: p.id,
          time: doc.mtime,
          size: doc.words,
          gist: doc.lead || undefined,
          path: doc.rel,
        });
        body.set(id, doc.text);
        link(id, `p:${p.id}`, 'in');
      }
    }

  // The files chats changed, and the assets saved in each project's assets folder: one node per
  // file however often it changed (the count makes its dot bigger), the most recent first, at most
  // MAX_FILES a project and MAX_FILES_TOTAL in all.
  type Touch = {
    project: number;
    rel: string;
    n: number;
    last: number;
    /** What each chat did to it. */
    by: { chat: number; edits: PlacedFile }[];
    lastChat: number | null;
    saved: boolean;
  };
  /** Each project's files, by their path in small letters. */
  const touches = new Map<number, Map<string, Touch>>(projects.map((p) => [p.id, new Map()]));
  const roots = new Map(projects.map((p) => [p.id, p.path]));
  const chatProject = new Map(chats.map((c) => [c.id, c.project_id]));
  for (const [chat, { files }] of chatEdits(db)) {
    const pid = chatProject.get(chat);
    const root = pid ? roots.get(pid) : undefined;
    if (!pid || !root) continue;
    const inProject = touches.get(pid)!;
    for (const edits of placedFiles(root, files)) {
      const t = inProject.get(edits.key);
      if (t) t.by.push({ chat, edits });
      else
        inProject.set(edits.key, {
          project: pid,
          rel: edits.rel,
          n: edits.n,
          last: edits.time,
          by: [{ chat, edits }],
          lastChat: chat,
          saved: false,
        });
    }
  }
  for (const files of touches.values())
    for (const t of files.values()) {
      if (t.by.length < 2) continue;
      // Named as it was first named, and last changed by the chat with the newest step.
      t.by.sort((a, b) => a.edits.first - b.edits.first);
      const newest = t.by.reduce((a, b) =>
        b.edits.time > a.edits.time || (b.edits.time === a.edits.time && b.edits.last > a.edits.last) ? b : a,
      );
      t.rel = t.by[0]!.edits.rel;
      t.n = t.by.reduce((n, { edits }) => n + edits.n, 0);
      t.last = newest.edits.time;
      t.lastChat = newest.chat;
    }
  if (opts.assets ?? opts.docs !== false)
    for (const p of projects) {
      if (!p.path) continue;
      for (const a of opts.looked ? (lastLook(p.path)?.assets ?? []) : assetsNow(p.path)) {
        const inProject = touches.get(p.id)!;
        const key = a.rel.toLowerCase();
        const t = inProject.get(key);
        if (t) {
          t.saved = true;
          t.last = Math.max(t.last, a.mtime);
        } else
          inProject.set(key, {
            project: p.id,
            rel: a.rel,
            n: 0,
            last: a.mtime,
            by: [],
            lastChat: null,
            saved: true,
          });
      }
    }
  const byRecent = (a: Touch, b: Touch) => b.last - a.last || b.n - a.n || a.rel.localeCompare(b.rel);
  const kept = [...touches.values()].flatMap((files) => [...files.values()].sort(byRecent).slice(0, MAX_FILES));
  for (const t of kept.sort(byRecent).slice(0, MAX_FILES_TOTAL)) {
    const docId = `d:${t.project}:${t.rel}`;
    const id = byId.has(docId) ? docId : `f:${t.project}:${t.rel}`;
    const existing = byId.get(id);
    const fileKind = fileKindOf(t.rel);
    if (existing) {
      existing.fileKind = fileKind;
      if (t.lastChat) existing.lastChatId = t.lastChat;
    } else
      add({
        id,
        type: 'file',
        label: t.rel.split('/').pop()!,
        sub: t.rel,
        project: t.project,
        time: t.last,
        size: Math.max(1, t.n),
        path: t.rel,
        fileKind,
        ...(t.lastChat ? { lastChatId: t.lastChat } : {}),
        ...(t.saved ? { saved: true } : {}),
      });
    for (const { chat, edits } of t.by) link(`c:${chat}`, id, 'changed', edits.n);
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

/** The last graph of a database, and what is known to have changed since. */
export interface LastGraph {
  g: BuiltGraph;
  at: number;
  /** What was kept from models when it was built, as the settings said then. */
  kept: string;
  /** A chat did something that isn't in it. */
  changed: boolean;
  /** I changed something: the next one who asks gets a new graph. */
  gone: boolean;
}

/** How long a graph is taken as it is when nobody said that something changed (a note saved in another app). */
export const TTL = 60_000;
const cache = new WeakMap<DatabaseSync, LastGraph>();

export function lastGraph(db: DatabaseSync): LastGraph | undefined {
  const last = cache.get(db);
  // What a folder I just excluded holds, or a new read rule covers, is never shown again, whoever asks.
  return last?.kept === keptFromModels(db).key ? last : undefined;
}

/** How often something changed since the start, how often I was the one who did it, and when it last did. */
export interface Changes {
  all: number;
  mine: number;
  at: number;
}
const told = new WeakMap<DatabaseSync, Changes>();
export const changesOf = (db: DatabaseSync): Changes => told.get(db) ?? { all: 0, mine: 0, at: -Infinity };
const tell = (db: DatabaseSync, mine: 0 | 1) => {
  const c = changesOf(db);
  told.set(db, { all: c.all + 1, mine: c.mine + mine, at: Date.now() });
};

/** `since`: what had changed when the folders were looked at for it; anything after that may not be in it. */
export function newGraph(db: DatabaseSync, opts: Options = {}, since = changesOf(db)): BuiltGraph {
  const at = Date.now();
  const g = buildGraph(db, opts);
  const { all, mine } = changesOf(db);
  cache.set(db, { g, at, kept: keptFromModels(db).key, changed: all !== since.all, gone: mine !== since.mine });
  return g;
}

/** The graph for whoever can't wait for one (the tool server): made at once when the last one is no longer right. */
export function graphOf(db: DatabaseSync): BuiltGraph {
  const last = lastGraph(db);
  return last && !last.gone && !last.changed && Date.now() - last.at < TTL ? last.g : newGraph(db);
}

/** Forget the cached graph (after a change the page should see at once). */
export function invalidateGraph(db: DatabaseSync): void {
  tell(db, 1);
  const last = cache.get(db);
  if (last) last.gone = true;
}

/** Something a chat did isn't in the graph yet. Ten chats do that all the time, so a new one may wait a little. */
export function graphChanged(db: DatabaseSync): void {
  tell(db, 0);
  const last = cache.get(db);
  if (last) last.changed = true;
}
