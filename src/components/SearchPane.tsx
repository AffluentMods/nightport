import { useEffect, useRef, useState } from 'react';
import type { Author, FileHit, Project, ProviderId, SearchHit, VaultHit } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, ModelTag, isModelId } from './Icon';
import { formatWhen } from '../format';
import { KIND_LABELS, isoForFormat } from '../vault';
import { Select } from './Select';
import { ReadArchivedDialog } from './ReadArchivedDialog';
import './search.css';

interface Props {
  projects: Project[];
  onOpen(hit: SearchHit): void;
  /** A vault note, by its path in the vault. */
  onOpenNote(path: string): void;
  onOpenChat(projectId: number, chatId: number): void;
  /** Puts these words in Ask Nightport's box; nothing is sent. */
  onAsk?(text: string): void;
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

type Where = 'all' | 'files' | 'notes' | 'starred' | 'archived';
const WHERE: { id: Where; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'files', label: 'Files' },
  { id: 'notes', label: 'Notes' },
  { id: 'starred', label: 'Favorites' },
  { id: 'archived', label: 'Archived' },
];
/** Under Everything, files and notes show this many, so the messages stay in sight. */
const FIRST = 4;

interface Search {
  where: Where;
  query: string;
  projectId: string;
  provider: string;
  author: string;
  days: string;
  hits: SearchHit[] | null;
  notes: VaultHit[] | null;
  files: FileHit[] | null;
}
const NOTHING: Search = {
  where: 'all',
  query: '',
  projectId: '',
  provider: '',
  author: '',
  days: '',
  hits: null,
  notes: null,
  files: null,
};
/** The last search, for as long as Nightport is open: back from a result, it's as I left it. */
let last: Search = NOTHING;

/** The next search starts here: with the words of one chat's find bar, or among the archived chats. */
export function searchFor(words: string, where: Where = 'all'): void {
  if (words.trim() || where !== 'all') last = { ...NOTHING, query: words, where };
}

