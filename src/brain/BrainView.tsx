// The Brain: 3D Obsidian-style neural connectome over Nightport's real knowledge graph.
// Every project, chat, doc, vault note, changed file, memory, tag and folder is a live 3D node
// inside the optical-glass brain, with cross-project bridges routed across the corpus callosum,
// instant search (/ or Ctrl+K), Obsidian hover spotlighting, lenses (Network / Bridges / Activity),
// and a universal node inspector. The Brain opens on a plain search page (BrainHome.tsx); this picture is
// its map, made only when it is asked for.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRecording } from '../recording';
import { maskDetail, maskGraph } from './maskGraph';
import { BrainHome, type HomePlace } from './BrainHome';
import { findNodes, projectThisWeek } from './brainSearch';
import { useBrainGraph } from './useBrainGraph';
import type {
  GraphEdgeKind,
  GraphNeighbor,
  GraphNode,
  GraphNodeDetail,
  GraphNodeType,
  KnowledgeGraph,
} from '../../electron/shared/types';
import { analyzeBridges, describeBridgeItems, type ProjectBridge } from '../../electron/shared/bridges';
import { api, unwrap } from '../api';
import { FullView, fileSize } from '../components/FilesPane';
import { LinkFromContext } from '../components/snippetContext';
import { Icon, MODEL_NAMES, ModelIcon, isModelId } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { Menu } from '../components/Menu';
import { Button } from '../ui/Button';
import { MODEL_COLORS, colorOf, lobeColorOf } from '../graph/draw';
import { computeTimelineRange, earliestProjectTimes, isNodeVisibleAtTime } from './brainLayout';
import { labelWidth, placeLabels as placeLabels2D, type LabelItem } from './labelPlace';
import { NeuralCore, type CoreLens, type CoreTopology } from './NeuralCore';
import { FILE_KIND_WORD, FileCard, fileLine } from './FileCard';
import { agoWords } from './ago';
import { arrowPick, isTyping } from './keys';
import { addToComposer, composerRoom } from '../components/Composer';
import { isRemote } from '../remote/bridge';
import { has3d } from '../has3d';
import './brain.css';
import './brain-glow.css';

interface Props {
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  /** What my AIs remember: the page with the notes every new chat starts with. */
  onOpenNotes(): void;
  /** The built-in development knowledge; left out where there is none (the phone's page). */
  onOpenKnowledge?(): void;
  /** Opens a project's own page. */
  onOpenProject?(projectId: number): void;
  /** Back to the Library. */
  onBack?(): void;
  /** Opens on the map, whatever was open here last. */
  onMap?: boolean | string;
  onError(message: string): void;
  /** The Brain's voice assistant docked below the core. */
  assistant?: ReactNode;
}

interface MapProps extends Pick<Props, 'onOpenChat' | 'onOpenNote' | 'onOpenProject' | 'onError'> {
  /** Already masked while Recording mode is on. */
  graph: KnowledgeGraph | null;
  activity: Record<number, number[]>;
  busy: Set<number>;
  waiting: Set<number>;
  /** The node to open on, with its card. */
  start: string | null;
  /** Opened just now from the search page, rather than what the Brain opened on. */
  fromSearch: boolean;
  /** Back to the search page. */
  onSearch(): void;
}

/** One line of the live caption: a model read or changed something the Brain shows. */
interface LiveTouch {
  key: string;
  provider: string;
  kind: 'read' | 'write';
  label: string;
  at: number;
}

interface ProjectSummary {
  project: GraphNode;
  color: string;
  chats: GraphNode[];
  docs: GraphNode[];
  notes: GraphNode[];
  files: GraphNode[];
  memories: GraphNode[];
  totalCount: number;
  bridges: ProjectBridge[];
  busy: boolean;
  waiting: boolean;
  /** Its chats working now, and waiting on me: the tag's second line. */
  working?: number;
  needsYou?: number;
}

const HIDDEN_PROJECTS_KEY = 'nightport.core.hiddenProjects';
const HIDDEN_TYPES_KEY = 'nightport.core.hiddenTypes';
/** The left panel (projects and what to show) hidden, so the Brain has the whole width. */
const SIDE_HIDDEN_KEY = 'nightport.core.sideHidden';
const TOPOLOGY_KEY = 'nightport.core.topology';

