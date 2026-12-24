// Recording mode for the Brain: its picture is made of names (projects, chats, notes, files), so
// the graph is given stand-ins before anything draws it. Display only: ids, links and what a node
// opens are untouched. While the mode is off the graph comes back as it was given.
import type { Redactor } from '../../electron/shared/recording';
import type { GraphNode, GraphNodeDetail, KnowledgeGraph } from '../../electron/shared/types';

const NAMED = new Set(['project', 'chat', 'folder']);

export function maskNode(n: GraphNode, r: Redactor): GraphNode {
  if (!r.on) return n;
  return {
    ...n,
    // A project, chat or folder is its name. Anything else is a title that may hold one.
    label: NAMED.has(n.type) ? r.name(n.label) : r.text(n.label),
    ...(n.sub === undefined ? {} : { sub: r.text(n.sub) }),
    ...(n.gist === undefined ? {} : { gist: r.text(n.gist) }),
    ...(n.path === undefined ? {} : { path: r.path(n.path) }),
  };
}

export function maskGraph(g: KnowledgeGraph | null, r: Redactor): KnowledgeGraph | null {
  if (!g || !r.on) return g;
  return { ...g, nodes: g.nodes.map((n) => maskNode(n, r)) };
}

export function maskDetail(d: GraphNodeDetail | null, r: Redactor): GraphNodeDetail | null {
  if (!d || !r.on) return d;
  return {
    ...d,
    node: maskNode(d.node, r),
    absPath: d.absPath ? r.path(d.absPath) : d.absPath,
    neighbors: d.neighbors.map((x) => ({ ...x, node: maskNode(x.node, r) })),
    ...(d.file
      ? {
          file: {
            ...d.file,
            lastChatLabel: d.file.lastChatLabel ? r.name(d.file.lastChatLabel) : null,
            lastAgent: d.file.lastAgent ? r.text(d.file.lastAgent) : null,
            diff: d.file.diff ? r.text(d.file.diff) : null,
          },
        }
      : {}),
  };
}