export function SearchPane({ projects, onOpen, onOpenNote, onOpenChat, onAsk, onError }: Props) {
  // The search runs on what I typed and the real text; only the names in the results are masked.
  const r = useRedactor();
  const [where, setWhere] = useState(last.where);
  const [query, setQuery] = useState(last.query);
  const [projectId, setProjectId] = useState(last.projectId);
  const [provider, setProvider] = useState(last.provider);
  const [author, setAuthor] = useState(last.author);
  const [days, setDays] = useState(last.days);
  const [hits, setHits] = useState<SearchHit[] | null>(last.hits);
  const [searching, setSearching] = useState(false);
  const [notes, setNotes] = useState<VaultHit[] | null>(last.notes);
  const [files, setFiles] = useState<FileHit[] | null>(last.files);
  const [reading, setReading] = useState<SearchHit | null>(null);
  useEffect(() => {
    last = { where, query, projectId, provider, author, days, hits, notes, files };
  });

  // Notes and files have no model or author, so those filters search messages only.
  const plain = !provider && !author;
  const wantsMessages = where !== 'files' && where !== 'notes';
  const wantsNotes = where === 'notes' || (where === 'all' && plain);
  const wantsFiles = where === 'files' || (where === 'all' && plain);

  /** Counts searches, so an older one that answers late is dropped. */
  const asked = useRef(0);
  const run = async () => {
    if (!query.trim()) return;
    const mine = ++asked.current;
    const since = days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 10) : undefined;
    const project = projectId ? Number(projectId) : undefined;
    setSearching(true);
    try {
      // Files come from the Brain's map, which may first have to be brought up to date: they don't hold up the rest.
      const changed = wantsFiles ? unwrap(api.search.files({ query, projectId: project })) : Promise.resolve(null);
      changed.catch(() => undefined);
      const [messages, vault] = await Promise.all([
        wantsMessages
          ? unwrap(
              api.search.query({
                query,
                projectId: project,
                provider: (provider || undefined) as ProviderId | undefined,
                author: (author || undefined) as Author | undefined,
                since,
                where: where === 'starred' || where === 'archived' ? where : undefined,
              }),
            )
          : null,
        wantsNotes ? unwrap(api.vault.search({ query, projectId: project })) : null,
        // Mostly they come at once; a list that grows above the messages would move what I'm about to press.
        Promise.race([changed.catch(() => null), new Promise((done) => setTimeout(done, 300))]),
      ]);
      if (asked.current !== mine) return;
      const after = since ? Date.parse(since) : 0;
      setHits(messages);
      setNotes(vault && vault.filter((n) => Date.parse(n.modifiedAt) >= after));
      // Until they are here, only those of the last search that fit this one too.
      const words = query.toLowerCase().replaceAll('\\', '/').split(/\s+/).filter(Boolean);
      const fits = (f: FileHit) =>
        (project === undefined || f.projectId === project) && words.every((w) => f.path.toLowerCase().includes(w));
      const recent = (f: FileHit) => f.changedAt >= after;
      setFiles((old) => (wantsFiles && old ? old.filter((f) => fits(f) && recent(f)) : null));
      const found = await changed;
      if (asked.current === mine) setFiles(found && found.filter(recent));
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
        setFiles(null);
      }
      return;
    }
    const t = setTimeout(() => void run(), 250);
    return () => clearTimeout(t);
  }, [where, query, projectId, provider, author, days]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Another place to look: what the last one gave goes, since a press on it means something else there. */
  const pick = (next: Where) => {
    if (next === where) return;
    asked.current++;
    setHits(null);
    setNotes(null);
    setFiles(null);
    setWhere(next);
  };

  // Ctrl+F here is this page's own box.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shownNotes = where === 'all' ? notes?.slice(0, FIRST) : notes;
  const shownFiles = where === 'all' ? files?.slice(0, FIRST) : files;
  const total = (hits?.length ?? 0) + (notes?.length ?? 0) + (files?.length ?? 0);
  const answered = Boolean(hits || notes || files);
  /** "Files 12", and under Everything the way to all of them. */
  const title = (label: string, count: number, all?: Where) => (
    <h2 className="hits-title">
      {label} <span className="count">{count}</span>
      {all && where === 'all' && count > FIRST && (
        <button type="button" className="ghost small" onClick={() => pick(all)} data-testid={`search-all-${all}`}>
          Show all
        </button>
      )}
    </h2>
  );

  return (
    <section className="settings search" data-testid="search-pane">
      <div className="page search-page">
        <h1>Search</h1>
        <p className="page-intro">
          Every message, note and changed file, from every AI. The search stays on this computer.
        </p>
        <div className="search-bar">
          <div className="search-input-wrap">
            <Icon name="search" />
            <input
              ref={input}
              className="text-input search-input"
              value={query}
              autoFocus
              placeholder="Words from a message, a note or a file name"
              aria-label="Search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void run();
              }}
              data-testid="search-input"
            />
          </div>
          <button type="button" onClick={() => void run()} disabled={!query.trim()} data-testid="search-run">
            {searching ? 'Searching' : 'Search'}
          </button>
        </div>
        <div className="search-where">
          <div className="seg" role="group" aria-label="Look in">
            {WHERE.map((w) => (
              <button
                key={w.id}
                type="button"
                className={where === w.id ? 'on' : ''}
                aria-pressed={where === w.id}
                onClick={() => pick(w.id)}
                data-testid={`search-where-${w.id}`}
              >
                {w.label}
              </button>
            ))}
          </div>
          {onAsk && (
            <button
              type="button"
              className="ghost small"
              onClick={() => onAsk(query.trim())}
              title="Puts your words in Ask Nightport. Nothing is sent until you press Send."
              data-testid="search-ask"
            >
              <Icon name="sparkle" size={13} />
              Ask Nightport instead
            </button>
          )}
        </div>
        <div className="search-filters">
          <Select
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
          </Select>
          {wantsMessages && (
            <>
              <Select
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
              </Select>
              <Select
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
              </Select>
            </>
          )}
          <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label="When">
            {SINCE.map((s) => (
              <option key={s.label} value={s.days ?? ''}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        {shownFiles && shownFiles.length > 0 && (
          <>
            {title('Files', files!.length, 'files')}
            <ul className="hits" data-testid="file-results">
              {shownFiles.map((f) => (
                <li key={f.id} className="hit file-hit">
                  <Icon name="file" size={16} />
                  <div className="file-hit-text">
                    <strong title={r.path(f.path)}>{r.name(f.name)}</strong>
                    <span>
                      {r.path(f.path)} in {r.name(f.projectName)}, changed{' '}
                      {formatWhen(isoForFormat(new Date(f.changedAt).toISOString())).replace('Just', 'just')}
                      {f.chatTitle && ` by ${r.name(f.chatTitle)}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`Open ${r.name(f.name)}`}
                    onClick={() =>
                      void unwrap(api.graph.open({ id: f.id })).catch((e: unknown) =>
                        onError(e instanceof Error ? e.message : String(e)),
                      )
                    }
                  >
                    Open file
                  </button>
                  {f.chatId !== null && (
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Open the chat ${r.name(f.chatTitle ?? '')}`}
                      onClick={() => onOpenChat(f.projectId, f.chatId!)}
                    >
                      Open chat
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {shownNotes && shownNotes.length > 0 && (
          <>
            {title('Notes', notes!.length, 'notes')}
            <ul className="hits" data-testid="note-results">
              {shownNotes.map((n) => (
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
        {hits && hits.length > 0 && total > hits.length && title('Messages', hits.length)}
        {hits && hits.length > 0 && (
          <ul className="hits" data-testid="search-results">
            {hits.map((h) => (
              <li key={h.messageId}>
                <button
                  type="button"
                  className="hit"
                  onClick={() => (where === 'archived' ? setReading(h) : onOpen(h))}
                  data-testid={`hit-${h.messageId}`}
                >
                  <div className="hit-meta">
                    {isModelId(h.author) ? (
                      <ModelTag provider={h.author} model={h.model} />
                    ) : (
                      <span>{h.author === 'affluent' ? 'You' : 'Nightport'}</span>
                    )}
                    <span>in {r.name(h.chatTitle)}</span>
                    <span>{r.name(h.projectName)}</span>
                    <span className="spacer" />
                    <span>{formatWhen(h.createdAt)}</span>
                  </div>
                  <Snippet text={h.snippet} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {answered && total === 0 && !searching && (
          <p className="hint" data-testid="search-results">
            {where === 'all'
              ? 'Nothing found. Try fewer or different words, or look in Archived.'
              : 'Nothing found here. Try fewer or different words, or look in Everything.'}
          </p>
        )}
      </div>
      {reading && (
        <ReadArchivedDialog
          chat={{ id: reading.chatId, title: reading.chatTitle, projectId: reading.projectId }}
          focusMessageId={reading.messageId}
          onRestored={onOpenChat}
          onClose={() => setReading(null)}
          onError={onError}
        />
      )}
    </section>
  );
}