function formatTimelineDate(ms: number, spanDays: number): string {
  const d = new Date(ms);
  if (spanDays > 120) {
    return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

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

/** The four Show switches in the left panel, and the kinds each one shows or hides. */
/** Which chats are named on the brain: none (projects only), the ones working or waiting on me, or all. */
type NamesMode = 'few' | 'active' | 'all';
const NAMES_KEY = 'nightport.brain.names';
const NAMES: { id: NamesMode; label: string; title: string }[] = [
  { id: 'few', label: 'Projects', title: 'Name only the projects' },
  { id: 'active', label: 'Active', title: 'Name projects, and chats that are working or need you' },
  { id: 'all', label: 'All', title: 'Name every chat that fits' },
];

/** A project tag's second line: "6 chats · 2 working". */
/** How much of the right edge a picked node's card takes. */
const CARD_ROOM = 410;

function tagLine(s: { chats: GraphNode[]; working?: number; needsYou?: number }): string {
  const parts = [`${s.chats.length} chat${s.chats.length === 1 ? '' : 's'}`];
  if (s.working) parts.push(`${s.working} working`);
  if (s.needsYou) parts.push(`${s.needsYou} need${s.needsYou === 1 ? 's' : ''} you`);
  return parts.join(' · ');
}

const SHOW_SWITCHES: { key: string; label: string; types: GraphNodeType[] }[] = [
  { key: 'chats', label: 'Chats', types: ['chat'] },
  { key: 'notes', label: 'Notes and docs', types: ['note', 'doc', 'tag', 'folder'] },
  { key: 'files', label: 'Changed files', types: ['file'] },
  { key: 'memory', label: 'Memory', types: ['memory'] },
];

const ago = (t: number) => agoWords(t, Date.now(), true);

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

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const weekWords = (w: { chats: number; notes: number; files: number }) =>
  `${some(w.chats, 'chat')}, ${some(w.notes, 'note')}, ${some(w.files, 'file')} changed this week`;

/** Set while the Brain opens on the map, as I left it. Without it, on the search page. */
const VIEW_KEY = 'nightport.brain.view';

export function BrainView(props: Props) {
  const { busyChatIds, waitingChatIds, onOpenChat, onOpenNote, onError, assistant } = props;
  const { graph: rawGraph, activity, failed, reload } = useBrainGraph();
  // Recording mode: everything below draws from the masked copy.
  const { redactor: rec, version: recVersion } = useRecording();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version stands for the masker's state
  const graph = useMemo(() => maskGraph(rawGraph, rec), [rawGraph, rec, recVersion]);
  const busy = useMemo(() => new Set(busyChatIds), [busyChatIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = useMemo(() => new Set(waitingChatIds), [waitingChatIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The map, on a node when one was asked for; null: the search page. */
  const [map, setMap] = useState<{ start: string | null } | null>(() =>
    props.onMap || localStorage.getItem(VIEW_KEY) === 'map'
      ? { start: typeof props.onMap === 'string' ? props.onMap : null }
      : null,
  );
  const [place, setPlace] = useState<HomePlace>({ query: '', project: null });
  const [returnTo, setReturnTo] = useState<string | null>(null);

  const openMap = (id?: string) => {
    // One thing looked up on the map is a look; the map itself is what the Brain opens on next time.
    if (!id) localStorage.setItem(VIEW_KEY, 'map');
    setReturnTo(id ?? '');
    setMap({ start: id ?? null });
  };
  const toSearch = () => {
    localStorage.removeItem(VIEW_KEY);
    setReturnTo((id) => id ?? '');
    setMap(null);
  };

  useEffect(() => {
    // The search page says it in place.
    if (failed && map) onError(failed);
  }, [failed]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="core-pane" data-testid="core-pane" aria-label="Map of your work">
      <header className="map-head" data-testid="map-head">
        {props.onBack && (
          <Button kind="quiet" size="sm" icon="chevronLeft" onClick={props.onBack} testId="map-back">
            Library
          </Button>
        )}
        <h1>Map of your work</h1>
        <p>
          {map
            ? 'Press a project to see its chats, notes and files.'
            : 'Search, or press a project to see its chats, notes and files.'}
        </p>
      </header>
      {map ? (
        <BrainMap
          graph={graph}
          activity={activity}
          busy={busy}
          waiting={waiting}
          start={map.start}
          fromSearch={returnTo !== null}
          onSearch={toSearch}
          onOpenChat={onOpenChat}
          onOpenNote={onOpenNote}
          onOpenProject={props.onOpenProject}
          onError={onError}
        />
      ) : (
        <BrainHome
          graph={graph}
          failed={failed}
          onRetry={reload}
          busy={busy}
          waiting={waiting}
          place={place}
          onPlace={setPlace}
          returnTo={returnTo}
          onOpenChat={onOpenChat}
          onOpenNote={onOpenNote}
          onOpenNotes={props.onOpenNotes}
          onOpenKnowledge={props.onOpenKnowledge}
          onOpenMap={openMap}
        />
      )}
      {assistant && <div className="core-dock">{assistant}</div>}
    </section>
  );
}

function BrainMap({
  graph,
  activity,
  busy,
  waiting,
  start,
  fromSearch,
  onSearch,
  onOpenChat,
  onOpenNote,
  onOpenProject,
  onError,
}: MapProps) {
  const host = useRef<HTMLDivElement>(null);
  const core = useRef<NeuralCore | null>(null);
  const projectTagsRef = useRef(new Map<string, HTMLButtonElement>());
  const cardCacheRef = useRef(new WeakMap<HTMLButtonElement, CardDomCache>());
  const satLabelsRef = useRef<HTMLDivElement>(null);
  const satPoolRef = useRef<{ el: HTMLButtonElement; cache: SatDomCache }[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hoverPosRef = useRef({ x: 0, y: 0 });
  const backRef = useRef<HTMLButtonElement>(null);

  // Recording mode: the graph comes masked; a card's details and the live lines are masked here.
  const { redactor: rec, version: recVersion } = useRecording();
  const [no3d, setNo3d] = useState(false);
  /** The node the map was opened on: shown even if its kind or its project had been hidden here. */
  const [first] = useState(() => graph?.nodes.find((n) => n.id === start));
  /** What chats read and changed in the last few seconds, said in words under the brain. */
  const [touches, setTouches] = useState<LiveTouch[]>([]);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const recRef = useRef(rec);
  recRef.current = rec;
  const [selectedId, setSelectedId] = useState<string | null>(first?.id ?? null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [rawDetail, setDetail] = useState<GraphNodeDetail | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version stands for the masker's state
  const detail = useMemo(() => maskDetail(rawDetail, rec), [rawDetail, rec, recVersion]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredRegionKey, setHoveredRegionKey] = useState<string | null>(null);
  const [activeBridgeKey, setActiveBridgeKey] = useState<string | null>(null);
  const [lens, setLens] = useState<CoreLens>('network');
  const [topology, setTopology] = useState<CoreTopology>(() => {
    const t = localStorage.getItem(TOPOLOGY_KEY);
    return t === 'constellation' ? 'constellation' : 'brain';
  });
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [timelinePos, setTimelinePos] = useState(1);
  const timelinePosRef = useRef(1);
  timelinePosRef.current = timelinePos;
  // Closing the timeline also stops it and shows everything again.
  const toggleTimeline = () => {
    if (!timelineOpen) return setTimelineOpen(true);
    setTimelinePlaying(false);
    setTimelinePos(1);
    setTimelineOpen(false);
  };
  const toggleTimelineRef = useRef(toggleTimeline);
  toggleTimelineRef.current = toggleTimeline;
  const [hopDepth, setHopDepth] = useState<1 | 2>(1);
  const [query, setQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [copied, setCopied] = useState<'brief' | 'subgraph' | 'id' | 'path' | 'content' | null>(null);
  const [rawPreview, setRawPreview] = useState(false);
  const [zoomImage, setZoomImage] = useState<{ preview: NonNullable<GraphNodeDetail['preview']>; name: string } | null>(
    null,
  );

  // The brain holds still: turning on its own kept moving every label (there's no Orbit button now).
  const orbit = false;
  const [sideHidden, setSideHidden] = useState(() => localStorage.getItem(SIDE_HIDDEN_KEY) === '1');
  useEffect(() => {
    if (sideHidden) localStorage.setItem(SIDE_HIDDEN_KEY, '1');
    else localStorage.removeItem(SIDE_HIDDEN_KEY);
  }, [sideHidden]);
  const [hiddenProjects, setHiddenProjects] = useState<Set<number>>(() => {
    try {
      return new Set(
        (JSON.parse(localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? '[]') as number[]).filter(
          (id) => Number.isFinite(id) && id !== first?.project,
        ),
      );
    } catch {
      return new Set();
    }
  });
  const [names, setNames] = useState<NamesMode>(() => {
    const v = localStorage.getItem(NAMES_KEY);
    return v === 'few' || v === 'all' ? v : 'active';
  });
  useEffect(() => localStorage.setItem(NAMES_KEY, names), [names]);
  const [hiddenTypes, setHiddenTypes] = useState<Set<GraphNodeType>>(() => {
    try {
      const hidden = JSON.parse(localStorage.getItem(HIDDEN_TYPES_KEY) ?? '[]') as GraphNodeType[];
      return new Set(hidden.filter((t) => t !== first?.type));
    } catch {
      return new Set();
    }
  });

  const motion = useMemo(() => !reducedMotion(), []);
  const latest = useRef({ onOpenChat, onOpenNote, onError });
  latest.current = { onOpenChat, onOpenNote, onError };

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
      // Most changed: files a chat changed. A saved asset no chat touched has no changes to rank.
      const files = mine
        .filter((n) => n.type === 'file' && !(n.saved && n.lastChatId === undefined))
        .sort((a, b) => b.size - a.size || b.time - a.time);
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
        totalCount: 1 + chats.length + docs.length + notes.length + files.length + memories.length,
        bridges: p.project !== undefined ? (bridgeAnalysis.byProject.get(p.project) ?? []) : [],
      };
    });

    const counts = new Map<GraphNodeType, number>();
    for (const n of graph.nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
    const timelineRange = computeTimelineRange(graph.nodes);
    const projectEarliest = earliestProjectTimes(graph.nodes);

    return { byId, adj, bridges: bridgeAnalysis, baseSummaries, counts, timelineRange, projectEarliest };
  }, [graph]);

  const timelineRange = graphModel?.timelineRange ?? null;
  const timelineCutoff = useMemo(() => {
    if (!timelineOpen || !timelineRange) return null;
    if (timelinePos >= 0.999) return timelineRange.max;
    return Math.round(timelineRange.min + (timelineRange.max - timelineRange.min) * Math.max(0, timelinePos));
  }, [timelineOpen, timelineRange, timelinePos]);

  const timelineVisibleCount = useMemo(() => {
    if (!graph || !timelineOpen || timelineCutoff === null) return graph?.nodes.length ?? 0;
    let count = 0;
    for (const n of graph.nodes) {
      if (isNodeVisibleAtTime(n, timelineCutoff, graphModel?.projectEarliest)) count++;
    }
    return count;
  }, [graph, timelineOpen, timelineCutoff, graphModel?.projectEarliest]);

  // Smooth timeline replay playback loop (9s from earliest to latest timestamp, auto-pauses at end).
  useEffect(() => {
    if (!timelinePlaying || !timelineOpen || !timelineRange) return;
    let rafId = 0;
    let last = performance.now();
    const durationMs = 9000;
    // The position is tracked here, not read back from a state updater (React may run those later).
    let pos = timelinePosRef.current;
    const step = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      pos = Math.min(1, pos + dt / durationMs);
      setTimelinePos(pos);
      if (pos >= 1) {
        setTimelinePlaying(false);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [timelinePlaying, timelineOpen, timelineRange]);

  // Attach live busy/waiting status cheaply over the ~16 projects without re-running bridge analysis.
  const model = useMemo(() => {
    if (!graphModel) return null;
    const summaries: ProjectSummary[] = graphModel.baseSummaries.map((s) => ({
      ...s,
      busy: s.chats.some((c) => c.chatId !== undefined && busy.has(c.chatId)),
      waiting: s.chats.some((c) => c.chatId !== undefined && waiting.has(c.chatId)),
      working: s.chats.filter((c) => c.chatId !== undefined && busy.has(c.chatId)).length,
      needsYou: s.chats.filter((c) => c.chatId !== undefined && waiting.has(c.chatId)).length,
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
    if (!query.trim() || !graph) return null;
    return findNodes(
      graph.nodes.filter((n) => !hiddenTypes.has(n.type)),
      query,
    );
  }, [query, graph, hiddenTypes]);

  useEffect(() => setSearchIdx(0), [query]);

  const matchIdSet = useMemo(() => (searchMatches ? new Set(searchMatches.map((n) => n.id)) : null), [searchMatches]);

  const litIds = useMemo(() => {
    const target = focusedId ?? selectedId ?? hoveredId ?? null;
    return neighborhoodOf(target, hopDepth);
  }, [focusedId, selectedId, hoveredId, hopDepth, neighborhoodOf]);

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

  // Picked with the keyboard, its card has the focus next; closed again, what I picked it with has.
  const card = useRef<HTMLElement>(null);
  const toCard = useRef(first !== undefined);
  const cameFrom = useRef<HTMLElement | null>(null);
  const byKey = (id: string, from: HTMLElement | null) => {
    cameFrom.current = from;
    if (id === selectedId) card.current?.focus({ preventScroll: true });
    else toCard.current = true;
  };
  // Opened from the search page, whose button is gone: the way back has the focus, or the card asked for.
  useEffect(() => {
    if (first) cameFrom.current = backRef.current;
    else if (fromSearch) backRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (selectedId && toCard.current) card.current?.focus({ preventScroll: true });
    else if (!selectedId && cameFrom.current) {
      // The card is gone, and its focus with it. Where I went myself meanwhile stays.
      if (document.activeElement === document.body && cameFrom.current.isConnected) cameFrom.current.focus();
      cameFrom.current = null;
    }
    toCard.current = false;
  }, [selectedId]);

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
    hiddenTypes: new Set<GraphNodeType>(),
    busy: new Set<number>(),
    waiting: new Set<number>(),
    lens: 'network' as CoreLens,
    names: 'active' as NamesMode,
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
    hiddenTypes,
    busy,
    waiting,
    lens,
    names,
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

  /**
   * Places the project tags and the other labels when the camera or the state moved: most important
   * first into the first free of four spots beside each node, never over another label or a node
   * (labelPlace.ts). A label with no free spot waits for hover.
   */
  const placeLabels = useCallback(() => {
    const c = core.current;
    if (!c) return;
    const st = hudStateRef.current;
    const W = c.width;
    const H = c.height;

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

    const spotlight = st.activeBridgeNodes ?? st.litIds ?? st.matchIdSet;
    // Project only nodes that matter for labels or obstacles: projecting thousands of tiny changed
    // file dots on every orbit frame stalled dragging. Keep selected/hovered/spotlight files.
    const shownIds: string[] = [];
    for (const n of st.byId.values()) {
      if (st.hiddenTypes.has(n.type)) continue;
      if (n.project !== undefined && st.hiddenProjects.has(n.project)) continue;
      if (
        n.type === 'file' &&
        n.id !== st.selectedId &&
        n.id !== st.hoveredId &&
        n.id !== st.focusedId &&
        !spotlight?.has(n.id)
      ) {
        continue;
      }
      shownIds.push(n.id);
    }
    const onScreen = c.projectIds(shownIds);
    const least = (t: GraphNodeType) => (t === 'project' ? 10 : t === 'chat' ? 6 : t === 'file' ? 2.5 : 5);
    // As big as it is drawn: a node close to the camera is far bigger than its smallest size, and the
    // picked one has its rings around it.
    const rOf = (p: { id: string; type: GraphNodeType; r: number }) =>
      Math.max(least(p.type), p.r * (p.id === st.selectedId ? 1.7 : p.type === 'project' ? 1.25 : 1));
    const obstacles = onScreen.map((p) => ({ id: p.id, x: p.x, y: p.y, r: rOf(p) }));

    // What gets a label, in order: the selected or hovered node, projects, chats that need the
    // user, chats that are working, the rest of the chats, then docs, notes and memory. Changed
    // files never do. With a selection, focus or search, only the lit nodes besides projects.
    const items: LabelItem[] = [];
    const short = (t: string) => (t.length > 28 ? `${t.slice(0, 27)}…` : t);
    for (const p of onScreen) {
      const n = st.byId.get(p.id);
      if (!n || n.type === 'file') continue;
      const key = p.id === st.selectedId || p.id === st.hoveredId || p.id === st.focusedId;
      if (n.type !== 'project' && spotlight && !spotlight.has(p.id) && !key) continue;
      // Docs, notes and memory are named only when lit (a selection, a focus or a search) or
      // hovered: a dozen README.md labels say nothing from afar.
      if (n.type !== 'project' && n.type !== 'chat' && !key && !spotlight?.has(p.id)) continue;
      // Chats: by the Names choice, so the brain isn't a wall of titles. A picked, hovered or lit
      // chat is always named.
      if (n.type === 'chat' && !key && !spotlight?.has(p.id) && n.chatId !== undefined) {
        const active = st.busy.has(n.chatId) || st.waiting.has(n.chatId);
        if (st.names === 'few' || (st.names === 'active' && !active)) continue;
      }
      const chatState =
        n.type === 'chat' && n.chatId !== undefined
          ? st.waiting.has(n.chatId)
            ? 2
            : st.busy.has(n.chatId)
              ? 3
              : 4
          : 5;
      const priority = key ? 0 : n.type === 'project' ? 1 : chatState;
      const isProject = n.type === 'project';
      items.push({
        id: p.id,
        x: p.x,
        y: p.y,
        r: rOf(p),
        // The picked project's tag is a card with a second line; the others are their name alone.
        w: isProject
          ? Math.min(210, p.id === st.selectedId ? 34 + Math.max(n.label.length * 7, 92) : 34 + n.label.length * 7.2)
          : labelWidth(short(n.label)) + 8,
        h: isProject ? (p.id === st.selectedId ? 38 : 22) : 20,
        priority,
        must: isProject,
      });
    }
    // No labels under the picked node's card.
    const right = st.selectedId ? W - CARD_ROOM - 10 : W - 8;
    const placed = placeLabels2D(items, obstacles, { left: 8, top: 8, right, bottom: H - 8 }, 40);
    const at = new Map(placed.map((p) => [p.id, p]));

    // 1. Project tags (.core-card).
    for (const s of st.summaries) {
      const el = projectTagsRef.current.get(s.project.id);
      if (!el) continue;
      const spot = at.get(s.project.id);
      if (!spot) {
        setCardStyle(el, '0', 'none', '');
        continue;
      }
      const isKey = s.project.id === st.selectedId || s.project.id === st.focusedId || s.project.id === st.hoveredId;
      const dimmed = spotlight !== null && !spotlight.has(s.project.id) && !isKey;
      setCardStyle(
        el,
        dimmed ? '0.35' : '1',
        'auto',
        // A restored sidebar shrinks the canvas before the next placement pass. Clamp using the rendered tag width.
        `translate3d(clamp(0px, ${Math.round(spot.x)}px, 100cqw - 100%), ${Math.round(spot.y)}px, 0)`,
      );
    }

    // 2. The other labels (.core-sat), pooled.
    const satBox = satLabelsRef.current;
    if (!satBox) return;
    const pool = satPoolRef.current;
    const byScreen = new Map(onScreen.map((p) => [p.id, p]));
    const shown = placed
      .filter((p) => st.byId.get(p.id)?.type !== 'project')
      .map((p) => ({ ...byScreen.get(p.id)!, x: p.x, y: p.y }));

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
      const text = short(s.label);
      if (cache.text !== text) {
        cache.text = text;
        el.textContent = text;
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

  // A new Names choice re-places the labels at once, without waiting for the camera to move.
  useEffect(() => {
    placeLabels();
  }, [names, placeLabels]);

  // Mount WebGL NeuralCore engine once.
  useEffect(() => {
    if (!host.current) return;
    const callbacks: ConstructorParameters<typeof NeuralCore>[1] = {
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
        if (n?.type === 'file') {
          // A file opens in its own app (or shows in its folder), and the brain stays where it is.
          // A phone opens nothing on the PC: there it is only picked.
          setSelectedId(id);
          if (isRemote) return;
          void unwrap(api.graph.open({ id })).catch((e: unknown) =>
            onError(e instanceof Error ? e.message : String(e)),
          );
          return;
        }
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
    };
    let engine: NeuralCore;
    try {
      engine = new NeuralCore(host.current, callbacks);
    } catch (e) {
      // Some computers have no WebGL for a page to use (no graphics driver, a remote desktop, a blocked
      // card): then there is no picture, and the list and the question box go on without it.
      if (has3d()) throw e;
      setNo3d(true);
      return;
    }
    core.current = engine;
    // The stage element holds its engine, so an end-to-end test can find where a node is drawn.
    (host.current as HTMLDivElement & { brainCore?: NeuralCore }).brainCore = engine;
    engine.setAutoRotate(orbit);
    return () => {
      engine.dispose();
      core.current = null;
      satPoolRef.current = [];
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The card for a picked node stands over the right edge: the picture centres in what is left.
  const cardOpen = selectedId !== null;
  useEffect(() => {
    core.current?.setInset(cardOpen ? CARD_ROOM : 0);
  }, [cardOpen]);

  // Push graph data into the 3D engine.
  useEffect(() => {
    if (!graph || !core.current) return;
    core.current.setGraph(graph);
  }, [graph]);

  // Opened on one thing: the camera goes to it.
  useEffect(() => {
    if (first) core.current?.triggerNodeClick(first.id);
  }, [first]);

  // Push live visual state (filters, lens, topology, timeline, spotlight, hover, selection, activity) to the 3D engine.
  useEffect(() => {
    core.current?.setVisualState({
      hiddenTypes,
      hiddenProjects,
      lens,
      topology,
      selectedId,
      focusedId,
      hoveredId,
      hoveredRegionKey,
      timelineCutoff,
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
    topology,
    selectedId,
    focusedId,
    hoveredId,
    hoveredRegionKey,
    timelineCutoff,
    litIds,
    matchIdSet,
    activeBridgeNodes,
    busy,
    waiting,
  ]);

  useEffect(() => {
    core.current?.setAutoRotate(orbit);
  }, [orbit]);

  useEffect(() => {
    localStorage.setItem(TOPOLOGY_KEY, topology);
  }, [topology]);

  useEffect(() => {
    localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([...hiddenProjects]));
  }, [hiddenProjects]);

  useEffect(() => {
    localStorage.setItem(HIDDEN_TYPES_KEY, JSON.stringify([...hiddenTypes]));
  }, [hiddenTypes]);

  // Obsidian-grade keyboard shortcuts: / or Ctrl+K search, Esc clear, F/R reset, B bridges lens, 1/2 hop
  // depth, [ hides or shows the left panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A window over the page has the keys to itself.
      if (e.defaultPrevented || document.querySelector('dialog:modal')) return;
      const typing = isTyping(e.target);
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
        } else if (k === 'u') {
          setTopology((cur) => (cur === 'brain' ? 'constellation' : 'brain'));
        } else if (k === 't' && timelineRange) {
          toggleTimelineRef.current();
        } else if (e.key === '[') {
          e.preventDefault();
          setSideHidden((h) => !h);
        } else if (k === '1') {
          setHopDepth(1);
        } else if (k === '2') {
          setHopDepth(2);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeBridgeKey, focusedId, focusNode, selectNode, timelineRange]);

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
      searchRef.current?.blur();
      byKey(pick.id, searchRef.current);
      selectNode(pick.id, true, false);
      setQuery('');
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

  /**
   * Puts a file in the message box of the chat that changed it last, then opens that chat. Its room
   * is checked first, so a full box copies nothing, and a file already waiting there isn't copied again.
   */
  const attachFile = async (n: GraphNode) => {
    const chatId = n.lastChatId;
    if (!chatId) return;
    try {
      const { room, names } = await composerRoom(chatId);
      if (names.includes(n.label)) {
        onOpenChat(chatId);
        return;
      }
      if (!room) {
        onError("That chat's message box already holds as many files as a message can take.");
        return;
      }
      const { attachment } = await unwrap(api.graph.attach({ id: n.id, chatId }));
      await addToComposer(chatId, attachment);
      onOpenChat(chatId);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  const selProject = selNode?.type === 'project' ? model?.summaryById.get(selNode.id) : undefined;
  const hoveredNode = hoveredId && hoveredId !== selectedId ? model?.byId.get(hoveredId) : undefined;
  const hoveredProjects = hoveredNode ? model?.bridges.nodeProjects.get(hoveredNode.id) : undefined;

  const toggleProject = (pid: number) =>
    setHiddenProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });

  /** Shows or hides a set of kinds together (one Show switch). */
  const setShown = (types: GraphNodeType[], show: boolean) =>
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      for (const t of types) {
        if (show) next.delete(t);
        else next.add(t);
      }
      return next;
    });

  // Live: what chats read and change lights that spot in the model's color, a few times a second.
  useEffect(() => {
    let last = Date.now() - 4000;
    let stopped = false;
    let running = false;
    const tick = async () => {
      if (stopped || running || document.hidden) return;
      running = true;
      try {
        const r = await api.graph.watchActivity();
        if (stopped || !r.ok) return;
        const fresh = r.data.filter((e) => e.timestamp > last);
        if (fresh.length === 0) return;
        last = Math.max(...fresh.map((e) => e.timestamp));
        const said: LiveTouch[] = [];
        for (const e of fresh.slice(-24)) {
          const color = MODEL_COLORS[e.provider] ?? '#a8a8a8';
          const lit = core.current?.touchNode(e.nodes, color, e.kind);
          const node = lit ? graphRef.current?.nodes.find((n) => n.id === lit) : undefined;
          // A file the Brain doesn't show yet (new to it) still gets its name said, masked when recording.
          const named = node && node.type !== 'chat' && node.type !== 'project';
          const file = !/^[a-z]+:/.test(e.target) ? e.target.split('/').pop() : undefined;
          const label = named ? node.label : file ? recRef.current.path(file) : null;
          if (!label) continue;
          said.push({
            key: `${e.timestamp}:${e.chatId}:${e.target}`,
            provider: e.provider,
            kind: e.kind,
            label,
            at: Date.now(),
          });
        }
        // The same model doing the same to the same thing again is one line, kept fresh.
        const same = (a: LiveTouch, b: LiveTouch) =>
          a.provider === b.provider && a.kind === b.kind && a.label === b.label;
        if (said.length)
          setTouches((t) => {
            let next = t;
            for (const x of said) next = [...next.filter((y) => !same(x, y)), x];
            return next.slice(-3);
          });
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void tick(), 1200);
    const fade = setInterval(
      () =>
        setTouches((t) => (t.some((x) => Date.now() - x.at > 6000) ? t.filter((x) => Date.now() - x.at <= 6000) : t)),
      1000,
    );
    return () => {
      stopped = true;
      clearInterval(timer);
      clearInterval(fade);
    };
  }, []);

  return (
    <>
      <header className="core-bar">
        <button
          ref={backRef}
          type="button"
          className="core-btn"
          onClick={onSearch}
          title="The same things as plain lists, with a search"
          data-testid="brain-close-map"
        >
          <Icon name="chevronLeft" size={13} />
          <span className="core-btn-word">Show as a list</span>
        </button>
        <div className="core-search">
          <Icon name="search" size={13} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Find a project, chat or note"
            aria-label="Find in the Brain"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={query.trim() !== ''}
            aria-controls="core-search-list"
            aria-activedescendant={query.trim() && searchResults[searchIdx] ? `core-found-${searchIdx}` : undefined}
            data-testid="core-search"
          />
          <kbd>/</kbd>
          {query.trim() && (
            <ul
              id="core-search-list"
              className="core-search-results"
              role="listbox"
              aria-label="Found in the Brain"
              data-testid="core-search-results"
            >
              {searchResults.length === 0 && <li className="empty">Nothing here has that name</li>}
              {searchResults.map((n, i) => (
                <li
                  key={n.id}
                  id={`core-found-${i}`}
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
                <li className="empty">And {searchMatches.length - searchResults.length} more, lit up on the map</li>
              )}
            </ul>
          )}
        </div>

        <div className="core-seg" role="group" aria-label="3D layout" data-testid="core-topology">
          <button
            type="button"
            className={topology === 'brain' ? 'on' : ''}
            onClick={() => setTopology('brain')}
            aria-pressed={topology === 'brain'}
            title="Everything in the shape of a brain (U)"
            data-testid="core-mode-brain"
          >
            Brain
          </button>
          <button
            type="button"
            className={topology === 'constellation' ? 'on' : ''}
            onClick={() => setTopology('constellation')}
            aria-pressed={topology === 'constellation'}
            title="Each project in a group of its own (U)"
            data-testid="core-mode-constellation"
          >
            Clusters
          </button>
        </div>

        <div className="core-seg" role="group" aria-label="What to light up" data-testid="core-lenses">
          <button
            type="button"
            className={lens === 'network' ? 'on' : ''}
            onClick={() => setLens('network')}
            aria-pressed={lens === 'network'}
            data-testid="core-lens-network"
          >
            All
          </button>
          <button
            type="button"
            className={lens === 'bridges' ? 'on' : ''}
            onClick={() => setLens('bridges')}
            aria-pressed={lens === 'bridges'}
            title="Light up what connects your projects (B)"
            data-testid="core-lens-bridges"
          >
            Bridges
            {(model?.bridges.bridges.length ?? 0) > 0 && (
              <span className="core-pill-count">{model!.bridges.bridges.length}</span>
            )}
          </button>
          <button
            type="button"
            className={lens === 'activity' ? 'on' : ''}
            onClick={() => setLens('activity')}
            aria-pressed={lens === 'activity'}
            title="Light up what is being worked on, or was lately"
            data-testid="core-lens-activity"
          >
            Active
          </button>
        </div>

        <span className="spacer" />

        {timelineRange && (
          <button
            type="button"
            className={`core-btn ${timelineOpen ? 'on' : ''}`}
            onClick={() => {
              toggleTimeline();
            }}
            aria-pressed={timelineOpen}
            title="Play back how it grew (T)"
            data-testid="core-timeline-toggle"
          >
            <Icon name="clock" size={13} />
            <span className="core-btn-word">Timeline</span>
          </button>
        )}

        <button
          type="button"
          className="core-btn"
          aria-pressed={!sideHidden}
          onClick={() => setSideHidden((h) => !h)}
          title={sideHidden ? 'Show the left panel ([)' : 'Hide the left panel, so the Brain has the whole width ([)'}
          data-testid="core-side-toggle"
        >
          <Icon name="sidebar" size={13} />
          <span className="core-btn-word last">{sideHidden ? 'Show panel' : 'Hide panel'}</span>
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
          title="Show the whole view again (R)"
          data-testid="core-fit"
        >
          <Icon name="fit" size={13} />
          <span className="core-btn-word last">Fit to window</span>
        </button>
      </header>

      <div className="core-body">
        {/* Left panel: the projects, and what to show */}
        <aside className="core-side" aria-label="What to show" data-testid="core-side" hidden={sideHidden}>
          <h4>Projects</h4>
          <ul className="core-lobes">
            {(model?.summaries ?? []).map((s) => {
              const pid = s.project.project;
              const isHidden = pid !== undefined && hiddenProjects.has(pid);
              const isSelected = selectedId === s.project.id;
              const rKey = pid !== undefined ? `p:${pid}` : null;
              return (
                <li
                  key={s.project.id}
                  className={isSelected ? 'selected' : ''}
                  onMouseEnter={() => {
                    if (rKey && !isHidden) setHoveredRegionKey(rKey);
                  }}
                  onMouseLeave={() => setHoveredRegionKey((cur) => (cur === rKey ? null : cur))}
                  onFocus={() => {
                    if (rKey && !isHidden) setHoveredRegionKey(rKey);
                  }}
                  onBlur={() => setHoveredRegionKey((cur) => (cur === rKey ? null : cur))}
                >
                  <button
                    type="button"
                    className={`core-lobe-name ${isHidden ? 'off' : ''}`}
                    aria-pressed={isSelected}
                    onClick={(e) => {
                      // A press of Enter or Space, not of the mouse.
                      if (e.detail === 0) byKey(s.project.id, e.currentTarget);
                      selectNode(s.project.id, true, false);
                    }}
                    onDoubleClick={() => focusNode(s.project.id)}
                    title={`Go to ${s.project.label} (double-click to look closer)`}
                  >
                    <span className="core-swatch" style={{ background: s.color }} />
                    <span className="core-lobe-label">{s.project.label}</span>
                    {s.busy && <span className="core-led on small" title="Working" />}
                    {!s.busy && s.waiting && <span className="core-led wait small" title="Needs you" />}
                    <span className="core-lobe-count">{s.totalCount}</span>
                  </button>
                  {pid !== undefined && (
                    <button
                      type="button"
                      className={`core-vis ${isHidden ? 'off' : ''}`}
                      onClick={() => toggleProject(pid)}
                      aria-label={isHidden ? `Show ${s.project.label}` : `Hide ${s.project.label}`}
                      title={isHidden ? 'Show this project' : 'Hide this project'}
                    >
                      <Icon name="eye" size={12} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <h4>Layers</h4>
          <div className="core-shows" data-testid="core-kinds">
            {SHOW_SWITCHES.map((sw) => {
              const on = !sw.types.every((t) => hiddenTypes.has(t));
              const count = sw.types.reduce((sum, t) => sum + (model?.counts.get(t) ?? 0), 0);
              return (
                <label key={sw.label} className={`core-show ${on ? 'is-on' : ''}`}>
                  <span className="core-show-left">
                    <input
                      type="checkbox"
                      className="core-show-check"
                      checked={on}
                      onChange={() => setShown(sw.types, !on)}
                      data-testid={`core-show-${sw.key}`}
                    />
                    <span>{sw.label}</span>
                  </span>
                  <span className="core-show-count">{count}</span>
                </label>
              );
            })}
          </div>
          <h4>Names</h4>
          <div className="core-names" role="radiogroup" aria-label="Names on the brain" data-testid="core-names">
            {NAMES.map((m, i) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={names === m.id}
                tabIndex={names === m.id ? 0 : -1}
                className={names === m.id ? 'on' : ''}
                title={m.title}
                onClick={() => setNames(m.id)}
                onKeyDown={(e) => arrowPick(e, i, NAMES, (x) => setNames(x.id))}
                data-testid={`core-names-${m.id}`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </aside>

        <div className="core-main">
          <div className="core-stage" ref={host} data-testid="core-stage" />
          {no3d && (
            <p className="core-no3d" role="note" data-testid="core-no3d">
              The Brain&apos;s picture needs 3D graphics (WebGL), and this computer has none that Nightport can use.
              Everything else works.
            </p>
          )}
          {touches.length > 0 && (
            <ul className="core-live" aria-live="polite" data-testid="core-live">
              {touches.map((t) => (
                <li key={t.key}>
                  <span className="core-live-dot" style={{ background: MODEL_COLORS[t.provider] ?? '#a8a8a8' }} />
                  <span>
                    {isModelId(t.provider) ? MODEL_NAMES[t.provider] : 'A chat'}{' '}
                    {t.kind === 'write' ? 'changed' : 'read'}{' '}
                  </span>
                  <span className="core-live-name">{t.label}</span>
                </li>
              ))}
            </ul>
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
              onClick={(e) => {
                if (e.detail === 0) byKey(s.project.id, e.currentTarget);
                selectNode(s.project.id, true, false);
              }}
              onDoubleClick={() => focusNode(s.project.id)}
              data-testid={`core-card-${s.project.id}`}
            >
              <span className="core-card-dot" style={{ background: s.color }} />
              <span className="core-card-words">
                <span className="core-card-name">{s.project.label}</span>
                <span className="core-card-sub">{tagLine(s)}</span>
              </span>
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
                    : hoveredNode.type === 'file' && hoveredNode.fileKind
                      ? FILE_KIND_WORD[hoveredNode.fileKind]
                      : TYPE_WORD[hoveredNode.type]}
                </span>
                {hoveredNode.type !== 'file' && <span className="core-tip-deg">{hoveredNode.degree ?? 0} links</span>}
              </div>
              <div className="core-tip-label">{hoveredNode.label}</div>
              {hoveredNode.type === 'file' ? (
                <div className="core-tip-sub" data-testid="core-tip-file">
                  {fileLine(hoveredNode, model?.byId ?? new Map())}
                </div>
              ) : (
                hoveredNode.sub &&
                hoveredNode.sub !== hoveredNode.label && <div className="core-tip-sub">{hoveredNode.sub}</div>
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
              ref={card}
              tabIndex={-1}
              className="core-panel core-inspector"
              aria-label={`${selNode.label} inspector`}
              data-testid="core-inspector"
            >
              <header className="core-insp-head">
                <div className="core-insp-title">
                  <div className="core-insp-kicker">
                    <span
                      className="core-dot"
                      style={{ background: selProject ? selProject.color : colorOf(selNode) }}
                    />
                    <span>
                      {selNode.type === 'chat' && selNode.provider
                        ? `Chat · ${selNode.provider}`
                        : selNode.type === 'file' && selNode.fileKind
                          ? FILE_KIND_WORD[selNode.fileKind]
                          : TYPE_WORD[selNode.type]}
                    </span>
                  </div>
                  <h3>{selNode.label}</h3>
                </div>
                <button type="button" className="core-x" aria-label="Close" onClick={() => selectNode(null)}>
                  <Icon name="x" size={13} />
                </button>
              </header>

              {selNode.sub && selNode.sub !== selNode.label && <p className="core-path">{selNode.sub}</p>}

              {selProject && graph && (
                <div className="map-project" data-testid="map-project">
                  <p>{weekWords(projectThisWeek(graph, selNode))}</p>
                  {onOpenProject && selNode.project !== undefined && (
                    <Button size="sm" onClick={() => onOpenProject(selNode.project!)} testId="map-open-project">
                      Open project
                    </Button>
                  )}
                </div>
              )}

              {selNode.type === 'file' && (
                <FileCard
                  node={selNode}
                  detail={detail?.node.id === selNode.id ? detail : null}
                  byId={model?.byId ?? new Map()}
                  onOpenChat={onOpenChat}
                  onError={onError}
                  remote={isRemote}
                  onAttach={() => void attachFile(selNode)}
                />
              )}

              {selNode.type !== 'file' && (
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
                  <div className="core-hops" role="group" aria-label="How far to follow the links">
                    <button
                      type="button"
                      aria-pressed={hopDepth === 1}
                      className={hopDepth === 1 ? 'on' : ''}
                      onClick={() => setHopDepth(1)}
                      title="Only what is linked to it (1)"
                    >
                      Direct links
                    </button>
                    <button
                      type="button"
                      aria-pressed={hopDepth === 2}
                      className={hopDepth === 2 ? 'on' : ''}
                      onClick={() => setHopDepth(2)}
                      title="Also what those are linked to (2)"
                    >
                      One step further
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
                        Show in folder
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="core-btn"
                    onClick={() => copyBrief(selNode.id)}
                    title="Copy what an AI is told about it, to paste into any chat"
                    data-testid="core-brief"
                  >
                    <Icon name={copied === 'brief' ? 'check' : 'sparkle'} size={13} />
                    {copied === 'brief' ? 'Copied' : 'Copy for AI'}
                  </button>
                  <Menu
                    label="More to copy"
                    testId="core-copy-more"
                    items={[
                      {
                        id: 'links',
                        label: 'Copy everything linked to it',
                        detail: "A list an AI can follow, with each one's id.",
                        icon: 'branch',
                        run: () => copySubgraphForAI(selNode),
                      },
                      {
                        id: 'id',
                        label: 'Copy its id',
                        detail: 'For the graph tools your AIs use.',
                        icon: 'copy',
                        run: () => copyId(selNode.id),
                      },
                    ]}
                  />
                  {(copied === 'subgraph' || copied === 'id') && (
                    <span className="core-copied" role="status">
                      Copied
                    </span>
                  )}
                </div>
              )}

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
                                <span
                                  className="core-dot"
                                  style={{ background: other ? lobeColorOf(other) : '#7dd3fc' }}
                                />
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
              ) : selNode.type === 'file' ? null : (
                /* Universal non-project node inspector (Chats, Docs, Notes, Memories, Tags, Folders) */
                <>
                  <p className="core-node-meta">
                    {[
                      ago(selNode.time),
                      selNode.size ? `${selNode.size} words` : '',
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
                            <LinkFromContext.Provider value={detail.absPath}>
                              <Markdown text={detail.preview.text} />
                            </LinkFromContext.Provider>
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

          {/* Bottom floating Timeline / Replay scrubber pill */}
          {timelineOpen && timelineRange && (
            <div className="core-timeline" role="region" aria-label="Timeline replay" data-testid="core-timeline">
              <button
                type="button"
                className="core-tl-play"
                onClick={() => {
                  if (timelinePlaying) {
                    setTimelinePlaying(false);
                  } else {
                    if (timelinePos >= 0.995) setTimelinePos(0);
                    setTimelinePlaying(true);
                  }
                }}
                aria-label={timelinePlaying ? 'Pause timeline replay' : 'Play timeline replay'}
                data-testid="core-timeline-play"
              >
                <Icon name={timelinePlaying ? 'pause' : 'play'} size={13} />
              </button>
              <span className="core-tl-date" data-testid="core-timeline-date">
                {formatTimelineDate(
                  timelineCutoff ?? timelineRange.max,
                  (timelineRange.max - timelineRange.min) / 864e5,
                )}
              </span>
              <input
                type="range"
                className="core-tl-slider"
                min={0}
                max={1000}
                value={Math.round(timelinePos * 1000)}
                onChange={(e) => {
                  setTimelinePlaying(false);
                  setTimelinePos(Number(e.target.value) / 1000);
                }}
                aria-label="Timeline position"
                data-testid="core-timeline-slider"
              />
              <span className="core-tl-count" data-testid="core-timeline-count">
                {timelineVisibleCount} nodes
              </span>
              <button
                type="button"
                className="core-x"
                aria-label="Close timeline"
                onClick={() => {
                  setTimelinePlaying(false);
                  setTimelinePos(1);
                  setTimelineOpen(false);
                }}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
          )}
          {!timelineOpen && !no3d && (
            <div className="core-bottom-hint" data-testid="core-bottom-hint">
              Drag to orbit · Scroll to zoom · Click a node to inspect
            </div>
          )}
        </div>
      </div>

      {zoomImage && (
        <FullView
          preview={zoomImage.preview}
          name={zoomImage.name}
          size={fileSize(zoomImage.preview.size)}
          onError={onError}
          onClose={() => setZoomImage(null)}
        />
      )}
    </>
  );
}
