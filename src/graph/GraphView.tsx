// The City as a knowledge graph: every project, chat, doc, note and changed file, and the real links
// between them. The same graph the models read with graph_map, graph_node and project_brief, so
// "Copy for AI" hands a model exactly what it would get itself.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GraphEdgeKind,
  GraphNeighbor,
  GraphNode,
  GraphNodeDetail,
  GraphNodeType,
  KnowledgeGraph,
} from '../../electron/shared/types';
import { GRAPH_NODE_TYPES } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { BrainTabs } from '../brain/BrainTabs';
import { Icon } from '../components/Icon';
import { Layout } from './layout';
import { GraphPainter, MODEL_COLORS, TYPE_NAMES, colorOf, type DrawState } from './draw';
import './graph.css';

interface Props {
  watching?: boolean;
  activity?: import('../../electron/graph/watch').WatchEvent[];
  onToggleWatch?(): void;
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onError(message: string): void;
  /** Back to the Brain's neural core. */
  onOpenCore?(): void;
  /** To the cards: my Markdown notes as a table. */
  onOpenCards?(): void;
  /** Changes when my folders do: the lobes are redrawn. */
  foldersKey?: string;
}

declare global {
  interface Window {
    /** Test builds only: the graph's state, for the end-to-end tests. */
    __graph?: { layout: Layout | null; select(id: string): void };
  }
}

