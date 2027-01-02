import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Author, FileHit, Project, ProviderId, SearchHit, VaultHit } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { commandRank, near } from '../fuzzy';
import { useRecording } from '../recording';
import { Button, Card, Fold, Page, Row, SearchField, Segments, Select } from '../ui';
import { KIND_LABELS, isoForFormat } from '../vault';
import { ChatMark } from './ChatMark';
import { isModelId } from './Icon';
import { useAiName } from './needs/useAiName';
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
  { id: 'codex', name: 'ChatGPT' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'ollama', name: 'Private AI' },
  { id: 'claude-api', name: 'Claude with a key' },
  { id: 'api', name: 'Your own versions' },
];
const AUTHORS = PROVIDERS.filter((p) => p.id !== 'claude-api' && p.id !== 'api');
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

type Where = 'all' | 'chats' | 'files' | 'notes' | 'archived';
const WHERE: { value: Where; label: string; testId: string }[] = [
  { value: 'all', label: 'Everything', testId: 'search-where-all' },
  { value: 'chats', label: 'Chats', testId: 'search-where-chats' },
  { value: 'files', label: 'Files', testId: 'search-where-files' },
  { value: 'notes', label: 'Notes', testId: 'search-where-notes' },
  { value: 'archived', label: 'Archived', testId: 'search-where-archived' },
];
/** Under Everything each kind shows this many, so the next kind stays in sight. */
const FIRST = { chats: 6, files: 4, notes: 4 };

interface Filters {
  projectId: string;
  provider: string;
  author: string;
  days: string;
  /** Only the chats I keep at the top. */
  starred: boolean;
}
const NO_FILTERS: Filters = { projectId: '', provider: '', author: '', days: '', starred: false };

interface Search {
  where: Where;
  query: string;
  filters: Filters;
  hits: SearchHit[] | null;
  notes: VaultHit[] | null;
  files: FileHit[] | null;
}
const NOTHING: Search = { where: 'all', query: '', filters: NO_FILTERS, hits: null, notes: null, files: null };
/** The last search, for as long as Nightport is open: back from a result, it's as I left it. */
let last: Search = NOTHING;
const STARTED = 'nightport:search-for';

/** The next search starts here: with words from a chat's find bar or the box at the top, or among archived chats. */
export function searchFor(words: string, where: Where = 'all'): void {
  if (!words.trim() && where === 'all') return;
  last = { ...NOTHING, query: words, where };
  window.dispatchEvent(new Event(STARTED));
}

/** A chat by its name, for the ones whose name has the words (the messages are searched on their own). */
interface Named {
  id: number;
  title: string;
  projectId: number;
  projectName: string;
  provider: ProviderId;
  profileId: string | null;
  starred: boolean;
  archived: boolean;
  /** When it was last used. */
  at: string;
}
interface FoundChat extends Pick<
  Named,
  'id' | 'title' | 'projectId' | 'projectName' | 'provider' | 'profileId' | 'at'
> {
  hits: SearchHit[];
}

