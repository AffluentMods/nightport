import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FileHit, PendingCards, SearchHit, VaultHit } from '../../electron/shared/types';
import { deleteTargets, targetsName } from '../../electron/shared/delete-targets';
import { api, unwrap } from '../api';
import { useRecording } from '../recording';
import { isRemote } from '../remote/bridge';
import { useProfilesStore } from '../public-ui/profilesStore';
import { settingsFor, type SettingEntry } from '../settings/catalog';
import { toolSummary } from './ToolCard';
import { plainPermissionCopy } from './chat20/aiPermissions';
import { ChatMark } from './ChatMark';
import { GROUP_TITLES, shownRows, type Command } from './find/rows';
import { Icon } from './Icon';
import { useAiName } from './needs/useAiName';
import './command-palette.css';

interface Props {
  commands: Command[];
  onClose(): void;
  onOpenChat(projectId: number, chatId: number, messageId?: number): void;
  onOpenNote(path: string): void;
  onOpenSetting(s: SettingEntry): void;
  /** The Search page, with these words. */
  onSearch(words: string, where?: 'archived'): void;
  onError(message: string): void;
  /** Hands what I typed to Nightport's own helper: always the last row, so typing never leads nowhere. */
  onAsk?(text: string): void;
}

interface Found {
  query: string;
  files: FileHit[];
  notes: VaultHit[];
  messages: SearchHit[];
}
/** Of files, notes and messages each: the rest is a press away, on the Search page. */
const FOUND = 3;
/** After the last letter, before the chats, files and notes themselves are looked in. */
const PAUSE_MS = 160;

const unmarked = (snippet: string) => snippet.replace(/\[\[|\]\]/g, '');