const TYPE_WORD: Record<GraphNodeType, string> = {
  project: 'Project',
  chat: 'Chat',
  doc: 'Project doc',
  note: 'Vault note',
  file: 'Changed file',
  memory: 'Memory',
  tag: 'Tag',
  folder: 'Sidebar folder',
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

const HIDDEN_KEY = 'nightport.graph.hidden';
const MODEL_WORDS: Record<string, string> = {
  claude: 'Claude',
  'claude-api': 'Claude (API)',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Local',
};
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function ago(t: number): string {
  if (!t) return '';
  const d = (Date.now() - t) / 864e5;
  if (d < 1 / 24) return 'just now';
  if (d < 1) return `${Math.round(d * 24)} h ago`;
  if (d < 45) return `${Math.round(d)} d ago`;
  return new Date(t).toLocaleDateString();
}

function sizeWords(n: GraphNode): string {
  switch (n.type) {
    case 'project':
      return '';
    case 'file':
      return `${n.size} edit${n.size === 1 ? '' : 's'}`;
    case 'tag':
      return `${n.size} note${n.size === 1 ? '' : 's'}`;
    case 'memory':
    case 'folder':
      return '';
    default:
      return `${n.size.toLocaleString()} words`;
  }
}

export function GraphView({
  busyChatIds,
  waitingChatIds,
  onOpenChat,
  onOpenNote,
  onError,
  onOpenCore,
  onOpenCards,
  foldersKey,
  watching,
  activity,
  onToggleWatch,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef<GraphPainter | null>(null);
  const layout = useRef<Layout | null>(null);
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [hidden, setHidden] = useState<Set<GraphNodeType>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as GraphNodeType[]);
    } catch {
      return new Set();
    }
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<GraphNodeDetail | null>(null);
  const [hover, setHover] = useState<{ node: GraphNode; x: number; y: number } | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const motion = useMemo(() => !reducedMotion(), []);
  const state = useRef<DrawState>({
    hidden,
    hover: null,
    selected: null,
    lit: null,
    matches: null,
    busy: new Set(),
    waiting: new Set(),
    motion,
  });
  const search = useRef<HTMLInputElement>(null);
  const latest = useRef({ onOpenChat, onOpenNote, onError });
  latest.current = { onOpenChat, onOpenNote, onError };

  // Neighbours, for lighting a node's links.
  const adj = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of graph?.edges ?? []) {
      if (!m.has(e.from)) m.set(e.from, new Set());
      if (!m.has(e.to)) m.set(e.to, new Set());
      m.get(e.from)!.add(e.to);
      m.get(e.to)!.add(e.from);
    }
    return m;
  }, [graph]);
  const readers = useMemo(() => {
    const result = new Map<string, Set<string>>();
    for (const e of activity ?? []) {
      const matched = graph?.nodes.filter(
        (n) =>
          n.id === e.target ||
          (n.type === 'project' && n.label === e.target) ||
          (n.path &&
            (n.project === e.projectId || n.type === 'note') &&
            (n.path.replaceAll('\\', '/') === e.target || e.target.endsWith('/' + n.path.replaceAll('\\', '/')))),
      );
      for (const id of matched?.length ? matched.map((n) => n.id) : [`c:${e.chatId}`]) {
        const labels = result.get(id) ?? new Set<string>();
        labels.add(`${e.provider} (chat ${e.chatId})`);
        result.set(id, labels);
      }
    }
    return result;
  }, [activity, graph]);
  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);

  const litOf = useCallback(
    (id: string | null): Set<string> | null => {
      if (!id) return null;
      const out = new Set<string>([id, ...(adj.get(id) ?? [])]);
      // A project lights its whole neighbourhood: its chats' notes and files too.
      if (byId.get(id)?.type === 'project')
        for (const n of Array.from(out))
          if (byId.get(n)?.type === 'chat')
            for (const m of adj.get(n) ?? []) if (byId.get(m)?.type !== 'project') out.add(m);
      return out;
    },
    [adj, byId],
  );

  // Data: now, when the window comes back, and a few seconds after chats change.
  const load = useCallback(() => {
    void unwrap(api.graph.snapshot())
      .then(setGraph)
      .catch((e: unknown) => latest.current.onError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 4000);
    };
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'busy' || event.kind === 'handoffs' || event.kind === 'chat') soon();
    });
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  // A folder renamed or recolored in the sidebar: fetch again so the lobes follow.
  const firstFolders = useRef(true);
  useEffect(() => {
    if (firstFolders.current) {
      firstFolders.current = false;
      return;
    }
    load();
  }, [foldersKey, load]);

  // The layout follows the data, keeping where things were.
  useEffect(() => {
    if (!graph) return;
    if (!layout.current) {
      layout.current = new Layout(graph.nodes, graph.edges);
      if (!motion) layout.current.settle();
      else for (let i = 0; i < 120; i++) layout.current.tick();
      requestAnimationFrame(() => fit());
    } else layout.current.set(graph.nodes, graph.edges);
    if (!motion) layout.current.settle();
    void unwrap(api.app.info()).then((info) => {
      if (!info.packaged) window.__graph = { layout: layout.current, select: (id) => select(id, true) };
    });
  }, [graph]);

  // Canvas size.
  useEffect(() => {
    const el = wrap.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    painter.current = new GraphPainter(cv);
    const ro = new ResizeObserver(() => painter.current?.resize(el.clientWidth, el.clientHeight));
    ro.observe(el);
    painter.current.resize(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // The frame loop: simulation while it settles, and drawing (pulses need it while anything is live).
  const fly = useRef<{
    from: { x: number; y: number; k: number };
    to: { x: number; y: number; k: number };
    t0: number;
  } | null>(null);
  useEffect(() => {
    let raf = 0;
    const frame = (t: number) => {
      const L = layout.current;
      const P = painter.current;
      if (L && P) {
        for (let i = 0; i < 2; i++) L.tick();
        const f = fly.current;
        if (f) {
          const p = Math.min(1, (t - f.t0) / 650);
          const e = 1 - Math.pow(1 - p, 3);
          P.cam = {
            x: f.from.x + (f.to.x - f.from.x) * e,
            y: f.from.y + (f.to.y - f.from.y) * e,
            k: f.from.k * Math.pow(f.to.k / f.from.k, e),
          };
          if (p >= 1) fly.current = null;
        }
        P.draw(L, state.current, t);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const flyTo = (to: { x: number; y: number; k: number }) => {
    const P = painter.current;
    if (!P) return;
    if (!motion) {
      P.cam = to;
      return;
    }
    fly.current = { from: { ...P.cam }, to, t0: performance.now() };
  };

  /** The width the card takes on the right, so what's framed stays clear of it. */
  const cardInset = (withCard: boolean) => {
    const P = painter.current;
    return withCard && P ? Math.min(380 + 28, P.width * 0.42 + 28) : 0;
  };

  const fit = (only?: Set<string>, withCard = Boolean(state.current.selected)) => {
    const L = layout.current;
    const P = painter.current;
    if (!L || !P || !P.width) return;
    // Everything: the whole brain and its rings, which stand still while it settles.
    const R = Math.max(L.shape.rx * 2 + L.shape.gap, L.shape.ry) * 1.1;
    const b = only
      ? L.bounds((n) => !state.current.hidden.has(n.node.type) && only.has(n.id))
      : { x0: -R, y0: -R, x1: R, y1: R };
    if (!b) return;
    const pad = 70;
    const right = cardInset(withCard);
    // The legend stands over the left edge: leave it room, as the card on the right has.
    const left = 250;
    const k = Math.min(
      1.7,
      Math.max(
        0.08,
        Math.min((P.width - right - left - pad * 2) / (b.x1 - b.x0 || 1), (P.height - pad * 2) / (b.y1 - b.y0 || 1)),
      ),
    );
    flyTo({ x: (b.x0 + b.x1) / 2 + (right - left) / 2 / k, y: (b.y0 + b.y1) / 2, k });
  };

  const select = (id: string | null, flyThere = false) => {
    setSelected(id);
    setDetail(null);
    if (!id) return;
    void unwrap(api.graph.node({ id }))
      .then((d) => setDetail(d))
      .catch((e: unknown) => latest.current.onError(e instanceof Error ? e.message : String(e)));
    const L = layout.current;
    const i = L?.index.get(id);
    if (flyThere && L && i !== undefined) {
      const n = L.nodes[i]!;
      if (n.node.type === 'project' || n.node.type === 'folder') fit(litOf(id) ?? undefined, true);
      else {
        const k = Math.max(painter.current?.cam.k ?? 1, 1.3);
        flyTo({ x: n.x + cardInset(true) / 2 / k, y: n.y, k });
      }
    }
  };

  // Keep the draw state current.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !graph) return null;
    const words = q.split(/\s+/);
    const scored = graph.nodes
      .filter((n) => !hidden.has(n.type))
      .map((n) => {
        const label = n.label.toLowerCase();
        const hay = `${label} ${n.sub ?? ''} ${n.path ?? ''} ${n.gist ?? ''}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return null;
        const s =
          (label === q ? 10 : label.startsWith(q) ? 6 : label.includes(q) ? 4 : 1) + Math.min(3, (n.degree ?? 0) / 5);
        return { n, s };
      })
      .filter((x): x is { n: GraphNode; s: number } => x !== null)
      .sort((a, b) => b.s - a.s || b.n.time - a.n.time);
    return scored.map((x) => x.n);
  }, [query, graph, hidden]);
  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    const s = state.current;
    s.hidden = hidden;
    s.watched = readers;
    s.selected = selected;
    s.hover = hover?.node.id ?? null;
    s.lit = litOf(selected ?? hover?.node.id ?? null);
    s.matches = matches ? new Set(matches.map((n) => n.id)) : null;
    s.busy = new Set(busyChatIds);
    s.waiting = new Set(waitingChatIds);
  }, [hidden, selected, hover, matches, busyChatIds, waitingChatIds, litOf, readers]);

  useEffect(() => localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])), [hidden]);

  // Pointer: drag the sky to pan, drag a node to move it, wheel to zoom, click to select.
  const drag = useRef<{ kind: 'pan' | 'node'; id?: string; x: number; y: number; moved: boolean } | null>(null);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const P = painter.current;
    const L = layout.current;
    if (!P || !L) return;
    const [x, y] = local(e);
    const hit = P.hit(L, x, y, hidden);
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { kind: hit ? 'node' : 'pan', id: hit?.id, x, y, moved: false };
    fly.current = null;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const P = painter.current;
    const L = layout.current;
    if (!P || !L) return;
    const [x, y] = local(e);
    const d = drag.current;
    if (d) {
      if (Math.hypot(x - d.x, y - d.y) > 3) d.moved = true;
      if (!d.moved) return;
      if (d.kind === 'pan') {
        P.cam.x -= (x - d.x) / P.cam.k;
        P.cam.y -= (y - d.y) / P.cam.k;
        d.x = x;
        d.y = y;
      } else {
        const n = L.nodes[L.index.get(d.id!)!]!;
        const [wx, wy] = P.toWorld(x, y);
        n.fx = wx;
        n.fy = wy;
        L.reheat(0.12);
      }
      return;
    }
    const hit = P.hit(L, x, y, hidden);
    setHover((h) => (hit ? { node: hit.node, x, y } : h ? null : h));
    canvas.current!.style.cursor = hit ? 'pointer' : 'grab';
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    const L = layout.current;
    if (!d || !L) return;
    if (d.kind === 'node') {
      const n = L.nodes[L.index.get(d.id!)!];
      if (n) {
        n.fx = n.fy = null;
      }
    }
    if (!d.moved) select(d.kind === 'node' ? d.id! : null);
    void e;
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const P = painter.current;
    const L = layout.current;
    if (!P || !L) return;
    const [x, y] = local(e);
    const hit = P.hit(L, x, y, hidden);
    if (!hit) return fit();
    open(hit.node);
  };
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const P = painter.current;
      if (!P) return;
      fly.current = null;
      const r = cv.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const [wx, wy] = P.toWorld(sx, sy);
      const k = Math.min(6, Math.max(0.05, P.cam.k * Math.exp(-e.deltaY * 0.0015)));
      P.cam.k = k;
      const [nx, ny] = P.toWorld(sx, sy);
      P.cam.x += wx - nx;
      P.cam.y += wy - ny;
    };
    cv.addEventListener('wheel', onWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onWheel);
  }, []);

  const open = (n: GraphNode) => {
    if (n.type === 'chat' && n.chatId) latest.current.onOpenChat(n.chatId);
    else if (n.type === 'note' && n.path) latest.current.onOpenNote(n.path);
    else select(n.id, true);
  };

  const copy = (id: string, what: 'brief' | 'id') => {
    const done = (label: string) => {
      setCopied(label);
      setTimeout(() => setCopied(null), 1800);
    };
    if (what === 'id') {
      void navigator.clipboard.writeText(id).then(() => done('id'));
      return;
    }
    void unwrap(api.graph.brief({ id }))
      .then((text) => navigator.clipboard.writeText(text))
      .then(() => done('brief'))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  // Keys: / or Ctrl+K to search, Esc to clear, F to fit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (e.key === 'Escape' && !typing) {
        select(null);
      } else if (e.key.toLowerCase() === 'f' && !typing && !e.ctrlKey && !e.metaKey) fit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** My folders, as the brain's lobes, in their colors. */
  const lobes = useMemo(
    () =>
      (graph?.nodes ?? [])
        .filter((n) => n.type === 'folder')
        .map((n) => ({ id: n.id, label: n.label, color: n.color ?? '#9aa0b8' })),
    [graph],
  );

  const counts = useMemo(() => {
    const c = new Map<GraphNodeType, number>();
    for (const n of graph?.nodes ?? []) c.set(n.type, (c.get(n.type) ?? 0) + 1);
    return c;
  }, [graph]);

  const toggle = (t: GraphNodeType) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  const results = matches?.slice(0, 8) ?? [];
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && results[active]) {
      select(results[active]!.id, true);
      setQuery('');
      search.current?.blur();
    } else if (e.key === 'Escape') {
      setQuery('');
      search.current?.blur();
    }
  };

  const groups = useMemo(() => {
    const g = new Map<string, GraphNeighbor[]>();
    for (const x of detail?.neighbors ?? []) {
      const word = EDGE_WORDS[x.kind][x.dir === 'out' ? 0 : 1];
      g.set(word, [...(g.get(word) ?? []), x]);
    }
    return [...g];
  }, [detail]);

  const sel = detail?.node ?? (selected ? byId.get(selected) : undefined);
  const empty = graph && graph.nodes.length === 0;

  return (
    <section className="graph-pane" data-testid="graph-pane" aria-label="City: the knowledge graph">
      <div className="city-toolbar graph-toolbar" role="toolbar" aria-label="Knowledge graph">
        <BrainTabs
          current="graph"
          onPick={{ ...(onOpenCore ? { core: onOpenCore } : {}), ...(onOpenCards ? { cards: onOpenCards } : {}) }}
          testIdPrefix="graph"
        />
        <div className="graph-search">
          <Icon name="search" size={14} />
          <input
            ref={search}
            type="search"
            placeholder="Find a project, chat, doc or file"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            aria-label="Find in the graph"
            aria-controls="graph-results"
            aria-activedescendant={results[active] ? `graph-r-${active}` : undefined}
            data-testid="graph-search"
          />
          <kbd>/</kbd>
          {query.trim() && (
            <ul className="graph-results" id="graph-results" role="listbox" data-testid="graph-results">
              {results.length === 0 && <li className="graph-results-none">Nothing matches</li>}
              {results.map((n, i) => (
                <li
                  key={n.id}
                  id={`graph-r-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    select(n.id, true);
                    setQuery('');
                  }}
                >
                  <span className="graph-dot" style={{ background: colorOf(n) }} />
                  <span className="graph-r-label">{n.label}</span>
                  <span className="graph-r-type">{TYPE_WORD[n.type]}</span>
                </li>
              ))}
              {matches && matches.length > results.length && (
                <li className="graph-results-none">{matches.length - results.length} more lit on the map</li>
              )}
            </ul>
          )}
        </div>
        <span className="spacer" />
        {graph && (
          <span className="graph-stats" data-testid="graph-stats">
            {graph.nodes.length.toLocaleString()} nodes · {graph.edges.length.toLocaleString()} links
          </span>
        )}
        <button type="button" className="ghost small" onClick={() => fit()} title="F" data-testid="graph-fit">
          <Icon name="fit" size={14} />
          Fit to window
        </button>
      </div>

      <div className="graph-stage" ref={wrap}>
        <canvas
          ref={canvas}
          className="graph-canvas"
          role="img"
          aria-label={
            graph
              ? `Knowledge graph: ${graph.nodes.length} nodes and ${graph.edges.length} links. Use Find to reach a node; its card lists its links.`
              : 'Knowledge graph, loading'
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={onDoubleClick}
          data-testid="graph-canvas"
        />

        <nav className="graph-legend" aria-label="Show or hide kinds of node" data-testid="graph-legend">
          <h4>Kinds</h4>
          {GRAPH_NODE_TYPES.filter((t) => counts.get(t)).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={!hidden.has(t)}
              onClick={() => toggle(t)}
              className={hidden.has(t) ? 'off' : ''}
            >
              <span className={`graph-shape graph-shape-${t}`} aria-hidden="true" />
              {TYPE_NAMES[t]}
              <span className="graph-count">{counts.get(t)}</span>
            </button>
          ))}
          {lobes.length > 0 && (
            <>
              <h4>Folders</h4>
              {lobes.map((f) => (
                <button key={f.id} type="button" onClick={() => select(f.id, true)} title={`Fly to ${f.label}`}>
                  <span className="graph-dot" style={{ background: f.color, color: f.color }} aria-hidden="true" />
                  {f.label}
                  <span className="graph-count">{(adj.get(f.id)?.size ?? 0).toLocaleString()}</span>
                </button>
              ))}
            </>
          )}
          <h4>Models</h4>
          <div className="graph-models">
            {Object.entries(MODEL_COLORS)
              .filter(([m]) => graph?.nodes.some((n) => n.provider === m))
              .map(([m, c]) => (
                <span key={m}>
                  <span className="graph-dot" style={{ background: c, color: c }} aria-hidden="true" />
                  {MODEL_WORDS[m] ?? m}
                </span>
              ))}
          </div>
          {onToggleWatch && (
            <>
              <h4>Agents</h4>
              <button type="button" aria-pressed={Boolean(watching)} onClick={onToggleWatch} data-testid="graph-watch">
                <span className="graph-shape graph-shape-chat" aria-hidden="true" />
                {watching ? 'Watching agents' : 'Watch agents at work'}
              </button>
            </>
          )}
        </nav>

        {hover && !drag.current && hover.node.id !== selected && (
          <div className="graph-tip" style={{ left: hover.x + 14, top: hover.y + 14 }} role="tooltip">
            <div className="graph-tip-type" style={{ color: colorOf(hover.node) }}>
              {TYPE_WORD[hover.node.type]}
            </div>
            <div className="graph-tip-label">{hover.node.label}</div>
            {hover.node.sub && hover.node.sub !== hover.node.label && (
              <div className="graph-tip-sub">{hover.node.sub}</div>
            )}
            {readers.has(hover.node.id) && <div>Reading: {[...readers.get(hover.node.id)!].join(', ')}</div>}
            {hover.node.gist && <div className="graph-tip-gist">{hover.node.gist}</div>}
          </div>
        )}

        {empty && (
          <div className="graph-empty">
            <h3>Nothing to map yet</h3>
            <p>Start a chat in a project and it appears here, with the project's docs and the files it changes.</p>
          </div>
        )}

        <p className="graph-hint" aria-hidden="true">
          Scroll to zoom · drag to move · click for its card · double-click to open
        </p>

        {sel && (
          <aside className="graph-card" aria-label={`${TYPE_WORD[sel.type]}: ${sel.label}`} data-testid="graph-card">
            <header>
              <span className="graph-chip" style={{ color: colorOf(sel), borderColor: `${colorOf(sel)}66` }}>
                {sel.type === 'chat' && sel.provider ? `${TYPE_WORD.chat} · ${sel.provider}` : TYPE_WORD[sel.type]}
              </span>
              <button type="button" className="ghost small icon-only" aria-label="Close" onClick={() => select(null)}>
                <Icon name="x" size={13} />
              </button>
            </header>
            <h3>{sel.label}</h3>
            {sel.sub && sel.sub !== sel.label && <p className="graph-card-sub">{sel.sub}</p>}
            <p className="graph-card-meta">
              {[ago(sel.time), sizeWords(sel), `${sel.degree ?? 0} links`].filter(Boolean).join(' · ')}
            </p>
            <div className="graph-card-actions">
              {(sel.type === 'chat' || sel.type === 'note') && (
                <button type="button" className="small" onClick={() => open(sel)} data-testid="graph-open">
                  <Icon name="external" size={13} />
                  {sel.type === 'chat' ? 'Open chat' : 'Open note'}
                </button>
              )}
              {detail?.absPath && (
                <button
                  type="button"
                  className="small"
                  onClick={() =>
                    void unwrap(api.graph.reveal({ id: sel.id })).catch((e: unknown) =>
                      onError(e instanceof Error ? e.message : String(e)),
                    )
                  }
                >
                  <Icon name="folder" size={13} />
                  Show in folder
                </button>
              )}
              <button
                type="button"
                className="small"
                onClick={() => copy(sel.id, 'brief')}
                title={
                  sel.type === 'project'
                    ? 'The project brief a model gets from project_brief'
                    : 'What a model gets from graph_node'
                }
                data-testid="graph-copy-brief"
              >
                <Icon name={copied === 'brief' ? 'check' : 'sparkle'} size={13} />
                {copied === 'brief' ? 'Copied' : 'Copy for AI'}
              </button>
              <button
                type="button"
                className="ghost small"
                onClick={() => copy(sel.id, 'id')}
                title="The id the graph tools take"
              >
                <Icon name={copied === 'id' ? 'check' : 'copy'} size={13} />
                <code>{sel.id.length > 28 ? `${sel.id.slice(0, 27)}…` : sel.id}</code>
              </button>
            </div>
            {detail?.absPath && <p className="graph-card-path">{detail.absPath}</p>}
            {sel.gist && !detail?.excerpt && <p className="graph-card-gist">{sel.gist}</p>}
            {detail?.outline && detail.outline.length > 1 && (
              <div className="graph-card-section">
                <h4>Sections</h4>
                <ol className="graph-outline">
                  {detail.outline.slice(0, 14).map((h, i) => (
                    <li key={i} style={{ paddingLeft: (h.depth - 1) * 10 }}>
                      {h.text}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {detail?.excerpt && (
              <div className="graph-card-section">
                <h4>{sel.type === 'chat' ? 'First ask and last reply' : 'From the top'}</h4>
                <pre className="graph-excerpt">{detail.excerpt.slice(0, 1600)}</pre>
              </div>
            )}
            {groups.map(([word, list]) => (
              <div key={word} className="graph-card-section">
                <h4>
                  {word} <span className="graph-count">{list.length}</span>
                </h4>
                <ul className="graph-links">
                  {list.slice(0, 12).map((x) => (
                    <li key={`${word}-${x.node.id}`}>
                      <button type="button" onClick={() => select(x.node.id, true)} title={x.node.sub}>
                        <span className="graph-dot" style={{ background: colorOf(x.node) }} />
                        <span className="graph-link-label">{x.node.label}</span>
                        {x.node.type === 'chat' && <span className="graph-link-meta">{ago(x.node.time)}</span>}
                      </button>
                    </li>
                  ))}
                  {list.length > 12 && <li className="graph-more">and {list.length - 12} more</li>}
                </ul>
              </div>
            ))}
          </aside>
        )}
      </div>
    </section>
  );
}
