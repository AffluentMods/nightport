// Cross-project bridge analysis over the knowledge graph.
// Pure TypeScript (no Node or Electron imports) so both the MCP graph tools and the 3D Brain
// renderer share the exact same cross-project connections.
import type { GraphEdge, GraphEdgeKind, GraphNode, KnowledgeGraph } from './types';

export type BridgeEvidenceKind = 'handoff' | 'compare' | 'helper' | 'note' | 'links' | 'memory' | 'folder' | 'tag';

export interface BridgeEvidence {
  kind: BridgeEvidenceKind;
  /** Short human-readable label (the shared note, tag, folder, or linked pair). */
  label: string;
  /** Graph node IDs involved in this bridge (usable directly with graph_node). */
  nodeIds: string[];
  /** For direct cross-project edges, the endpoint IDs. */
  edge?: { from: string; to: string; kind: GraphEdgeKind };
}

export interface ProjectBridge {
  /** Stable pair key: `${a}|${b}` where a < b. */
  key: string;
  a: number;
  b: number;
  aId: string;
  bId: string;
  weight: number;
  items: BridgeEvidence[];
}

export interface BridgeAnalysis {
  /** All projects each node directly owns or connects to. */
  nodeProjects: Map<string, Set<number>>;
  /** Every pair of projects that shares a real connection, strongest first. */
  bridges: ProjectBridge[];
  /** Lookup of bridges per project id (number). */
  byProject: Map<number, ProjectBridge[]>;
  /** Shared non-project nodes (notes, tags, folders, memories) that span 2+ projects. */
  sharedNodeIds: Set<string>;
  /** All nodes participating in any cross-project bridge (shared nodes + direct cross-edge endpoints). */
  bridgeNodeIds: Set<string>;
  /** Indices into graph.edges that carry a cross-project connection. */
  crossEdgeIndices: Set<number>;
}

const EVIDENCE_RANK: Record<BridgeEvidenceKind, number> = {
  handoff: 0,
  compare: 1,
  helper: 2,
  note: 3,
  links: 4,
  memory: 5,
  folder: 6,
  tag: 7,
};

const EVIDENCE_WEIGHT: Record<BridgeEvidenceKind, number> = {
  handoff: 4,
  compare: 3,
  helper: 3,
  note: 3,
  links: 2.5,
  memory: 2.5,
  folder: 2,
  tag: 1,
};