export function SearchPane({ projects, onOpen, onOpenNote, onOpenChat, onAsk, onError }: Props) {
  // The search runs on what I typed and the real text; only what the results show is masked.
  const { redactor: r, state: recording } = useRecording();
  const aiName = useAiName();
  const [where, setWhere] = useState(last.where);
  const [query, setQuery] = useState(last.query);
  const [filters, setFilters] = useState(last.filters);
  const [hits, setHits] = useState(last.hits);
  const [notes, setNotes] = useState(last.notes);
  const [files, setFiles] = useState(last.files);
  const [searching, setSearching] = useState(false);
  const [named, setNamed] = useState<Named[]>([]);
  const [reading, setReading] = useState<{ id: number; title: string; projectId: number; at?: number } | null>(null);
  /** The chats shown with every message that has the words, not only the best one. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    last = { where, query, filters, hits, notes, files };
  });
  useEffect(() => {
    // Started again from the box at the top while this page is open.
    const again = () => {
      setWhere(last.where);
      setQuery(last.query);
      setFilters(last.filters);
      setHits(null);
      setNotes(null);
      setFiles(null);
    };
    window.addEventListener(STARTED, again);
    return () => window.removeEventListener(STARTED, again);
  }, []);

  const { projectId, provider, author, days, starred } = filters;
  const filtered = Boolean(projectId || provider || author || days || starred);
  // Open when something is narrowed down, and it stays so: undoing the last choice must not shut it under the mouse.
  const [narrowed, setNarrowed] = useState(filtered);
  if (filtered && !narrowed) setNarrowed(true);
  // Notes and files have no model or author, so those filters search messages only.
  const plain = !provider && !author && !starred;
  const wantsMessages = where !== 'files' && where !== 'notes';
  const wantsNotes = where === 'notes' || (where === 'all' && plain);
  const wantsFiles = where === 'files' || (where === 'all' && plain);
  const since = days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 10) : undefined;

  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  useEffect(() => {
    let here = true;
    const open = Promise.all(
      projects.map(async (p) =>
        (await unwrap(api.chats.list({ projectId: p.id }))).map(
          (c): Named => ({
            id: c.id,
            title: c.title,
            projectId: p.id,
            projectName: p.name,
            provider: c.provider,
            profileId: c.profileId ?? null,
            starred: c.starred,
            archived: false,
            at: c.activeAt ?? c.createdAt,
          }),
        ),
      ),
    );
    void Promise.all([open, unwrap(api.chats.archived())])
      .then(([lists, archived]) => {
        if (!here) return;
        setNamed([
          ...lists.flat(),
          ...archived.map(
            (c): Named => ({
              id: c.id,
              title: c.title,
              projectId: c.projectId,
              projectName: c.projectName,
              provider: c.provider,
              profileId: null,
              starred: false,
              archived: true,
              at: c.archivedAt,
            }),
          ),
        ]);
      })
      .catch(report);
    return () => {
      here = false;
    };
  }, [projects, report]);

  /** Counts searches, so an older one that answers late is dropped. */
  const asked = useRef(0);
  const run = async () => {
    if (!query.trim()) return;
    const mine = ++asked.current;
    const project = projectId ? Number(projectId) : undefined;
    setSearching(true);
    try {
      // Files come from the map, which may first have to be brought up to date: they don't hold up the rest.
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
                where: where === 'archived' ? 'archived' : starred ? 'starred' : undefined,
              }),
            )
          : null,
        wantsNotes ? unwrap(api.vault.search({ query, projectId: project })) : null,
        // Mostly they come at once; rows that grow above the notes would move what I'm about to press.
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
      report(e);
    } finally {
      if (asked.current === mine) setSearching(false);
    }
  };

  // Results follow what I type and the filters, a moment after I stop. Enter still works.
  useEffect(() => {
    if (query.trim().length < 2) {
      asked.current++;
      setSearching(false);
      setHits(null);
      setNotes(null);
      setFiles(null);
      return;
    }
    const t = setTimeout(() => void run(), 250);
    return () => clearTimeout(t);
  }, [where, query, filters]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Another place to look: what the last one gave goes, since a press on it means something else there. */
  const pick = (next: Where) => {
    if (next === where) return;
    asked.current++;
    setHits(null);
    setNotes(null);
    setFiles(null);
    setWhere(next);
  };
  const set = (part: Partial<Filters>) => setFilters((f) => ({ ...f, ...part }));

  // Ctrl+F here is this page's own box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      const box = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** One row a chat: the ones whose name has the words first, then by their best message. */
  const chats = useMemo<FoundChat[] | null>(() => {
    if (!hits) return null;
    const found = new Map<number, FoundChat>();
    const rank = (title: string) => {
      const exact = commandRank(query, { label: title });
      return exact !== null && exact < 100 ? exact : near(query, title) ? 10 : null;
    };
    // Who said it is about messages, not names.
    if (!author)
      named
        .filter(
          (c) =>
            c.archived === (where === 'archived') &&
            (!projectId || c.projectId === Number(projectId)) &&
            (!provider || c.provider === provider) &&
            (!starred || c.starred) &&
            (!since || c.at >= since),
        )
        .flatMap((c) => {
          const n = rank(c.title);
          return n === null ? [] : [{ c, n }];
        })
        .sort((a, b) => a.n - b.n || b.c.at.localeCompare(a.c.at))
        .forEach(({ c }) => found.set(c.id, { ...c, hits: [] }));
    for (const h of hits) {
      const c = found.get(h.chatId);
      if (c) c.hits.push(h);
      else
        found.set(h.chatId, {
          id: h.chatId,
          title: h.chatTitle,
          projectId: h.projectId,
          projectName: h.projectName,
          provider: h.chatProvider,
          profileId: null,
          at: h.createdAt,
          hits: [h],
        });
    }
    return [...found.values()];
  }, [hits, named, query, where, projectId, provider, author, starred, since]);

  const all = where === 'all';
  const shownChats = all ? chats?.slice(0, FIRST.chats) : chats;
  const shownFiles = all ? files?.slice(0, FIRST.files) : files;
  const shownNotes = all ? notes?.slice(0, FIRST.notes) : notes;
  const total = (chats?.length ?? 0) + (files?.length ?? 0) + (notes?.length ?? 0);
  const answered = Boolean(chats || notes || files);

  const openChat = (c: FoundChat, h?: SearchHit) => {
    if (where === 'archived') setReading({ id: c.id, title: c.title, projectId: c.projectId, at: h?.messageId });
    else if (h) onOpen(h);
    else onOpenChat(c.projectId, c.id);
  };
  // A name can lie half inside the marks, so while recording the words come without them.
  const words = (snippet: string) =>
    recording.on ? r.text(snippet.replace(/\[\[|\]\]/g, '')) : <Snippet text={snippet} />;
  const said = (h: SearchHit) => (
    <span className="find-said">
      {h.author === 'affluent'
        ? 'You'
        : isModelId(h.author)
          ? aiName({ provider: h.author, profileId: null })
          : 'Nightport'}
      : {words(h.snippet)}
    </span>
  );
  /** "Show all 12 files", under a list cut short. */
  const showAll = (kind: 'chats' | 'files' | 'notes', count: number) =>
    all &&
    count > FIRST[kind] && (
      <li className="find-more">
        <Button kind="quiet" size="sm" onClick={() => pick(kind)} testId={`search-all-${kind}`}>
          Show all {count} {kind}
        </Button>
      </li>
    );
  const unfold = (id: number) =>
    setUnfolded((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Page title="Search" subtitle="Chats, files and notes. Nothing leaves this computer." testId="search-pane">
      <div className="find-head">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search"
          placeholder="Words from a chat, a note or a file name"
          autoFocus
          onSubmit={() => void run()}
          testId="search-input"
        />
        <Segments options={WHERE} value={where} onChange={pick} label="Look in" />
        <Fold summary="Narrow it down" defaultOpen={narrowed} testId="search-filters">
          <div className="find-filters">
            <Select
              value={projectId}
              onChange={(e) => set({ projectId: e.target.value })}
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
                  onChange={(e) => set({ provider: e.target.value })}
                  aria-label="Which AI the chat is with"
                  data-testid="search-provider"
                >
                  <option value="">Chats with any AI</option>
                  {PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Select
                  value={author}
                  onChange={(e) => set({ author: e.target.value })}
                  aria-label="Who said it"
                  data-testid="search-author"
                >
                  <option value="">Said by anyone</option>
                  <option value="affluent">Said by you</option>
                  {AUTHORS.map((a) => (
                    <option key={a.id} value={a.id}>
                      Said by {a.name}
                    </option>
                  ))}
                </Select>
              </>
            )}
            <Select value={days} onChange={(e) => set({ days: e.target.value })} aria-label="When">
              {SINCE.map((s) => (
                <option key={s.label} value={s.days ?? ''}>
                  {s.label}
                </option>
              ))}
            </Select>
            {wantsMessages && where !== 'archived' && (
              <label className="find-starred">
                <input
                  type="checkbox"
                  checked={starred}
                  onChange={(e) => set({ starred: e.target.checked })}
                  data-testid="search-starred"
                />
                Only chats kept at the top
              </label>
            )}
            {filtered && (
              <Button kind="quiet" size="sm" onClick={() => setFilters(NO_FILTERS)} testId="search-clear-filters">
                Clear
              </Button>
            )}
          </div>
        </Fold>
      </div>

      <div className="visually-hidden" role="status">
        {searching ? 'Searching' : answered ? `${total} found` : ''}
      </div>

      {total > 0 && (
        <Card padded={false} className="find-card">
          {shownChats && shownChats.length > 0 && (
            <ul data-testid="search-results" aria-label="Chats">
              {shownChats.map((c) => {
                const open = unfolded.has(c.id);
                const [best, ...rest] = c.hits;
                return (
                  <li key={c.id} data-testid={`found-chat-${c.id}`}>
                    <Row
                      leading={
                        <span className="ui-row-icon" aria-hidden="true">
                          <ChatMark chat={c} size={17} />
                        </span>
                      }
                      title={r.name(c.title)}
                      subtitle={best ? said(best) : `${r.name(c.projectName)}, ${aiName(c)}`}
                      trailing={
                        <span className="find-when">
                          {best && <span>{r.name(c.projectName)}</span>}
                          <span>{formatWhen(best?.createdAt ?? c.at)}</span>
                        </span>
                      }
                      onClick={() => openChat(c, best)}
                      testId={best ? `hit-${best.messageId}` : undefined}
                    />
                    {rest.length > 0 && (
                      <Button
                        kind="quiet"
                        size="sm"
                        className="find-rest"
                        aria-expanded={open}
                        onClick={() => unfold(c.id)}
                        testId={`found-rest-${c.id}`}
                      >
                        {open ? 'Show fewer' : `${rest.length} more in this chat`}
                      </Button>
                    )}
                    {open &&
                      rest.map((h) => (
                        <Row
                          key={h.messageId}
                          className="find-inner"
                          title={said(h)}
                          trailing={<span className="find-when">{formatWhen(h.createdAt)}</span>}
                          onClick={() => openChat(c, h)}
                          testId={`hit-${h.messageId}`}
                        />
                      ))}
                  </li>
                );
              })}
              {showAll('chats', chats!.length)}
            </ul>
          )}
          {shownFiles && shownFiles.length > 0 && (
            <ul data-testid="file-results" aria-label="Files">
              {shownFiles.map((f) => (
                <li key={f.id}>
                  <Row
                    icon="file"
                    title={<span title={r.path(f.path)}>{r.name(f.name)}</span>}
                    subtitle={
                      <>
                        {r.name(f.projectName)}, changed{' '}
                        {formatWhen(isoForFormat(new Date(f.changedAt).toISOString())).replace('Just', 'just')}
                        {f.chatTitle && ` by ${r.name(f.chatTitle)}`}
                      </>
                    }
                    trailing={
                      <>
                        {f.chatId !== null && (
                          <Button
                            kind="quiet"
                            size="sm"
                            aria-label={`Open the chat ${r.name(f.chatTitle ?? '')}`}
                            onClick={() => onOpenChat(f.projectId, f.chatId!)}
                          >
                            Open chat
                          </Button>
                        )}
                        <Button
                          size="sm"
                          aria-label={`Open ${r.name(f.name)}`}
                          onClick={() => void unwrap(api.graph.open({ id: f.id })).catch(report)}
                        >
                          Open file
                        </Button>
                      </>
                    }
                  />
                </li>
              ))}
              {showAll('files', files!.length)}
            </ul>
          )}
          {shownNotes && shownNotes.length > 0 && (
            <ul data-testid="note-results" aria-label="Notes">
              {shownNotes.map((n) => (
                <li key={n.path}>
                  <Row
                    icon="notes"
                    title={<span title={r.path(n.path)}>{r.name(n.title)}</span>}
                    subtitle={<span className="find-said">{words(n.snippet)}</span>}
                    trailing={
                      <span className="find-when">
                        <span>{KIND_LABELS[n.kind]}</span>
                        <span>{formatWhen(isoForFormat(n.modifiedAt))}</span>
                      </span>
                    }
                    onClick={() => onOpenNote(n.path)}
                    testId={`note-hit-${n.path}`}
                  />
                </li>
              ))}
              {showAll('notes', notes!.length)}
            </ul>
          )}
        </Card>
      )}

      {answered && total === 0 && !searching && (
        <div className="find-none" data-testid="search-none">
          <p>
            <strong>Nothing found{filtered || !all ? ' here' : ''}.</strong> Try fewer words, or other ones.
          </p>
          {(filtered || !all) && (
            <Button
              size="sm"
              onClick={() => {
                setFilters(NO_FILTERS);
                pick('all');
              }}
              testId="search-wider"
            >
              Search everywhere
            </Button>
          )}
          {where !== 'archived' && (
            <Button size="sm" onClick={() => pick('archived')} testId="search-look-archived">
              Look in archived chats
            </Button>
          )}
        </div>
      )}
      {onAsk && query.trim() && (
        <p className="find-ask">
          Not it?
          <Button
            kind="quiet"
            size="sm"
            icon="sparkle"
            onClick={() => onAsk(query.trim())}
            title="Puts your words in Ask Nightport. Nothing is sent until you press Send."
            testId="search-ask"
          >
            Ask Nightport to find it
          </Button>
        </p>
      )}
      {reading && (
        <ReadArchivedDialog
          chat={reading}
          focusMessageId={reading.at}
          onRestored={onOpenChat}
          onClose={() => setReading(null)}
          onError={onError}
        />
      )}
    </Page>
  );
}
