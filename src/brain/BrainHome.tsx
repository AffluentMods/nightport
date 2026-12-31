// The Brain's first page: one search over projects, chats, notes and files, and with nothing typed yet the
// chats to go on with and the projects. The 3D map is one press away and loads only then.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { Icon, MODEL_NAMES, ModelIcon, isModelId } from '../components/Icon';
import { lobeColorOf } from '../graph/draw';
import { useKeybindings } from '../keybindings';
import { isRemote } from '../remote/bridge';
import { agoWords } from './ago';
import {
  findNodes,
  groupFound,
  groupLatest,
  jumpBackIn,
  nodesOfProject,
  projectsByLatest,
  type NodeGroup,
} from './brainSearch';
import { isTyping } from './keys';
import './brain-home.css';

/** Rows shown of a list before "Show more", and how many each press adds. */
const FIRST = 5;
const MORE = 25;

/** What I was looking at, kept while the map is open so coming back finds it again. */
export interface HomePlace {
  query: string;
  /** The project the page is narrowed to, by its node's id. */
  project: string | null;
}

interface Props {
  /** Already masked while Recording mode is on. */
  graph: KnowledgeGraph | null;
  failed: string;
  onRetry(): void;
  busy: ReadonlySet<number>;
  waiting: ReadonlySet<number>;
  place: HomePlace;
  onPlace(next: HomePlace): void;
  /** Back from the map: the row it was opened from, or '' for the search box. Null on a first visit. */
  returnTo: string | null;
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onOpenNotes(): void;
  onOpenKnowledge?(): void;
  /** The map, on this node when there is one. */
  onOpenMap(id?: string): void;
}