/** Finds every real cross-project connection in the knowledge graph. */
export function analyzeBridges(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>): BridgeAnalysis {
  const byId = new Map<string, GraphNode>();
  const projectIds = new Set<number>();
  for (const n of graph.nodes) {
    byId.set(n.id, n);
    if (n.type === 'project' && n.project !== undefined) projectIds.add(n.project);
  }

  const adj = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    let a = adj.get(e.from);
    if (!a) adj.set(e.from, (a = []));
    a.push(e);
    let b = adj.get(e.to);
    if (!b) adj.set(e.to, (b = []));
    b.push(e);
  }

  // Pass 1: intrinsic project membership (projects, chats, docs, files).
  const nodeProjects = new Map<string, Set<number>>();
  const addProj = (id: string, p: number) => {
    if (!projectIds.has(p)) return;
    let s = nodeProjects.get(id);
    if (!s) nodeProjects.set(id, (s = new Set()));
    s.add(p);
  };
  for (const n of graph.nodes) {
    if (n.project !== undefined) addProj(n.id, n.project);
  }

  // Pass 2: direct 1-hop project links for shared-capable nodes (notes, memories, folders).
  for (const n of graph.nodes) {
    if (n.type !== 'note' && n.type !== 'memory' && n.type !== 'folder') continue;
    for (const e of adj.get(n.id) ?? []) {
      const other = byId.get(e.from === n.id ? e.to : e.from);
      if (other?.project !== undefined) addProj(n.id, other.project);
    }
  }

  // Pass 3: tags inherit projects from the notes/chats tagged with them.
  for (const n of graph.nodes) {
    if (n.type !== 'tag') continue;
    for (const e of adj.get(n.id) ?? []) {
      const otherId = e.from === n.id ? e.to : e.from;
      const ps = nodeProjects.get(otherId);
      if (ps) for (const p of ps) addProj(n.id, p);
    }
  }

  const pairMap = new Map<string, { a: number; b: number; items: BridgeEvidence[]; seen: Set<string> }>();
  const record = (p1: number, p2: number, item: BridgeEvidence, dedupeKey: string) => {
    if (p1 === p2 || !projectIds.has(p1) || !projectIds.has(p2)) return;
    const a = Math.min(p1, p2);
    const b = Math.max(p1, p2);
    const key = `${a}|${b}`;
    let entry = pairMap.get(key);
    if (!entry) {
      entry = { a, b, items: [], seen: new Set() };
      pairMap.set(key, entry);
    }
    if (entry.seen.has(dedupeKey)) return;
    entry.seen.add(dedupeKey);
    entry.items.push(item);
  };

  const sharedNodeIds = new Set<string>();
  const bridgeNodeIds = new Set<string>();
  const crossEdgeIndices = new Set<number>();

  // Shared hub nodes (notes, memories, folders, tags) spanning 2+ projects.
  for (const n of graph.nodes) {
    if (n.type !== 'note' && n.type !== 'memory' && n.type !== 'folder' && n.type !== 'tag') continue;
    const ps = nodeProjects.get(n.id);
    if (!ps || ps.size < 2) continue;
    sharedNodeIds.add(n.id);
    bridgeNodeIds.add(n.id);
    const sorted = [...ps].sort((x, y) => x - y);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        record(sorted[i]!, sorted[j]!, { kind: n.type, label: n.label, nodeIds: [n.id] }, `node:${n.id}`);
      }
    }
  }

  // Direct edges whose endpoints belong to different projects, plus edges into shared bridge nodes.
  graph.edges.forEach((e, idx) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return;
    if (sharedNodeIds.has(e.from) || sharedNodeIds.has(e.to)) {
      crossEdgeIndices.add(idx);
      if (a.type !== 'project') bridgeNodeIds.add(a.id);
      if (b.type !== 'project') bridgeNodeIds.add(b.id);
      return;
    }
    const pa = nodeProjects.get(a.id);
    const pb = nodeProjects.get(b.id);
    if (!pa || !pb || pa.size === 0 || pb.size === 0) return;
    let spans = false;
    for (const p1 of pa) {
      for (const p2 of pb) {
        if (p1 === p2) continue;
        spans = true;
        const kind: BridgeEvidenceKind =
          e.kind === 'handoff' || e.kind === 'compare' || e.kind === 'helper' ? e.kind : 'links';
        record(
          p1,
          p2,
          {
            kind,
            label: `${a.label} ↔ ${b.label}`,
            nodeIds: [a.id, b.id],
            edge: { from: e.from, to: e.to, kind: e.kind },
          },
          `edge:${a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`}:${kind}`,
        );
      }
    }
    if (spans) {
      crossEdgeIndices.add(idx);
      bridgeNodeIds.add(a.id);
      bridgeNodeIds.add(b.id);
    }
  });

  const bridges: ProjectBridge[] = [];
  for (const [key, entry] of pairMap) {
    entry.items.sort((x, y) => EVIDENCE_RANK[x.kind] - EVIDENCE_RANK[y.kind] || x.label.localeCompare(y.label));
    const weight = entry.items.reduce((sum, it) => sum + EVIDENCE_WEIGHT[it.kind], 0);
    bridges.push({
      key,
      a: entry.a,
      b: entry.b,
      aId: `p:${entry.a}`,
      bId: `p:${entry.b}`,
      weight,
      items: entry.items,
    });
  }
  bridges.sort((x, y) => y.weight - x.weight || x.key.localeCompare(y.key));

  const byProject = new Map<number, ProjectBridge[]>();
  for (const br of bridges) {
    for (const pid of [br.a, br.b]) {
      let list = byProject.get(pid);
      if (!list) byProject.set(pid, (list = []));
      list.push(br);
    }
  }

  return { nodeProjects, bridges, byProject, sharedNodeIds, bridgeNodeIds, crossEdgeIndices };
}

/** Compact one-line summary of the evidence linking two projects, with node IDs for AI models. */
export function describeBridgeItems(items: BridgeEvidence[], max = 4): string {
  const shown = items.slice(0, max).map((it) => {
    const id = it.nodeIds[0] ?? '';
    switch (it.kind) {
      case 'folder':
        return `folder ${id} "${it.label}"`;
      case 'note':
        return `note ${id} "${it.label}"`;
      case 'memory':
        return `memory ${id}`;
      case 'tag':
        return `${it.label} (${id})`;
      case 'handoff':
        return `handoff (${it.nodeIds.join(' → ')})`;
      case 'compare':
        return `side-by-side (${it.nodeIds.join(', ')})`;
      case 'helper':
        return `helper (${it.nodeIds.join(', ')})`;
      default:
        return `link (${it.nodeIds.join(' ↔ ')})`;
    }
  });
  return items.length > max ? `${shown.join(', ')} (+${items.length - max} more)` : shown.join(', ');
}
