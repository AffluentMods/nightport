// Everything a talk ("Talk it over") does, apart from how it looks: who joins, the start, its state every second,
// each member's own chat followed live, what I say to them, and the files they make. TalkSetup and TalkLive draw it.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type SetStateAction,
} from 'react';
import type { CrewMemberRole } from '../../../electron/shared/profiles';
import type {
  Chat,
  EffortLevel,
  HistoryItem,
  HuddleFile,
  HuddleGuestModels,
  HuddleMode,
  HuddleState,
  PermissionRequest,
  ProjectFolder,
  Result,
  UiEvent,
} from '../../../electron/shared/types';
import { HUDDLE_TEXT_MAX, MAX_MESSAGE_FILES } from '../../../electron/shared/types';
import {
  defaultHuddleMembers,
  guestModelKey,
  huddleGuests,
  toggleGuest,
  type HuddleGuest,
} from '../../../electron/chat/huddle';
import { workAccount } from '../../../electron/chat/trio';
import { isReady, useReadiness } from '../../aiReady';
import { api, unwrap } from '../../api';
import { watchDrafts } from '../../chat/draftWatch';
import { followChat } from '../../chat/follow';
import { appendToDraft, chatDraftKey, useDraft } from '../../components/useDraft';
import { useProfilesStore } from '../../public-ui/profilesStore';
import { useRedactor } from '../../recording';
import { useResync } from '../../remote/useResync';
import { toolWords } from '../../words';
import { aiName } from './names';
import type { SeatPick } from './seats';
import { clip, titleOf } from './talk-words';

/** Where a talk starts: with fresh chats only, with one chat of mine in it, or with a folder's chats. */
export type TalkStart =
  | { kind: 'fresh'; projectId: number | null }
  | { kind: 'chat'; chat: Chat }
  | { kind: 'folder'; folder: Pick<ProjectFolder, 'id' | 'name'> };

/** What one member is doing, from its own chat's events. */
export interface Live {
  busy: boolean;
  draft: string;
  items: HistoryItem[];
  /** Permission cards waiting for me in that chat: I answer them here too. */
  asking: PermissionRequest[];
}

const QUIET: Live = { busy: false, draft: '', items: [], asking: [] };

/** Where the last choice of what they do is kept. */
const MODE_KEY = 'nightport:huddle-mode';
/** The most of a folder's chats one talk takes (huddle:start in electron/ipc/contract.ts). */
export const TALK_MOST = 6;
/** Fresh chats that can join a chat (huddle:startChat). */
export const EXTRAS_MOST = 7;

type Extra = Parameters<typeof api.huddle.startChat>[0]['extras'][number];

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What is said about words too long to send. */
export const lengthWords = (n: number, running = false) =>
  `The ${running ? 'message' : 'question'} is too long (${n.toLocaleString('en-US')} of ${HUDDLE_TEXT_MAX.toLocaleString('en-US')} characters). Shorten it, or put the long part in a file.`;

/** Claude, ChatGPT, Gemini: the order they are shown in, and who leads a talk of fresh chats. */
const ORDER: HuddleGuest['key'][] = ['claude-personal', 'claude-work', 'codex', 'gemini'];

