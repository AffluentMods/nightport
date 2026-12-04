// A huddle as a group chat: the folder's Claude, Codex and Gemini chats in one room with me, Nightport
// passing each round's answers on until they all AGREE or 30 minutes are up. Each AI's avatar is its
// icon; under the conversation each one's strip shows what it's doing right now (open it to follow
// its steps and writing, stop it if it's stuck). No usage or model menus: those live in each chat.
import { HuddleControls } from './HuddleControls';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import type { Chat, HistoryItem, HuddleEntry, HuddleState, ProjectFolder } from '../../electron/shared/types';
import { HUDDLE_TEXT_MAX, PROVIDER_NAMES } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { borderTint, softTint } from '../public-ui/catalog';
import { useProfilesStore } from '../public-ui/profilesStore';
import { toolWords } from '../words';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { useIsClaudeWork } from '../workAccount';
import { Markdown } from './Markdown';
import {
  HUDDLE_EXTEND_WINDOW_MS,
  HUDDLE_LIMIT_MS,
  huddleGuests,
  toggleGuest,
  type HuddleGuest,
} from '../../electron/chat/huddle';
import { workAccount } from '../../electron/chat/trio';
import { toolSummary } from './ToolCard';
import { useDraft } from './useDraft';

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
  /** New huddle, from an ended one: an empty room for the same folder or chat. */
  onNew?(): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

/** What one member is doing, from its own chat's events. */
interface Live {
  busy: boolean;
  draft: string;
  items: HistoryItem[];
  /** Permission cards waiting for me in that chat. */
  asking: number;
}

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

/** A member's face: its profile icon/color for API chats, else its model's icon on its model's color. */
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
        style={{
          width: size,
          height: size,
          backgroundColor: softTint(resolved.color),
          borderColor: borderTint(resolved.color),
        }}
        aria-hidden="true"
      >
        <ProfileGlyph icon={resolved.icon} color={resolved.color} size={Math.round(size * 0.55)} />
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
      <ModelIcon provider={provider} account={chat?.claudeAccount ?? null} size={Math.round(size * 0.55)} />
    </span>
  );
}

/** What a huddle says about a topic or message too long to send. */
const lengthWords = (n: number, running = false) =>
  `The ${running ? 'message' : 'topic'} is too long (${n.toLocaleString('en-US')} of ${HUDDLE_TEXT_MAX.toLocaleString('en-US')} characters). Shorten it, or put the long part in a file with +.`;

