// A huddle as a group chat, laid out like one: every message on the left under its sender's face, name
// and time (mine too), a sender's messages in a row grouped under one header, rounds as thin dividers,
// and a Members column on the right saying what each one is doing (open one for its steps and
// writing, stop it if it's stuck, change its model). Nightport passes each round's answers on until
// they all AGREE or 30 minutes are up; then it waits for me to end it (HuddleEnding) or keep talking.
// Everyone's model and usage are chips under the message box (HuddleControls), before the start and
// during it.
import { HuddleControls, type HuddleSeat } from './HuddleControls';
import { HuddleEnding } from './HuddleEnding';
import { partitionHuddleMembers } from './huddleMembers';
import { foldedUpTo, standingOf } from '../huddle-stand';
import { Select } from './Select';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import type { CrewMemberRole, ModelProfile } from '../../electron/shared/profiles';
import type {
  Chat,
  FilePreview,
  HistoryItem,
  HuddleEntry,
  HuddleMode,
  HuddleFile,
  HuddleGuestModels,
  HuddleState,
  ProjectFolder,
  PermissionRequest,
  UiEvent,
} from '../../electron/shared/types';
import { HUDDLE_TEXT_MAX, MAX_MESSAGE_FILES, PROVIDER_NAMES } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useNewest } from '../newest';
import { useRedactor } from '../recording';
import { useProfilesStore } from '../public-ui/profilesStore';
import { toolWords } from '../words';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { useIsClaudeWork } from '../workAccount';
import { initial, useProfile } from '../profile';
import { Markdown } from './Markdown';
import {
  HUDDLE_EXTEND_WINDOW_MS,
  HUDDLE_LIMIT_MS,
  guestModelKey,
  huddleGuests,
  defaultHuddleMembers,
  toggleGuest,
  type HuddleGuest,
} from '../../electron/chat/huddle';
import { workAccount } from '../../electron/chat/trio';
import { redactToolInput } from '../../electron/shared/find-text';
import { toolSummary } from './ToolCard';
import { PermissionCard } from './PermissionCard';
import { appendToDraft, chatDraftKey, useDraft } from './useDraft';
import { FindBar } from './FindBar';
import { useSmartScroll } from './useSmartScroll';
import { FullView, fileSize } from './FilesPane';
import { LinkChatContext, LinkFromContext } from './snippetContext';
import { opensInApp } from '../../electron/shared/file-kinds';
import { formatWhen } from '../format';
import { watchDrafts } from '../chat/draftWatch';
import { useFind } from '../chat/find';
import { followChat } from '../chat/follow';
import { useResync } from '../remote/useResync';
import './huddle-typing.css';
import './huddle-room.css';
import './huddle-redesign.css';

interface Props {
  /** A folder's huddle: its chats. */
  folder?: ProjectFolder;
  /**
   * Or a huddle on one chat (its right-click Huddle): that chat takes part as itself, with what it
   * knows, and fresh chats on the other models join it.
   */
  chat?: Chat;
  /** A huddle from the sidebar's list; without one, the folder's live huddle or a new one. */
  huddleId?: number | null;
  /** A huddle started here: the sidebar lists it. */
  onStarted?(id: number): void;
  /** It went from running to over, or was ended, paused or carried on: the sidebar's row says so at once. */
  onChanged?(): void;
  /** New huddle, from an ended one: an empty room for the same folder or chat. */
  onNew?(): void;
  onOpenChat(chatId: number): void;
  /** Search, with the words in the find bar. */
  onSearchAll?(): void;
  onError(message: string): void;
}

/** What one member is doing, from its own chat's events. */
interface Live {
  busy: boolean;
  draft: string;
  items: HistoryItem[];
  /** Permission cards waiting for me in that chat: I answer them here too. */
  asking: PermissionRequest[];
}

const QUIET: Live = { busy: false, draft: '', items: [], asking: [] };

/** Where the last huddle mode I picked is kept. */
const MODE_KEY = 'nightport:huddle-mode';

/** When a huddle ends by itself, as I pick it before the start. */
const STOPS: { value: '' | '1' | '3'; label: string }[] = [
  { value: '', label: `everyone agrees, or ${HUDDLE_LIMIT_MS / 60_000} minutes` },
  { value: '3', label: 'three rounds at most' },
  { value: '1', label: 'one round, every view once' },
];

