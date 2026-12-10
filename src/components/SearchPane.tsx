import { useEffect, useRef, useState } from 'react';
import type { Author, Project, ProviderId, SearchHit, VaultHit } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon, ModelTag, isModelId } from './Icon';
import { formatWhen } from '../format';
import { KIND_LABELS, isoForFormat } from '../vault';

interface Props {
  projects: Project[];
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
];

const AUTHORS: { id: Author; name: string }[] = [
  { id: 'affluent', name: 'You' },
  ...PROVIDERS.filter((p) => p.id !== 'claude-api').map((p) => ({ id: p.id as Author, name: p.name })),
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

export function SearchPane({ projects, onOpen, onOpenNote, onError }: Props) {
  const [query, setQuery] = useState('');
  const [projectId, setProjectId] = useState('');
  const [provider, setProvider] = useState('');
  const [author, setAuthor] = useState('');
  const [days, setDays] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [notes, setNotes] = useState<VaultHit[] | null>(null);

  // Notes have no model or author, so those filters search messages only.
  const notesApply = !provider && !author;

  /** Counts searches, so an older one that answers late is dropped. */
  const asked = useRef(0);
  const run = async () => {
    if (!query.trim()) return;
    const mine = ++asked.current;
    const since = days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 10) : undefined;
    const project = projectId ? Number(projectId) : undefined;
    try {
      const [messages, vault] = await Promise.all([
        unwrap(
          api.search.query({
            query,
            projectId: project,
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
        <h1>Search</h1>
        <p className="page-intro">
          Every message from every chat and model, and every note in the Nightport folder, on this PC.
        </p>
        <div className="search-bar">
          <div className="search-input-wrap">
            <Icon name="search" />
            <input
              className="text-input search-input"
              value={query}
              autoFocus
              placeholder="Words from any chat, any model"
              aria-label="Search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void run();
              }}
              data-testid="search-input"
            />
          </div>
          <button type="button" onClick={() => void run()} disabled={!query.trim()} data-testid="search-run">
            Search
          </button>
        </div>
        <div className="search-filters">
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Project"
            data-testid="search-project"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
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
                    title={n.path}
                  >
                    <div className="hit-meta">
                      <span className="badge">{KIND_LABELS[n.kind]}</span>
                      <span className="hit-title">{n.title}</span>
                      {n.chatTitle && <span>from {n.chatTitle}</span>}
                      {n.projectName && <span>{n.projectName}</span>}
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
                    <span>in {h.chatTitle}</span>
                    <span>{h.projectName}</span>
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