export function BrainHome({
  graph,
  failed,
  onRetry,
  busy,
  waiting,
  place,
  onPlace,
  returnTo,
  onOpenChat,
  onOpenNote,
  onOpenNotes,
  onOpenKnowledge,
  onOpenMap,
}: Props) {
  const keys = useKeybindings();
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const asked = place.query.trim();

  const byProject = useMemo(
    () => new Map(graph?.nodes.filter((n) => n.type === 'project').map((n) => [n.project, n])),
    [graph],
  );
  const project = place.project ? graph?.nodes.find((n) => n.id === place.project) : undefined;
  const projectOf = (n: GraphNode) =>
    n.type === 'project' || n.project === undefined ? undefined : byProject.get(n.project)?.label;

  const chats = useMemo(() => jumpBackIn(graph?.nodes ?? [], waiting, busy), [graph, waiting, busy]);
  const projects = useMemo(() => projectsByLatest(graph?.nodes ?? []), [graph]);
  const inside = useMemo(() => (graph && project ? nodesOfProject(graph, project) : null), [graph, project]);
  const groups = useMemo<NodeGroup[] | null>(() => {
    if (!graph) return null;
    if (asked) return groupFound(findNodes(inside ?? graph.nodes, asked, inside ? undefined : projectOf));
    return inside ? groupLatest(inside) : null;
  }, [graph, inside, asked, byProject]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = groups?.reduce((sum, g) => sum + g.nodes.length, 0) ?? 0;

  const toSearch = () => {
    box.current?.focus();
    box.current?.select();
  };

  // Back from the map, the focus is where I left.
  useEffect(() => {
    if (returnTo === null) return;
    const row = returnTo && root.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(returnTo)}"]`);
    if (row) row.focus();
    else box.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "/" goes to the search. Ctrl+K stays with the command palette.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      if (e.key !== '/' || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      toSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const setProject = (id: string | null) => {
    onPlace({ query: '', project: id });
    root.current?.scrollTo({ top: 0 });
    // What was pressed is gone with the list it was in. On a phone the box would bring up its keyboard.
    if (!isRemote) box.current?.focus();
  };

  const open = (n: GraphNode) => {
    if (n.type === 'chat' && n.chatId !== undefined) onOpenChat(n.chatId);
    else if (n.type === 'note' && n.path) onOpenNote(n.path);
    else if (n.type === 'project') setProject(n.id);
    else onOpenMap(n.id);
  };

  const rows = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-node]') ?? [])];

  const onBoxKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      rows()[0]?.focus();
    } else if (e.key === 'Enter' && asked) {
      const best = groups?.[0]?.nodes[0];
      if (best) open(best);
    } else if (e.key === 'Escape' && (place.query || place.project)) {
      e.preventDefault();
      // First the words, then the project.
      onPlace({ query: '', project: place.query ? place.project : null });
    }
  };

  /** The arrows go through the rows, over the headings between them; up from the first is the search. */
  const onRowKey = (e: KeyboardEvent<HTMLElement>) => {
    const row = (e.target as HTMLElement).closest('.bh-row')?.querySelector<HTMLElement>('[data-node]');
    if (!row) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      toSearch();
      return;
    }
    const all = rows();
    const at = all.indexOf(row);
    let to: number;
    if (e.key === 'ArrowDown') to = Math.min(all.length - 1, at + 1);
    else if (e.key === 'ArrowUp') to = at - 1;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = all.length - 1;
    else return;
    e.preventDefault();
    if (to < 0) toSearch();
    else all[to]?.focus();
  };

  const row = (n: GraphNode) => {
    const chat = n.type === 'chat' ? n.chatId : undefined;
    return (
      <Row
        key={n.id}
        id={n.id}
        icon={iconOf(n)}
        name={n.label}
        line={lineOf(n, project ? undefined : projectOf(n), asked)}
        state={chat === undefined ? null : waiting.has(chat) ? 'needs' : busy.has(chat) ? 'works' : null}
        aside={n.type === 'project' || n.type === 'tag' || n.type === 'folder' ? '' : agoWords(n.time)}
        onOpen={() => open(n)}
        // The other kinds open on the map anyway.
        onMap={n.type === 'chat' || n.type === 'note' || n.type === 'project' ? () => onOpenMap(n.id) : undefined}
      />
    );
  };

  const lists = () => {
    if (!graph) return failed ? null : <p className="muted">Reading your projects and chats…</p>;
    if (groups?.length)
      return groups.map((g) => (
        <List key={`${place.project}:${asked}:${g.id}`} id={g.id} title={g.title} count={g.nodes.length}>
          {g.nodes.map((n) => () => row(n))}
        </List>
      ));
    if (asked)
      return (
        <div className="bh-empty" data-testid="brain-home-none">
          <h2>Nothing found</h2>
          <p>
            Try fewer words.
            {!isRemote && (
              <>
                {' '}
                To look inside your messages, press <kbd>{keys.searchAll}</kbd>.
              </>
            )}
          </p>
          {project && (
            <button
              type="button"
              className="secondary small"
              onClick={() => {
                onPlace({ ...place, project: null });
                box.current?.focus();
              }}
            >
              Search all projects
            </button>
          )}
        </div>
      );
    if (project)
      return (
        <div className="bh-empty">
          <h2>Nothing in this project yet</h2>
          <p>Its chats, docs and changed files are listed here once there are some.</p>
        </div>
      );
    if (chats.length + projects.length === 0)
      return (
        <div className="bh-empty" data-testid="brain-home-empty">
          <h2>Nothing here yet</h2>
          <p>
            Your projects, chats and notes are listed here once you have some. To begin, choose New chat
            {!isRemote && (
              <>
                {' '}
                or press <kbd>{keys.newChat}</kbd>
              </>
            )}
            .
          </p>
        </div>
      );
    return (
      <div className="bh-two">
        {chats.length > 0 && (
          <List id="recent" title="Jump back in">
            {chats.map((n) => () => row(n))}
          </List>
        )}
        {projects.length > 0 && (
          <List id="projects" title="Projects">
            {projects.map((p) => () => (
              <Row
                key={p.node.id}
                id={p.node.id}
                icon={iconOf(p.node)}
                name={p.node.label}
                line={`${p.chats} chat${p.chats === 1 ? '' : 's'}`}
                state={null}
                aside={agoWords(p.time)}
                onOpen={() => open(p.node)}
                onMap={() => onOpenMap(p.node.id)}
              />
            ))}
          </List>
        )}
      </div>
    );
  };

  return (
    <div className="bh" ref={root} data-testid="brain-home">
      <div className="bh-page">
        <header className="bh-head">
          <h1>{project ? project.label : 'What are you looking for?'}</h1>
          <div className="bh-search">
            <Icon name="search" size={16} />
            <input
              ref={box}
              type="search"
              value={place.query}
              maxLength={300}
              onChange={(e) => onPlace({ ...place, query: e.target.value })}
              onKeyDown={onBoxKey}
              placeholder={project ? 'Search this project' : 'Search projects, chats, notes and files'}
              aria-label={project ? `Search in ${project.label}` : 'Search the Brain'}
              aria-keyshortcuts="/"
              data-testid="brain-home-search"
            />
            {!place.query && !isRemote && <kbd aria-hidden="true">/</kbd>}
          </div>
          {project ? (
            <div className="bh-actions">
              <button
                type="button"
                className="secondary small"
                onClick={() => setProject(null)}
                data-testid="brain-home-everything"
              >
                <Icon name="chevronLeft" size={14} />
                All projects
              </button>
              <button type="button" className="secondary small" onClick={() => onOpenMap(project.id)}>
                <Icon name="branch" size={14} />
                Show on the map
              </button>
            </div>
          ) : (
            !asked && (
              <div className="bh-actions">
                {onOpenKnowledge && (
                  <button
                    type="button"
                    className="secondary small"
                    onClick={onOpenKnowledge}
                    title="Built-in guides for the kinds of software you build"
                    data-testid="core-knowledge"
                  >
                    <Icon name="book" size={14} />
                    Knowledge guides
                  </button>
                )}
                <button
                  type="button"
                  className="secondary small"
                  onClick={onOpenNotes}
                  title="The short facts and rules every new chat starts with"
                  data-testid="core-notes"
                >
                  <Icon name="notes" size={14} />
                  What your AIs remember
                </button>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => onOpenMap()}
                  title="Everything as a 3D map, with what links to what"
                  data-testid="brain-open-map"
                >
                  <Icon name="branch" size={14} />
                  Open the map
                </button>
              </div>
            )
          )}
        </header>

        <p className="visually-hidden" role="status" data-testid="brain-home-status">
          {asked && graph ? `${total} found` : ''}
        </p>

        {failed && (
          <div className="bh-note" role="alert" data-testid="brain-home-failed">
            <p>{graph ? "This list couldn't be refreshed." : "Your projects and chats couldn't be read."}</p>
            <button type="button" className="secondary small" onClick={onRetry}>
              Try again
            </button>
          </div>
        )}

        <div className="bh-lists" onKeyDown={onRowKey} aria-busy={!graph && !failed}>
          {lists()}
        </div>
      </div>
    </div>
  );
}

