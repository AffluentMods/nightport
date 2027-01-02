// What the Brain's first page lists, worked out from the graph: what a search finds, what to go on with,
// the projects, and all that belongs to one of them. Pure, so it is unit-tested.
import type { GraphNode, GraphNodeType, KnowledgeGraph } from '../../electron/shared/types';

export type GroupId = 'projects' | 'chats' | 'notes' | 'files' | 'memory';

export interface NodeGroup {
  id: GroupId;
  title: string;
  nodes: GraphNode[];
}

const GROUPS: { id: GroupId; title: string; types: GraphNodeType[] }[] = [
  { id: 'projects', title: 'Projects', types: ['project'] },
  { id: 'chats', title: 'Chats', types: ['chat'] },
  { id: 'notes', title: 'Notes and docs', types: ['note', 'doc', 'tag', 'folder'] },
  { id: 'files', title: 'Files', types: ['file'] },
  { id: 'memory', title: 'Memory', types: ['memory'] },
];

/**
 * What has every word asked for in its name, line, path or gist, best first: the name itself, then a
 * name that starts with it, then one that holds it. `projectName` also finds a thing by its project's name.
 */
export function findNodes(
  nodes: readonly GraphNode[],
  query: string,
  projectName?: (n: GraphNode) => string | undefined,
): GraphNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const found: { n: GraphNode; s: number }[] = [];
  for (const n of nodes) {
    const label = n.label.toLowerCase();
    const hay = `${label} ${n.sub ?? ''} ${n.path ?? ''} ${n.gist ?? ''} ${projectName?.(n) ?? ''}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const s =
      (label === q ? 12 : label.startsWith(q) ? 7 : label.includes(q) ? 4 : 1) +
      (n.type === 'project' ? 2 : 0) +
      Math.min(3, (n.degree ?? 0) / 5);
    found.push({ n, s });
  }
  return found.sort((a, b) => b.s - a.s || b.n.time - a.n.time).map((x) => x.n);
}

/** Found things by kind. The kind with the best find comes first, so the first row is the best one. */
export function groupFound(found: readonly GraphNode[]): NodeGroup[] {
  const out: NodeGroup[] = [];
  for (const n of found) {
    const def = GROUPS.find((g) => g.types.includes(n.type))!;
    let group = out.find((g) => g.id === def.id);
    if (!group) out.push((group = { id: def.id, title: def.title, nodes: [] }));
    group.nodes.push(n);
  }
  return out;
}

/** A project's things by kind, in a fixed order, the latest first. */
export function groupLatest(nodes: readonly GraphNode[]): NodeGroup[] {
  const latest = [...nodes].sort((a, b) => b.time - a.time);
  return GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    nodes: latest.filter((n) => g.types.includes(n.type)),
  })).filter((g) => g.nodes.length > 0);
}

/** All that belongs to a project, without itself: its own, and the notes and memories about it or its chats. */
export function nodesOfProject(graph: KnowledgeGraph, project: GraphNode): GraphNode[] {
  const ids = new Set<string>();
  const chats = new Set<string>();
  for (const n of graph.nodes) {
    if (n.type === 'project' || n.project === undefined || n.project !== project.project) continue;
    ids.add(n.id);
    if (n.type === 'chat') chats.add(n.id);
  }
  for (const e of graph.edges)
    if ((e.kind === 'about' && e.to === project.id) || (e.kind === 'of' && chats.has(e.to))) ids.add(e.from);
  return graph.nodes.filter((n) => ids.has(n.id) && n.type !== 'project');
}

/** The chats to go on with: the ones that need me, then the ones working, then the latest. */
export function jumpBackIn(
  nodes: readonly GraphNode[],
  waiting: ReadonlySet<number>,
  busy: ReadonlySet<number>,
): GraphNode[] {
  const rank = (n: GraphNode) => (n.chatId === undefined ? 2 : waiting.has(n.chatId) ? 0 : busy.has(n.chatId) ? 1 : 2);
  return nodes.filter((n) => n.type === 'chat').sort((a, b) => rank(a) - rank(b) || b.time - a.time);
}

export interface ProjectLine {
  node: GraphNode;
  chats: number;
  /** When it, or anything of its own, last changed. */
  time: number;
}

/** The projects, the one worked on last first. */
export function projectsByLatest(nodes: readonly GraphNode[]): ProjectLine[] {
  const lines = new Map<number, ProjectLine>();
  for (const n of nodes)
    if (n.type === 'project' && n.project !== undefined) lines.set(n.project, { node: n, chats: 0, time: n.time });
  for (const n of nodes) {
    const line = n.type === 'project' || n.project === undefined ? undefined : lines.get(n.project);
    if (!line) continue;
    if (n.type === 'chat') line.chats++;
    line.time = Math.max(line.time, n.time);
  }
  return [...lines.values()].sort((a, b) => b.time - a.time || a.node.label.localeCompare(b.node.label));
}

const WEEK_MS = 7 * 86_400_000;

/** A project in three numbers: its chats, its notes and docs, and its files that changed in the last seven days. */
export function projectThisWeek(
  graph: KnowledgeGraph,
  project: GraphNode,
  now = Date.now(),
): { chats: number; notes: number; files: number } {
  const out = { chats: 0, notes: 0, files: 0 };
  for (const n of nodesOfProject(graph, project)) {
    if (n.type === 'chat') out.chats++;
    else if (n.type === 'note' || n.type === 'doc') out.notes++;
    else if (n.type === 'file' && n.time >= now - WEEK_MS) out.files++;
  }
  return out;
}