const STATUS: Record<HuddleState['status'], string> = {
  running: 'Live',
  agreed: 'Agreed',
  timeout: "Time's up",
  stopped: 'Stopped',
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** AGREE or DISAGREE on a reply's last line (as Nightport reads it). */
function verdictOf(text: string): 'agree' | 'disagree' | null {
  const last = (
    text
      .trim()
      .split(/\r?\n/)
      .reverse()
      .find((l) => l.trim()) ?? ''
  )
    .replace(/[*_`>#]/g, '')
    .trim();
  return /^agree\b/i.test(last) ? 'agree' : /^disagree\b/i.test(last) ? 'disagree' : null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Copies an answer, to paste the decision into whichever chat I go on in. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ghost small icon-only room-copy"
      aria-label={done ? 'Copied' : 'Copy this answer'}
      title={done ? 'Copied' : 'Copy this answer'}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
      data-testid="huddle-copy"
    >
      <Icon name={done ? 'check' : 'copy'} size={13} />
    </button>
  );
}

/** A member's face: its profile's shape in its color for API chats, else its model's icon in the model's
 * color. Just the mark, no circle behind it (only my own face is a circle). */
function Avatar({
  chat,
  profile,
  size = 32,
  dim = false,
}: {
  chat?: Pick<Chat, 'provider' | 'claudeAccount'> & { profileId?: string | null };
  profile?: ModelProfile | null;
  size?: number;
  dim?: boolean;
}) {
  const { profileById } = useProfilesStore();
  const resolved =
    profile ?? (chat?.provider === 'api' && chat.profileId ? (profileById.get(chat.profileId) ?? null) : null);
  const work = useIsClaudeWork(chat?.provider ?? 'api', chat?.claudeAccount ?? null);
  if (resolved) {
    return (
      <span
        className={`room-avatar api-profile ${dim ? 'dim' : ''}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <ProfileGlyph icon={resolved.icon} color={resolved.color} size={Math.round(size * 0.8)} />
      </span>
    );
  }
  const provider = chat?.provider ?? 'api';
  return (
    <span
      className={`room-avatar ${provider} ${work ? 'work' : ''} ${dim ? 'dim' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <ModelIcon provider={provider} account={chat?.claudeAccount ?? null} size={Math.round(size * 0.8)} />
    </span>
  );
}

/** A message's time, as a chat app shows it: "Today at 9:47 PM", or the date before today. */
function whenOf(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = new Date();
  if (d.toDateString() === day.toDateString()) return `Today at ${time}`;
  day.setDate(day.getDate() - 1);
  if (d.toDateString() === day.toDateString()) return `Yesterday at ${time}`;
  return `${d.toLocaleDateString()} ${time}`;
}
const timeOnly = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Messages from one sender this close together share one header. */
const GROUP_MS = 10 * 60_000;
/** The most of a folder's chats one huddle takes (huddle:start in electron/ipc/contract.ts). */
const HUDDLE_MOST = 6;

/** Below this width the Members column becomes a panel opened from the header. */
const NARROW_PX = 760;

/** What the log shows: a divider (a round, the end), or one sender's messages in a row. */
type LogRow =
  | {
      kind: 'divider';
      key: number;
      label: string;
      end: boolean;
      active?: boolean;
      by?: number;
      /** The round it opens. */
      round?: number;
    }
  | { kind: 'outcome'; key: number; e: HuddleEntry }
  | { kind: 'group'; key: number; from: number | 'affluent'; items: { e: HuddleEntry; i: number }[] };

function rowsOf(entries: readonly HuddleEntry[], plan: boolean, concluding: boolean): LogRow[] {
  const rows: LogRow[] = [];
  let lastAsk = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]!.kind === 'outcome') break;
    if (entries[i]!.kind === 'outcome-ask') {
      lastAsk = i;
      break;
    }
  }
  entries.forEach((e, i) => {
    if (e.kind === 'outcome') {
      rows.push({ kind: 'outcome', key: i, e });
      return;
    }
    if (e.kind === 'outcome-ask') {
      rows.push({
        kind: 'divider',
        key: i,
        label: plan ? 'Writing up the plan' : 'Writing it up',
        end: false,
        active: concluding && i === lastAsk,
        by: typeof e.to === 'number' ? e.to : undefined,
      });
      return;
    }
    if (e.from === 'nightport') {
      rows.push({
        kind: 'divider',
        key: i,
        label: e.to !== undefined ? `Round ${e.round}` : e.text,
        end: e.to === undefined,
        ...(e.to !== undefined ? { round: e.round } : {}),
      });
      return;
    }
    const last = rows.at(-1);
    if (last?.kind === 'group' && last.from === e.from && e.at - last.items.at(-1)!.e.at < GROUP_MS)
      last.items.push({ e, i });
    else rows.push({ kind: 'group', key: i, from: e.from, items: [{ e, i }] });
  });
  return rows;
}

/** A member's name color: its profile's, else its model's. */
const PROVIDER_COLOR: Partial<Record<Chat['provider'], string>> = {
  claude: 'var(--color-claude)',
  codex: 'var(--color-codex)',
  gemini: 'var(--color-gemini)',
  ollama: 'var(--color-ollama)',
};

/** What a huddle says about a topic or message too long to send. */
const lengthWords = (n: number, running = false) =>
  `The ${running ? 'message' : 'topic'} is too long (${n.toLocaleString('en-US')} of ${HUDDLE_TEXT_MAX.toLocaleString('en-US')} characters). Shorten it, or put the long part in a file with +.`;

export function HuddleRoom({
  folder,
  chat,
  huddleId,
  onStarted,
  onChanged,
  onNew,
  onOpenChat,
  onSearchAll,
  onError,
}: Props) {
  const { profiles, crews, profileById } = useProfilesStore();
  const rec = useRedactor();
  // The huddle on screen, by id once there is one (a new one started here takes over).
  const viewing = useRef<number | null>(huddleId ?? null);
  const [members, setMembers] = useState<Chat[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  // Talk it through, or plan only and then work: the last one I picked.
  const [mode, setModeState] = useState<HuddleMode>(() =>
    localStorage.getItem(MODE_KEY) === 'plan' ? 'plan' : 'talk',
  );
  const setMode = (m: HuddleMode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
  };
  const [stops, setStops] = useState<'' | '1' | '3'>('');
  const [critic, setCritic] = useState(false);
  const [adding, setAdding] = useState(false);
  const [joining, setJoining] = useState(false);
  /** Rounds up to this one are folded, and the ones I opened again. */
  const [foldTo, setFoldTo] = useState(0);
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
  /** A chat's huddle: the fresh subscription chats that can join it, and which will. */
  const [guests, setGuests] = useState<HuddleGuest[]>([]);
  /** The model I picked for each fresh chat that joins, kept for every huddle. */
  const [guestModels, setGuestModels] = useState<HuddleGuestModels>({});
  /** The member whose model menu is open, and each one's model by name. */
  const [modelOf, setModelOf] = useState<number | null>(null);
  const [modelFromColumn, setModelFromColumn] = useState(false);
  const [modelNames, setModelNames] = useState<Record<number, string>>({});
  /** A chat's huddle: ordered model-profile ids to invite (from a crew or picked individually). */
  const [profileGuestIds, setProfileGuestIds] = useState<string[]>([]);
  const [profileGuestRoles, setProfileGuestRoles] = useState<Record<string, CrewMemberRole>>({});
  const [crewCapNote, setCrewCapNote] = useState<string | null>(null);
  const [state, setState] = useState<HuddleState | null>(null);
  const [live, setLive] = useState<Record<number, Live>>({});
  const [open, setOpen] = useState<Set<number>>(new Set());
  const me = useProfile();
  // The Members column: beside the log when there's room; a panel from the header when narrow.
  const roomRef = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [peopleHidden, setPeopleHidden] = useState(false);
  // Narrow, the column is a panel over the conversation that stops above the message box.
  const composerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = roomRef.current;
    const box = composerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setNarrow(el.clientWidth < NARROW_PX);
      if (box) el.style.setProperty('--room-composer-h', `${box.offsetHeight}px`);
    });
    ro.observe(el);
    if (box) ro.observe(box);
    return () => ro.disconnect();
  }, []);
  /** Where they stand, folded to its one line: the conversation has the height. */
  const [standFolded, setStandFolded] = useState(false);
  const showPeople = narrow ? peopleOpen : !peopleHidden;
  const togglePeople = () => (narrow ? setPeopleOpen((v) => !v) : setPeopleHidden((v) => !v));
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(Date.now());
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const scroll = useSmartScroll();
  const report = (e: unknown) => onError(errorText(e));
  // Ctrl+F: all of a huddle is on the page, so there is nothing to ask for.
  const find = useFind({
    box: scroll.containerRef,
    selector: '[data-entry]',
    idOf: (el) => el.dataset.entry ?? '',
    follow: scroll.follow,
    version: state?.entries.length ?? 0,
    onError: report,
  });

  const roomId = folder ? `f${folder.id}` : `c${chat?.id ?? 0}`;
  // What I've typed here and not sent stays, through leaving the room and closing the app (useDraft.ts).
  const [text, setText] = useDraft(`nightport:draft:huddle:${roomId}`);
  // The folder's members (a chat's huddle: that chat, and who can join it), and the huddle every
  // second (the room's state lives in Nightport).
  useEffect(() => {
    let alive = true;
    if (folder)
      void unwrap(api.huddle.members({ folderId: folder.id }))
        .then((m) => {
          if (!alive) return;
          setMembers(m);
          setPicked(new Set(defaultHuddleMembers(m, (id) => profileById.get(id)?.model).map((c) => c.id)));
        })
        .catch(report);
    else if (chat) {
      setMembers([chat]);
      setPicked(new Set([chat.id]));
      void unwrap(api.claudeAccounts.list({ status: false }))
        .then((a) => alive && setGuests(huddleGuests(chat, a, workAccount(a))))
        .catch(report);
      void unwrap(api.huddle.guestModels())
        .then((g) => alive && setGuestModels(g))
        .catch(report);
    }
    const load = () =>
      void unwrap(
        api.huddle.get(
          viewing.current !== null
            ? { id: viewing.current }
            : folder
              ? { folderId: folder.id }
              : { chatId: chat?.id ?? 0 },
        ),
      )
        .then((s) => alive && setState(s))
        .catch(report);
    load();
    const t = setInterval(() => {
      setNow(Date.now());
      load();
    }, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A chat's huddle: the fresh chats that joined it, once it has them.
  const memberKey = state?.members.join(',') ?? '';
  useEffect(() => {
    if (folder || !state || state.members.every((id) => members?.some((m) => m.id === id))) return;
    let alive = true;
    void unwrap(api.huddle.members({ huddleId: state.id }))
      .then((m) => alive && m.length && setMembers(m))
      .catch(report);
    return () => {
      alive = false;
    };
  }, [memberKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const running = state?.status === 'running';
  const inRoom = useMemo(
    () => (members ?? []).filter((m) => (state ? state.members.includes(m.id) : picked.has(m.id))),
    [state, members, picked],
  );
  const byId = useMemo(() => new Map((members ?? []).map((c) => [c.id, c])), [members]);

  // What its models made (a mockup, a document, a picture), listed under Members and opened in the
  // same viewer as a chat's Files panel. Looked at again as the huddle moves, and every few seconds
  // while it runs (a guest can save a file mid-turn).
  const [made, setMade] = useState<HuddleFile[]>([]);
  const [viewed, setViewed] = useState<{ file: HuddleFile; preview: FilePreview } | null>(null);
  const huddleNow = state?.id;
  const madeKey = `${huddleNow ?? ''}:${state?.entries.length ?? 0}:${state?.status ?? ''}`;
  useEffect(() => {
    if (huddleNow === undefined) {
      setMade([]);
      return;
    }
    let alive = true;
    const load = () =>
      void unwrap(api.huddle.files({ id: huddleNow }))
        .then((f) => alive && setMade(f))
        .catch(() => undefined);
    load();
    const t = running ? setInterval(load, 4000) : null;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [madeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const newest = useNewest();
  const openMade = (file: HuddleFile) => {
    if (huddleNow === undefined) return;
    const still = newest();
    void unwrap(api.huddle.filePreview({ id: huddleNow, path: file.path }))
      .then((preview) => still() && setViewed({ file, preview }))
      .catch(report);
  };
  /** The chat a member's huddle work happens in: its own huddle chat (fresh, unlisted), not mine. */
  const runIn = state?.runIn ?? {};
  const workIn = (id: number) => runIn[id] ?? id;
  const roomKey = inRoom.map((m) => `${m.id}:${workIn(m.id)}`).join(',');

  // Each member's huddle chat, followed live: what it writes, the steps it takes, whether it's working.
  // Read again when a phone was away: a member may have asked for something meanwhile.
  const resync = useResync();
  useEffect(() => {
    if (!inRoom.length || !state) return;
    // Each member's live text, from before their snapshots are asked for (draftWatch.ts).
    const unwatch = watchDrafts(inRoom.map((m) => workIn(m.id)));
    const words = new Map<number, string>();
    let flush: number | null = null;
    const showWords = () => {
      if (flush !== null) window.clearTimeout(flush);
      flush = null;
      const now = [...words];
      words.clear();
      setLive((cur) => {
        const next = { ...cur };
        for (const [id, t] of now) {
          const l = next[id] ?? QUIET;
          next[id] = { ...l, draft: (l.draft + t).slice(-4000) };
        }
        return next;
      });
    };
    const onEvent = (chatId: number, event: UiEvent) => {
      // Live text comes in many small pieces from every member at once: shown ten times a second.
      if (event.kind === 'draft') {
        words.set(chatId, (words.get(chatId) ?? '') + event.text);
        flush ??= window.setTimeout(showWords, 100);
        return;
      }
      if (words.has(chatId)) showWords();
      setLive((cur) => {
        const l = cur[chatId] ?? QUIET;
        switch (event.kind) {
          case 'busy':
            return { ...cur, [chatId]: { ...l, busy: event.busy, draft: event.busy ? l.draft : '' } };
          case 'draft-clear':
            return { ...cur, [chatId]: { ...l, draft: '' } };
          case 'item': {
            const rest = l.items.filter((i) => !(i.type === event.item.type && i.id === event.item.id));
            return {
              ...cur,
              [chatId]: { ...l, items: [...rest, event.item].sort((a, b) => a.ord - b.ord).slice(-60) },
            };
          }
          case 'permission':
            return {
              ...cur,
              [chatId]: {
                ...l,
                asking: [...l.asking.filter((p) => p.requestId !== event.request.requestId), event.request],
              },
            };
          case 'permission-resolved':
            return { ...cur, [chatId]: { ...l, asking: l.asking.filter((p) => p.requestId !== event.requestId) } };
          default:
            return cur;
        }
      });
    };
    // Its events come from the huddle chat; they're shown under my chat's face.
    const offs = inRoom.map((m) =>
      followChat(
        { chatId: workIn(m.id), tail: 60 },
        {
          state: (s) =>
            setLive((cur) => ({
              ...cur,
              [m.id]: { busy: s.busy, draft: s.draft, items: s.items, asking: s.pending },
            })),
          event: (e) => onEvent(m.id, e),
        },
      ),
    );
    return () => {
      if (flush !== null) window.clearTimeout(flush);
      for (const off of offs) off();
      unwatch();
    };
  }, [roomKey, resync]); // eslint-disable-line react-hooks/exhaustive-deps

  // The conversation: my messages, each member's answers, and Nightport's round markers.
  const entries = state?.entries ?? [];
  // Never under my eyes: older rounds fold while I follow the end of it, not while I read further up.
  const foldNow = foldedUpTo(entries);
  useEffect(() => {
    if (scroll.isFollowing) setFoldTo(foldNow);
  }, [foldNow, scroll.isFollowing]);
  const scribeId = useMemo(() => {
    if (!state?.concluding) return null;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i]!;
      if (e.kind === 'outcome') return null;
      if (e.kind === 'outcome-ask' && typeof e.to === 'number') return e.to;
    }
    return null;
  }, [entries, state?.concluding]);
  useEffect(() => {
    if (state?.status) onChanged?.();
  }, [state?.status, state?.ready, state?.paused, onChanged]);
  /** How its rounds ended ("Everyone agreed in round 3."). */
  const overWords =
    entries.findLast((e) => e.from === 'nightport' && !e.kind && e.to === undefined)?.text ?? 'The rounds are over.';
  const prevEntries = useRef<{ id: number | null; count: number; concluding: boolean }>({
    id: null,
    count: 0,
    concluding: false,
  });
  useEffect(() => {
    const id = state?.id ?? null;
    const count = entries.length;
    const concluding = Boolean(state?.concluding);
    const prev = prevEntries.current;
    prevEntries.current = { id, count, concluding };
    if (id !== prev.id) {
      scroll.toLatest(false);
      return;
    }
    if (!scroll.followingRef.current) {
      if (count > prev.count || (concluding && !prev.concluding)) scroll.markNew();
      return;
    }
    scroll.syncScroll();
  }, [state?.id, entries.length, state?.concluding]); // eslint-disable-line react-hooks/exhaustive-deps

  /** This round's steps for a member: what came after Nightport's message to it. */
  const stepsOf = (id: number) => {
    const from = state?.sent[id]?.ord ?? Infinity;
    return (live[id]?.items ?? []).filter((i) => i.ord > from && i.type === 'tool');
  };
  const doingOf = (id: number): string => {
    const out = state?.out?.[id];
    if (out) return /usage|limit|quota|credit/i.test(out) ? 'Out of usage' : "Couldn't take part";
    const l = live[id];
    if (state?.concluding && id === scribeId) {
      if (l?.asking.length) return 'Waiting for your OK';
      return plan ? 'Writing up the plan...' : 'Writing it up...';
    }
    if (running && state?.holding?.includes(id)) return 'Finishing something else first';
    if (!running || !state?.waitingOn.includes(id)) {
      const v = state?.verdicts[id];
      return v === 'agree' ? 'Agrees' : v === 'disagree' ? 'Disagrees' : running ? 'Waiting for the others' : 'Idle';
    }
    if (l?.asking.length) return 'Waiting for your OK';
    const steps = stepsOf(id);
    const last = steps.at(-1);
    if (last && last.type === 'tool' && last.ok === null) return toolWords(last.tool);
    if (l?.draft) return 'Writing…';
    return 'Thinking…';
  };

  /** My files, copied into each member chat's own files folder: chat id → attachment ids. */
  const upload = async (to: number[]) => {
    const out: Record<string, number[]> = {};
    for (const id of to) {
      const ids: number[] = [];
      const real = files.filter((f) => api.files.pathForFile(f));
      if (real.length) ids.push(...(await unwrap(api.attachments.addFiles(id, real))).map((a) => a.id));
      for (const f of files.filter((x) => !api.files.pathForFile(x))) {
        const a = await unwrap(
          api.attachments.addData({
            chatId: id,
            name: f.name && f.name !== 'image.png' ? f.name : 'pasted image.png',
            data: new Uint8Array(await f.arrayBuffer()),
            // A pasted screenshot is temporary: kept a week, not filed with the chat's files.
            temp: !f.name || f.name === 'image.png' || undefined,
          }),
        );
        ids.push(a.id);
      }
      out[String(id)] = ids;
    }
    return out;
  };

  const textNow = useRef(text);
  textNow.current = text;
  const tooLong = text.trim().length > HUDDLE_TEXT_MAX;
  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    /** It went: the box is cleared of it. What I typed or added while it was on its way stays. */
    const sentOff = () => {
      if (textNow.current.trim() === t) setText('');
      setFiles((cur) => cur.filter((f) => !files.includes(f)));
    };
    if (tooLong) {
      onError(lengthWords(t.length, running));
      return;
    }
    setSending(true);
    scroll.toLatest(false);
    const rules = { ...(stops ? { rounds: Number(stops) as 1 | 3 } : {}), ...(critic ? { critic } : {}) };
    try {
      if (running && state) {
        const attachments = files.length ? await upload(state.members) : undefined;
        await unwrap(api.huddle.say({ id: state.id, text: t, ...(attachments ? { attachments } : {}) }));
      } else if (state) {
        // Ended: carry it on with the same members, who keep everything said so far.
        const attachments = files.length ? await upload(state.members) : undefined;
        setState(await unwrap(api.huddle.continue({ id: state.id, text: t, ...(attachments ? { attachments } : {}) })));
      } else if (chat && !folder) {
        const subJoin = guests.filter((g) => g.on);
        const profileJoin = profileGuestIds.filter((pid) => pid !== chat.profileId && profileById.has(pid));
        const extras: (
          | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null; teamRole?: CrewMemberRole | null }
          | { provider: 'api'; profileId: string; teamRole?: CrewMemberRole | null }
        )[] = [
          ...profileJoin.map((profileId) => ({
            provider: 'api' as const,
            profileId,
            ...(profileGuestRoles[profileId] ? { teamRole: profileGuestRoles[profileId] } : {}),
          })),
          ...subJoin.map((g) => ({ provider: g.provider, claudeAccount: g.claudeAccount })),
        ];
        if (!extras.length) throw new Error('Pick a crew or at least one model to join this chat.');
        if (extras.length > 7) throw new Error('At most 7 extra models can join a huddle on one chat.');
        const attachments = files.length ? (await upload([chat.id]))[String(chat.id)] : undefined;
        const started = await unwrap(
          api.huddle.startChat({
            chatId: chat.id,
            topic: t,
            extras,
            mode,
            ...rules,
            ...(attachments?.length ? { attachments } : {}),
          }),
        );
        viewing.current = started.id;
        setState(started);
        // Cleared before the room becomes the huddle's own (a new box, which reads the draft).
        sentOff();
        onStarted?.(started.id);
      } else if (folder) {
        const ids = [...picked].filter((id) => byId.has(id));
        if (ids.length < 2) throw new Error('Pick at least two chats from this folder.');
        const attachments = files.length ? await upload(ids) : undefined;
        const started = await unwrap(
          api.huddle.start({
            folderId: folder.id,
            topic: t,
            memberIds: ids,
            mode,
            ...rules,
            ...(attachments ? { attachments } : {}),
          }),
        );
        viewing.current = started.id;
        setState(started);
        // Cleared before the room becomes the huddle's own (a new box, which reads the draft).
        sentOff();
        onStarted?.(started.id);
      }
      sentOff();
    } catch (e) {
      report(e);
    } finally {
      setSending(false);
      box.current?.focus();
    }
  };

  /** I settle a point myself: said to all of them, who go on from there. */
  const decide = async (words: string) => {
    if (!state || sending) return;
    setSending(true);
    try {
      if (running) await unwrap(api.huddle.say({ id: state.id, text: words }));
      else setState(await unwrap(api.huddle.continue({ id: state.id, text: words })));
    } catch (e) {
      report(e);
    } finally {
      setSending(false);
    }
  };

  /** On to the work, in the chat that wrote it up: what to send there is ready in its box. */
  const buildIt = (chatId: number) => {
    appendToDraft(chatDraftKey(chatId), 'Build what the huddle settled. Start with the first thing left to do.');
    onOpenChat(chatId);
  };

  const join = async (who: Parameters<typeof api.huddle.add>[0]['who']) => {
    if (!state || joining) return;
    setJoining(true);
    try {
      setState(await unwrap(api.huddle.add({ id: state.id, who })));
      setAdding(false);
    } catch (e) {
      report(e);
    } finally {
      setJoining(false);
    }
  };

  const addFiles = (list: FileList | File[] | null) => {
    const add = [...(list ?? [])];
    if (files.length + add.length > MAX_MESSAGE_FILES)
      onError(`A message takes up to ${MAX_MESSAGE_FILES} files. The rest were left out: send them in another one.`);
    if (add.length) setFiles((cur) => [...cur, ...add].slice(0, MAX_MESSAGE_FILES));
  };
  const onPaste = (e: ClipboardEvent) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      addFiles(e.clipboardData.files);
    }
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  };

  const toggleOpen = (id: number) =>
    setOpen((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const nameOf = (id: number) => {
    const c = byId.get(id);
    if (!c) return `Chat ${id}`;
    if (c.provider === 'api' && c.profileId) {
      const prof = profileById.get(c.profileId);
      if (prof) {
        if (!folder && chat && id !== chat.id) return prof.name;
        return c.title && c.title !== prof.name ? `${prof.name} · ${rec.name(c.title)}` : prof.name;
      }
    }
    // A chat's huddle: the ones that joined it are fresh chats, named by their model.
    if (!folder && chat && id !== chat.id) return `${PROVIDER_NAMES[c.provider]} (fresh)`;
    return `${PROVIDER_NAMES[c.provider]} · ${rec.name(c.title)}`;
  };

  const colorOf = (id: number): string | undefined => {
    const c = byId.get(id);
    if (c?.provider === 'api' && c.profileId) return profileById.get(c.profileId)?.color;
    return c ? PROVIDER_COLOR[c.provider] : undefined;
  };

  /** Before the start: the fresh chats joining, as the model chips show them (ids below zero: no chat yet). */
  const guestSeats: HuddleSeat[] =
    state || folder
      ? []
      : guests.flatMap((g, i) =>
          g.on
            ? [
                {
                  id: -1 - i,
                  guest: g.label,
                  title: g.label,
                  provider: g.provider,
                  claudeAccount: g.claudeAccount,
                  profileId: null,
                  permissionMode: 'auto' as const,
                  model: guestModels[guestModelKey(g)]?.model ?? null,
                  effort: guestModels[guestModelKey(g)]?.effort ?? null,
                },
              ]
            : [],
        );

  const subOnCount = guests.filter((g) => g.on).length;
  const totalInvited = profileGuestIds.length + subOnCount;
  const atGuestCap = totalInvited >= 7;

  const applyCrew = (crewName: string, profileIds: readonly string[], roles?: Record<string, CrewMemberRole>) => {
    const eligible = profileIds.filter((pid) => pid !== chat?.profileId && profileById.has(pid));
    const capped = eligible.slice(0, 7);
    setProfileGuestIds(capped);
    const nextRoles: Record<string, CrewMemberRole> = {};
    if (roles) {
      for (const pid of capped) {
        if (roles[pid]) nextRoles[pid] = roles[pid]!;
      }
    }
    setProfileGuestRoles(nextRoles);
    setCrewCapNote(
      eligible.length > 7 ? `A huddle takes at most 7 extra models; selected the first 7 from "${crewName}".` : null,
    );
    // Applying a crew makes the crew's profiles the exact invited lineup.
    setGuests((cur) => cur.map((g) => ({ ...g, on: false })));
  };

  const toggleProfileGuest = (profileId: string) => {
    setCrewCapNote(null);
    setProfileGuestIds((cur) => {
      if (cur.includes(profileId)) return cur.filter((id) => id !== profileId);
      if (cur.length + subOnCount >= 7) return cur;
      return [...cur, profileId];
    });
  };

  const toggleSubGuest = (key: HuddleGuest['key']) => {
    setCrewCapNote(null);
    setGuests((cur) => {
      const target = cur.find((g) => g.key === key);
      if (!target) return cur;
      const next = toggleGuest(cur, key);
      const nextSubOn = next.filter((g) => g.on).length;
      if (profileGuestIds.length + nextSubOn > 7) return cur;
      return next;
    });
  };

  // One line a round, whoever was asked first in it (the first member may sit one out).
  const rounds = new Set<number>();
  const shown = entries.filter((e) => {
    if (e.from !== 'nightport' || e.kind || e.to === undefined) return true;
    if (rounds.has(e.round)) return false;
    rounds.add(e.round);
    return true;
  });
  const plan = state ? state.mode === 'plan' : mode === 'plan';
  const allRows = rowsOf(shown, plan, Boolean(state?.concluding));
  /** Folded: not while Ctrl+F looks through all of it. */
  const folds = (round: number) => round > 0 && round <= foldTo && !find.open;
  const isShut = (round: number) => folds(round) && !unfolded.has(round);
  const rows = allRows.filter(
    (r) => !(r.kind === 'group' && typeof r.from === 'number' && isShut(r.items[0]!.e.round)),
  );
  const answersIn = (round: number) => entries.filter((e) => typeof e.from === 'number' && e.round === round).length;
  const standing = state ? standingOf(state) : null;
  /** Who can still join: the folder's other chats, or the other models. */
  const canJoin: { key: string; name: string; face: ReactNode; who: Parameters<typeof join>[0] }[] = !state
    ? []
    : folder
      ? (members ?? [])
          .filter((m) => !state.members.includes(m.id) && state.members.length < HUDDLE_MOST)
          .map((m) => ({
            key: `c${m.id}`,
            name: nameOf(m.id),
            face: <Avatar chat={m} size={22} />,
            who: { chatId: m.id },
          }))
      : [
          ...guests
            .filter(
              (g) =>
                !inRoom.some((m) => m.provider === g.provider) &&
                inRoom.filter((m) => m.provider !== 'api' && m.id !== chat?.id).length < 2,
            )
            .map((g) => ({
              key: g.key,
              name: g.label,
              face: <Avatar chat={g} size={22} />,
              who: { provider: g.provider, claudeAccount: g.claudeAccount },
            })),
          ...profiles
            .filter((p) => !inRoom.some((m) => m.profileId === p.id) && inRoom.length < 8)
            .map((p) => ({
              key: p.id,
              name: p.name,
              face: <Avatar profile={p} size={22} />,
              who: { provider: 'api' as const, profileId: p.id },
            })),
        ];
  // Only ever shown, so it is the stand-in while recording mode is on.
  const myName = me?.name ? rec.name(me.name) : 'You';

  /** My face: my picture, or my name's first letter. */
  const myFace = (size: number) => (
    <span className="room-avatar me" style={{ width: size, height: size }} aria-hidden="true">
      {me?.picture ? <img className="recording-cover" src={me.picture} alt="" /> : initial(myName)}
    </span>
  );

  /** The dot on a member's face: offline (out of usage), working, waiting for my OK, agreed, or quiet. */
  const presenceOf = (id: number): string => {
    if (state?.out?.[id]) return 'offline';
    if ((running && state?.waitingOn.includes(id)) || (state?.concluding && id === scribeId))
      return live[id]?.asking.length ? 'asking' : 'busy';
    const v = state?.verdicts[id];
    return v === 'agree' ? 'agree' : v === 'disagree' ? 'disagree' : 'idle';
  };

  const { online: onlineMembers, offline: offlineMembers } = partitionHuddleMembers(inRoom, state?.out);

  const holding = state?.holding ?? [];
  // Who is writing an answer right now, shown above the message box like a group chat's typing line.
  const typing = inRoom.filter((m) => presenceOf(m.id) === 'busy');
  const typingWords =
    typing.length === 0
      ? ''
      : typing.length === 1
        ? `${nameOf(typing[0]!.id)} is typing`
        : typing.length === 2
          ? `${nameOf(typing[0]!.id)} and ${nameOf(typing[1]!.id)} are typing`
          : typing.length === 3
            ? `${nameOf(typing[0]!.id)}, ${nameOf(typing[1]!.id)} and ${nameOf(typing[2]!.id)} are typing`
            : `${typing.length} members are typing`;

  const renderMemberStrip = (m: Chat, offlineReason?: string) => {
    const l = live[m.id];
    const offline = Boolean(offlineReason);
    const answering =
      !offline &&
      ((running && Boolean(state?.waitingOn.includes(m.id))) || (Boolean(state?.concluding) && m.id === scribeId));
    const expanded = open.has(m.id);
    const steps = stepsOf(m.id);
    const presence = presenceOf(m.id);
    const askingNow = presence === 'asking';
    return (
      <div
        key={m.id}
        className={`room-strip${answering ? ' active' : ''}${askingNow ? ' asking' : ''}${expanded ? ' open' : ''}${offline ? ' offline' : ''}`}
        data-testid={`huddle-strip-${m.id}`}
        data-offline={offline ? 'true' : undefined}
      >
        <div className="room-strip-head">
          <button
            type="button"
            className="room-strip-toggle"
            aria-expanded={expanded}
            onClick={() => toggleOpen(m.id)}
            title={offlineReason ?? (expanded ? 'Hide its steps' : 'Show its steps and writing')}
          >
            <span className="room-face">
              <Avatar chat={m} size={32} dim={offline} />
              <span className={`room-presence ${presence}`} aria-hidden="true" />
            </span>
            <span className="room-strip-text">
              <span
                className="room-strip-name"
                style={!offline && colorOf(m.id) ? { color: colorOf(m.id) } : undefined}
              >
                {nameOf(m.id)}
              </span>
              {m.teamRoleName && (
                <span
                  className="room-strip-role"
                  title={m.teamRolePrompt || m.teamRoleName}
                  data-testid={`huddle-member-role-${m.id}`}
                >
                  {m.teamRoleName}
                </span>
              )}
              {state?.critic === m.id && (
                <span className="room-strip-role" title="You asked it to argue against the others, to test their view">
                  Disagrees on purpose
                </span>
              )}
              <span className="room-strip-doing">{doingOf(m.id)}</span>
            </span>
          </button>
          {modelNames[m.id] && (
            <button
              type="button"
              className="room-strip-model"
              aria-haspopup="true"
              aria-expanded={modelOf === m.id}
              title={`${nameOf(m.id)} is on ${modelNames[m.id]}. Change it: its next answer uses the new one.`}
              onClick={() => {
                setModelFromColumn(true);
                setModelOf(modelOf === m.id ? null : m.id);
                // Narrow, the column covers the room: it makes way for the menu.
                if (narrow) setPeopleOpen(false);
              }}
              data-testid={`huddle-strip-model-${m.id}`}
            >
              <span>{modelNames[m.id]}</span>
              <Icon name="chevronDown" size={11} />
            </button>
          )}
          <span className="room-strip-tools">
            {answering && state && (
              <button
                type="button"
                className="ghost small icon-only"
                onClick={() => void unwrap(api.huddle.stopMember({ id: state.id, chatId: m.id })).catch(report)}
                aria-label={`Stop ${nameOf(m.id)}'s turn`}
                title="Stop this one's turn; the huddle goes on"
                data-testid={`huddle-stop-${m.id}`}
              >
                <Icon name="stop" size={12} />
              </button>
            )}
            <button
              type="button"
              className="ghost small icon-only"
              aria-label={`Open ${nameOf(m.id)}'s huddle chat`}
              title="Open its chat"
              onClick={() => onOpenChat(workIn(m.id))}
            >
              <Icon name="external" size={13} />
            </button>
          </span>
        </div>
        {expanded && (
          <div className="room-strip-body">
            {offlineReason && <p className="muted">{offlineReason}</p>}
            {!offlineReason && steps.length === 0 && !l?.draft && <p className="muted">Nothing yet this round.</p>}
            {steps.length > 0 && (
              <ol className="room-steps">
                {steps.map((s) =>
                  s.type === 'tool' ? (
                    <li key={s.id} className={s.ok === false ? 'failed' : s.ok === null ? 'running' : ''}>
                      <span className="room-step-what">{toolWords(s.tool)}</span>
                      {/* Masked before it is shortened: a cut path no longer looks like one. */}
                      <span className="room-step-detail">{toolSummary(s.tool, redactToolInput(rec, s.input))}</span>
                    </li>
                  ) : null,
                )}
              </ol>
            )}
            {l?.draft && <pre className="room-draft">{l.draft.slice(-1500)}</pre>}
          </div>
        )}
      </div>
    );
  };

  const anyAsking = inRoom.some((m) => presenceOf(m.id) === 'asking');
  const pickedCount = [...picked].filter((id) => byId.has(id)).length;
  const setupNotReadyReason =
    !state && folder && pickedCount < 2
      ? 'Pick at least two chats above to start the huddle.'
      : !state && !folder && totalInvited === 0
        ? 'Pick a crew or at least one model above to start the huddle.'
        : null;
  const customRules = stops !== '' || critic;
  const rulesSummary = [
    stops === '1' ? '1 round' : stops === '3' ? '3 rounds max' : `All agree or ${HUDDLE_LIMIT_MS / 60_000} min`,
    critic ? '1 disagrees on purpose' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const statusTone = state ? (running && state.paused ? 'paused' : state.concluding ? 'running' : state.status) : '';

  return (
    <section
      ref={roomRef}
      className={`room${narrow ? ' narrow' : ''}${state ? ' room--live' : ' room--setup'}`}
      aria-label={folder ? `Huddle in ${rec.name(folder.name)}` : `Huddle on ${chat ? rec.name(chat.title) : 'a chat'}`}
      data-testid="huddle"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <header className="room-head">
        <div className="room-head-id">
          {folder ? (
            <span className="room-folder" aria-hidden="true">
              <Icon name="folder" size={18} />
            </span>
          ) : (
            chat && <Avatar chat={chat} size={22} />
          )}
          <div className="room-title">
            <h2>{rec.name(folder ? folder.name : chat?.title)}</h2>
            <span className="room-sub">
              {folder ? 'Huddle' : 'Huddle on this chat'}
              {plan && ' · Plan, then work'}
              {state?.rounds && (state.rounds === 1 ? ' · One round' : ` · ${state.rounds} rounds at most`)}
            </span>
          </div>
        </div>
        {state && (
          <span className={`room-status ${statusTone}`} data-testid="huddle-status">
            {((running && !state.paused) || state.concluding) && <span className="room-pulse" aria-hidden="true" />}
            {running && state.paused ? (
              'Paused'
            ) : state.concluding ? (
              <>
                {plan ? 'Writing up the plan' : 'Writing it up'}
                <span className="moving-dots" aria-hidden="true">
                  <span>.</span>
                  <span>.</span>
                  <span>.</span>
                </span>
              </>
            ) : (
              (state.outOfRounds && 'Rounds done') || STATUS[state.status]
            )}
            {running &&
              (state.paused
                ? // The clock is stopped while paused: what was left when it paused.
                  ` · after round ${state.round} · clock stopped`
                : ` · round ${state.round} · ${clock(state.endsAt - now)} left`)}
          </span>
        )}
        {state && (
          <div className="room-head-actions">
            {!running && onNew && (
              <button
                type="button"
                className="secondary small"
                onClick={onNew}
                title="Start a new huddle from scratch. Writing below keeps this one going instead."
                data-testid="huddle-new"
              >
                <Icon name="plus" size={13} />
                New huddle
              </button>
            )}
            {running && !state.paused && state.endsAt - now <= HUDDLE_EXTEND_WINDOW_MS && (
              <button
                type="button"
                className="secondary small"
                onClick={() =>
                  void unwrap(api.huddle.extend({ id: state.id }))
                    .then(setState)
                    .catch(report)
                }
                title={`Give it a fresh ${HUDDLE_LIMIT_MS / 60_000} minutes and another 8 rounds`}
                data-testid="huddle-extend"
              >
                <Icon name="plus" size={13} />
                {`${HUDDLE_LIMIT_MS / 60_000} more min`}
              </button>
            )}
            {running && (
              <button
                type="button"
                className="secondary small"
                onClick={() =>
                  void unwrap(state.paused ? api.huddle.resume({ id: state.id }) : api.huddle.pause({ id: state.id }))
                    .then(() => setState((s) => (s && s.id === state.id ? { ...s, paused: !state.paused } : s)))
                    .catch(report)
                }
                title={
                  state.paused
                    ? 'Carry on with the next round'
                    : 'Hold it before the next round: answers already coming finish, and the clock stops'
                }
                data-testid="huddle-pause"
              >
                <Icon name={state.paused ? 'play' : 'pause'} size={13} />
                {state.paused ? 'Resume' : 'Pause'}
              </button>
            )}
            {running && (
              <button
                type="button"
                className="secondary danger small"
                onClick={() => void unwrap(api.huddle.stop({ id: state.id })).catch(report)}
                data-testid="huddle-stop"
              >
                <Icon name="stop" size={13} />
                Stop all
              </button>
            )}
            {inRoom.length > 0 && (
              <>
                <span className="room-head-divider" aria-hidden="true" />
                <button
                  type="button"
                  className={`ghost small room-people-toggle${showPeople ? ' on' : ''}`}
                  aria-pressed={showPeople}
                  aria-label={showPeople ? 'Hide members' : 'Show members'}
                  title={showPeople ? 'Hide members' : 'Show members'}
                  onClick={togglePeople}
                  data-testid="huddle-people-toggle"
                >
                  <Icon name="users" size={15} />
                  <span>{onlineMembers.length + 1}</span>
                  {anyAsking && <span className="room-people-alert" aria-hidden="true" />}
                </button>
              </>
            )}
          </div>
        )}
      </header>

      <div className="room-body">
        <div className="room-main">
          {standing && (
            <section className="room-stand" aria-labelledby="room-stand-head" data-testid="huddle-stand">
              <div className="room-stand-inner">
                <div className="room-stand-head">
                  <h3 id="room-stand-head">
                    {standing.open.length > 0 ? (
                      <button
                        type="button"
                        className="room-stand-toggle"
                        aria-expanded={!standFolded}
                        title={standFolded ? 'Show the open points' : 'Hide the open points'}
                        onClick={() => setStandFolded((v) => !v)}
                        data-testid="huddle-stand-toggle"
                      >
                        Where they stand
                        <Icon name={standFolded ? 'chevronRight' : 'chevronDown'} size={13} />
                      </button>
                    ) : (
                      'Where they stand'
                    )}
                  </h3>
                  <span className={`badge ${standing.open.length ? '' : 'done'}`}>
                    {standing.agree.length} of {standing.total} agree
                  </span>
                  {standing.quiet.length > 0 && (
                    <span className="muted">
                      {standing.quiet.map(nameOf).join(' and ')} {standing.quiet.length === 1 ? "hasn't" : "haven't"}{' '}
                      said yet
                    </span>
                  )}
                </div>
                {(standFolded ? [] : standing.open).map((o) => (
                  <div
                    key={o.id}
                    className="room-stand-open"
                    style={colorOf(o.id) ? ({ '--stand-accent': colorOf(o.id) } as CSSProperties) : undefined}
                  >
                    <p title={o.point || undefined}>
                      <strong style={colorOf(o.id) ? { color: colorOf(o.id) } : undefined}>{nameOf(o.id)}</strong>{' '}
                      {o.point ? `doesn't agree: ${rec.text(o.point)}` : "doesn't agree yet"}
                    </p>
                    {o.point && !state?.concluding && (
                      <span className="row-actions">
                        <button
                          type="button"
                          className="secondary small"
                          disabled={sending}
                          title="Tells all of them that this is settled. They get one more round."
                          onClick={() =>
                            void decide(
                              `I decided: ${nameOf(o.id)} is right about this: "${o.point}". Take it as settled and go on from there.`,
                            )
                          }
                          data-testid={`huddle-side-with-${o.id}`}
                        >
                          Go with this
                        </button>
                        <button
                          type="button"
                          className="ghost small"
                          disabled={sending}
                          title="Tells all of them to leave this point. They get one more round."
                          onClick={() =>
                            void decide(
                              `I decided: we leave ${nameOf(o.id)}'s point aside: "${o.point}". Take what the others said as settled and go on from there.`,
                            )
                          }
                          data-testid={`huddle-leave-${o.id}`}
                        >
                          Leave it
                        </button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
          <FindBar find={find} where="huddle" onAllChats={onSearchAll} />
          <div
            className="room-log"
            data-testid="huddle-log"
            data-finding={find.open || undefined}
            ref={scroll.containerRef}
            {...scroll.scrollProps}
          >
            {!state && (
              <div className="room-setup" data-testid="huddle-setup">
                <div className="room-empty">
                  <div className="room-empty-faces" data-testid="huddle-faces">
                    {inRoom.map((m) => (
                      <Avatar key={m.id} chat={m} size={42} />
                    ))}
                    {guestSeats.map((g) => (
                      <Avatar key={g.id} chat={g} size={42} />
                    ))}
                    {!folder &&
                      profileGuestIds.map((id) => {
                        const profile = profileById.get(id);
                        return profile && id !== chat?.profileId ? (
                          <Avatar key={id} profile={profile} size={42} />
                        ) : null;
                      })}
                  </div>
                  <h3>Start a huddle</h3>
                  <p className="room-empty-lead">
                    {folder
                      ? 'Pick who joins, choose a goal, and type the question below to start.'
                      : `${rec.name(chat?.title)} brings its conversation context while guests join fresh.`}
                  </p>
                  <details className="room-setup-more" data-testid="huddle-how-it-works">
                    <summary>How huddles work</summary>
                    <p>
                      {folder
                        ? 'Selected chats compare answers using their own context until everyone agrees or time runs out. End the huddle to send them the agreed plan.'
                        : 'Guests start fresh on the same project and disappear when Nightport closes. The discussion stays in this chat, and you can step in or settle open points anytime.'}
                    </p>
                  </details>
                  {folder && members && members.length < 2 && (
                    <p className="muted">This folder needs at least two eligible chats.</p>
                  )}
                </div>

                {!folder && chat && (guests.length > 0 || profiles.length > 0) && (
                  <div className="room-setup-card">
                    <div className="room-who" role="group" aria-labelledby="room-who-label" data-testid="huddle-who">
                      <div className="room-who-head">
                        <span id="room-who-label" className="room-who-label">
                          Who joins {rec.name(chat.title)}
                        </span>
                        <span className="room-who-count" data-testid="huddle-who-count">
                          {totalInvited} joining
                        </span>
                        <span className="muted room-who-hint">
                          {atGuestCap
                            ? 'At most 7 extra models can join a huddle.'
                            : chat.provider === 'claude'
                              ? 'One Claude per huddle, and this chat is it.'
                              : 'One Claude per huddle: pick its account, or pick a crew.'}
                        </span>
                      </div>

                      {crewCapNote && (
                        <p className="pub-hint" role="status">
                          {crewCapNote}
                        </p>
                      )}

                      {crews.length > 0 && (
                        <div className="room-crew-row" role="group" aria-label="Crews">
                          <span className="room-crew-label">Crews</span>
                          {crews.map((crew) => {
                            const crewTargets = crew.profileIds
                              .filter((pid) => pid !== chat.profileId && profileById.has(pid))
                              .slice(0, 7);
                            const active =
                              crewTargets.length > 0 &&
                              crewTargets.length === profileGuestIds.length &&
                              crewTargets.every((pid, idx) => profileGuestIds[idx] === pid) &&
                              subOnCount === 0;
                            return (
                              <button
                                key={crew.id}
                                type="button"
                                className={`pub-filter-chip${active ? ' active' : ''}`}
                                aria-pressed={active}
                                disabled={crewTargets.length === 0}
                                onClick={() => applyCrew(crew.name, crew.profileIds, crew.roles)}
                                data-testid={`huddle-crew-${crew.id}`}
                              >
                                {crew.name} ({crewTargets.length})
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="room-who-list">
                        <span className="room-who-chip in lead" title={`${rec.name(chat.title)}: takes part as itself`}>
                          <Avatar chat={chat} size={22} />
                          <span className="room-who-name">
                            {chat.provider === 'api' && chat.profileId
                              ? (profileById.get(chat.profileId)?.name ?? rec.name(chat.title))
                              : rec.name(chat.title)}
                          </span>
                          <span className="room-who-state">This chat</span>
                        </span>

                        {profiles
                          .filter((p) => p.id !== chat.profileId)
                          .map((prof) => {
                            const orderIdx = profileGuestIds.indexOf(prof.id);
                            const on = orderIdx >= 0;
                            const blocked = !on && atGuestCap;
                            return (
                              <button
                                key={prof.id}
                                type="button"
                                className={`room-who-chip ${on ? 'in' : 'out'}`}
                                aria-pressed={on}
                                disabled={blocked}
                                title={
                                  blocked
                                    ? 'At most 7 extra models can join a huddle'
                                    : `${prof.name} (${prof.model}): ${on ? `joining (#${orderIdx + 1})` : 'left out'}`
                                }
                                onClick={() => toggleProfileGuest(prof.id)}
                                data-testid={`huddle-profile-${prof.id}`}
                              >
                                {on && <Avatar profile={prof} size={22} />}
                                <span className="room-who-name">{prof.name}</span>
                                {on && profileGuestRoles[prof.id]?.name && (
                                  <span className="room-who-role">{profileGuestRoles[prof.id]!.name}</span>
                                )}
                                <span className="room-who-state">{on ? `#${orderIdx + 1}` : 'Out'}</span>
                              </button>
                            );
                          })}

                        {guests.map((g) => {
                          const blocked = !g.on && atGuestCap;
                          return (
                            <button
                              key={g.key}
                              type="button"
                              className={`room-who-chip ${g.on ? 'in' : 'out'}`}
                              aria-pressed={g.on}
                              disabled={blocked}
                              title={
                                blocked
                                  ? 'At most 7 extra models can join a huddle'
                                  : `${g.label}, fresh: ${g.on ? 'joining' : 'left out'}`
                              }
                              onClick={() => toggleSubGuest(g.key)}
                              data-testid={`huddle-guest-${g.key}`}
                            >
                              {g.on && <Avatar chat={g} size={22} />}
                              <span className="room-who-name">{g.label}</span>
                              <span className="room-who-state">{g.on ? 'In' : 'Out'}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {folder && members && members.length > 0 && (
                  <div className="room-setup-card">
                    <div className="room-who" role="group" aria-labelledby="room-who-label" data-testid="huddle-who">
                      <div className="room-who-head">
                        <span id="room-who-label" className="room-who-label">
                          Who joins
                        </span>
                        <span className="room-who-count" data-testid="huddle-who-count">
                          {pickedCount} of {members.length} joining
                        </span>
                        <span className="muted room-who-hint">
                          {pickedCount < 2
                            ? 'Choose at least two chats to start.'
                            : 'One per model by default. Up to six chats.'}
                        </span>
                      </div>
                      <div className="room-who-list">
                        {members.map((m) => {
                          const inIt = picked.has(m.id);
                          return (
                            <button
                              key={m.id}
                              type="button"
                              className={`room-who-chip ${inIt ? 'in' : 'out'}`}
                              aria-pressed={inIt}
                              disabled={!inIt && pickedCount >= HUDDLE_MOST}
                              title={`${nameOf(m.id)}: ${inIt ? 'joining' : 'left out'}`}
                              onClick={() =>
                                setPicked((p) => {
                                  const n = new Set(p);
                                  if (n.has(m.id)) n.delete(m.id);
                                  else n.add(m.id);
                                  return n;
                                })
                              }
                              data-testid={`huddle-member-${m.id}`}
                            >
                              {inIt && <Avatar chat={m} size={22} />}
                              <span className="room-who-name">{nameOf(m.id)}</span>
                              {m.teamRoleName && <span className="room-who-role">{m.teamRoleName}</span>}
                              <span className="room-who-state">{inIt ? 'In' : 'Out'}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <div className="room-setup-card">
                  <div className="room-mode" data-testid="huddle-mode">
                    <div className="room-goal-top">
                      <span className="room-goal-title">Goal</span>
                      <div className="segmented" role="group" aria-label="What the huddle is for">
                        <button
                          type="button"
                          aria-pressed={mode === 'talk'}
                          onClick={() => setMode('talk')}
                          data-testid="huddle-mode-talk"
                        >
                          Talk it through
                        </button>
                        <button
                          type="button"
                          aria-pressed={mode === 'plan'}
                          onClick={() => setMode('plan')}
                          data-testid="huddle-mode-plan"
                        >
                          Plan, then work
                        </button>
                      </div>
                    </div>
                    <p className="muted room-mode-hint">
                      {mode === 'plan'
                        ? folder
                          ? 'They only plan, with no changes. Once they agree and you end it, each chat gets the plan and starts on its part.'
                          : `They only plan, with no changes. Once they agree and you end it, ${chat ? rec.name(chat.title) : 'this chat'} writes the plan up and starts on it.`
                        : 'They work it out together, and can check or build things as they go.'}
                    </p>
                    <details className="room-rules-disclosure" open data-testid="huddle-rules-disclosure">
                      <summary className="room-rules-summary">
                        <span className="room-rules-summary-left">
                          <Icon name="chevronRight" size={13} className="room-rules-chevron" />
                          Rules
                        </span>
                        <span className={`room-rules-pill${customRules ? ' custom' : ''}`}>
                          {customRules && <span className="room-rules-dot" aria-hidden="true" />}
                          {rulesSummary}
                        </span>
                      </summary>
                      <div className="room-rules">
                        <label>
                          <span>Ends after</span>
                          <Select
                            value={stops}
                            onChange={(e) => setStops(e.target.value as '' | '1' | '3')}
                            data-testid="huddle-stops"
                          >
                            {STOPS.map((s) => (
                              <option key={s.value} value={s.value}>
                                {s.label}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <label title="One of them argues against the rest, so that their view gets tested">
                          <input
                            type="checkbox"
                            role="switch"
                            className="switch"
                            checked={critic}
                            onChange={(e) => setCritic(e.target.checked)}
                            data-testid="huddle-critic"
                          />
                          <span>One disagrees on purpose</span>
                        </label>
                      </div>
                    </details>
                  </div>
                </div>
              </div>
            )}
            {state &&
              rows.map((r) => {
                if (r.kind === 'outcome')
                  return (
                    <div key={r.key} className="room-outcome" data-testid="huddle-outcome" data-entry={r.key}>
                      <div className="room-outcome-head">
                        <h3>{plan ? 'Final plan' : 'Final handoff'}</h3>
                        <span className="room-outcome-by">
                          written up by {r.e.by !== undefined ? nameOf(r.e.by) : 'a member'}
                        </span>
                        <span className="spacer" />
                        {r.e.by !== undefined && !(plan && state?.status === 'agreed') && (
                          <button
                            type="button"
                            className="primary small"
                            title={`Opens ${nameOf(r.e.by)} with the message ready to send`}
                            onClick={() => buildIt(workIn(r.e.by!))}
                            data-testid="huddle-build"
                          >
                            Build it in a chat
                          </button>
                        )}
                        <CopyButton text={r.e.text} />
                      </div>
                      <LinkChatContext.Provider value={r.e.by !== undefined ? workIn(r.e.by) : (state?.chatId ?? null)}>
                        <Markdown text={r.e.text} />
                      </LinkChatContext.Provider>
                    </div>
                  );
                if (r.kind === 'divider' && r.round !== undefined && folds(r.round)) {
                  const round = r.round;
                  const shut = isShut(round);
                  const n = answersIn(round);
                  return (
                    <div key={r.key} className="room-divider">
                      <button
                        type="button"
                        className="ghost small room-fold"
                        aria-expanded={!shut}
                        onClick={() =>
                          setUnfolded((cur) => {
                            const next = new Set(cur);
                            if (shut) next.add(round);
                            else next.delete(round);
                            return next;
                          })
                        }
                        data-testid={`huddle-round-${round}`}
                      >
                        <Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} />
                        Round {round}, {n} {n === 1 ? 'answer' : 'answers'}
                      </button>
                    </div>
                  );
                }
                if (r.kind === 'divider')
                  return (
                    <div
                      key={r.key}
                      className={`room-divider${r.end ? ' end' : ''}${r.active ? ' working' : ''}`}
                      role={r.end || r.active ? 'status' : 'separator'}
                      data-testid={r.active ? 'huddle-writing-up' : undefined}
                    >
                      <span className="room-divider-label">
                        {r.active && <span className="room-pulse" aria-hidden="true" />}
                        {r.active && r.by !== undefined ? `${nameOf(r.by)} is ${r.label.toLowerCase()}` : r.label}
                        {r.active && (
                          <span className="moving-dots" aria-hidden="true">
                            <span>.</span>
                            <span>.</span>
                            <span>.</span>
                          </span>
                        )}
                      </span>
                    </div>
                  );
                const mine = r.from === 'affluent';
                const id = r.from === 'affluent' ? null : r.from;
                const c = id !== null ? byId.get(id) : undefined;
                const first = r.items[0]!.e;
                return (
                  <div key={r.key} className={`room-msg ${mine ? 'mine' : 'answer'}`}>
                    <div className="room-msg-face">{mine ? myFace(40) : c && <Avatar chat={c} size={40} />}</div>
                    <div className="room-msg-main">
                      <div className="room-msg-head">
                        {mine || id === null ? (
                          <span className="room-msg-name">{myName}</span>
                        ) : (
                          <button
                            type="button"
                            className="room-msg-name"
                            style={colorOf(id) ? { color: colorOf(id) } : undefined}
                            onClick={() => onOpenChat(workIn(id))}
                            title="Open its chat"
                          >
                            {nameOf(id)}
                          </button>
                        )}
                        <time className="room-time" dateTime={new Date(first.at).toISOString()}>
                          {whenOf(first.at)}
                        </time>
                      </div>
                      {r.items.map(({ e, i }, n) => {
                        const v = mine ? null : verdictOf(e.text);
                        return (
                          <div key={i} className="room-line" data-entry={i}>
                            {n > 0 && (
                              <time className="room-line-time" dateTime={new Date(e.at).toISOString()}>
                                {timeOnly(e.at)}
                              </time>
                            )}
                            <div className="room-answer-body">
                              {mine ? (
                                <p className="room-plain">{e.text}</p>
                              ) : (
                                <LinkChatContext.Provider value={id !== null ? workIn(id) : null}>
                                  <Markdown text={e.text} />
                                </LinkChatContext.Provider>
                              )}
                            </div>
                            {v && (
                              <span className={`room-verdict ${v}`}>
                                <Icon name={v === 'agree' ? 'check' : 'x'} size={11} />
                                {v === 'agree' ? 'Agrees' : 'Disagrees'}
                              </span>
                            )}
                            {!mine && (
                              <div className="room-line-tools">
                                <CopyButton text={e.text} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            {state &&
              inRoom.flatMap((m) =>
                (live[m.id]?.asking ?? []).map((p) => (
                  <PermissionCard
                    key={p.requestId}
                    request={p}
                    providerName={nameOf(m.id)}
                    cwd={m.worktreePath ?? undefined}
                    onAnswer={(a) =>
                      void unwrap(
                        api.chats.answerPermission({ chatId: workIn(m.id), requestId: p.requestId, ...a }),
                      ).catch(report)
                    }
                  />
                )),
              )}
            <div ref={scroll.bottomRef} />
            {state && !scroll.isFollowing && (
              <button
                type="button"
                className={`jump-latest${scroll.hasNew ? ' has-new' : ''}`}
                onClick={() => scroll.toLatest(true)}
                aria-label={scroll.hasNew ? 'New messages, jump to bottom' : 'Jump to the latest'}
                title={scroll.hasNew ? 'Jump to new messages' : 'Jump to the latest, and follow the huddle again'}
                data-testid="jump-latest"
                data-has-new={scroll.hasNew ? 'true' : undefined}
              >
                <Icon name="chevronDown" size={scroll.hasNew ? 15 : 18} />
                {scroll.hasNew && <span>New messages</span>}
              </button>
            )}
          </div>
          <div className="room-typing" role="status" aria-live="polite" data-testid="huddle-typing">
            {running && holding.length > 0 && (
              <span className="room-typing-words">
                {holding.map(nameOf).join(' and ')} {holding.length === 1 ? 'is' : 'are'} finishing something else
                first. The next round starts after that.
              </span>
            )}
            {typing.length > 0 && (
              <>
                <span className="room-typing-faces" aria-hidden="true">
                  {typing.slice(0, 3).map((m) => (
                    <Avatar key={m.id} chat={m} size={18} />
                  ))}
                </span>
                <span className="room-typing-bubble" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="room-typing-words">{typingWords}...</span>
              </>
            )}
          </div>

          {state?.ready && !running && (
            <HuddleEnding
              id={state.id}
              mode={state.mode}
              status={state.status}
              words={overWords}
              hint="Or keep talking below, and they go on."
              onEnded={setState}
              onError={report}
            />
          )}

          <div className="room-composer" ref={composerRef}>
            <div className="room-composer-inner">
              {files.length > 0 && (
                <ul className="room-files" aria-label="Files to send">
                  {files.map((f, i) => (
                    <li key={i}>
                      <Icon name={f.type.startsWith('image/') ? 'image' : 'file'} size={13} />
                      {f.name ? rec.path(f.name) : 'pasted image'}
                      <button
                        type="button"
                        className="ghost small icon-only"
                        aria-label={`Remove ${f.name ? rec.path(f.name) : 'pasted image'}`}
                        onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                      >
                        <Icon name="x" size={11} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="room-input">
                <button
                  type="button"
                  className="ghost icon-only room-plus"
                  aria-label="Add files or images"
                  title="Add files or images"
                  onClick={() => fileInput.current?.click()}
                  data-testid="huddle-attach"
                >
                  <Icon name="plus" size={18} />
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <textarea
                  ref={box}
                  rows={1}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onPaste={onPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={
                    running
                      ? 'Message the huddle'
                      : state?.concluding
                        ? plan
                          ? 'Writing up the plan...'
                          : 'Writing it up...'
                        : state
                          ? 'Keep talking: the same ones, with everything said so far'
                          : 'What should they work out? Press Enter or Start huddle'
                  }
                  aria-label={running ? 'Message the huddle' : state ? 'Keep talking in the huddle' : 'Start a huddle'}
                  data-testid="huddle-topic"
                  autoFocus
                />
                <button
                  type="button"
                  className={`room-send${!state ? ' room-send-primary' : ''}`}
                  aria-label={
                    running ? 'Send to the huddle' : state ? 'Keep talking in the huddle' : 'Start the huddle'
                  }
                  disabled={
                    !text.trim() || tooLong || sending || (!state && (folder ? pickedCount < 2 : totalInvited === 0))
                  }
                  onClick={() => void send()}
                  data-testid="huddle-start"
                >
                  <Icon name="send" size={15} />
                  {!state ? (
                    <span>Start huddle</span>
                  ) : (
                    <span className="room--live-send-label">{running ? 'Send' : 'Continue'}</span>
                  )}
                </button>
              </div>
              {setupNotReadyReason && (
                <p className="room-setup-blocker" role="status" data-testid="huddle-setup-blocker">
                  {setupNotReadyReason}
                </p>
              )}
              {text.trim().length > HUDDLE_TEXT_MAX * 0.8 && (
                <p
                  className={`room-length ${tooLong ? 'over' : ''}`}
                  role={tooLong ? 'alert' : undefined}
                  data-testid="huddle-length"
                >
                  {tooLong
                    ? lengthWords(text.trim().length, running)
                    : `${text.trim().length.toLocaleString('en-US')} of ${HUDDLE_TEXT_MAX.toLocaleString('en-US')} characters`}
                </p>
              )}
              <HuddleControls
                members={[...inRoom, ...guestSeats]}
                folded={state !== null}
                openId={modelOf}
                setOpenId={(id) => {
                  setModelFromColumn(false);
                  setModelOf(id);
                }}
                atEnd={modelFromColumn}
                onNames={setModelNames}
                onGuest={(id, pick) => {
                  const g = guests[-1 - id];
                  if (!g) return;
                  void unwrap(
                    api.huddle.setGuestModel({ provider: g.provider, claudeAccount: g.claudeAccount, ...pick }),
                  )
                    .then(setGuestModels)
                    .catch(report);
                }}
                onChanged={(chat) => setMembers((cur) => (cur ?? []).map((m) => (m.id === chat.id ? chat : m)))}
                onError={onError}
                refreshKey={`${state?.round ?? 0}:${state?.status ?? ''}`}
              />
            </div>
          </div>
        </div>

        {state && inRoom.length > 0 && showPeople && (
          <aside className="room-people" aria-label="Members" data-testid="huddle-live">
            <h3 className="room-people-head">
              Members <span className="room-people-count">{onlineMembers.length + 1}</span>
            </h3>
            <div className="room-person me">
              <span className="room-face">
                {myFace(32)}
                <span className="room-presence idle" aria-hidden="true" />
              </span>
              <span className="room-strip-text">
                <span className="room-strip-name">{myName}</span>
                <span className="room-strip-doing">{running ? 'Watching' : 'Here'}</span>
              </span>
            </div>
            {onlineMembers.map((m) => renderMemberStrip(m))}
            {offlineMembers.length > 0 && (
              <section
                className="room-offline"
                aria-labelledby="room-offline-head"
                data-testid="huddle-offline-members"
              >
                <h3 id="room-offline-head" className="room-people-head">
                  Offline <span className="room-people-count">{offlineMembers.length}</span>
                </h3>
                {offlineMembers.map((m) => renderMemberStrip(m, state.out?.[m.id]))}
              </section>
            )}
            {canJoin.length > 0 && !state.concluding && (
              <div className="room-add">
                <button
                  type="button"
                  className="ghost small"
                  aria-expanded={adding}
                  onClick={() => setAdding((v) => !v)}
                  data-testid="huddle-add"
                >
                  <Icon name={adding ? 'chevronDown' : 'plus'} size={14} />
                  {folder ? 'Add a chat' : 'Add an AI'}
                </button>
                {adding && (
                  <>
                    <ul aria-label="Who can join">
                      {canJoin.map((c) => (
                        <li key={c.key}>
                          <button
                            type="button"
                            className="room-add-one"
                            disabled={joining}
                            onClick={() => void join(c.who)}
                            data-testid={`huddle-add-${c.key}`}
                          >
                            {c.face}
                            <span>{c.name}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="muted">
                      It hears the topic and where the others are
                      {running ? ', from the next round' : ' once you write below'}.
                    </p>
                  </>
                )}
              </div>
            )}
            {made.length > 0 && (
              <section className="room-made" aria-labelledby="room-made-head" data-testid="huddle-files">
                <h3 id="room-made-head" className="room-people-head">
                  Made in this huddle <span className="room-people-count">{made.length}</span>
                </h3>
                <ul className="room-made-list">
                  {made.map((f) => (
                    <li key={f.path}>
                      <button
                        type="button"
                        className="room-file"
                        onClick={() => openMade(f)}
                        title={rec.path(f.path)}
                        data-testid={`huddle-file-${f.name}`}
                      >
                        <Icon name={/\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? 'image' : 'file'} size={14} />
                        <span className="room-strip-text">
                          <span className="room-file-name">{rec.path(f.name)}</span>
                          <span className="room-strip-doing">
                            {f.by.length ? f.by.map((id) => nameOf(id)).join(', ') : 'In its Downloads folder'}
                            {' · '}
                            {formatWhen(f.modifiedAt.replace('T', ' ').slice(0, 19))}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        )}
      </div>
      {viewed && huddleNow !== undefined && (
        <LinkFromContext.Provider value={viewed.file.path}>
          <FullView
            key={viewed.file.path}
            name={rec.path(viewed.file.name)}
            size={fileSize(viewed.preview.size)}
            preview={viewed.preview}
            onError={onError}
            onClose={() => {
              newest();
              setViewed(null);
            }}
            actions={
              <>
                {opensInApp(viewed.file.name) && (
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() =>
                      void unwrap(api.huddle.fileOpen({ id: huddleNow, path: viewed.file.path })).catch(report)
                    }
                    data-testid="huddle-file-open"
                  >
                    <Icon name="external" size={13} />
                    Open
                  </button>
                )}
                <button
                  type="button"
                  className="ghost small"
                  onClick={() =>
                    void unwrap(api.huddle.fileReveal({ id: huddleNow, path: viewed.file.path })).catch(report)
                  }
                  data-testid="huddle-file-reveal"
                >
                  <Icon name="folder" size={13} />
                  Show in folder
                </button>
              </>
            }
          />
        </LinkFromContext.Provider>
      )}
    </section>
  );
}
