import { useEffect, useRef, useState } from 'react';
import type { Author, Project, ProviderId, SearchHit, VaultHit } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, ModelTag, isModelId } from './Icon';
import { formatWhen } from '../format';
import { KIND_LABELS, isoForFormat } from '../vault';

interface Props {
  projects: Project[];
  /** Search inside this chat only (Ctrl+F while reading it). */
  inChat?: { id: number; title: string } | null;
  /** From one chat to all of them (sameWordsEverywhere first). */
  onAllChats?(): void;
  /** Back to the chat I'm searching in. */
  onBackToChat?(): void;
  onOpen(hit: SearchHit): void;
  /** A vault note, by its path in the vault. */
  onOpenNote(path: string): void;
  onError(message: string): void;
}

const PROVIDERS: { id: ProviderId; name: string }[] = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'Codex' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'ollama', name: 'Ollama' },
  { id: 'claude-api', name: 'Claude (API)' },
  { id: 'api', name: 'Model profiles' },
];

const AUTHORS: { id: Author; name: string }[] = [
  { id: 'affluent', name: 'You' },
  ...PROVIDERS.filter((p) => p.id !== 'claude-api' && p.id !== 'api').map((p) => ({
    id: p.id as Author,
    name: p.name,
  })),
];

const SINCE: { days: number | null; label: string }[] = [
  { days: null, label: 'Any time' },
  { days: 1, label: 'Last day' },
  { days: 7, label: 'Last week' },
  { days: 30, label: 'Last month' },
];

/** Renders an FTS snippet, where matches are wrapped in [[ and ]], without any HTML injection. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[\[[\s\S]*?\]\])/g);
  return (
    <span className="snippet">
      {parts.map((p, i) =>
        p.startsWith('[[') && p.endsWith(']]') ? <mark key={i}>{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>,
      )}
    </span>
  );
}

interface Search {
  query: string;
  projectId: string;
  provider: string;
  author: string;
  days: string;
  hits: SearchHit[] | null;
  notes: VaultHit[] | null;
}
const NOTHING: Search = { query: '', projectId: '', provider: '', author: '', days: '', hits: null, notes: null };
/** The last search, for as long as Nightport is open: back from a result, it's as I left it. */
let lastAll: Search = NOTHING;
/** The same for the one chat I searched in last. */
let lastInChat: { chatId: number; search: Search } | null = null;

/** From one chat to all of them: the next search of everything starts with the same words. */
export function sameWordsEverywhere(): void {
  const s = lastInChat?.search;
  if (s?.query.trim()) lastAll = { ...NOTHING, query: s.query, author: s.author, days: s.days };
}