export function HuddleRoom({ folder, chat, huddleId, onStarted, onNew, onOpenChat, onError }: Props) {
  const { edition, profiles, crews, profileById } = useProfilesStore();
  // The huddle on screen, by id once there is one (a new one started here takes over).
  const viewing = useRef<number | null>(huddleId ?? null);
  const [members, setMembers] = useState<Chat[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  /** A chat's huddle: the fresh subscription chats that can join it, and which will. */
  const [guests, setGuests] = useState<HuddleGuest[]>([]);
  /** A chat's huddle: ordered model-profile ids to invite (from a crew or picked individually). */
  const [profileGuestIds, setProfileGuestIds] = useState<string[]>([]);
  const [crewCapNote, setCrewCapNote] = useState<string | null>(null);
  const [state, setState] = useState<HuddleState | null>(null);
  const [live, setLive] = useState<Record<number, Live>>({});
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(Date.now());
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const report = (e: unknown) => onError(errorText(e));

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
          setPicked(new Set(m.map((c) => c.id)));
        })
        .catch(report);
    else if (chat) {
      setMembers([chat]);
      setPicked(new Set([chat.id]));
      void unwrap(api.claudeAccounts.list({ status: false }))
        .then((a) => alive && setGuests(huddleGuests(chat, a, workAccount(a))))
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
    () => (state ? (members ?? []).filter((m) => state.members.includes(m.id)) : (members ?? [])),
    [state, members],
  );
  const byId = useMemo(() => new Map((members ?? []).map((c) => [c.id, c])), [members]);
  /** The chat a member's huddle work happens in: its own huddle chat (fresh, unlisted), not mine. */
  const runIn = state?.runIn ?? {};
  const workIn = (id: number) => runIn[id] ?? id;
  const roomKey = inRoom.map((m) => `${m.id}:${workIn(m.id)}`).join(',');

  // Each member's huddle chat, followed live: what it writes, the steps it takes, whether it's working.
  useEffect(() => {
    if (!inRoom.length || !state) return;
    let alive = true;
    for (const m of inRoom)
      void unwrap(api.chats.snapshot({ chatId: workIn(m.id) }))
        .then((s) => {
          if (!alive) return;
          setLive((cur) => ({
            ...cur,
            [m.id]: { busy: s.busy, draft: s.draft, items: s.items.slice(-60), asking: s.pending.length },
          }));
        })
        .catch(() => undefined);
    // Its events come from the huddle chat; they're shown under my chat's face.
    const memberOf = new Map(inRoom.map((m) => [workIn(m.id), m.id]));
    const off = api.chats.onEvent(({ chatId: from, event }) => {
      const chatId = memberOf.get(from);
      if (chatId === undefined) return;
      setLive((cur) => {
        const l = cur[chatId] ?? { busy: false, draft: '', items: [], asking: 0 };
        switch (event.kind) {
          case 'busy':
            return { ...cur, [chatId]: { ...l, busy: event.busy, draft: event.busy ? l.draft : '' } };
          case 'draft':
            return { ...cur, [chatId]: { ...l, draft: (l.draft + event.text).slice(-4000) } };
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
            return { ...cur, [chatId]: { ...l, asking: l.asking + 1 } };
          case 'permission-resolved':
            return { ...cur, [chatId]: { ...l, asking: Math.max(0, l.asking - 1) } };
          default:
            return cur;
        }
      });
    });
    return () => {
      alive = false;
      off();
    };
  }, [roomKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The conversation: my messages, each member's answers, and Nightport's round markers.
  const entries = state?.entries ?? [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [entries.length]);

  /** This round's steps for a member: what came after Nightport's message to it. */
  const stepsOf = (id: number) => {
    const from = state?.sent[id]?.ord ?? Infinity;
    return (live[id]?.items ?? []).filter((i) => i.ord > from && i.type === 'tool');
  };
  const doingOf = (id: number): string => {
    const l = live[id];
    if (!running || !state?.waitingOn.includes(id)) {
      const v = state?.verdicts[id];
      return v === 'agree' ? 'Agrees' : v === 'disagree' ? 'Disagrees' : running ? 'Waiting for the others' : 'Idle';
    }
    if (l?.asking) return 'Waiting for your OK in its chat';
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
            name: f.name || 'pasted.png',
            data: new Uint8Array(await f.arrayBuffer()),
          }),
        );
        ids.push(a.id);
      }
      out[String(id)] = ids;
    }
    return out;
  };

  const tooLong = text.trim().length > HUDDLE_TEXT_MAX;
  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    if (tooLong) {
      onError(lengthWords(t.length, running));
      return;
    }
    setSending(true);
    try {
      if (running && state) {
        const attachments = files.length ? await upload(state.members) : undefined;
        await unwrap(api.huddle.say({ id: state.id, text: t, ...(attachments ? { attachments } : {}) }));
      } else if (state) {
        // Ended: carry it on with the same members, who keep everything said so far.
        const attachments = files.length ? await upload(state.members) : undefined;
        setState(await unwrap(api.huddle.continue({ id: state.id, text: t, ...(attachments ? { attachments } : {}) })));
      } else if (chat && !folder) {
        const subJoin = edition !== 'public' ? guests.filter((g) => g.on) : [];
        const profileJoin = profileGuestIds.filter((pid) => pid !== chat.profileId && profileById.has(pid));
        const extras: (
          | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null }
          | { provider: 'api'; profileId: string }
        )[] = [
          ...profileJoin.map((profileId) => ({ provider: 'api' as const, profileId })),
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
            ...(attachments?.length ? { attachments } : {}),
          }),
        );
        viewing.current = started.id;
        setState(started);
        // Cleared before the room becomes the huddle's own (a new box, which reads the draft).
        setText('');
        setFiles([]);
        onStarted?.(started.id);
      } else if (folder) {
        const ids = [...picked].filter((id) => byId.has(id));
        if (ids.length < 2) throw new Error("Pick at least two of the folder's Claude, Codex or Gemini chats.");
        const attachments = files.length ? await upload(ids) : undefined;
        const started = await unwrap(
          api.huddle.start({
            folderId: folder.id,
            topic: t,
            memberIds: ids,
            ...(attachments ? { attachments } : {}),
          }),
        );
        viewing.current = started.id;
        setState(started);
        // Cleared before the room becomes the huddle's own (a new box, which reads the draft).
        setText('');
        setFiles([]);
        onStarted?.(started.id);
      }
      setText('');
      setFiles([]);
    } catch (e) {
      report(e);
    } finally {
      setSending(false);
      box.current?.focus();
    }
  };

  const addFiles = (list: FileList | File[] | null) => {
    const add = [...(list ?? [])].slice(0, 10);
    if (add.length) setFiles((cur) => [...cur, ...add].slice(0, 10));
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
        return c.title && c.title !== prof.name ? `${prof.name} · ${c.title}` : prof.name;
      }
    }
    // A chat's huddle: the ones that joined it are fresh chats, named by their model.
    if (!folder && chat && id !== chat.id) return `${PROVIDER_NAMES[c.provider]} (fresh)`;
    return `${PROVIDER_NAMES[c.provider]} · ${c.title}`;
  };

  const colorOf = (id: number): string | undefined => {
    const c = byId.get(id);
    if (c?.provider === 'api' && c.profileId) return profileById.get(c.profileId)?.color;
    return undefined;
  };

  const subOnCount = edition === 'private' ? guests.filter((g) => g.on).length : 0;
  const totalInvited = profileGuestIds.length + subOnCount;
  const atGuestCap = totalInvited >= 7;

  const applyCrew = (crewName: string, profileIds: readonly string[]) => {
    const eligible = profileIds.filter((pid) => pid !== chat?.profileId && profileById.has(pid));
    const capped = eligible.slice(0, 7);
    setProfileGuestIds(capped);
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

  const shown = entries.filter((e) => e.from !== 'nightport' || e.to === undefined || e.to === state?.members[0]);

  return (
    <section
      className="room"
      aria-label={folder ? `Huddle in ${folder.name}` : `Huddle on ${chat?.title ?? 'a chat'}`}
      data-testid="huddle"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <header className="room-head">
        {folder ? (
          <span className="room-folder" aria-hidden="true">
            <Icon name="folder" size={18} />
          </span>
        ) : (
          chat && <Avatar chat={chat} size={22} />
        )}
        <div className="room-title">
          <h2>{folder ? folder.name : chat?.title}</h2>
          <span className="room-sub">{folder ? 'Huddle' : 'Huddle on this chat'}</span>
        </div>
        {running && state && (
          <div className="room-members" role="group" aria-label="Who takes part">
            {(members ?? [])
              .filter((m) => state.members.includes(m.id))
              .map((m) => (
                <span key={m.id} className="room-member on" title={nameOf(m.id)} data-testid={`huddle-member-${m.id}`}>
                  <Avatar chat={m} size={28} />
                </span>
              ))}
          </div>
        )}
        <span className="spacer" />
        {state && (
          <span className={`room-status ${state.status}`} data-testid="huddle-status">
            {running && !state.paused && <span className="room-pulse" aria-hidden="true" />}
            {running && state.paused ? 'Paused' : STATUS[state.status]}
            {running &&
              (state.paused
                ? // The clock is stopped while paused: what was left when it paused.
                  ` · after round ${state.round} · clock stopped`
                : ` · round ${state.round} · ${clock(state.endsAt - now)} left`)}
          </span>
        )}
        {state && !running && onNew && (
          <button
            type="button"
            className="secondary small"
            onClick={onNew}
            title="Start a new huddle from scratch. Writing below carries this one on instead."
            data-testid="huddle-new"
          >
            <Icon name="plus" size={13} />
            New huddle
          </button>
        )}
        {running && state && !state.paused && state.endsAt - now <= HUDDLE_EXTEND_WINDOW_MS && (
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
        {running && state && (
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
        {running && state && (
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
      </header>

      <div className="room-log" data-testid="huddle-log">
        {!state && (
          <div className="room-empty">
            <div className="room-empty-faces">
              {(members ?? []).map((m) => (
                <Avatar key={m.id} chat={m} size={44} />
              ))}
            </div>
            <h3>Start a huddle</h3>
            {folder ? (
              <p>
                Write what they should work out. Each one answers, sees the others' answers, and they go round until all
                of them agree, for up to 30 minutes (with more when it's nearly up). Each one works in a fresh chat on
                the same model, so your chats aren't interrupted or filled with the huddle. Copy the answer you want
                into the chat you go on in.
              </p>
            ) : (
              <p>
                Write what they should work out. {chat?.title} takes part itself, with everything it knows from your
                conversation; the others join as fresh chats on the same project. They go round until all of them agree,
                for up to 30 minutes (with more when it's nearly up). The huddle's messages go into {chat?.title}; the
                fresh chats are gone when Nightport closes.
              </p>
            )}
            {folder && members && members.length < 2 && (
              <p className="muted">This folder needs at least two Claude, Codex or Gemini chats.</p>
            )}
          </div>
        )}
        {shown.map((e: HuddleEntry, i) => {
          if (e.from === 'affluent')
            return (
              <div key={i} className="room-msg mine">
                <div className="room-bubble">
                  <p>{e.text}</p>
                </div>
              </div>
            );
          if (e.from === 'nightport')
            return e.to !== undefined ? (
              <div key={i} className="room-divider" role="separator">
                <span>Round {e.round}</span>
              </div>
            ) : (
              <div key={i} className="room-divider end" role="status">
                <span>{e.text}</span>
              </div>
            );
          const c = byId.get(e.from);
          const v = verdictOf(e.text);
          return (
            <div key={i} className="room-msg">
              {c && <Avatar chat={c} />}
              <div className="room-bubble">
                <div className="room-who">
                  <button
                    type="button"
                    className="link"
                    style={colorOf(e.from) ? { color: colorOf(e.from) } : undefined}
                    onClick={() => onOpenChat(workIn(e.from as number))}
                  >
                    {nameOf(e.from)}
                  </button>
                  {v && <span className={`room-verdict ${v}`}>{v === 'agree' ? 'AGREE' : 'DISAGREE'}</span>}
                  <CopyButton text={e.text} />
                </div>
                <Markdown text={e.text} />
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>

      {state && inRoom.length > 0 && (
        <div className="room-live" data-testid="huddle-live">
          {inRoom.map((m) => {
            const l = live[m.id];
            const answering = running && state.waitingOn.includes(m.id);
            const expanded = open.has(m.id);
            const steps = stepsOf(m.id);
            return (
              <div
                key={m.id}
                className={`room-strip ${answering ? 'active' : ''}`}
                data-testid={`huddle-strip-${m.id}`}
              >
                <div className="room-strip-head">
                  <button
                    type="button"
                    className="room-strip-toggle"
                    aria-expanded={expanded}
                    onClick={() => toggleOpen(m.id)}
                  >
                    <Avatar chat={m} size={22} />
                    <span className="room-strip-name">{nameOf(m.id)}</span>
                    <span className="room-strip-doing">
                      {answering && <span className="room-dots" aria-hidden="true" />}
                      {doingOf(m.id)}
                    </span>
                    <Icon name="chevronDown" size={14} className={expanded ? 'flip-y' : ''} />
                  </button>
                  {answering && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => void unwrap(api.huddle.stopMember({ id: state.id, chatId: m.id })).catch(report)}
                      title="Stop this one's turn; the huddle goes on"
                      data-testid={`huddle-stop-${m.id}`}
                    >
                      <Icon name="stop" size={12} />
                      Stop
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost small icon-only"
                    aria-label={`Open ${nameOf(m.id)}'s huddle chat`}
                    onClick={() => onOpenChat(workIn(m.id))}
                  >
                    <Icon name="external" size={13} />
                  </button>
                </div>
                {expanded && (
                  <div className="room-strip-body">
                    {steps.length === 0 && !l?.draft && <p className="muted">Nothing yet this round.</p>}
                    {steps.length > 0 && (
                      <ol className="room-steps">
                        {steps.map((s) =>
                          s.type === 'tool' ? (
                            <li key={s.id} className={s.ok === false ? 'failed' : s.ok === null ? 'running' : ''}>
                              <span className="room-step-what">{toolWords(s.tool)}</span>
                              <span className="room-step-detail">{toolSummary(s.tool, s.input)}</span>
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
          })}
        </div>
      )}

      {!state && !folder && chat && ((edition === 'private' && guests.length > 0) || profiles.length > 0) && (
        <div className="room-who" role="group" aria-labelledby="room-who-label" data-testid="huddle-who">
          <div className="room-who-head">
            <span id="room-who-label" className="room-who-label">
              Who joins {chat.title}
            </span>
            <span className="room-who-count" data-testid="huddle-who-count">
              {totalInvited} joining
            </span>
            <span className="muted room-who-hint">
              {atGuestCap
                ? 'At most 7 extra models can join a huddle.'
                : edition === 'private'
                  ? chat.provider === 'claude'
                    ? 'One Claude per huddle, and this chat is it.'
                    : 'One Claude per huddle: pick its account, or pick a crew.'
                  : 'Pick a saved crew or up to 7 profiles in order.'}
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
                    onClick={() => applyCrew(crew.name, crew.profileIds)}
                    data-testid={`huddle-crew-${crew.id}`}
                  >
                    {crew.name} ({crewTargets.length})
                  </button>
                );
              })}
            </div>
          )}

          <div className="room-who-list">
            <span className="room-who-chip in lead" title={`${chat.title}: takes part as itself`}>
              <Avatar chat={chat} size={22} />
              <span className="room-who-name">
                {chat.provider === 'api' && chat.profileId
                  ? (profileById.get(chat.profileId)?.name ?? chat.title)
                  : chat.title}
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
                    <Avatar profile={prof} size={22} dim={!on} />
                    <span className="room-who-name">{prof.name}</span>
                    <span className="room-who-state">{on ? `#${orderIdx + 1}` : 'Out'}</span>
                  </button>
                );
              })}

            {edition === 'private' &&
              guests.map((g) => {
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
                    <Avatar chat={g} size={22} dim={!g.on} />
                    <span className="room-who-name">{g.label}</span>
                    <span className="room-who-state">{g.on ? 'In' : 'Out'}</span>
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {!state && folder && members && members.length > 0 && (
        <div className="room-who" role="group" aria-labelledby="room-who-label" data-testid="huddle-who">
          <div className="room-who-head">
            <span id="room-who-label" className="room-who-label">
              Who joins
            </span>
            <span className="room-who-count" data-testid="huddle-who-count">
              {[...picked].filter((id) => byId.has(id)).length} of {members.length} joining
            </span>
            <span className="muted room-who-hint">Click a chat to leave it out or bring it in. At least two.</span>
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
                  <Avatar chat={m} size={22} dim={!inIt} />
                  <span className="room-who-name">{m.title}</span>
                  <span className="room-who-state">{inIt ? 'In' : 'Out'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="room-composer">
        {files.length > 0 && (
          <ul className="room-files" aria-label="Files to send">
            {files.map((f, i) => (
              <li key={i}>
                <Icon name={f.type.startsWith('image/') ? 'image' : 'file'} size={13} />
                {f.name || 'pasted image'}
                <button
                  type="button"
                  className="ghost small icon-only"
                  aria-label={`Remove ${f.name || 'pasted image'}`}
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
                ? 'Message the huddle: everyone gets it next round'
                : state
                  ? 'Carry on: the same ones, with everything said so far'
                  : 'What should they work out? They go until all agree, up to 30 min'
            }
            aria-label={running ? 'Message the huddle' : state ? 'Carry on the huddle' : 'Start a huddle'}
            data-testid="huddle-topic"
            autoFocus
          />
          <button
            type="button"
            className="room-send"
            aria-label={running ? 'Send to the huddle' : state ? 'Carry on the huddle' : 'Start the huddle'}
            disabled={
              !text.trim() ||
              tooLong ||
              sending ||
              (!state && (folder ? [...picked].filter((id) => byId.has(id)).length < 2 : totalInvited === 0))
            }
            onClick={() => void send()}
            data-testid="huddle-start"
          >
            <Icon name="send" size={16} />
          </button>
        </div>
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
          members={(members ?? []).filter((m) => (state ? state.members.includes(m.id) : picked.has(m.id)))}
          onChanged={(chat) => setMembers((cur) => (cur ?? []).map((m) => (m.id === chat.id ? chat : m)))}
          onError={onError}
          refreshKey={`${state?.round ?? 0}:${state?.status ?? ''}`}
        />
      </div>
    </section>
  );
}
