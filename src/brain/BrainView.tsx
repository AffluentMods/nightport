// The Brain: 3D Obsidian-style neural connectome over Nightport's real knowledge graph.
// Every project, chat, doc, vault note, changed file, memory, tag and folder is a live 3D node
// inside the optical-glass brain, with cross-project bridges routed across the corpus callosum,
// instant search (/ or Ctrl+K), Obsidian hover spotlighting, lenses (Network / Bridges / Activity),
// and a universal node inspector.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  GraphEdgeKind,
  GraphNeighbor,
  GraphNode,
  GraphNodeDetail,
  GraphNodeType,
  KnowledgeGraph,
} from '../../electron/shared/types';
import { GRAPH_NODE_TYPES } from '../../electron/shared/types';
import { analyzeBridges, describeBridgeItems, type ProjectBridge } from '../../electron/shared/bridges';
import { api, unwrap } from '../api';
import { FullView, fileSize } from '../components/FilesPane';
import { Icon, ModelIcon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { colorOf, lobeColorOf, TYPE_NAMES } from '../graph/draw';
import { NeuralCore, type CoreLens, type ShellMode } from './NeuralCore';
import './brain.css';

interface Props {
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onError(message: string): void;
  onShowMap(): void;
  /** To the cards: my Markdown notes as a table. */
  onShowCards?(): void;
  /** The Brain's voice assistant docked below the core. */
  assistant?: ReactNode;
}

interface ProjectSummary {
  project: GraphNode;
  color: string;
  chats: GraphNode[];
  docs: GraphNode[];
  notes: GraphNode[];
  files: GraphNode[];
  memories: GraphNode[];
  bridges: ProjectBridge[];
  busy: boolean;
  waiting: boolean;
}

const HIDDEN_PROJECTS_KEY = 'nightport.core.hiddenProjects';
const HIDDEN_TYPES_KEY = 'nightport.core.hiddenTypes';
const ORBIT_KEY = 'nightport.core.orbit';
const SHELL_KEY = 'nightport.core.shell';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const TYPE_WORD: Record<GraphNodeType, string> = {
  project: 'Project',
  chat: 'Chat',
  doc: 'Project doc',
  note: 'Vault note',
  file: 'Changed file',
  memory: 'Memory',
  tag: 'Tag',
  folder: 'Folder',
};

const EDGE_WORDS: Record<GraphEdgeKind, [string, string]> = {
  in: ['In', 'Contains'],
  filed: ['Filed in', 'Holds'],
  of: ['Belongs to', 'Notes'],
  links: ['Links to', 'Linked from'],
  tagged: ['Tagged', 'Tagged notes'],
  about: ['About', 'Notes about it'],
  changed: ['Changed', 'Changed by'],
  handoff: ['Handed off to', 'Handoff from'],
  compare: ['Side by side with', 'Side by side with'],
  helper: ['Helper of', 'Helpers'],
  taught: ['Taught', 'Taught by'],
};

const SHELL_CYCLE: ShellMode[] = ['filigree', 'plexus', 'off'];
const SHELL_LABEL: Record<ShellMode, string> = {
  plexus: 'Dense outline',
  filigree: 'Light outline',
  off: 'No outline',
};

const ago = (t: number) => {
  if (!t) return '';
  const d = (Date.now() - t) / 864e5;
  if (d < 1 / 24) return 'now';
  if (d < 1) return `${Math.round(d * 24)}h`;
  if (d < 45) return `${Math.round(d)}d`;
  return new Date(t).toLocaleDateString();
};

/** Compact 14-day synaptic activity sparkline. */
function Trace({ data, color }: { data: number[]; color: string }) {
  const max = Math.max(1, ...data);
  const w = 240;
  const h = 40;
  const pts = data.map((v, i) => [(i / Math.max(1, data.length - 1)) * w, h - 4 - (v / max) * (h - 9)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg className="core-trace" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity="0.14" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Lightweight structural fingerprint so unchanged graph snapshots skip layout re-settling. */
function graphFingerprint(g: KnowledgeGraph): string {
  let h1 = 2166136261;
  let h2 = 2166136261;
  const mix = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h1 ^= s.charCodeAt(i);
      h1 = Math.imul(h1, 16777619);
    }
  };
  for (const n of g.nodes) {
    mix(n.id);
    mix(n.label);
    h2 = Math.imul(h2 ^ (n.size | 0) ^ (n.folder ?? 0), 16777619);
    if (n.color) mix(n.color);
  }
  for (const e of g.edges) {
    mix(e.from);
    mix(e.to);
    h2 = Math.imul(h2 ^ e.kind.charCodeAt(0) ^ (e.weight | 0), 16777619);
  }
  return `${g.nodes.length}:${g.edges.length}:${h1 >>> 0}:${h2 >>> 0}`;
}

interface CardDomCache {
  op: string;
  pe: string;
  tf: string;
}

interface SatDomCache {
  id: string;
  text: string;
  color: string;
  active: boolean;
  tf: string;
  hidden: boolean;
}

export function BrainView({
  busyChatIds,
  waitingChatIds,
  onOpenChat,
  onOpenNote,
  onError,
  onShowMap,
  onShowCards,
  assistant,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const core = useRef<NeuralCore | null>(null);
  const projectTagsRef = useRef(new Map<string, HTMLButtonElement>());
  const cardCacheRef = useRef(new WeakMap<HTMLButtonElement, CardDomCache>());
  const satLabelsRef = useRef<HTMLDivElement>(null);
  const satPoolRef = useRef<{ el: HTMLButtonElement; cache: SatDomCache }[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hoverPosRef = useRef({ x: 0, y: 0 });
  const lastGraphSigRef = useRef('');

  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [activity, setActivity] = useState<Record<number, number[]>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GraphNodeDetail | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeBridgeKey, setActiveBridgeKey] = useState<string | null>(null);
  const [lens, setLens] = useState<CoreLens>('network');
  const [hopDepth, setHopDepth] = useState<1 | 2>(1);
  const [railOpen, setRailOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [copied, setCopied] = useState<'brief' | 'subgraph' | 'id' | 'path' | 'content' | null>(null);
  const [rawPreview, setRawPreview] = useState(false);
  const [zoomImage, setZoomImage] = useState<{ preview: NonNullable<GraphNodeDetail['preview']>; name: string } | null>(
    null,
  );

  const [orbit, setOrbit] = useState(() => localStorage.getItem(ORBIT_KEY) !== 'off');
  const [shell, setShell] = useState<ShellMode>(() => {
    const s = localStorage.getItem(SHELL_KEY);
    return s === 'plexus' || s === 'off' ? s : 'filigree';
  });
  const [hiddenProjects, setHiddenProjects] = useState<Set<number>>(() => {
    try {
      return new Set(
        (JSON.parse(localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? '[]') as number[]).filter(Number.isFinite),
      );
    } catch {
      return new Set();
    }
  });
  const [hiddenTypes, setHiddenTypes] = useState<Set<GraphNodeType>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(HIDDEN_TYPES_KEY) ?? '[]') as GraphNodeType[]);
    } catch {
      return new Set();
    }
  });

  const motion = useMemo(() => !reducedMotion(), []);
  const latest = useRef({ onOpenChat, onOpenNote, onError });
  latest.current = { onOpenChat, onOpenNote, onError };

  const busy = useMemo(() => new Set(busyChatIds), [busyChatIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = useMemo(() => new Set(waitingChatIds), [waitingChatIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // Indexed graph & real cross-project bridge analysis (recomputed ONLY when graph structure changes).
  const graphModel = useMemo(() => {
    if (!graph) return null;
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const adj = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      let a = adj.get(e.from);
      if (!a) adj.set(e.from, (a = new Set()));
      a.add(e.to);
      let b = adj.get(e.to);
      if (!b) adj.set(e.to, (b = new Set()));
      b.add(e.from);
    }
    const bridgeAnalysis = analyzeBridges(graph);

    const projects = graph.nodes
      .filter((n) => n.type === 'project')
      .sort((a, b) => (a.project ?? 0) - (b.project ?? 0));

    const nodesByProject = new Map<number, GraphNode[]>();
    for (const n of graph.nodes) {
      if (n.type === 'project' || n.project === undefined) continue;
      let list = nodesByProject.get(n.project);
      if (!list) nodesByProject.set(n.project, (list = []));
      list.push(n);
    }

    const baseSummaries = projects.map((p) => {
      const mine = p.project !== undefined ? (nodesByProject.get(p.project) ?? []) : [];
      const chats = mine.filter((n) => n.type === 'chat').sort((a, b) => b.time - a.time);
      const docs = mine.filter((n) => n.type === 'doc').sort((a, b) => a.label.localeCompare(b.label));
      const files = mine.filter((n) => n.type === 'file').sort((a, b) => b.size - a.size || b.time - a.time);
      const chatIds = new Set(chats.map((c) => c.id));
      const noteSeen = new Set<string>();
      const notes: GraphNode[] = [];
      const memories: GraphNode[] = [];
      for (const e of graph.edges) {
        if ((e.to === p.id && e.kind === 'about') || (chatIds.has(e.to) && e.kind === 'of')) {
          const n = byId.get(e.from);
          if (n?.type === 'note' && !noteSeen.has(n.id)) {
            noteSeen.add(n.id);
            notes.push(n);
          } else if (n?.type === 'memory' && !noteSeen.has(n.id)) {
            noteSeen.add(n.id);
            memories.push(n);
          }
        }
      }
      return {
        project: p,
        color: lobeColorOf(p),
        chats,
        docs,
        notes,
        files,
        memories,
        bridges: p.project !== undefined ? (bridgeAnalysis.byProject.get(p.project) ?? []) : [],
      };
    });

    const counts = new Map<GraphNodeType, number>();
    for (const n of graph.nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);

    return { byId, adj, bridges: bridgeAnalysis, baseSummaries, counts };
  }, [graph]);

  // Attach live busy/waiting status cheaply over the ~16 projects without re-running bridge analysis.
  const model = useMemo(() => {
    if (!graphModel) return null;
    const summaries: ProjectSummary[] = graphModel.baseSummaries.map((s) => ({
      ...s,
      busy: s.chats.some((c) => c.chatId !== undefined && busy.has(c.chatId)),
      waiting: s.chats.some((c) => c.chatId !== undefined && waiting.has(c.chatId)),
    }));
    const summaryById = new Map(summaries.map((s) => [s.project.id, s]));
    return {
      byId: graphModel.byId,
      adj: graphModel.adj,
      bridges: graphModel.bridges,
      summaries,
      summaryById,
      counts: graphModel.counts,
    };
  }, [graphModel, busy, waiting]);

  // Neighborhood helper (1-hop or 2-hop, Obsidian-style).
  const neighborhoodOf = useCallback(
    (id: string | null, depth: 1 | 2): Set<string> | null => {
      if (!id || !model) return null;
      const out = new Set<string>([id]);
      let frontier = [id];
      for (let step = 0; step < depth; step++) {
        const next: string[] = [];
        for (const cur of frontier) {
          for (const nb of model.adj.get(cur) ?? []) {
            if (!out.has(nb)) {
              out.add(nb);
              next.push(nb);
            }
          }
        }
        frontier = next;
      }
      // If a project is focused at depth 1, also pull its chats' changed files & chat notes so the lobe feels complete.
      if (depth === 1 && model.byId.get(id)?.type === 'project') {
        const snapshot = Array.from(out);
        for (const nb of snapshot) {
          if (model.byId.get(nb)?.type === 'chat') {
            for (const sub of model.adj.get(nb) ?? []) {
              const t = model.byId.get(sub)?.type;
              if (t === 'file' || t === 'note' || t === 'memory') out.add(sub);
            }
          }
        }
      }
      return out;
    },
    [model],
  );

  // Active bridge isolation node set.
  const activeBridgeNodes = useMemo(() => {
    if (!activeBridgeKey || !model) return null;
    const br = model.bridges.bridges.find((b) => b.key === activeBridgeKey);
    if (!br) return null;
    const set = new Set<string>([br.aId, br.bId]);
    for (const it of br.items) {
      for (const nid of it.nodeIds) {
        set.add(nid);
        // Include immediate connector chats/notes attached to this shared node inside projects a & b.
        for (const nb of model.adj.get(nid) ?? []) {
          const n = model.byId.get(nb);
          if (n && (n.project === br.a || n.project === br.b)) set.add(nb);
        }
      }
    }
    return set;
  }, [activeBridgeKey, model]);

  // Search matches across the whole 3D brain.
  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !graph) return null;
    const words = q.split(/\s+/);
    const scored = graph.nodes
      .filter((n) => !hiddenTypes.has(n.type))
      .map((n) => {
        const label = n.label.toLowerCase();
        const hay = `${label} ${n.sub ?? ''} ${n.path ?? ''} ${n.gist ?? ''}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return null;
        const s =
          (label === q ? 12 : label.startsWith(q) ? 7 : label.includes(q) ? 4 : 1) +
          (n.type === 'project' ? 2 : 0) +
          Math.min(3, (n.degree ?? 0) / 5);
        return { n, s };
      })
      .filter((x): x is { n: GraphNode; s: number } => x !== null)
      .sort((a, b) => b.s - a.s || b.n.time - a.n.time);
    return scored.map((x) => x.n);
  }, [query, graph, hiddenTypes]);

  useEffect(() => setSearchIdx(0), [query]);

  const matchIdSet = useMemo(() => (searchMatches ? new Set(searchMatches.map((n) => n.id)) : null), [searchMatches]);

  const litIds = useMemo(() => {
    const target = focusedId ?? selectedId ?? hoveredId ?? null;
    return neighborhoodOf(target, hopDepth);
  }, [focusedId, selectedId, hoveredId, hopDepth, neighborhoodOf]);

  // Load graph snapshot + 14-day activity on mount, on chat events, and on window focus.
  useEffect(() => {
    const load = () => {
      void unwrap(api.graph.snapshot())
        .then((next) => {
          const sig = graphFingerprint(next);
          if (sig === lastGraphSigRef.current) return;
          lastGraphSigRef.current = sig;
          setGraph(next);
        })
        .catch((e: unknown) => latest.current.onError(e instanceof Error ? e.message : String(e)));
      void unwrap(api.graph.activity())
        .then(setActivity)
        .catch(() => undefined);
    };
    load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'busy' || event.kind === 'chat' || event.kind === 'handoffs') {
        if (timer) clearTimeout(timer);
        timer = setTimeout(load, 2600);
      }
    });
    window.addEventListener('focus', load);
    return () => {
      off();
      window.removeEventListener('focus', load);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Load rich node detail whenever any node is selected.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let alive = true;
    void unwrap(api.graph.node({ id: selectedId }))
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {
        if (alive) setDetail(null);
      });
    return () => {
      alive = false;
    };
  }, [selectedId]);

  const selectNode = useCallback((id: string | null, fly = false, close = false) => {
    setActiveBridgeKey(null);
    setSelectedId(id);
    setRawPreview(false);
    if (!id) setFocusedId(null);
    if (id) {
      if (fly && close) {
        core.current?.triggerNodeClick(id);
        core.current?.flyToNode(id, true);
      } else {
        core.current?.triggerNodeClick(id);
      }
    }
  }, []);

  const focusNode = useCallback((id: string | null) => {
    setActiveBridgeKey(null);
    setFocusedId(id);
    if (id) {
      setSelectedId(id);
      core.current?.flyToNode(id, true);
    } else {
      core.current?.reset();
    }
  }, []);

  const openNode = useCallback(
    (n: GraphNode) => {
      if (n.type === 'chat' && n.chatId) latest.current.onOpenChat(n.chatId);
      else if (n.type === 'note' && n.path) latest.current.onOpenNote(n.path);
      else focusNode(n.id);
    },
    [focusNode],
  );

  // Refs synced each render for the 60fps HUD projection callback.
  const hudStateRef = useRef({
    summaries: [] as ProjectSummary[],
    byId: new Map<string, GraphNode>(),
    selectedId: null as string | null,
    focusedId: null as string | null,
    hoveredId: null as string | null,
    litIds: null as Set<string> | null,
    activeBridgeNodes: null as Set<string> | null,
    matchIdSet: null as Set<string> | null,
    hiddenProjects: new Set<number>(),
    lens: 'network' as CoreLens,
  });
  hudStateRef.current = {
    summaries: model?.summaries ?? [],
    byId: model?.byId ?? new Map(),
    selectedId,
    focusedId,
    hoveredId,
    litIds,
    activeBridgeNodes,
    matchIdSet,
    hiddenProjects,
    lens,
  };

  /** Moves the hover tooltip purely on the GPU compositor thread (zero React state updates). */
  const positionTip = useCallback((x: number, y: number) => {
    hoverPosRef.current = { x, y };
    const el = tipRef.current;
    if (!el) return;
    const tx = Math.max(8, Math.min(x + 16, (core.current?.width ?? 1200) - 270));
    const ty = Math.max(8, Math.min(y + 16, (core.current?.height ?? 800) - 140));
    el.style.transform = `translate3d(${tx.toFixed(0)}px, ${ty.toFixed(0)}px, 0)`;
  }, []);

  /** Runs only when camera/state moved: updates cached project tags & pooled neighborhood labels with zero DOM thrash. */
  const placeLabels = useCallback(() => {
    const c = core.current;
    if (!c) return;
    const st = hudStateRef.current;
    const W = c.width;
    const H = c.height;

    const placedBoxes: [number, number, number, number][] = [];
    const collides = (x0: number, y0: number, x1: number, y1: number) =>
      placedBoxes.some(([a, b, r, bot]) => x0 < r && x1 > a && y0 < bot && y1 > b);

    const setCardStyle = (el: HTMLButtonElement, op: string, pe: string, tf: string) => {
      let cache = cardCacheRef.current.get(el);
      if (!cache) {
        cache = { op: '', pe: '', tf: '' };
        cardCacheRef.current.set(el, cache);
      }
      if (cache.op !== op) {
        cache.op = op;
        el.style.opacity = op;
      }
      if (cache.pe !== pe) {
        cache.pe = pe;
        el.style.pointerEvents = pe;
      }
      if (tf && cache.tf !== tf) {
        cache.tf = tf;
        el.style.transform = tf;
      }
    };

    // 1. Minimal floating project micro-tags (.core-card) positioned cleanly beside their 3D hubs.
    const projIds: string[] = [];
    for (const s of st.summaries) {
      if (s.project.project === undefined || !st.hiddenProjects.has(s.project.project)) projIds.push(s.project.id);
    }
    const projectedProjects = c.projectIds(projIds);
    const projPos = new Map(projectedProjects.map((p) => [p.id, p]));

    // Prioritize selected/hovered projects first so they never get pushed aside.
    const orderedProj = [...st.summaries].sort(
      (a, b) =>
        Number(b.project.id === st.selectedId || b.project.id === st.hoveredId) -
          Number(a.project.id === st.selectedId || a.project.id === st.hoveredId) ||
        (projPos.get(a.project.id)?.depth ?? 2) - (projPos.get(b.project.id)?.depth ?? 2),
    );

    const spotlight = st.activeBridgeNodes ?? st.litIds ?? st.matchIdSet;
    for (const s of orderedProj) {
      const el = projectTagsRef.current.get(s.project.id);
      if (!el) continue;
      const p = projPos.get(s.project.id);
      if (!p || !p.visible || p.x < 12 || p.x > W - 12 || p.y < 46 || p.y > H - 72) {
        setCardStyle(el, '0', 'none', '');
        continue;
      }
      const tagW = Math.min(148, 34 + s.project.label.length * 6.5);
      const tagH = 22;
      let tx = p.x + 12;
      let ty = p.y - 11;
      if (tx + tagW > W - 18) tx = p.x - tagW - 12;

      // Gentle vertical nudge if another nearer tag occupies the same pixels.
      let tries = 0;
      while (collides(tx - 2, ty - 2, tx + tagW + 2, ty + tagH + 2) && tries < 6) {
        ty += tries % 2 === 0 ? 24 : -24 * (Math.floor(tries / 2) + 1);
        tries++;
      }
      const fits = ty >= 52 && ty <= H - 84 && !collides(tx - 2, ty - 2, tx + tagW + 2, ty + tagH + 2);
      const isKey = s.project.id === st.selectedId || s.project.id === st.focusedId || s.project.id === st.hoveredId;
      const dimmed = spotlight !== null && !spotlight.has(s.project.id);
      // Depth-fade back-hemisphere tags subtly for natural 3D perspective.
      const depthAlpha = Math.max(0.42, Math.min(1, 1.35 - (p.depth + 1) * 0.42));

      if ((!fits && !isKey) || (dimmed && !isKey && (st.selectedId || st.focusedId || st.activeBridgeNodes))) {
        setCardStyle(el, '0', 'none', '');
      } else {
        placedBoxes.push([tx - 2, ty - 2, tx + tagW + 2, ty + tagH + 2]);
        const op = (isKey ? 1 : dimmed ? 0.2 : st.focusedId ? 0.28 : depthAlpha).toFixed(2);
        const pe = dimmed && !isKey ? 'none' : 'auto';
        const rx = Math.round(tx * 2) * 0.5;
        const ry = Math.round(ty * 2) * 0.5;
        setCardStyle(el, op, pe, `translate3d(${rx}px, ${ry}px, 0)`);
      }
    }

    // 2. Dynamic Obsidian neighborhood labels (.core-sat) pooled with attribute caching (zero textContent churn).
    const satBox = satLabelsRef.current;
    if (!satBox) return;
    const pool = satPoolRef.current;

    const candidateIds = new Set<string>();
    const activeSet = st.activeBridgeNodes ?? (st.focusedId || st.selectedId ? st.litIds : st.matchIdSet);
    if (activeSet) {
      for (const id of activeSet) {
        const n = st.byId.get(id);
        if (!n || n.type === 'project') continue;
        candidateIds.add(id);
      }
    }

    const projectedSats = candidateIds.size > 0 ? c.projectIds(candidateIds) : [];
    const shown: typeof projectedSats = [];
    const maxSats = st.focusedId ? 24 : 14;
    for (const p of projectedSats) {
      if (shown.length >= maxSats) break;
      if (p.x < 16 || p.x > W - 16 || p.y < 52 || p.y > H - 86) continue;
      const lblW = Math.min(176, 26 + Math.min(p.label.length, 26) * 6.2);
      const lblH = 20;
      const x = p.x + 9;
      const y = p.y - 10;
      const isPrimary = p.id === st.selectedId || p.id === st.focusedId || p.id === st.hoveredId;
      if (!isPrimary && collides(x - 3, y - 2, x + lblW + 3, y + lblH + 2)) continue;
      placedBoxes.push([x - 3, y - 2, x + lblW + 3, y + lblH + 2]);
      shown.push({ ...p, x, y });
    }

    for (let k = 0; k < shown.length; k++) {
      const s = shown[k]!;
      let entry = pool[k];
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'core-sat';
        el.onclick = () => {
          const id = el.dataset.id;
          if (!id) return;
          const node = hudStateRef.current.byId.get(id);
          if (hudStateRef.current.selectedId === id && node) openNode(node);
          else selectNode(id, true, false);
        };
        el.ondblclick = () => {
          const id = el.dataset.id;
          const node = id ? hudStateRef.current.byId.get(id) : undefined;
          if (node) openNode(node);
        };
        satBox.appendChild(el);
        entry = {
          el,
          cache: { id: '', text: '', color: '', active: false, tf: '', hidden: false },
        };
        pool.push(entry);
      }
      const { el, cache } = entry;
      if (cache.hidden) {
        cache.hidden = false;
        el.style.display = '';
      }
      if (cache.id !== s.id) {
        cache.id = s.id;
        el.dataset.id = s.id;
      }
      const short = s.label.length > 28 ? `${s.label.slice(0, 27)}…` : s.label;
      if (cache.text !== short) {
        cache.text = short;
        el.textContent = short;
      }
      if (cache.color !== s.color) {
        cache.color = s.color;
        el.style.setProperty('--sat-color', s.color);
      }
      const active = s.id === st.selectedId || s.id === st.hoveredId;
      if (cache.active !== active) {
        cache.active = active;
        el.classList.toggle('active', active);
      }
      const rx = Math.round(s.x * 2) * 0.5;
      const ry = Math.round(s.y * 2) * 0.5;
      const tf = `translate3d(${rx}px, ${ry}px, 0)`;
      if (cache.tf !== tf) {
        cache.tf = tf;
        el.style.transform = tf;
      }
    }
    for (let k = shown.length; k < pool.length; k++) {
      const entry = pool[k]!;
      if (!entry.cache.hidden) {
        entry.cache.hidden = true;
        entry.el.style.display = 'none';
      }
    }
  }, [openNode, selectNode]);

  // Mount WebGL NeuralCore engine once.
  useEffect(() => {
    if (!host.current) return;
    const engine = new NeuralCore(host.current, {
      motion,
      onHoverChange: (id, x, y) => {
        hoverPosRef.current = { x, y };
        setHoveredId(id);
        positionTip(x, y);
      },
      onHoverMove: (x, y) => {
        positionTip(x, y);
      },
      onSelect: (id) => {
        setActiveBridgeKey(null);
        setSelectedId(id);
        setRawPreview(false);
        if (!id) setFocusedId(null);
        else core.current?.triggerNodeClick(id);
      },
      onDoubleClick: (id) => {
        if (!id) {
          setFocusedId(null);
          core.current?.reset();
          return;
        }
        const n = hudStateRef.current.byId.get(id);
        if (n && (n.type === 'chat' || n.type === 'note') && hudStateRef.current.selectedId === id) {
          openNode(n);
        } else {
          setActiveBridgeKey(null);
          setFocusedId(id);
          setSelectedId(id);
          core.current?.flyToNode(id, true);
        }
      },
      onFrame: (cameraMoved) => {
        if (cameraMoved) placeLabels();
      },
    });
    core.current = engine;
    engine.setAutoRotate(orbit);
    return () => {
      engine.dispose();
      core.current = null;
      satPoolRef.current = [];
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Push graph data into the 3D engine.
  useEffect(() => {
    if (!graph || !core.current) return;
    core.current.setGraph(graph);
  }, [graph]);

  // Push live visual state (filters, lens, spotlight, hover, selection, activity) to the 3D engine.
  useEffect(() => {
    core.current?.setVisualState({
      hiddenTypes,
      hiddenProjects,
      lens,
      shell,
      selectedId,
      focusedId,
      hoveredId,
      litIds,
      matchIds: matchIdSet,
      activeBridgeNodes,
      busyChats: busy,
      waitingChats: waiting,
    });
  }, [
    hiddenTypes,
    hiddenProjects,
    lens,
    shell,
    selectedId,
    focusedId,
    hoveredId,
    litIds,
    matchIdSet,
    activeBridgeNodes,
    busy,
    waiting,
  ]);

  useEffect(() => {
    core.current?.setAutoRotate(orbit);
    localStorage.setItem(ORBIT_KEY, orbit ? 'on' : 'off');
  }, [orbit]);

  useEffect(() => {
    localStorage.setItem(SHELL_KEY, shell);
  }, [shell]);

  useEffect(() => {
    localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([...hiddenProjects]));
  }, [hiddenProjects]);

  useEffect(() => {
    localStorage.setItem(HIDDEN_TYPES_KEY, JSON.stringify([...hiddenTypes]));
  }, [hiddenTypes]);

  // Obsidian-grade keyboard shortcuts: / or Ctrl+K search, Esc clear, F/R reset, B bridges lens, 1/2 hop depth.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable);
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === 'Escape' && !typing) {
        if (activeBridgeKey) setActiveBridgeKey(null);
        else if (focusedId) focusNode(null);
        else selectNode(null);
      } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'f' || k === 'r') {
          setFocusedId(null);
          setActiveBridgeKey(null);
          core.current?.reset();
        } else if (k === 'b') {
          setLens((cur) => (cur === 'bridges' ? 'network' : 'bridges'));
        } else if (k === '1') {
          setHopDepth(1);
        } else if (k === '2') {
          setHopDepth(2);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeBridgeKey, focusedId, focusNode, selectNode]);

  // Clipboard helpers for AI handoff.
  const flashCopied = (kind: 'brief' | 'subgraph' | 'id') => {
    setCopied(kind);
    setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1600);
  };

  const copyBrief = (id: string) =>
    void unwrap(api.graph.brief({ id }))
      .then((t) => navigator.clipboard.writeText(t))
      .then(() => flashCopied('brief'))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  const copySubgraphForAI = (node: GraphNode) => {
    if (!model) return;
    const lines: string[] = [
      `Nightport 3D connectome neighborhood for ${node.id} "${node.label}" (${TYPE_WORD[node.type]}):`,
    ];
    if (node.type === 'project' && node.project !== undefined) {
      const brs = model.bridges.byProject.get(node.project) ?? [];
      if (brs.length) {
        lines.push('', `Cross-project bridges (${brs.length}):`);
        for (const br of brs) {
          const otherId = br.a === node.project ? br.bId : br.aId;
          const otherLabel = model.byId.get(otherId)?.label ?? otherId;
          lines.push(`- ${otherId} "${otherLabel}": ${describeBridgeItems(br.items)}`);
        }
      }
    }
    const nb = neighborhoodOf(node.id, hopDepth);
    if (nb) {
      lines.push('', `Connected nodes (${hopDepth}-hop, ${nb.size - 1} neighbors: pass any id to graph_node):`);
      for (const id of nb) {
        if (id === node.id) continue;
        const n = model.byId.get(id);
        if (n) lines.push(`- ${n.id} [${n.type}] "${n.label}"${n.sub && n.sub !== n.label ? ` (${n.sub})` : ''}`);
      }
    }
    void navigator.clipboard
      .writeText(lines.join('\n'))
      .then(() => flashCopied('subgraph'))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const copyId = (id: string) =>
    void navigator.clipboard
      .writeText(id)
      .then(() => flashCopied('id'))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  // Search box keyboard navigation.
  const searchResults = searchMatches?.slice(0, 8) ?? [];
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSearchIdx((i) => Math.min(searchResults.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSearchIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && searchResults[searchIdx]) {
      const pick = searchResults[searchIdx]!;
      selectNode(pick.id, true, false);
      setQuery('');
      searchRef.current?.blur();
    } else if (e.key === 'Escape') {
      setQuery('');
      searchRef.current?.blur();
    }
  };

  // Grouped neighbors for non-project universal inspector.
  const neighborGroups = useMemo(() => {
    const g = new Map<string, GraphNeighbor[]>();
    for (const x of detail?.neighbors ?? []) {
      const word = EDGE_WORDS[x.kind][x.dir === 'out' ? 0 : 1];
      let list = g.get(word);
      if (!list) g.set(word, (list = []));
      list.push(x);
    }
    return [...g];
  }, [detail]);

  const selNode = selectedId ? (detail?.node ?? model?.byId.get(selectedId)) : undefined;
  const selProject = selNode?.type === 'project' ? model?.summaryById.get(selNode.id) : undefined;
  const hoveredNode = hoveredId && hoveredId !== selectedId ? model?.byId.get(hoveredId) : undefined;
  const hoveredProjects = hoveredNode ? model?.bridges.nodeProjects.get(hoveredNode.id) : undefined;

  const working = busyChatIds.length;
  const asking = waitingChatIds.length;
  const bridgeCount = model?.bridges.bridges.length ?? 0;

  const toggleType = (t: GraphNodeType) =>
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  const toggleProject = (pid: number) =>
    setHiddenProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });

  const cycleShell = () => setShell((s) => SHELL_CYCLE[(SHELL_CYCLE.indexOf(s) + 1) % SHELL_CYCLE.length]!);

  return (
    <section className="core-pane" data-testid="core-pane" aria-label="Brain: 3D neural knowledge graph">
      <div className="core-stage" ref={host} data-testid="core-stage" />

      <header className="core-bar">
        <div className="core-tabs" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected="true" className="on">
            Core
          </button>
          <button type="button" role="tab" aria-selected="false" onClick={onShowMap} data-testid="core-show-map">
            Map
          </button>
          {onShowCards && (
            <button type="button" role="tab" aria-selected="false" onClick={onShowCards} data-testid="core-show-cards">
              Cards
            </button>
          )}
        </div>

        <div className="core-search">
          <Icon name="search" size={13} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Find project, chat, doc, note, file, #tag…"
            aria-label="Search 3D neural graph"
            data-testid="core-search"
          />
          <kbd>/</kbd>
          {query.trim() && (
            <ul className="core-search-results" role="listbox" data-testid="core-search-results">
              {searchResults.length === 0 && <li className="empty">No matching nodes</li>}
              {searchResults.map((n, i) => (
                <li
                  key={n.id}
                  role="option"
                  aria-selected={i === searchIdx}
                  onMouseEnter={() => setSearchIdx(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectNode(n.id, true, false);
                    setQuery('');
                  }}
                >
                  <span className="core-dot" style={{ background: colorOf(n) }} />
                  <span className="core-sr-label">{n.label}</span>
                  <span className="core-sr-type">{TYPE_WORD[n.type]}</span>
                </li>
              ))}
              {searchMatches && searchMatches.length > searchResults.length && (
                <li className="empty">+{searchMatches.length - searchResults.length} more illuminated in 3D</li>
              )}
            </ul>
          )}
        </div>

        <div className="core-lenses" role="group" aria-label="Lens">
          {(
            [
              ['network', 'Network'],
              ['bridges', 'Bridges'],
              ['activity', 'Activity'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={lens === id ? 'on' : ''}
              onClick={() => {
                setLens(id);
                setActiveBridgeKey(null);
              }}
              data-testid={`core-lens-${id}`}
            >
              {label}
              {id === 'bridges' && bridgeCount > 0 && <span className="core-lens-count">{bridgeCount}</span>}
            </button>
          ))}
        </div>

        <span className="spacer" />

        <button
          type="button"
          className="core-btn"
          onClick={cycleShell}
          title="Cycle anatomical brain wireframe (Plexus / Filigree / Off)"
          data-testid="core-shell-toggle"
        >
          {SHELL_LABEL[shell]}
        </button>
        <button
          type="button"
          className={`core-btn ${orbit ? 'on' : ''}`}
          onClick={() => setOrbit((o) => !o)}
          aria-pressed={orbit}
          title="Toggle slow auto-orbit"
        >
          Orbit
        </button>
        <button
          type="button"
          className="core-btn"
          onClick={() => {
            setFocusedId(null);
            setSelectedId(null);
            setActiveBridgeKey(null);
            setQuery('');
            core.current?.reset();
          }}
          title="Reset camera (R)"
        >
          <Icon name="fit" size={13} />
          Reset
        </button>
      </header>

      {/* Left collapsible graph control rail */}
      {railOpen ? (
        <aside className="core-panel core-rail" aria-label="Graph controls">
          <div className="core-rail-head">
            <div className="core-live">
              <span className={`core-led ${working ? 'on' : asking ? 'wait' : ''}`} />
              <span>
                {working} active · {asking} waiting
              </span>
            </div>
            <button
              type="button"
              className="core-x"
              onClick={() => setRailOpen(false)}
              aria-label="Hide panel"
              title="Collapse rail"
            >
              <Icon name="chevronLeft" size={13} />
            </button>
          </div>

          <div className="core-metrics">
            <span>{graph?.nodes.length ?? 0} nodes</span>
            <span>{graph?.edges.length ?? 0} links</span>
            <span>{bridgeCount} bridges</span>
          </div>

          <h4>Nodes</h4>
          <div className="core-kinds" data-testid="core-kinds">
            {GRAPH_NODE_TYPES.filter((t) => t !== 'project' && (model?.counts.get(t) ?? 0) > 0).map((t) => {
              const off = hiddenTypes.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  className={`core-kind ${off ? 'off' : ''}`}
                  aria-pressed={!off}
                  onClick={() => toggleType(t)}
                >
                  <span className={`core-shape core-shape-${t}`} aria-hidden="true" />
                  <span className="core-kind-name">{TYPE_NAMES[t]}</span>
                  <span className="core-kind-n">{model?.counts.get(t) ?? 0}</span>
                </button>
              );
            })}
          </div>

          <h4>Projects · {model?.summaries.length ?? 0}</h4>
          <ul className="core-lobes">
            {(model?.summaries ?? []).map((s) => {
              const pid = s.project.project;
              const isHidden = pid !== undefined && hiddenProjects.has(pid);
              const isSelected = selectedId === s.project.id;
              return (
                <li key={s.project.id} className={isSelected ? 'selected' : ''}>
                  <button
                    type="button"
                    className={`core-lobe-name ${isHidden ? 'off' : ''}`}
                    onClick={() => selectNode(s.project.id, true, false)}
                    onDoubleClick={() => focusNode(s.project.id)}
                    title={`Select ${s.project.label} (double-click to focus)`}
                  >
                    <span className="core-swatch" style={{ background: s.color }} />
                    <span className="core-lobe-label">{s.project.label}</span>
                    {s.busy && <span className="core-led on small" title="Working" />}
                    {!s.busy && s.waiting && <span className="core-led wait small" title="Waiting for you" />}
                    {s.bridges.length > 0 && (
                      <span className="core-bridge-pill" title={`Connected to ${s.bridges.length} other project(s)`}>
                        {s.bridges.length}↔
                      </span>
                    )}
                  </button>
                  {pid !== undefined && (
                    <button
                      type="button"
                      className={`core-vis ${isHidden ? 'off' : ''}`}
                      onClick={() => toggleProject(pid)}
                      aria-label={isHidden ? `Show ${s.project.label}` : `Hide ${s.project.label}`}
                      title={isHidden ? 'Show project' : 'Hide project'}
                    >
                      <Icon name="eye" size={12} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {model && model.bridges.bridges.length > 0 && (
            <>
              <h4>Cross-project bridges</h4>
              <ul className="core-bridges" data-testid="core-bridges">
                {model.bridges.bridges.slice(0, 8).map((br) => {
                  const a = model.byId.get(br.aId);
                  const b = model.byId.get(br.bId);
                  const active = activeBridgeKey === br.key;
                  return (
                    <li key={br.key}>
                      <button
                        type="button"
                        className={active ? 'on' : ''}
                        onClick={() => {
                          if (active) {
                            setActiveBridgeKey(null);
                          } else {
                            setActiveBridgeKey(br.key);
                            setSelectedId(null);
                            setFocusedId(null);
                            core.current?.pulse();
                          }
                        }}
                        title={describeBridgeItems(br.items)}
                      >
                        <span className="core-br-pair">
                          <span className="core-dot" style={{ background: a ? lobeColorOf(a) : '#7dd3fc' }} />
                          <span>{a?.label ?? br.aId}</span>
                          <span className="core-br-arrow">↔</span>
                          <span className="core-dot" style={{ background: b ? lobeColorOf(b) : '#7dd3fc' }} />
                          <span>{b?.label ?? br.bId}</span>
                        </span>
                        <span className="core-kind-n">{br.items.length}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </aside>
      ) : (
        <button
          type="button"
          className="core-rail-tab"
          onClick={() => setRailOpen(true)}
          aria-label="Show graph controls"
          title="Open graph controls"
        >
          <Icon name="chevronRight" size={13} />
          <span>Index</span>
        </button>
      )}

      {/* Featherweight 3D project anchor micro-tags (zero wall of cards!) */}
      {(model?.summaries ?? []).map((s) => (
        <button
          key={s.project.id}
          type="button"
          className={`core-card ${selectedId === s.project.id ? 'selected' : ''} ${s.busy ? 'busy' : ''}`}
          ref={(el) => {
            if (el) projectTagsRef.current.set(s.project.id, el);
            else projectTagsRef.current.delete(s.project.id);
          }}
          onClick={() => selectNode(s.project.id, true, false)}
          onDoubleClick={() => focusNode(s.project.id)}
          data-testid={`core-card-${s.project.id}`}
        >
          <span className="core-card-dot" style={{ background: s.color }} />
          <span className="core-card-name">{s.project.label}</span>
          {s.busy && <span className="core-led on small" aria-label="Working" />}
          {!s.busy && s.waiting && <span className="core-led wait small" aria-label="Needs you" />}
        </button>
      ))}

      {/* Dynamic Obsidian neighborhood labels for focused / selected / bridge / search nodes */}
      <div className="core-sats" ref={satLabelsRef} />

      {/* Lightweight cursor hover preview for any 3D node (moved via GPU transform, zero React re-renders) */}
      {hoveredNode && (
        <div
          ref={tipRef}
          className="core-tip"
          style={{
            transform: `translate3d(${Math.max(8, Math.min(hoverPosRef.current.x + 16, (core.current?.width ?? 1200) - 270)).toFixed(0)}px, ${Math.max(8, Math.min(hoverPosRef.current.y + 16, (core.current?.height ?? 800) - 140)).toFixed(0)}px, 0)`,
          }}
          role="tooltip"
        >
          <div className="core-tip-head">
            <span className="core-dot" style={{ background: colorOf(hoveredNode) }} />
            <span className="core-tip-type">
              {hoveredNode.type === 'chat' && hoveredNode.provider
                ? `Chat · ${hoveredNode.provider}`
                : TYPE_WORD[hoveredNode.type]}
            </span>
            <span className="core-tip-deg">{hoveredNode.degree ?? 0} links</span>
          </div>
          <div className="core-tip-label">{hoveredNode.label}</div>
          {hoveredNode.sub && hoveredNode.sub !== hoveredNode.label && (
            <div className="core-tip-sub">{hoveredNode.sub}</div>
          )}
          {hoveredNode.gist && <div className="core-tip-gist">{hoveredNode.gist}</div>}
          {hoveredProjects && hoveredProjects.size >= 2 && (
            <div className="core-tip-bridge">Bridges {hoveredProjects.size} projects</div>
          )}
        </div>
      )}

      {/* Universal Right Inspector: works for Projects AND Chats, Docs, Notes, Files, Memories, Tags, Folders */}
      {selNode && (
        <aside
          className="core-panel core-inspector"
          aria-label={`${selNode.label} inspector`}
          data-testid="core-inspector"
        >
          <header className="core-insp-head">
            <div className="core-insp-title">
              <div className="core-insp-kicker">
                <span className="core-dot" style={{ background: selProject ? selProject.color : colorOf(selNode) }} />
                <span>
                  {selNode.type === 'chat' && selNode.provider ? `Chat · ${selNode.provider}` : TYPE_WORD[selNode.type]}
                </span>
              </div>
              <h3>{selNode.label}</h3>
            </div>
            <button type="button" className="core-x" aria-label="Close" onClick={() => selectNode(null)}>
              <Icon name="x" size={13} />
            </button>
          </header>

          {selNode.sub && selNode.sub !== selNode.label && <p className="core-path">{selNode.sub}</p>}

          <div className="core-actions">
            <button
              type="button"
              className={`core-btn ${focusedId === selNode.id ? 'on' : ''}`}
              onClick={() => focusNode(focusedId === selNode.id ? null : selNode.id)}
              data-testid="core-fly"
            >
              <Icon name={focusedId === selNode.id ? 'fit' : 'eye'} size={13} />
              {focusedId === selNode.id ? 'Back out' : 'Focus'}
            </button>
            <div className="core-hops" role="group" aria-label="Neighborhood depth">
              <button
                type="button"
                className={hopDepth === 1 ? 'on' : ''}
                onClick={() => setHopDepth(1)}
                title="1-hop links (key 1)"
              >
                1-hop
              </button>
              <button
                type="button"
                className={hopDepth === 2 ? 'on' : ''}
                onClick={() => setHopDepth(2)}
                title="2-hop web (key 2)"
              >
                2-hop
              </button>
            </div>
            {(selNode.type === 'chat' || selNode.type === 'note') && (
              <button type="button" className="core-btn" onClick={() => openNode(selNode)}>
                <Icon name="external" size={13} />
                {selNode.type === 'chat' ? 'Open chat' : 'Open note'}
              </button>
            )}
            {detail?.absPath && (
              <>
                <button
                  type="button"
                  className="core-btn"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(detail.absPath!)
                      .then(() => {
                        setCopied('path');
                        setTimeout(() => setCopied((c) => (c === 'path' ? null : c)), 1400);
                      })
                      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
                  }
                  title="Copy full file path"
                  data-testid="core-copy-path"
                >
                  <Icon name={copied === 'path' ? 'check' : 'copy'} size={13} />
                  {copied === 'path' ? 'Copied' : 'Copy path'}
                </button>
                <button
                  type="button"
                  className="core-btn"
                  onClick={() =>
                    void unwrap(api.graph.reveal({ id: selNode.id })).catch((e: unknown) =>
                      onError(e instanceof Error ? e.message : String(e)),
                    )
                  }
                >
                  <Icon name="folder" size={13} />
                  Reveal
                </button>
              </>
            )}
            <button
              type="button"
              className="core-btn"
              onClick={() => copyBrief(selNode.id)}
              title="Copy the exact context pack AI models receive"
              data-testid="core-brief"
            >
              <Icon name={copied === 'brief' ? 'check' : 'sparkle'} size={13} />
              {copied === 'brief' ? 'Copied' : 'Copy for AI'}
            </button>
            <button
              type="button"
              className="core-btn"
              onClick={() => copySubgraphForAI(selNode)}
              title="Copy this node's connected graph neighborhood with node IDs"
            >
              <Icon name={copied === 'subgraph' ? 'check' : 'branch'} size={13} />
              {copied === 'subgraph' ? 'Copied' : 'Subgraph'}
            </button>
            {selNode.type !== 'project' && (
              <button
                type="button"
                className="core-btn mono"
                onClick={() => copyId(selNode.id)}
                title="Copy graph node id"
              >
                <Icon name={copied === 'id' ? 'check' : 'copy'} size={12} />
                {selNode.id.length > 20 ? `${selNode.id.slice(0, 19)}…` : selNode.id}
              </button>
            )}
          </div>

          {/* Project-specific overview: 14-day trace, cross-project bridges, chats, docs, hot files */}
          {selProject ? (
            <>
              <h4>Activity · 14 days</h4>
              <Trace
                data={activity[selProject.project.project ?? -1] ?? Array<number>(14).fill(0)}
                color={selProject.color}
              />

              {selProject.bridges.length > 0 && (
                <>
                  <h4>Connected projects · {selProject.bridges.length}</h4>
                  <ul className="core-bridge-list">
                    {selProject.bridges.map((br) => {
                      const otherId = br.a === selProject.project.project ? br.bId : br.aId;
                      const other = model?.byId.get(otherId);
                      const isActive = activeBridgeKey === br.key;
                      return (
                        <li key={br.key} className={isActive ? 'on' : ''}>
                          <button
                            type="button"
                            className="core-bridge-row"
                            onClick={() => {
                              setActiveBridgeKey(isActive ? null : br.key);
                              if (!isActive) core.current?.pulse();
                            }}
                          >
                            <span className="core-dot" style={{ background: other ? lobeColorOf(other) : '#7dd3fc' }} />
                            <span className="core-list-label">{other?.label ?? otherId}</span>
                            <span className="core-ago">
                              {br.items.length} link{br.items.length === 1 ? '' : 's'}
                            </span>
                          </button>
                          <div className="core-bridge-chips">
                            {br.items.slice(0, 5).map((it, idx) => (
                              <button
                                key={idx}
                                type="button"
                                className="core-ev-chip"
                                onClick={() => it.nodeIds[0] && selectNode(it.nodeIds[0], true, false)}
                                title={`Inspect ${it.label} in 3D`}
                              >
                                <span className="core-ev-kind">{it.kind}</span>
                                <span>{it.label}</span>
                              </button>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}

              <h4>Chats · {selProject.chats.length}</h4>
              <ul className="core-list">
                {selProject.chats.slice(0, 12).map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => (c.chatId ? onOpenChat(c.chatId) : selectNode(c.id, true, false))}
                      title={c.gist ?? c.sub}
                    >
                      <ModelIcon provider={(c.provider ?? 'claude') as never} size={13} />
                      <span className="core-list-label">{c.label}</span>
                      {c.chatId !== undefined && busy.has(c.chatId) ? (
                        <span className="core-led on small" title="Working" />
                      ) : (
                        <span className="core-ago">{ago(c.time)}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="core-hop-btn"
                      onClick={() => selectNode(c.id, true, false)}
                      title="Inspect in 3D"
                      aria-label={`Inspect ${c.label} in 3D`}
                    >
                      <Icon name="eye" size={12} />
                    </button>
                  </li>
                ))}
              </ul>

              {selProject.docs.length + selProject.notes.length > 0 && (
                <>
                  <h4>Docs & notes · {selProject.docs.length + selProject.notes.length}</h4>
                  <ul className="core-list">
                    {[...selProject.docs, ...selProject.notes].slice(0, 14).map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => selectNode(n.id, true, false)}
                          onDoubleClick={() =>
                            n.type === 'note' && n.path ? onOpenNote(n.path) : void api.graph.reveal({ id: n.id })
                          }
                          title={n.gist ?? n.sub}
                        >
                          <Icon name={n.type === 'doc' ? 'file' : 'notes'} size={13} />
                          <span className="core-list-label">{n.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {selProject.files.length > 0 && (
                <>
                  <h4>Most changed files · {selProject.files.length}</h4>
                  <ul className="core-list">
                    {selProject.files.slice(0, 10).map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => selectNode(f.id, true, false)} title={f.sub}>
                          <span className="core-shape core-shape-file" aria-hidden="true" />
                          <span className="core-list-label">{f.path ?? f.label}</span>
                          <span className="core-ago">{f.size}×</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {selProject.memories.length > 0 && (
                <>
                  <h4>Memory · {selProject.memories.length}</h4>
                  <ul className="core-list">
                    {selProject.memories.slice(0, 8).map((m) => (
                      <li key={m.id}>
                        <button type="button" onClick={() => selectNode(m.id, true, false)}>
                          <span className="core-shape core-shape-memory" aria-hidden="true" />
                          <span className="core-list-label">{m.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            /* Universal non-project node inspector (Chats, Docs, Notes, Files, Memories, Tags, Folders) */
            <>
              <p className="core-node-meta">
                {[
                  ago(selNode.time),
                  selNode.type === 'file' ? `${selNode.size} edits` : selNode.size ? `${selNode.size} words` : '',
                  `${selNode.degree ?? detail?.neighbors.length ?? 0} links`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {detail?.outline && detail.outline.length > 1 && (
                <>
                  <h4>Sections</h4>
                  <ol className="core-outline">
                    {detail.outline.slice(0, 12).map((h, i) => (
                      <li key={i} style={{ paddingLeft: (h.depth - 1) * 10 }}>
                        {h.text}
                      </li>
                    ))}
                  </ol>
                </>
              )}

              {detail?.preview ? (
                <div className="core-file-preview" data-testid="core-file-preview">
                  <div className="core-file-bar">
                    <h4>
                      {detail.preview.kind === 'image'
                        ? 'Image preview'
                        : detail.preview.kind === 'markdown'
                          ? 'Document'
                          : detail.preview.kind === 'text' || detail.preview.kind === 'html'
                            ? 'File content'
                            : 'Binary file'}
                    </h4>
                    <div className="core-file-tools">
                      {detail.preview.kind === 'markdown' && (
                        <button
                          type="button"
                          className={`core-btn ${rawPreview ? 'on' : ''}`}
                          onClick={() => setRawPreview((r) => !r)}
                        >
                          {rawPreview ? 'Formatted' : 'Raw'}
                        </button>
                      )}
                      {(detail.preview.kind === 'text' ||
                        detail.preview.kind === 'markdown' ||
                        detail.preview.kind === 'html') && (
                        <button
                          type="button"
                          className="core-btn"
                          onClick={() => {
                            const txt =
                              detail.preview &&
                              (detail.preview.kind === 'text' ||
                                detail.preview.kind === 'markdown' ||
                                detail.preview.kind === 'html')
                                ? detail.preview.text
                                : '';
                            void navigator.clipboard
                              .writeText(txt)
                              .then(() => {
                                setCopied('content');
                                setTimeout(() => setCopied((c) => (c === 'content' ? null : c)), 1400);
                              })
                              .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
                          }}
                        >
                          <Icon name={copied === 'content' ? 'check' : 'copy'} size={12} />
                          {copied === 'content' ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                  </div>
                  {detail.preview.kind === 'image' && (
                    <button
                      type="button"
                      className="core-file-image-btn"
                      onClick={() => setZoomImage({ preview: detail.preview!, name: selNode.label })}
                      title="Click to inspect full size"
                    >
                      <img src={detail.preview.dataUrl} alt={selNode.label} className="core-file-image" />
                    </button>
                  )}
                  {detail.preview.kind === 'markdown' &&
                    (!rawPreview ? (
                      <div className="core-file-md">
                        <Markdown text={detail.preview.text} />
                      </div>
                    ) : (
                      <pre className="core-file-code">{detail.preview.text}</pre>
                    ))}
                  {(detail.preview.kind === 'text' || detail.preview.kind === 'html') && (
                    <pre className="core-file-code">{detail.preview.text}</pre>
                  )}
                  {(detail.preview.kind === 'text' ||
                    detail.preview.kind === 'markdown' ||
                    detail.preview.kind === 'html') &&
                    detail.preview.size > 64 * 1024 && <p className="core-more">Showing first 64 KB of file.</p>}
                  {(detail.preview.kind === 'none' || detail.preview.kind === 'pdf') && (
                    <p className="core-more">File ({fileSize(detail.preview.size)}). Use Reveal to open on disk.</p>
                  )}
                </div>
              ) : (
                (detail?.excerpt || selNode.gist) && (
                  <>
                    <h4>{selNode.type === 'chat' ? 'First ask & last reply' : 'Preview'}</h4>
                    <pre className="core-excerpt">{(detail?.excerpt ?? selNode.gist ?? '').slice(0, 1400)}</pre>
                  </>
                )
              )}

              {neighborGroups.map(([word, list]) => (
                <div key={word}>
                  <h4>
                    {word} · {list.length}
                  </h4>
                  <ul className="core-list">
                    {list.slice(0, 14).map((x) => (
                      <li key={`${word}-${x.node.id}`}>
                        <button
                          type="button"
                          onClick={() => selectNode(x.node.id, true, false)}
                          onDoubleClick={() => openNode(x.node)}
                          title={x.node.sub}
                        >
                          <span className="core-dot" style={{ background: colorOf(x.node) }} />
                          <span className="core-list-label">{x.node.label}</span>
                          {x.node.type === 'chat' && <span className="core-ago">{ago(x.node.time)}</span>}
                        </button>
                      </li>
                    ))}
                    {list.length > 14 && <li className="core-more">+{list.length - 14} more</li>}
                  </ul>
                </div>
              ))}
            </>
          )}
        </aside>
      )}

      <p className="core-hint" aria-hidden="true">
        {activeBridgeKey
          ? 'Showing one bridge between projects. Press Esc to clear it.'
          : focusedId
            ? 'Showing one neighborhood. Click a node to move to it, or double-click empty space to go back.'
            : 'Drag to turn, scroll to zoom, click a node to see its links.'}
      </p>

      {zoomImage && (
        <FullView
          preview={zoomImage.preview}
          name={zoomImage.name}
          size={fileSize(zoomImage.preview.size)}
          onError={onError}
          onClose={() => setZoomImage(null)}
        />
      )}

      {assistant}
    </section>
  );
}