export interface UseTalk {
  start: TalkStart | null;
  talkId: number | null;
  draftKey: string;
  onStarted(id: number, chat: Chat | null): void;
  onChanged?(): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

export function useTalk({ start, talkId, draftKey, onStarted, onChanged, onOpenChat, onError }: UseTalk) {
  const { profiles, crews, profileById } = useProfilesStore();
  const rec = useRedactor();
  const readiness = useReadiness();
  const report = (e: unknown) => onError(errorText(e));

  const viewing = useRef<number | null>(talkId);
  const [state, setState] = useState<HuddleState | null>(null);
  /** Whether it is known if a talk is going here already. */
  const [asked, setAsked] = useState(false);
  const [members, setMembers] = useState<Chat[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [mode, setModeState] = useState<HuddleMode>(() =>
    localStorage.getItem(MODE_KEY) === 'plan' ? 'plan' : 'talk',
  );
  const setMode = (m: HuddleMode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
  };
  const [stops, setStops] = useState<'' | '1' | '3'>('');
  const [critic, setCritic] = useState(false);
  const [guests, setGuests] = useState<HuddleGuest[]>([]);
  const [guestModels, setGuestModels] = useState<HuddleGuestModels>({});
  const [profileIds, setProfileIds] = useState<string[]>([]);
  const [profileRoles, setProfileRoles] = useState<Record<string, CrewMemberRole>>({});
  const [crewNote, setCrewNote] = useState<string | null>(null);
  const [live, setLive] = useState<Record<number, Live>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [text, setText] = useDraft(draftKey);
  /** The chat made for a start that then failed: the next try uses it, so no second one is made. */
  const madeChat = useRef<Chat | null>(null);

  const chat = start?.kind === 'chat' ? start.chat : null;
  const folder = start?.kind === 'folder' ? start.folder : null;
  const startKey = start ? (folder ? `f${folder.id}` : chat ? `c${chat.id}` : 'new') : 'talk';

  // Who can join, for the place it starts from.
  useEffect(() => {
    let alive = true;
    if (chat?.profileId) setProfileIds((cur) => cur.filter((p) => p !== chat.profileId));
    if (folder)
      void unwrap(api.huddle.members({ folderId: folder.id }))
        .then((m) => {
          if (!alive) return;
          setMembers((cur) => (viewing.current === null ? m : (cur ?? m)));
          setPicked(new Set(defaultHuddleMembers(m, (id) => profileById.get(id)?.model).map((c) => c.id)));
        })
        .catch(report);
    else {
      if (chat) setMembers((cur) => (viewing.current === null ? [chat] : cur));
      else if (start) setMembers((cur) => (viewing.current === null ? [] : cur));
      void unwrap(api.claudeAccounts.list({ status: false }))
        .then((a) => {
          if (!alive) return;
          const all = huddleGuests(chat ?? { provider: 'none' }, a, workAccount(a));
          setGuests(all.sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key)));
        })
        .catch(report);
      void unwrap(api.huddle.guestModels())
        .then((g) => alive && setGuestModels(g))
        .catch(report);
    }
    return () => {
      alive = false;
    };
  }, [startKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // An AI that can't answer is left out by itself; one that can again (I signed in) comes back in.
  const canAnswer = (g: HuddleGuest) => isReady(readiness, g) !== false;
  const readyKey = guests.map((g) => `${g.key}:${canAnswer(g)}`).join(',');
  const wasOut = useRef(new Set<string>());
  useEffect(() => {
    setGuests((cur) => {
      const next = cur.map((g) => {
        if (!canAnswer(g) && g.on) {
          wasOut.current.add(g.key);
          return { ...g, on: false };
        }
        if (canAnswer(g) && !g.on && wasOut.current.delete(g.key)) return { ...g, on: true };
        return g;
      });
      return next.some((g, i) => g !== cur[i]) ? next : cur;
    });
  }, [readyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The talk itself, every second: its state lives in Nightport.
  useEffect(() => {
    let alive = true;
    const load = () => {
      const which =
        viewing.current !== null
          ? { id: viewing.current }
          : folder
            ? { folderId: folder.id }
            : chat
              ? { chatId: chat.id }
              : null;
      if (!which) {
        setAsked(true);
        return;
      }
      void unwrap(api.huddle.get(which))
        .then((s) => {
          if (!alive) return;
          if (s) viewing.current = s.id;
          setState(s);
          setAsked(true);
        })
        .catch(report);
    };
    load();
    const t = setInterval(() => {
      setNow(Date.now());
      load();
    }, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [startKey, talkId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Its members: the fresh chats that joined too, once it has them.
  const memberKey = state?.members.join(',') ?? '';
  useEffect(() => {
    if (!state || state.members.every((id) => members?.some((m) => m.id === id))) return;
    let alive = true;
    void unwrap(api.huddle.members({ huddleId: state.id }))
      .then((m) => {
        if (!alive || !m.length) return;
        // A folder's other chats stay: they can still be added.
        setMembers((cur) => [...m, ...(cur ?? []).filter((c) => !m.some((x) => x.id === c.id))]);
      })
      .catch(report);
    return () => {
      alive = false;
    };
  }, [memberKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const running = state?.status === 'running';
  const inFolder = state ? state.chatId === null : Boolean(folder);
  const inRoom = useMemo(
    () => (members ?? []).filter((m) => (state ? state.members.includes(m.id) : picked.has(m.id))),
    [state, members, picked],
  );
  const byId = useMemo(() => new Map((members ?? []).map((c) => [c.id, c])), [members]);

  // What they made (a mockup, a document, a picture), looked at again as the talk moves.
  const [made, setMade] = useState<HuddleFile[]>([]);
  const id = state?.id;
  const madeKey = `${id ?? ''}:${state?.entries.length ?? 0}:${state?.status ?? ''}`;
  useEffect(() => {
    if (id === undefined) {
      setMade([]);
      return;
    }
    let alive = true;
    const load = () =>
      void unwrap(api.huddle.files({ id }))
        .then((f) => alive && setMade(f))
        .catch(() => undefined);
    load();
    const t = running ? setInterval(load, 4000) : null;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [madeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The chat a member's part happens in: its own fresh, unlisted one, not mine. */
  const workIn = (m: number) => state?.runIn[m] ?? m;
  const roomKey = inRoom.map((m) => `${m.id}:${workIn(m.id)}`).join(',');

  // Each member's own chat, followed live: what it writes, its steps, whether it is working.
  const resync = useResync();
  const talking = state !== null;
  useEffect(() => {
    if (!inRoom.length || !talking) return;
    // Each member's live text, from before their snapshots are asked for (draftWatch.ts).
    const unwatch = watchDrafts(inRoom.map((m) => workIn(m.id)));
    const words = new Map<number, string>();
    let flush: number | null = null;
    const showWords = () => {
      if (flush !== null) window.clearTimeout(flush);
      flush = null;
      const fresh = [...words];
      words.clear();
      setLive((cur) => {
        const next = { ...cur };
        for (const [m, t] of fresh) {
          const l = next[m] ?? QUIET;
          next[m] = { ...l, draft: (l.draft + t).slice(-4000) };
        }
        return next;
      });
    };
    const onEvent = (m: number, event: UiEvent) => {
      // Live text comes in many small pieces from all of them at once: shown ten times a second.
      if (event.kind === 'draft') {
        words.set(m, (words.get(m) ?? '') + event.text);
        flush ??= window.setTimeout(showWords, 100);
        return;
      }
      if (words.has(m)) showWords();
      setLive((cur) => {
        const l = cur[m] ?? QUIET;
        switch (event.kind) {
          case 'busy':
            return { ...cur, [m]: { ...l, busy: event.busy, draft: event.busy ? l.draft : '' } };
          case 'draft-clear':
            return { ...cur, [m]: { ...l, draft: '' } };
          case 'item': {
            const rest = l.items.filter((i) => !(i.type === event.item.type && i.id === event.item.id));
            return {
              ...cur,
              [m]: { ...l, items: [...rest, event.item].sort((a, b) => a.ord - b.ord).slice(-60) },
            };
          }
          case 'permission':
            return {
              ...cur,
              [m]: {
                ...l,
                asking: [...l.asking.filter((p) => p.requestId !== event.request.requestId), event.request],
              },
            };
          case 'permission-resolved':
            return { ...cur, [m]: { ...l, asking: l.asking.filter((p) => p.requestId !== event.requestId) } };
          default:
            return cur;
        }
      });
    };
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
  }, [roomKey, resync, talking]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state?.status) onChanged?.();
  }, [state?.status, state?.ready, state?.paused, state?.concluding, onChanged]);

  const entries = state?.entries ?? [];
  /** Who is writing the answer up. */
  const scribeId = useMemo(() => {
    if (!state?.concluding) return null;
    const ask = state.entries.findLast((e) => e.kind === 'outcome-ask' || e.kind === 'outcome');
    return ask?.kind === 'outcome-ask' && typeof ask.to === 'number' ? ask.to : null;
  }, [state]);

  /** This round's steps of a member: what came after the message to it. */
  const stepsOf = (m: number) => {
    const from = state?.sent[m]?.ord ?? Infinity;
    return (live[m]?.items ?? []).filter((i) => i.ord > from && i.type === 'tool');
  };
  /** Whether it is its turn right now. */
  const answering = (m: number) =>
    Boolean(
      state && !state.out?.[m] && ((running && state.waitingOn.includes(m)) || (state.concluding && m === scribeId)),
    );
  /** What it does right now, in a word or two; '' when it isn't its turn. */
  const doing = (m: number): string => {
    if (!state || state.out?.[m]) return '';
    if (running && state.holding?.includes(m)) return 'Finishing something else first';
    if (!answering(m)) return '';
    const l = live[m];
    if (l?.asking.length) return 'Waiting for your OK';
    if (state.concluding) return state.mode === 'plan' ? 'Writing up the plan' : 'Writing the answer';
    const last = stepsOf(m).at(-1);
    if (last && last.type === 'tool' && last.ok === null) return toolWords(last.tool);
    return l?.draft ? 'Writing' : 'Thinking';
  };

  /** How a member is called: Claude, ChatGPT, or my own name for the model; with its chat's title when two share it. */
  const nameOf = useCallback(
    (m: number): string => {
      const c = byId.get(m);
      if (!c) return 'One that is gone';
      const own = aiName(c, profileById);
      const same = inRoom.some((x) => x.id !== m && aiName(x, profileById) === own);
      return same ? `${own}, ${rec.name(clip(c.title, 40))}` : own;
    },
    [byId, inRoom, profileById, rec],
  );

  /** My files, copied into each member chat's own files folder: chat id to attachment ids. */
  const upload = async (to: readonly number[]) => {
    const out: Record<string, number[]> = {};
    for (const m of to) {
      const ids: number[] = [];
      const real = files.filter((f) => api.files.pathForFile(f));
      if (real.length) ids.push(...(await unwrap(api.attachments.addFiles(m, real))).map((a) => a.id));
      for (const f of files.filter((x) => !api.files.pathForFile(x))) {
        const a = await unwrap(
          api.attachments.addData({
            chatId: m,
            name: f.name && f.name !== 'image.png' ? f.name : 'pasted image.png',
            data: new Uint8Array(await f.arrayBuffer()),
            // A pasted screenshot is temporary: kept a week, not filed with the chat's files.
            temp: !f.name || f.name === 'image.png' || undefined,
          }),
        );
        ids.push(a.id);
      }
      out[String(m)] = ids;
    }
    return out;
  };

  const subs = guests.filter((g) => g.on);
  const invited = profileIds.length + subs.length;
  /** How many more a talk takes: the chat itself is one of them. */
  const extrasMost = start?.kind === 'fresh' ? EXTRAS_MOST + 1 : EXTRAS_MOST;
  const pickedIds = [...picked].filter((m) => byId.has(m));
  /** Why it can't start yet; null when it can. */
  const notYet: string | null =
    state || !start
      ? null
      : folder
        ? pickedIds.length < 2
          ? 'Pick at least two chats.'
          : null
        : chat
          ? invited < 1
            ? 'Pick at least one more AI to join this chat.'
            : null
          : invited < 2
            ? 'Two are needed to talk something over.'
            : null;

  const extrasOf = (ids: readonly string[], from: readonly HuddleGuest[]): Extra[] => [
    ...ids.map((profileId) => ({
      provider: 'api' as const,
      profileId,
      ...(profileRoles[profileId] ? { teamRole: profileRoles[profileId] } : {}),
    })),
    ...from.map((g) => ({ provider: g.provider, claudeAccount: g.claudeAccount })),
  ];

  /** Nobody's chat leads a fresh talk, so its first one gets a chat of its own in the project, named by the question. */
  const leadChat = async (projectId: number, topic: string): Promise<{ lead: Chat; extras: Extra[] }> => {
    const first = subs[0];
    const extras = first ? extrasOf(profileIds, subs.slice(1)) : extrasOf(profileIds.slice(1), []);
    const kept = madeChat.current;
    const fits =
      kept &&
      kept.projectId === projectId &&
      (first
        ? kept.provider === first.provider && (kept.claudeAccount ?? null) === first.claudeAccount
        : kept.profileId === profileIds[0]);
    if (fits) return { lead: kept, extras };
    const title = clip(titleOf(topic), 60);
    let lead = await unwrap(
      api.chats.create(
        first
          ? {
              projectId,
              title,
              provider: first.provider,
              ...(first.claudeAccount ? { claudeAccount: first.claudeAccount } : {}),
            }
          : {
              projectId,
              title,
              profileId: profileIds[0]!,
              ...(profileRoles[profileIds[0]!] ? { teamRole: profileRoles[profileIds[0]!] } : {}),
            },
      ),
    );
    madeChat.current = lead;
    const pick = first ? guestModels[guestModelKey(first)] : undefined;
    if (pick?.model || pick?.effort)
      lead = await unwrap(api.chats.setOptions({ chatId: lead.id, model: pick.model, effort: pick.effort }));
    return { lead, extras };
  };

  const textNow = useRef(text);
  textNow.current = text;
  const tooLong = text.trim().length > HUDDLE_TEXT_MAX;
  const busySending = useRef(false);

  const send = async (): Promise<boolean> => {
    const t = text.trim();
    // The ref and not the state: a second press in the same moment must not start a second talk.
    if (!t || busySending.current || notYet) return false;
    /** It went: the box is cleared of it. What I typed or added while it was on its way stays. */
    const sentOff = () => {
      if (textNow.current.trim() === t) setText('');
      setFiles((cur) => cur.filter((f) => !files.includes(f)));
    };
    if (tooLong) {
      onError(lengthWords(t.length, running));
      return false;
    }
    busySending.current = true;
    setSending(true);
    const rules = {
      mode,
      ...(stops ? { rounds: Number(stops) as 1 | 3 } : {}),
      ...(critic ? { critic } : {}),
      // A talk answers by itself once they agree. A plan starts work, so that one waits for my press.
      ...(mode === 'talk' ? { answer: true } : {}),
    };
    try {
      if (state) {
        const attachments = files.length ? await upload(state.members) : undefined;
        const input = { id: state.id, text: t, ...(attachments ? { attachments } : {}) };
        if (running) await unwrap(api.huddle.say(input));
        // Over: it goes on with the same ones, who keep everything said so far.
        else setState(await unwrap(api.huddle.continue(input)));
        sentOff();
      } else if (folder) {
        const attachments = files.length ? await upload(pickedIds) : undefined;
        const begun = await unwrap(
          api.huddle.start({
            folderId: folder.id,
            topic: t,
            memberIds: pickedIds,
            ...rules,
            ...(attachments ? { attachments } : {}),
          }),
        );
        viewing.current = begun.id;
        sentOff();
        setState(begun);
        onStarted(begun.id, null);
      } else if (start) {
        const { lead, extras } = chat
          ? { lead: chat, extras: extrasOf(profileIds, subs) }
          : await leadChat(
              (start.kind === 'fresh' ? start.projectId : null) ?? (await unwrap(api.projects.general())).id,
              t,
            );
        const attachments = files.length ? (await upload([lead.id]))[String(lead.id)] : undefined;
        const begun = await unwrap(
          api.huddle.startChat({
            chatId: lead.id,
            topic: t,
            extras,
            ...rules,
            ...(attachments?.length ? { attachments } : {}),
          }),
        );
        madeChat.current = null;
        viewing.current = begun.id;
        sentOff();
        setMembers((cur) => [lead, ...(cur ?? []).filter((c) => c.id !== lead.id)]);
        setState(begun);
        onStarted(begun.id, lead);
      }
      return true;
    } catch (e) {
      report(e);
      return false;
    } finally {
      busySending.current = false;
      setSending(false);
    }
  };

  /** I settle a point myself: said to all of them, who go on from there. */
  const decide = async (words: string) => {
    if (!state || busySending.current) return;
    busySending.current = true;
    setSending(true);
    try {
      if (running) await unwrap(api.huddle.say({ id: state.id, text: words }));
      else setState(await unwrap(api.huddle.continue({ id: state.id, text: words })));
    } catch (e) {
      report(e);
    } finally {
      busySending.current = false;
      setSending(false);
    }
  };

  /** Runs one of the talk's own actions and shows the state it gives back. */
  const act = (what: Promise<Result<HuddleState | null>>) =>
    void unwrap(what)
      .then((s) => s && setState(s))
      .catch(report);

  /** On to the work, in the chat that wrote the answer: the words are ready in its box, not sent. */
  const buildIt = (m: number) => {
    appendToDraft(chatDraftKey(workIn(m)), 'Build what we settled. Start with the first thing left to do.');
    onOpenChat(workIn(m));
  };

  const join = async (who: Parameters<typeof api.huddle.add>[0]['who']): Promise<boolean> => {
    if (!state || joining) return false;
    setJoining(true);
    try {
      setState(await unwrap(api.huddle.add({ id: state.id, who })));
      return true;
    } catch (e) {
      report(e);
      return false;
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
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    addFiles(e.clipboardData.files);
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  };

  const togglePicked = (m: number) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(m)) next.delete(m);
      else if (pickedIds.length < TALK_MOST) next.add(m);
      return next;
    });
  const toggleSub = (key: HuddleGuest['key']) => {
    setCrewNote(null);
    wasOut.current.delete(key);
    setGuests((cur) => {
      const next = toggleGuest(cur, key);
      return profileIds.length + next.filter((g) => g.on).length > extrasMost ? cur : next;
    });
  };
  const toggleProfile = (profileId: string) => {
    setCrewNote(null);
    setProfileIds((cur) =>
      cur.includes(profileId)
        ? cur.filter((p) => p !== profileId)
        : cur.length + subs.length >= extrasMost
          ? cur
          : [...cur, profileId],
    );
  };
  /** A crew is exactly who joins: its models, in its order. */
  const crewTargets = (ids: readonly string[]) =>
    ids.filter((p) => p !== chat?.profileId && profileById.has(p)).slice(0, extrasMost);
  const applyCrew = (name: string, ids: readonly string[], roles?: Record<string, CrewMemberRole>) => {
    const can = ids.filter((p) => p !== chat?.profileId && profileById.has(p));
    const taken = crewTargets(ids);
    setProfileIds(taken);
    setProfileRoles(Object.fromEntries(taken.flatMap((p) => (roles?.[p] ? [[p, roles[p]]] : []))));
    setCrewNote(
      can.length > extrasMost
        ? `A talk takes at most ${extrasMost} of them: the first ${extrasMost} of "${name}" join.`
        : null,
    );
    wasOut.current.clear();
    setGuests((cur) => cur.map((g) => ({ ...g, on: false })));
  };

  const pickGuestModel = (g: HuddleGuest, pick: { model: string | null; effort: EffortLevel | null }) =>
    void unwrap(api.huddle.setGuestModel({ provider: g.provider, claudeAccount: g.claudeAccount, ...pick }))
      .then(setGuestModels)
      .catch(report);

  /** Another model, effort or permission mode for one that is in: its next answer uses it. */
  const setSeat = (m: number, pick: SeatPick) =>
    void unwrap(api.chats.setOptions({ chatId: m, ...pick }))
      .then((c) => setMembers((cur) => (cur ?? []).map((x) => (x.id === c.id ? c : x))))
      .catch(report);

  return {
    state,
    asked,
    start,
    chat,
    folder,
    inFolder,
    members,
    inRoom,
    byId,
    picked,
    pickedIds,
    togglePicked,
    mode,
    setMode,
    stops,
    setStops,
    critic,
    setCritic,
    guests,
    canAnswer,
    toggleSub,
    guestModels,
    pickGuestModel,
    profiles,
    profileById,
    profileIds,
    profileRoles,
    toggleProfile,
    crews,
    crewTargets,
    applyCrew,
    crewNote,
    invited,
    extrasMost,
    full: folder ? pickedIds.length >= TALK_MOST : invited >= extrasMost,
    notYet,
    live,
    running: Boolean(running),
    entries,
    scribeId,
    stepsOf,
    answering,
    doing,
    nameOf,
    workIn,
    made,
    text,
    setText,
    tooLong,
    files,
    setFiles: setFiles as Dispatch<SetStateAction<File[]>>,
    addFiles,
    onPaste,
    onDrop,
    sending,
    joining,
    now,
    send,
    decide,
    act,
    setState,
    buildIt,
    join,
    setSeat,
    onOpenChat,
    report,
    rec,
  };
}

export type Talk = ReturnType<typeof useTalk>;