/** A heading and its rows, a few at first. Rows come as functions: a long list draws only what it shows. */
function List({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  children: (() => ReactNode)[];
}) {
  const [shown, setShown] = useState(FIRST);
  const list = useRef<HTMLUListElement>(null);
  const grewFrom = useRef<number | null>(null);
  // The button may be gone after the press: the focus goes to the first row that came.
  useEffect(() => {
    if (grewFrom.current === null) return;
    list.current?.children[grewFrom.current]?.querySelector<HTMLElement>('[data-node]')?.focus();
    grewFrom.current = null;
  }, [shown]);
  return (
    <section className="bh-list" aria-labelledby={`bh-${id}`} data-testid={`brain-home-${id}`}>
      <h2 id={`bh-${id}`}>
        {title}
        {count !== undefined && <span className="bh-count">{count}</span>}
      </h2>
      <ul ref={list}>{children.slice(0, shown).map((draw) => draw())}</ul>
      {children.length > shown && (
        <button
          type="button"
          className="ghost small bh-more"
          aria-label={`Show more: ${title}`}
          onClick={() => {
            grewFrom.current = shown;
            setShown(shown + MORE);
          }}
        >
          Show more
        </button>
      )}
    </section>
  );
}

function Row({
  id,
  icon,
  name,
  line,
  state,
  aside,
  onOpen,
  onMap,
}: {
  id: string;
  icon: ReactNode;
  name: string;
  line: string;
  state: 'needs' | 'works' | null;
  aside: string;
  onOpen(): void;
  onMap?(): void;
}) {
  return (
    <li className="bh-row">
      <button type="button" className="bh-open" data-node={id} onClick={onOpen}>
        <span className="bh-icon">{icon}</span>
        <span className="bh-words">
          <span className="bh-name">{name}</span>
          {line && <span className="bh-line">{line}</span>}
        </span>
        {state ? (
          <span className={`bh-state ${state}`}>{state === 'needs' ? 'Needs you' : 'Working'}</span>
        ) : (
          aside && <span className="bh-aside">{aside}</span>
        )}
      </button>
      {onMap && (
        <button
          type="button"
          className="ghost icon-only bh-map"
          onClick={onMap}
          aria-label={`Show ${name} on the map`}
          title="Show on the map"
        >
          <Icon name="branch" size={14} />
        </button>
      )}
    </li>
  );
}

function iconOf(n: GraphNode): ReactNode {
  if (n.type === 'project') return <span className="bh-swatch" style={{ background: lobeColorOf(n) }} />;
  if (n.type === 'chat') return <ModelIcon provider={n.provider && isModelId(n.provider) ? n.provider : 'api'} />;
  if (n.type === 'folder') return <Icon name="folder" size={15} />;
  if (n.type === 'note') return <Icon name="notes" size={15} />;
  if (n.type === 'memory') return <Icon name="pin" size={15} />;
  if (n.type === 'file' && n.fileKind === 'asset_image') return <Icon name="image" size={15} />;
  return <Icon name="file" size={15} />;
}

/** The line under a name: where it is, or the gist when only that has the words asked for. */
function lineOf(n: GraphNode, project: string | undefined, asked: string): string {
  if (asked && n.gist) {
    const words = asked.toLowerCase().split(/\s+/);
    const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    if (has(n.gist) && !has(`${n.label} ${n.path ?? ''}`)) return n.gist;
  }
  const what = {
    chat: n.provider && isModelId(n.provider) ? MODEL_NAMES[n.provider] : 'Chat',
    file: n.path ?? 'File',
    doc: n.path ?? 'Doc',
    note: n.path ?? 'Note',
    project: 'Project',
    memory: 'Memory',
    tag: 'Tag',
    folder: 'Folder',
  }[n.type];
  return [project, what === n.label ? '' : what].filter(Boolean).join(' · ');
}