/** Ctrl+K: one search for chats, settings, pages, commands, files and notes. Arrows, Enter, Esc. */
export function CommandPalette({
  commands,
  onClose,
  onOpenChat,
  onOpenNote,
  onOpenSetting,
  onSearch,
  onError,
  onAsk,
}: Props) {
  const [query, setQuery] = useState('');
  /** The row I went to, by its id: rows that come in later never move me to another. None: the first. */
  const [picked, setPicked] = useState<string | null>(null);
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [found, setFound] = useState<Found | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Only what a row shows is masked: the search reads the real words.
  const { redactor: r, version } = useRecording();
  const aiName = useAiName();
  const { edition } = useProfilesStore();
  const settings = useMemo(() => settingsFor(edition), [edition]);
  const listId = useId();

  // Focus goes into the box when it opens and back where it was when it closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    let here = true;
    unwrap(api.deliverables.pendingCards())
      .then((c) => here && setCards(c))
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, []);

  const words = query.trim();
  useEffect(() => {
    if (words.length < 2) {
      setFound(null);
      return;
    }
    let here = true;
    const none = () => [];
    const wait = setTimeout(() => {
      const empty: Found = { query: words, files: [], notes: [], messages: [] };
      // Each comes when it is ready; what an earlier word found goes with the first of them.
      const put = (part: Partial<Found>) =>
        here && setFound((old) => ({ ...(old?.query === words ? old : empty), ...part }));
      void unwrap(api.search.query({ query: words }))
        .catch(none)
        .then((messages) => put({ messages }));
      void unwrap(api.vault.search({ query: words }))
        .catch(none)
        .then((notes) => put({ notes }));
      if (!isRemote)
        void unwrap(api.search.files({ query: words }))
          .catch(none)
          .then((files) => put({ files }));
    }, PAUSE_MS);
    return () => {
      here = false;
      clearTimeout(wait);
    };
  }, [words]);

  const waiting = useMemo<Command[]>(
    () =>
      cards
        .flatMap((c) => c.pending.map((p) => ({ c, p, at: c.askedAt[p.requestId] ?? 0 })))
        .sort((a, b) => a.at - b.at)
        .map(({ c, p }) => {
          const targets = deleteTargets(p.tool, p.input);
          return {
            id: `waiting-${c.chatId}-${p.requestId}`,
            label: plainPermissionCopy(p, aiName(c), toolSummary(p.tool, p.input), null, {
              cwd: c.cwd,
              provider: c.provider,
              maskPath: r.on ? (x) => r.path(x) : undefined,
              deletes: targets ? targetsName(targets) : undefined,
            }).title,
            sub: `${c.chatTitle}, ${c.projectName}`,
            group: 'waiting',
            icon: 'bell',
            run: () => onOpenChat(c.projectId, c.chatId),
          };
        }),
    [cards, aiName, r, version, onOpenChat], // eslint-disable-line react-hooks/exhaustive-deps -- the version says when the masker changed
  );

  const sections = useMemo(() => {
    const local = shownRows(query, [...waiting, ...commands], settings, onOpenSetting).map((g) => ({
      id: g.group as string,
      title: GROUP_TITLES[g.group],
      rows: g.rows,
    }));
    const inChats = new Set(local.flatMap((g) => g.rows.map((c) => c.id)));
    const seen = new Set<number>();
    const more: Command[] = [
      ...(found?.files ?? []).slice(0, FOUND).map(
        (f): Command => ({
          id: `file-${f.id}`,
          label: r.name(f.name),
          sub: `${r.path(f.path)}, ${r.name(f.projectName)}`,
          icon: 'file',
          run: () =>
            void unwrap(api.graph.open({ id: f.id })).catch((e: unknown) =>
              onError(e instanceof Error ? e.message : String(e)),
            ),
        }),
      ),
      ...(found?.notes ?? []).slice(0, FOUND).map(
        (n): Command => ({
          id: `note-${n.path}`,
          label: r.name(n.title),
          sub: r.text(unmarked(n.snippet)),
          icon: 'notes',
          run: () => onOpenNote(n.path),
        }),
      ),
      // One row a chat, at its best message, and none for a chat that is there by its name already.
      ...(found?.messages ?? [])
        .filter((m) => !inChats.has(`chat-${m.chatId}`) && !seen.has(m.chatId) && seen.add(m.chatId))
        .slice(0, FOUND)
        .map(
          (m): Command => ({
            id: `message-${m.messageId}`,
            label: r.name(m.chatTitle),
            sub: `${m.author === 'affluent' ? 'You: ' : ''}${r.text(unmarked(m.snippet))}`,
            provider: m.chatProvider,
            run: () => onOpenChat(m.projectId, m.chatId, m.messageId),
          }),
        ),
    ];
    const any = local.length > 0 || more.length > 0;
    if (words) {
      if (more.length) local.push({ id: 'found', title: 'In chats, files and notes', rows: more });
      const all: Command = any
        ? {
            id: 'see-all',
            label: 'See everything found',
            sub: 'Chats, files and notes',
            icon: 'search',
            run: () => onSearch(words),
          }
        : {
            id: 'look-archived',
            label: 'Look in archived chats too',
            sub: 'Nothing here has these words',
            icon: 'archive',
            run: () => onSearch(words, 'archived'),
          };
      local.push({ id: 'all', title: any ? 'More' : 'Nothing found', rows: [all] });
    }
    if (onAsk) {
      const ask: Command = {
        id: 'ask',
        label: words ? `Ask Nightport: ${words}` : 'Ask how to do something',
        sub: 'Answers here, and can do it for you',
        hint: words ? undefined : 'Ctrl+J',
        icon: 'sparkle',
        run: () => onAsk(words),
      };
      // Nothing has these words: asking is the likely next step, so Enter does that.
      if (words && !any) local.unshift({ id: 'ask', title: 'Ask Nightport', rows: [ask] });
      else local.push({ id: 'ask', title: 'Or ask Nightport', rows: [ask] });
    }
    return local;
  }, [
    query,
    words,
    waiting,
    commands,
    settings,
    found,
    r,
    version,
    onAsk,
    onSearch,
    onOpenChat,
    onOpenNote,
    onOpenSetting,
    onError,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const at = Math.max(
    0,
    rows.findIndex((c) => c.id === picked),
  );
  const active = rows[at];
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active?.id]);

  const go = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const move = (to: number) => setPicked(rows[Math.min(Math.max(to, 0), rows.length - 1)]?.id ?? null);
  const indexOf = new Map(rows.map((c, i) => [c.id, i]));

  return (
    <div className="palette-backdrop" onMouseDown={onClose} data-testid="palette">
      <div
        className="palette cmd"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="cmd-field">
          <Icon name="search" />
          <input
            ref={input}
            className="text-input"
            value={query}
            placeholder="Search, or say what you want"
            aria-label="Search, or say what you want"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active ? `${listId}-${at}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') onClose();
              // The field is the one stop: Tab stays in the box.
              else if (e.key === 'Tab') e.preventDefault();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                move(at + 1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                move(at - 1);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(active);
              }
            }}
            data-testid="palette-input"
          />
        </div>
        <div className="cmd-list" role="listbox" id={listId} aria-label="Results" ref={list}>
          {sections.map((s) => (
            <div key={s.id} role="group" aria-labelledby={`${listId}-${s.id}`} data-testid={`palette-group-${s.id}`}>
              <div className="cmd-title" id={`${listId}-${s.id}`}>
                {s.title}
              </div>
              {s.rows.map((c) => {
                const i = indexOf.get(c.id)!;
                // Files, notes and messages are masked where they are made.
                const own = s.id !== 'found';
                return (
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- the field above has the keys
                  <div
                    key={c.id}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === at}
                    className={`cmd-row${i === at ? ' is-at' : ''}`}
                    onMouseMove={() => i !== at && setPicked(c.id)}
                    onClick={() => go(c)}
                    data-row={c.id}
                  >
                    <span className="cmd-mark" aria-hidden="true">
                      {c.provider ? (
                        <ChatMark chat={{ provider: c.provider, profileId: c.profileId ?? null }} size={16} />
                      ) : (
                        <Icon name={c.icon ?? 'arrowRight'} size={16} />
                      )}
                    </span>
                    <span className="cmd-text">
                      <span className="cmd-label">{own ? r.text(c.label) : c.label}</span>
                      {c.sub && <span className="cmd-sub">{own ? r.text(c.sub) : c.sub}</span>}
                    </span>
                    {c.hint && <kbd className="cmd-keys">{c.hint}</kbd>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="visually-hidden" role="status">
          {words ? `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}` : ''}
        </div>
      </div>
    </div>
  );
}
