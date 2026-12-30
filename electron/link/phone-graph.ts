// The Brain's graph as a phone may see it: without the files, docs and notes whose names say they may hold a key or
// a sign-in, the links to them, and what was counted from them. The PC's own graph stays as it is. No Electron.
import type { BuiltGraph } from '../graph/build';
import type { GraphEdge, GraphNode } from '../shared/types';
import { isPhoneSecretPath } from './phone-safe';

const made = new WeakMap<BuiltGraph, BuiltGraph>();

const isSecret = (n: GraphNode) =>
  (n.type === 'file' || n.type === 'doc' || n.type === 'note') && Boolean(n.path) && isPhoneSecretPath(n.path!);

/** `g` without those. The same graph gives the same answer, so a page that asks again costs nothing. */
export function graphForPhone(g: BuiltGraph): BuiltGraph {
  let out = made.get(g);
  if (!out) made.set(g, (out = without(g)));
  return out;
}

function without(g: BuiltGraph): BuiltGraph {
  const gone = new Set(g.nodes.filter(isSecret).map((n) => n.id));
  if (!gone.size) return g;
  const edges = g.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  const adj = new Map<string, GraphEdge[]>();
  for (const e of edges)
    for (const id of [e.from, e.to]) {
      const list = adj.get(id);
      if (list) list.push(e);
      else adj.set(id, [e]);
    }
  const nodes: GraphNode[] = [];
  for (const n of g.nodes) {
    if (gone.has(n.id)) continue;
    const links = adj.get(n.id)?.length ?? 0;
    if (links === (g.adj.get(n.id)?.length ?? 0)) nodes.push(n);
    // Counted again as build.ts counts them. A tag that only such a note had says what is in it: it goes too.
    else if (n.type === 'tag') {
      if (links) nodes.push({ ...n, degree: links, size: links, sub: `${links} notes` });
    } else nodes.push({ ...n, degree: links, ...(n.type === 'project' ? { size: links } : {}) });
  }
  return {
    nodes,
    edges,
    generatedAt: g.generatedAt,
    body: new Map([...g.body].filter(([id]) => !gone.has(id))),
    byId: new Map(nodes.map((n) => [n.id, n])),
    adj,
  };
}