export function SearchPane({ projects, inChat, onAllChats, onBackToChat, onOpen, onOpenNote, onError }: Props) {
  // The search runs on what I typed and the real text; only the names in the results are masked.
  const r = useRedactor();
  const chatId = inChat?.id ?? null;
  const [last] = useState<Search>(() =>
    chatId === null ? lastAll : lastInChat?.chatId === chatId ? lastInChat.search : NOTHING,
  );
  const [query, setQuery] = useState(last.query);
  const [projectId, setProjectId] = useState(last.projectId);
  const [provider, setProvider] = useState(last.provider);
  const [author, setAuthor] = useState(last.author);
  const [days, setDays] = useState(last.days);
  const [hits, setHits] = useState<SearchHit[] | null>(last.hits);
  const [searching, setSearching] = useState(false);
  const [notes, setNotes] = useState<VaultHit[] | null>(last.notes);
  useEffect(() => {
    const search = { query, projectId, provider, author, days, hits, notes };
    if (chatId === null) lastAll = search;
    else lastInChat = { chatId, search };
  });

  // Notes have no model or author, so those filters search messages only.
  const notesApply = !provider && !author && chatId === null;

  /** Counts searches, so an older one that answers late is dropped. */
  const asked = useRef(0);
  const run = async () => {
    if (!query.trim()) return;
    const mine = ++asked.current;
    const since = days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 10) : undefined;
    const project = projectId ? Number(projectId) : undefined;
    setSearching(true);
    try {
      const [messages, vault] = await Promise.all([
        unwrap(
          api.search.query({
            query,
            projectId: project,
            chatId: chatId ?? undefined,
            provider: (provider || undefined) as ProviderId | undefined,
            author: (author || undefined) as Author | undefined,
            since,
          }),
        ),
        notesApply ? unwrap(api.vault.search({ query, projectId: project })) : Promise.resolve(null),
      ]);
      if (asked.current !== mine) return;
      const after = since ? Date.parse(since) : 0;
      setHits(messages);
      setNotes(vault && vault.filter((n) => Date.parse(n.modifiedAt) >= after));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      if (asked.current === mine) setSearching(false);
    }
  };

  // Results follow what I type and the filters, a moment after I stop. Enter and Search still work.
  useEffect(() => {
    if (query.trim().length < 2) {
      asked.current++;
      if (!query.trim()) {
        setHits(null);
        setNotes(null);
      }
      return;
    }
    const t = setTimeout(() => void run(), 250);
    return () => clearTimeout(t);
  }, [query, projectId, provider, author, days]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="settings search" data-testid="search-pane">
      <div className="page">
        <h1>{inChat ? 'Search this chat' : 'Search'}</h1>
        {inChat ? (
          <p className="page-intro" data-testid="search-in-chat">
            Only the messages in {r.name(inChat.title)}, newest first. Esc goes back to it, Ctrl+F again searches every
            chat.
          </p>
        ) : (
          <p className="page-intro">
            Every message from every chat and model, and every note in the Nightport folder, on this PC.
          </p>
        )}
        <div className="search-bar">
          <div className="search-input-wrap">
            <Icon name="search" />
            <input
              className="text-input search-input"
              value={query}
              autoFocus
              placeholder={inChat ? 'Words from this chat' : 'Words from any chat, any model'}
              aria-label="Search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void run();
                else if (e.key === 'Escape' && inChat && onBackToChat) {
                  e.preventDefault();
                  e.stopPropagation();
                  onBackToChat();
                }
              }}
              data-testid="search-input"
            />
          </div>
          <button type="button" onClick={() => void run()} disabled={!query.trim()} data-testid="search-run">
            {searching ? 'Searching' : 'Search'}
          </button>
        </div>
        <div className="search-filters">
          {inChat ? (
            <button type="button" className="secondary" onClick={onAllChats} data-testid="search-all-chats">
              Search all chats instead
            </button>
          ) : (
            <>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                aria-label="Project"
                data-testid="search-project"
              >
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {r.name(p.name)}
                  </option>
                ))}
              </select>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                aria-label="Chat model"
                data-testid="search-provider"
              >
                <option value="">Any chat model</option>
                {PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} chats
                  </option>
                ))}
              </select>
            </>
          )}
          <select
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            aria-label="Who said it"
            data-testid="search-author"
          >
            <option value="">Anyone</option>
            {AUTHORS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select value={days} onChange={(e) => setDays(e.target.value)} aria-label="When">
            {SINCE.map((s) => (
              <option key={s.label} value={s.days ?? ''}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        {notes && notes.length > 0 && (
          <>
            <h2 className="hits-title">
              Notes <span className="count">{notes.length}</span>
            </h2>
            <ul className="hits" data-testid="note-results">
              {notes.map((n) => (
                <li key={n.path}>
                  <button
                    type="button"
                    className="hit"
                    onClick={() => onOpenNote(n.path)}
                    data-testid={`note-hit-${n.path}`}
                    title={r.path(n.path)}
                  >
                    <div className="hit-meta">
                      <span className="badge">{KIND_LABELS[n.kind]}</span>
                      <span className="hit-title">{r.name(n.title)}</span>
                      {n.chatTitle && <span>from {r.name(n.chatTitle)}</span>}
                      {n.projectName && <span>{r.name(n.projectName)}</span>}
                      <span className="spacer" />
                      <span>{formatWhen(isoForFormat(n.modifiedAt))}</span>
                    </div>
                    <Snippet text={n.snippet} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {hits && (notes?.length ?? 0) > 0 && (
          <h2 className="hits-title">
            Messages <span className="count">{hits.length}</span>
          </h2>
        )}
        {hits && (
          <ul className="hits" data-testid="search-results">
            {hits.length === 0 && (
              <li className="hint">
                {notes?.length ? 'No messages match.' : 'Nothing found. Try fewer or different words.'}
              </li>
            )}
            {hits.map((h) => (
              <li key={h.messageId}>
                <button type="button" className="hit" onClick={() => onOpen(h)} data-testid={`hit-${h.messageId}`}>
                  <div className="hit-meta">
                    {isModelId(h.author) ? (
                      <ModelTag provider={h.author} model={h.model} />
                    ) : (
                      <span>{h.author === 'affluent' ? 'You' : 'Nightport'}</span>
                    )}
                    {!inChat && (
                      <>
                        <span>in {r.name(h.chatTitle)}</span>
                        <span>{r.name(h.projectName)}</span>
                      </>
                    )}
                    <span className="spacer" />
                    <span>{formatWhen(h.createdAt)}</span>
                  </div>
                  <Snippet text={h.snippet} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
