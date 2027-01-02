// Workspace: every team as a tree (its lead, and the chats that work for it), who is working or waits, and
// what the chats really told each other. Opened from Home. The messages are read out of the chats that got
// them (src/relayed.ts) and out of their queues: nothing here is made up, and nothing is kept.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AUTHORS,
  type Chat,
  type HistoryItem,
  type Project,
  type ProjectFolder,
  type QueuedMessage,
  type Team,
  type TeamTask,
} from '../../electron/shared/types';
import type { ComputersStatus, SourceView } from '../../electron/computers/service';
import type { WorkspaceSnapshot } from '../../electron/computers/snapshot';
import { api, unwrap } from '../api';
import { leadOfProject } from '../../electron/shared/project-lead';
import type { StudioStatus } from '../../electron/shared/game-studio';
import { studioLead } from '../project-rows';
import { useRecording } from '../recording';
import { answerParts, relayedMessages } from '../relayed';
import { teamTally, useTeams } from '../teams';
import { ChatMark, useModelName } from './ChatMark';
import { homeAgo } from './HomePane';
import { Icon, MODEL_NAMES, isModelId } from './Icon';
import { OtherPcsDialog, sourceLine, useComputers } from './WorkspaceComputers';
import './workspace-map.css';

// ---------- What is shown (no React; tested in tests/unit/workspace-map.test.ts) ----------

/** One chat's message to another, as the other one got it, or as it still waits there. */
export interface ChatMessage {
  key: string;
  from: number;
  to: number;
  text: string;
  /** When it was read; while it waits, when it was sent. */
  at: number;
  waiting: boolean;
  /** What a chat answered to a message it got. */
  answer: boolean;
  /** Where it stands in the chat that got it; null while it waits. */
  messageId: number | null;
  ord: number | null;
}

export type MapChat = Pick<
  Chat,
  'id' | 'projectId' | 'title' | 'provider' | 'profileId' | 'claudeAccount' | 'helperOf' | 'teamRoleName'
> &
  Partial<Pick<Chat, 'activeAt' | 'createdAt'>>;

interface Activity {
  busy: boolean;
  waiting: number;
  background?: number;
}

export interface MapNode {
  chat: MapChat;
  /** What it is called here: its job on the team, else its title. */
  name: string;
  /** What else it goes by: its title when it is shown by its job, or its place on the team ("Builder 2"). */
  also: string | null;
  lead: boolean;
  /** The chat it helps, when that isn't the lead. */
  helps: string | null;
  /** The task it is on ("Task 2"), or what waits for a lead to check. */
  task: string | null;
  /** What that task is, in the lead's own words. */
  about: string | null;
  /** It leads its project, as its row in the sidebar has it, but works on a team that another chat leads. */
  leadsProject: boolean;
  /** The project it leads, for one without a team or helpers. */
  project: string | null;
}

export interface MapTeam {
  key: string;
  name: string;
  /** Who leads it, when another team has the same name. */
  ledBy: string | null;
  project: string | null;
  /** The work list in words: "2 being built, 1 to check". */
  tally: string;
  paused: boolean;
  /** Null when the lead was archived or deleted. */
  lead: MapNode | null;
  members: MapNode[];
}

/** The teams of one computer. This PC isn't named while it is the only one. */
export interface MapComputer {
  teams: MapTeam[];
  /** Chats that lead a project and have no team or helpers, at rest too. */
  leads: MapNode[];
  /** Other chats on no team that are working, wait for me, or wrote with another chat. */
  others: MapNode[];
}

const timeOf = (t: string) => Date.parse(/[TZ]/.test(t) ? t : `${t.replace(' ', 'T')}Z`) || 0;

/** The messages from other chats in one of a chat's messages; none in what I or a model wrote. */
export function messagesIn(chatId: number, item: HistoryItem): ChatMessage[] {
  if (item.type !== 'message' || item.kind !== 'text' || item.author !== AUTHORS[0]) return [];
  return (relayedMessages(item.text) ?? [])
    .map((m, i) => ({
      key: `${chatId}:${item.id}:${i}`,
      from: m.chatId,
      to: chatId,
      text: m.text,
      at: timeOf(item.createdAt),
      waiting: false,
      answer: m.answerTo !== null,
      messageId: item.id,
      ord: item.ord,
    }))
    .filter((m) => m.from !== chatId);
}

/** The messages from other chats that wait in a queue. One that was read early isn't waiting to be read. */
export function messagesWaiting(chatId: number, queue: readonly QueuedMessage[]): ChatMessage[] {
  return queue.flatMap((q) =>
    q.fromChat === null || q.readAt
      ? []
      : [
          {
            key: `queue:${q.id}`,
            from: q.fromChat,
            to: chatId,
            text: q.answer ? answerParts(q.text).text : q.text,
            at: timeOf(q.editedAt ?? q.createdAt),
            waiting: true,
            answer: q.answer === true,
            messageId: null,
            ord: null,
          },
        ],
  );
}

/** What waits first, then the newest. */
export const newestFirst = (list: readonly ChatMessage[]): ChatMessage[] =>
  [...list].sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.at - a.at || b.key.localeCompare(a.key));

interface Known {
  teams: readonly Team[];
  chats: readonly MapChat[];
  projects: readonly Pick<Project, 'id' | 'name'>[];
  folders: readonly Pick<ProjectFolder, 'id' | 'name'>[];
}

export const nodesOf = (t: MapTeam): MapNode[] => (t.lead ? [t.lead, ...t.members] : t.members);

/** What a place on a team is called before it has a job: it says less than the chat's own title. */
const NO_JOB = /^(?:Lead|Builder \d+)$/;

/** A chat with its job on the team as its name, else its title, unless another one there has the same. */
function named(
  chat: MapChat,
  job: string | null | undefined,
  beside: readonly MapChat[] = [],
): Pick<MapNode, 'chat' | 'name' | 'also'> {
  const role = job || chat.teamRoleName?.trim() || '';
  const shared = beside.some((c) => c.id !== chat.id && c.title === chat.title);
  const name = role && (shared || !NO_JOB.test(role)) ? role : chat.title;
  // Its other name: the title, or the place the sidebar lists it by.
  const other = name === chat.title ? role : chat.title;
  return { chat, name, also: other === name || other === 'Lead' ? null : other || null };
}

export function buildTeams({ teams, chats, projects, folders }: Known): MapTeam[] {
  const byId = new Map(chats.map((c) => [c.id, c]));
  const projectName = (id: number) => projects.find((p) => p.id === id)?.name ?? null;
  const helpersOf = (id: number) => chats.filter((c) => c.helperOf === id);

  const node = (chat: MapChat, team: Team | null, leadId: number | null, beside: readonly MapChat[]): MapNode => {
    const lead = chat.id === leadId;
    const on = team?.tasks.find((t) => t.chatId === chat.id && (t.state === 'doing' || t.state === 'stuck'));
    const check = team?.tasks.filter((t) => t.state === 'check').length ?? 0;
    return {
      ...named(chat, team?.jobs[chat.id]?.name, beside),
      lead,
      helps:
        !lead && chat.helperOf !== null && chat.helperOf !== leadId ? (byId.get(chat.helperOf)?.title ?? null) : null,
      task: on
        ? `${on.state === 'stuck' ? 'Stuck on task' : 'Task'} ${on.n}`
        : lead && check
          ? `${check} ${check === 1 ? 'task' : 'tasks'} to check`
          : null,
      about: on?.title ?? null,
      leadsProject: false,
      project: null,
    };
  };

  const out: MapTeam[] = teams.flatMap((team) => {
    const lead = team.leadChatId === null ? undefined : byId.get(team.leadChatId);
    const builders = team.builders.flatMap((id) => byId.get(id) ?? []);
    if (!lead && !builders.length) return [];
    const members = [
      ...new Set([...builders.flatMap((b) => [b, ...helpersOf(b.id)]), ...(lead ? helpersOf(lead.id) : [])]),
    ];
    const all = lead ? [lead, ...members] : members;
    const project = projectName(team.projectId);
    const folder = folders.find((f) => f.id === team.folderId)?.name;
    return [
      {
        key: `team-${team.id}`,
        name: folder ?? project ?? 'Team',
        ledBy: null,
        project: folder && folder !== project ? project : null,
        tally: teamTally(team.tasks),
        paused: team.paused !== null,
        lead: lead ? node(lead, team, lead.id, all) : null,
        members: members.map((c) => node(c, team, lead?.id ?? null, all)),
      },
    ];
  });

  // Two teams on one project without a folder of their own are told apart by who leads them.
  const names = out.map((t) => t.name);
  for (const t of out) if (t.lead && names.filter((n) => n === t.name).length > 1) t.ledBy = t.lead.name;

  // A chat with helpers leads them, team or not.
  const placed = new Set(out.flatMap((t) => nodesOf(t).map((n) => n.chat.id)));
  for (const chat of chats) {
    const helpers = helpersOf(chat.id).filter((h) => !placed.has(h.id));
    if (!helpers.length || placed.has(chat.id)) continue;
    out.push({
      key: `chat-${chat.id}`,
      name: chat.title,
      ledBy: null,
      project: projectName(chat.projectId),
      tally: '',
      paused: false,
      lead: node(chat, null, chat.id, [chat, ...helpers]),
      members: helpers.map((h) => node(h, null, chat.id, [chat, ...helpers])),
    });
    for (const c of [chat, ...helpers]) placed.add(c.id);
  }
  return out;
}

type Studios = Readonly<Record<number, Pick<StudioStatus, 'members'>>>;

/** The chat that leads each project, by the same rule and from the same facts as the sidebar's rows. */
export const projectLeads = ({
  projects,
  chats,
  teams,
  studios,
}: Omit<Known, 'projects'> & {
  projects: readonly Pick<Project, 'id' | 'name' | 'leadChatId' | 'general'>[];
  studios: Studios;
}) =>
  projects.flatMap((project) => {
    const lead = project.general ? null : leadOfProject(project, chats, teams, studioLead(studios[project.id]));
    return lead ? [{ project, lead }] : [];
  });

export function buildComputer(
  o: Known & {
    /** Who leads which project: projectLeads here, and for another PC what that one said. */
    leading: readonly { project: { name: string }; lead: MapChat }[];
    activity: Readonly<Record<number, Activity>>;
    messages: readonly ChatMessage[];
  },
): MapComputer {
  const teams = buildTeams(o);
  const inTeams = new Map(teams.flatMap((t) => nodesOf(t).map((n) => [n.chat.id, n] as const)));
  const placed = new Set(inTeams.keys());
  const alone = (c: MapChat): MapNode => ({
    ...named(c, null),
    lead: false,
    helps: null,
    task: null,
    about: null,
    leadsProject: false,
    project: null,
  });
  const leads: MapNode[] = [];
  for (const { project, lead } of o.leading) {
    const there = inTeams.get(lead.id);
    if (there) there.leadsProject = !there.lead;
    else leads.push({ ...alone(lead), lead: true, project: project.name });
    placed.add(lead.id);
  }
  const wrote = new Set(o.messages.flatMap((m) => [m.from, m.to]));
  const others = o.chats
    .filter((c) => !placed.has(c.id) && (wrote.has(c.id) || stateOf(o.activity[c.id]) !== 'idle'))
    .map(alone);
  return { teams, leads, others };
}

/**
 * Another PC's workspace as it was read, in the same shape as this one's. `masked`: one of the two records
 * its screen, so no name is shown. A chat whose title that PC didn't send goes by its model.
 */
export function computerThere(
  s: WorkspaceSnapshot,
  masked: boolean,
): { map: MapComputer; states: ReadonlyMap<number, ChatState> } {
  /** A place on a team ("Builder 2") names nothing, a job can. */
  const job = (name: string | null) => (masked && !NO_JOB.test(name ?? '') ? null : name);
  const chats = s.chats.map((c): MapChat => {
    // A newer Nightport there can have a model this one doesn't know.
    const provider = isModelId(c.provider) ? c.provider : 'api';
    return {
      id: c.id,
      projectId: c.projectId,
      title: (!masked && c.title) || `${MODEL_NAMES[provider]} chat`,
      provider,
      profileId: null,
      claudeAccount: null,
      helperOf: c.helperOf,
      teamRoleName: job(c.role),
    };
  });
  const projects = s.projects.map((p, i) => ({ id: p.id, name: masked ? `Project ${i + 1}` : p.name }));
  const teams = s.teams.map((t): Team => {
    const task = (n: number, state: TeamTask['state'], chatId: number | null): TeamTask => ({
      n,
      title: '',
      brief: '',
      files: [],
      after: [],
      chatId,
      state,
      note: null,
      report: null,
      holds: null,
    });
    // It says who is on which number, and how many there are of each kind. No more is known here.
    const on = t.builders.flatMap((b) =>
      b.task === null ? [] : [task(b.task, b.stuck ? 'stuck' : 'doing', b.chatId)],
    );
    const rest = (Object.keys(t.tasks) as (keyof typeof t.tasks)[]).flatMap((state) =>
      Array.from({ length: Math.max(0, t.tasks[state] - on.filter((x) => x.state === state).length) }, () =>
        task(0, state, null),
      ),
    );
    return {
      id: t.id,
      projectId: t.projectId,
      folderId: t.folder && !masked ? t.id : null,
      leadChatId: t.leadChatId,
      builders: t.builders.map((b) => b.chatId),
      jobs: Object.fromEntries(
        t.builders.flatMap((b) => {
          const name = job(b.job);
          return name ? [[b.chatId, { name, about: '' }]] : [];
        }),
      ),
      ideas: false,
      paused: t.paused ? 'me' : null,
      stopAt: null,
      tasks: [...on, ...rest],
    };
  });
  const map = buildComputer({
    teams,
    chats,
    projects,
    folders: s.teams.flatMap((t) => (t.folder ? [{ id: t.id, name: t.folder }] : [])),
    activity: Object.fromEntries(
      s.chats.map((c) => [c.id, { busy: c.state === 'working', waiting: Number(c.state === 'waiting') }]),
    ),
    messages: [],
    // Its own word on who leads, and nobody where it said nobody.
    leading: s.projects.flatMap((p, i) => {
      const lead = p.leadChatId === null ? undefined : chats.find((c) => c.id === p.leadChatId);
      return lead ? [{ project: projects[i]!, lead }] : [];
    }),
  });
  return { map, states: new Map(s.chats.map((c) => [c.id, c.state])) };
}

export type ChatState = 'waiting' | 'working' | 'idle';
export const stateOf = (a: Activity | undefined): ChatState =>
  a?.waiting ? 'waiting' : a?.busy || a?.background ? 'working' : 'idle';
const STATE_WORDS: Record<ChatState, string> = { waiting: 'Waiting for your OK', working: 'Working', idle: 'Idle' };
/** On another PC, and on one that is off: how it was when it was last read. */
const STATE_THERE: Record<ChatState, string> = { ...STATE_WORDS, waiting: 'Waiting for an OK there' };
const STATE_THEN: Record<ChatState, string> = {
  waiting: 'Was waiting for an OK',
  working: 'Was working',
  idle: 'Was idle',
};

/** "3 working, 1 waiting for your OK, 2 messages not read yet"; '' when nothing goes on. */
export function goingOn(states: readonly ChatState[], unread: number, ok = 'your OK'): string {
  const n = (s: ChatState) => states.filter((x) => x === s).length;
  return [
    n('working') ? `${n('working')} working` : '',
    n('waiting') ? `${n('waiting')} waiting for ${ok}` : '',
    unread ? `${unread} ${unread === 1 ? 'message' : 'messages'} not read yet` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How far over a member's row its line runs, and how far from the lead's left edge the trunk hangs. */
const OVER = 14;
const TRUNK = 16;

/**
 * The tree's lines for cards as they were laid out: a trunk under the lead, a line over each row, a drop to
 * each card. And the way a message takes along them, from one card to another.
 */
export function treeLines(lead: Box | null, members: ReadonlyMap<number, Box>, leadId: number | null) {
  type Point = [number, number];
  const boxes = [...members.values()];
  const left = Math.min(...boxes.map((b) => b.left));
  const trunk = (lead?.left ?? left) + TRUNK;
  const column = lead !== null && boxes.every((b) => Math.abs(b.left - left) < 1);
  const start: Point[] = lead ? [[trunk, lead.top + lead.height]] : [];
  /** From the trunk to a card: into its side when they stand in one column, else from above. */
  const branch = (b: Box): Point[] => {
    const middle = b.left + b.width / 2;
    if (!column) return [[trunk, b.top - OVER], [middle, b.top - OVER], [middle, b.top]]; // prettier-ignore
    return [[trunk, b.top + b.height / 2], [b.left, b.top + b.height / 2]]; // prettier-ignore
  };
  const draw = (points: Point[]) =>
    points.map(([x, y], i) => `${i ? 'L' : 'M'}${Math.round(x * 2) / 2} ${Math.round(y * 2) / 2}`).join('');
  const way = (from: number, to: number): string | null => {
    const a = members.get(from);
    const b = members.get(to);
    if (from === to || (!a && (!lead || from !== leadId)) || (!b && (!lead || to !== leadId))) return null;
    const out = a ? branch(a).reverse() : start;
    const back = b ? branch(b) : start;
    // Two cards of one row: along the line over them, not by the trunk.
    if (a && b && !column && a.top === b.top) return draw([...out.slice(0, -1), ...back.slice(1)]);
    return draw([...out, ...back]);
  };
  return { tree: boxes.map((b) => draw([...start, ...branch(b)])).join(''), way };
}

// ---------- The messages ----------

/** How far back a chat is read, and the most that is kept of all of them. */
const PAGE = 40;
const KEPT = 300;

function useMessages(ids: readonly number[]) {
  const [read, setRead] = useState<ReadonlyMap<string, ChatMessage>>(new Map());
  const [queues, setQueues] = useState<Readonly<Record<number, ChatMessage[]>>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(0);
  /** The one that came last while this page was open: it is drawn for a moment. */
  const [arrived, setArrived] = useState<string | null>(null);
  const asked = useRef(new Set<number>());
  /** Queues an event told about: newer than what a read that was under way comes back with. */
  const told = useRef(new Set<number>());

  const add = useCallback((list: readonly ChatMessage[]) => {
    if (!list.length) return;
    setRead((prev) => {
      const next = new Map([...prev, ...list.map((m) => [m.key, m] as const)]);
      if (next.size <= KEPT) return next;
      return new Map(
        newestFirst([...next.values()])
          .slice(0, KEPT)
          .map((m) => [m.key, m]),
      );
    });
  }, []);

  useEffect(
    () =>
      api.chats.onEvent(({ chatId, event }) => {
        if (event.kind === 'item') {
          const list = messagesIn(chatId, event.item);
          add(list);
          if (list.length) setArrived(list.at(-1)!.key);
        } else if (event.kind === 'queue') {
          told.current.add(chatId);
          setQueues((prev) => ({ ...prev, [chatId]: messagesWaiting(chatId, event.queue) }));
        } else if (event.kind === 'cut') {
          setRead((prev) => new Map([...prev].filter(([, m]) => m.to !== chatId || (m.ord ?? 0) < event.ord)));
        }
      }),
    [add],
  );

  const key = ids.join(',');
  const load = useCallback(async () => {
    const todo = (key ? key.split(',').map(Number) : []).filter((id) => !asked.current.has(id));
    for (const id of todo) asked.current.add(id);
    let missed = 0;
    // A few at a time: a big team is twenty chats.
    const worker = async () => {
      for (let id = todo.shift(); id !== undefined; id = todo.shift()) {
        const chatId = id;
        try {
          const [page, queue] = await Promise.all([
            unwrap(api.chats.messagePage({ chatId, before: null, limit: PAGE })),
            unwrap(api.chats.queueList({ chatId })),
          ]);
          add(page.messages.flatMap((m) => messagesIn(chatId, m)));
          if (!told.current.has(chatId)) setQueues((prev) => ({ ...prev, [chatId]: messagesWaiting(chatId, queue) }));
        } catch {
          asked.current.delete(chatId);
          missed += 1;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    setFailed(missed);
    setLoading(false);
  }, [add, key]);
  useEffect(() => void load(), [load]);

  const messages = useMemo(() => newestFirst([...read.values(), ...Object.values(queues).flat()]), [read, queues]);
  return { messages, loading, failed, arrived, again: load };
}

// ---------- The page ----------

const CLOSED = 'nightport.workspace.closed';
function closedBefore(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(CLOSED) ?? '[]') as unknown;
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** How many messages show before "Show more". */
const SHOWN = 12;
const lastUsed = (c: MapChat) => timeOf(c.activeAt ?? c.createdAt ?? '');

interface Props {
  chats: readonly MapChat[];
  projects: readonly Project[];
  folders: readonly ProjectFolder[];
  /** What each project's workspace setup made: one of its chats can lead. */
  studioStatuses: Studios;
  activity: Readonly<Record<number, Activity>>;
  /** Opens a chat, at a message of it when one is given. */
  onOpenChat(chatId: number, messageId?: number): void;
  onNewTeam(): void;
}

export default function WorkspaceMap({
  chats,
  projects,
  folders,
  studioStatuses: studios,
  activity,
  onOpenChat,
  onNewTeam,
}: Props) {
  const teams = useTeams();
  const { state: recording, redactor: r } = useRecording();
  const modelName = useModelName();
  const [closed, setClosed] = useState(closedBefore);
  const [only, setOnly] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  /** The message under the pointer, else the one with the focus: its way is drawn. */
  const [pointed, setPointed] = useState<string | null>(null);
  const [focusedOn, setFocusedOn] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const byId = useMemo(() => new Map(chats.map((c) => [c.id, c])), [chats]);
  // Everyone on a team, whoever leads a project, everyone at work, and the chats used last: they are read for messages.
  const readFrom = useMemo(() => {
    const inTeams = buildTeams({ teams, chats, projects, folders }).flatMap((t) => nodesOf(t).map((n) => n.chat.id));
    const leading = projectLeads({ teams, chats, projects, folders, studios }).map((p) => p.lead.id);
    const live = chats.filter((c) => stateOf(activity[c.id]) !== 'idle').map((c) => c.id);
    const last = [...chats].sort((a, b) => lastUsed(b) - lastUsed(a)).slice(0, 20);
    return [...new Set([...inTeams, ...leading, ...live, ...last.map((c) => c.id)])].sort((a, b) => a - b);
  }, [teams, chats, projects, folders, studios, activity]);
  const { messages: every, loading, failed, arrived, again } = useMessages(readFrom);
  // Between chats that are still there: one from a chat I deleted has nowhere to lead.
  const messages = useMemo(() => every.filter((m) => byId.has(m.from) && byId.has(m.to)), [every, byId]);

  const here = useMemo(() => {
    const leading = projectLeads({ teams, chats, projects, folders, studios });
    return buildComputer({ teams, chats, projects, folders, leading, activity, messages });
  }, [teams, chats, projects, folders, studios, activity, messages]);
  const pcs = useComputers();
  const [managing, setManaging] = useState(false);
  const others = pcs.status?.sources ?? [];
  const online = others.filter((o) => o.state === 'online').length;
  const allTeams = here.teams;
  const focused = allTeams.find((t) => t.key === only) ?? null;
  /** This PC gets a heading of its own once there is another. */
  const named = others.length > 0 && !focused;
  const nodes = new Map(
    [...here.teams.flatMap(nodesOf), ...here.leads, ...here.others].map((n) => [n.chat.id, n] as const),
  );
  const inView = new Set(focused ? nodesOf(focused).map((n) => n.chat.id) : nodes.keys());
  const between = messages.filter((m) => inView.has(m.from) || inView.has(m.to));
  const shown = more ? between : between.slice(0, SHOWN);

  // One that just came is drawn for a moment, unless I look at another.
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    if (!arrived) return;
    setFresh(arrived);
    const timer = window.setTimeout(() => setFresh(null), 6000);
    return () => window.clearTimeout(timer);
  }, [arrived]);
  const find = (key: string | null) => between.find((m) => m.key === key);
  const drawn = find(pointed) ?? find(focusedOn) ?? find(fresh) ?? null;

  const unreadIn = (id: number) => messages.filter((m) => m.waiting && m.to === id).length;
  const goingOnIn = (ids: readonly number[]) =>
    goingOn(
      ids.map((id) => stateOf(activity[id])),
      ids.reduce((n, id) => n + unreadIn(id), 0),
    );
  // A job is named by the lead or by me: while recording it goes by a made-up name, as in the sidebar.
  const nameOf = (id: number) => r.name(nodes.get(id)?.name ?? '');
  const teamName = (t: MapTeam) => `${r.name(t.name)}${t.ledBy ? `, led by ${r.name(t.ledBy)}` : ''}`;
  const toggle = (key: string) => {
    const next = new Set(closed);
    if (!next.delete(key)) next.add(key);
    setClosed(next);
    try {
      localStorage.setItem(CLOSED, JSON.stringify([...next]));
    } catch {
      // Without storage it is only for this time.
    }
  };
  /** Shows one team, or all of them again. What I pressed goes away with it, so the heading takes the focus. */
  const show = (key: string | null) => {
    setOnly(key);
    setMore(false);
    heading.current?.focus();
  };

  const card = (n: MapNode) => {
    const state = stateOf(activity[n.chat.id]);
    const unread = unreadIn(n.chat.id);
    const onWay = drawn?.from === n.chat.id || drawn?.to === n.chat.id;
    // What a task is about can name anything, like a message: while recording, only its number.
    const task = n.task && n.about && !recording.on ? `${n.task}: ${n.about}` : n.task;
    const more =
      task ??
      (n.project && r.name(n.project)) ??
      (n.helps ? `Helps ${r.name(n.helps)}` : n.also && (NO_JOB.test(n.also) ? n.also : r.name(n.also)));
    return (
      <button
        type="button"
        className={`wm-card is-${state} ${n.lead ? 'is-lead' : ''} ${onWay ? 'is-on-way' : ''}`}
        onClick={() => onOpenChat(n.chat.id)}
        data-chat={n.chat.id}
        data-testid={`wm-chat-${n.chat.id}`}
      >
        <span className="wm-card-top">
          <ChatMark chat={n.chat} size={16} />
          <strong>{r.name(n.name)}</strong>
          {n.lead && <span className="wm-role">Lead</span>}
        </span>
        <span className="visually-hidden">, {modelName(n.chat)}, </span>
        <span className="wm-state">
          {STATE_WORDS[state]}
          {n.leadsProject && ' · Leads the project'}
          {unread > 0 && <span className="wm-unread"> · {unread} not read yet</span>}
        </span>
        {more && <span className="wm-card-more">{more}</span>}
      </button>
    );
  };

  return (
    <section className="wm-pane" data-testid="workspace-map" aria-labelledby="wm-title">
      <div className="wm-inner">
        <header className="wm-head">
          <div>
            <h1 id="wm-title" ref={heading} tabIndex={-1}>
              Workspace{focused ? `: ${teamName(focused)}` : ''}
            </h1>
            <p className="wm-lead" data-testid="wm-summary">
              {/* With more than one PC each says for itself what goes on there. */}
              {named
                ? `This computer and ${others.length === 1 ? `1 other, ${online ? '' : 'not '}online` : `${others.length} others, ${online} online`}`
                : goingOnIn([...inView]) || 'Nothing is running right now.'}
            </p>
          </div>
          {focused ? (
            <button type="button" className="secondary small" onClick={() => show(null)} data-testid="wm-show-all">
              Show all teams
            </button>
          ) : (
            <button type="button" className="secondary small" onClick={() => setManaging(true)} data-testid="wm-pcs">
              Other computers
            </button>
          )}
        </header>
        <Asking asking={pcs.status?.asking ?? []} masked={recording.on} onAnswer={() => setManaging(true)} />
        <div className="wm-body">
          <div className="wm-teams">
            {named && (
              <PcHead
                id="this"
                name="This computer"
                about={goingOnIn([...nodes.keys()]) || 'Nothing running'}
                open={!closed.has('pc-this')}
                onToggle={() => toggle('pc-this')}
              />
            )}
            <div id="wm-pc-this" hidden={named && closed.has('pc-this')}>
              {allTeams.length === 0 && (
                <div className="wm-empty" data-testid="wm-empty">
                  <p>
                    No teams yet. On a team one chat leads: it splits the work, hands it to the others and checks what
                    comes back. You see all of that here.
                  </p>
                  <button type="button" className="primary" onClick={onNewTeam} data-testid="wm-new-team">
                    New team
                  </button>
                </div>
              )}
              <Groups
                pc={here}
                under={named}
                only={focused}
                closed={closed}
                onToggle={toggle}
                onFocus={allTeams.length > 1 ? show : null}
                teamName={teamName}
                projectName={(p) => r.name(p)}
                going={(ids) => goingOnIn(ids) || 'nothing running'}
                message={drawn}
                card={card}
              />
            </div>
            {!focused &&
              others.map((pc, i) => (
                <OtherPc
                  key={pc.id}
                  source={pc}
                  n={i + 1}
                  masked={recording.on}
                  now={now}
                  closed={closed}
                  onToggle={toggle}
                  onManage={() => setManaging(true)}
                />
              ))}
          </div>

          <section className="wm-feed" aria-labelledby="wm-feed-title" data-testid="wm-feed">
            <h2 id="wm-feed-title">{named ? 'Between chats on this computer' : 'Between chats'}</h2>
            {failed > 0 && (
              <p className="wm-note" role="alert">
                {failed === 1 ? "One chat's messages" : `The messages of ${failed} chats`} couldn't be read.{' '}
                <button type="button" className="wm-link" onClick={() => void again()}>
                  Try again
                </button>
              </p>
            )}
            {between.length === 0 && (
              <p className="wm-note" role="status">
                {loading
                  ? 'Reading the messages...'
                  : 'Nothing yet. When a chat hands out work, asks another one something or answers it, it shows here.'}
              </p>
            )}
            <ul>
              {shown.map((m) => (
                <li key={m.key}>
                  <button
                    type="button"
                    className={`wm-message ${m === drawn ? 'is-drawn' : ''}`}
                    onClick={() => onOpenChat(m.to, m.messageId ?? undefined)}
                    onPointerEnter={() => setPointed(m.key)}
                    onPointerLeave={() => setPointed(null)}
                    onFocus={() => setFocusedOn(m.key)}
                    onBlur={() => setFocusedOn(null)}
                    data-testid={`wm-message-${m.from}-${m.to}`}
                  >
                    <span className="wm-who">
                      <strong>{nameOf(m.from)}</strong>
                      <Icon name="arrowRight" size={13} />
                      <span className="visually-hidden"> to </span>
                      <strong>{nameOf(m.to)}</strong>
                    </span>
                    {/* What a chat wrote can name anything: while recording, only that it wrote. */}
                    <span className="wm-text">
                      {recording.on ? 'Hidden while you record' : m.text.slice(0, 600).replace(/\s+/g, ' ')}
                    </span>
                    <span className="wm-when">
                      {m.waiting ? (
                        <span className="wm-unread">Not read yet, sent {homeAgo(m.at, now)}</span>
                      ) : (
                        `${m.answer ? 'Answer, ' : ''}${homeAgo(m.at, now)}`
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {between.length > shown.length && (
              <button type="button" className="secondary small" onClick={() => setMore(true)} data-testid="wm-more">
                Show {between.length - shown.length} more
              </button>
            )}
          </section>
        </div>
      </div>
      {managing && (
        <OtherPcsDialog
          status={pcs.status}
          failed={pcs.failed}
          now={now}
          onChanged={pcs.load}
          onClose={() => setManaging(false)}
        />
      )}
    </section>
  );
}

/** A PC that waits for my yes: said here too, for when the notification was missed. */
function Asking({
  asking,
  masked,
  onAnswer,
}: {
  asking: ComputersStatus['asking'];
  masked: boolean;
  onAnswer(): void;
}) {
  return (
    <div role="status">
      {asking.length > 0 && (
        <div className="wm-asks" data-testid="wm-asks">
          <span>
            {asking.length > 1
              ? `${asking.length} computers ask to see this workspace.`
              : `${masked ? 'Another computer' : asking[0]!.name} asks to see this workspace.`}
          </span>
          <button type="button" className="secondary small" onClick={onAnswer}>
            Answer
          </button>
        </div>
      )}
    </div>
  );
}

function PcHead({
  id,
  name,
  about,
  open,
  onToggle,
  children,
}: {
  id: string;
  name: string;
  about: string;
  open: boolean;
  onToggle(): void;
  children?: ReactNode;
}) {
  return (
    <div className="wm-pc-head" data-testid={`wm-pc-head-${id}`}>
      <h2>
        <Fold open={open} controls={`wm-pc-${id}`} onToggle={onToggle}>
          {name}
        </Fold>
      </h2>
      <p>{about}</p>
      {children}
    </div>
  );
}

/** Another PC, as it was when it was last read. It only shows: none of its chats can be opened from here. */
function OtherPc({
  source,
  n,
  masked,
  now,
  closed,
  onToggle,
  onManage,
}: {
  source: SourceView;
  /** Its place in the list, for its name while one of the two PCs records. */
  n: number;
  masked: boolean;
  now: number;
  closed: ReadonlySet<string>;
  onToggle(key: string): void;
  onManage(): void;
}) {
  const modelName = useModelName();
  const [trying, setTrying] = useState(false);
  const { snapshot, state } = source;
  const hide = masked || snapshot?.recording === true;
  const there = useMemo(() => snapshot && computerThere(snapshot, hide), [snapshot, hide]);
  const online = state === 'online';
  const name = hide ? `Other computer ${n}` : source.name;
  const key = `pc-${source.id}`;
  const stateIn = (id: number) => there?.states.get(id) ?? 'idle';
  // Of a PC that is off nothing goes on: there is only how it was.
  const going = (ids: readonly number[]) =>
    online ? goingOn(ids.map(stateIn), 0, 'an OK there') || 'nothing running' : '';
  const nothing = there && !there.map.teams.length && !there.map.leads.length && !there.map.others.length;
  const card = (node: MapNode) => {
    const s = stateIn(node.chat.id);
    const more = node.task ?? node.project ?? (node.helps ? `Helps ${node.helps}` : node.also);
    return (
      <div
        className={`wm-card is-there ${online ? `is-${s}` : 'is-off'} ${node.lead ? 'is-lead' : ''}`}
        data-chat={node.chat.id}
        data-testid={`wm-there-${node.chat.id}`}
      >
        <span className="wm-card-top">
          <ChatMark chat={node.chat} size={16} />
          <strong>{node.name}</strong>
          {node.lead && <span className="wm-role">Lead</span>}
        </span>
        <span className="visually-hidden">, {modelName(node.chat)}, </span>
        <span className="wm-state">
          {(online ? STATE_THERE : STATE_THEN)[s]}
          {node.leadsProject && ' · Leads the project'}
        </span>
        {more && <span className="wm-card-more">{more}</span>}
      </div>
    );
  };
  return (
    <section className="wm-other" aria-label={name} data-testid={`wm-${key}`}>
      <PcHead
        id={source.id}
        name={name}
        about={online ? `Online · ${going([...(there?.states.keys() ?? [])])}` : sourceLine(source, now)}
        open={!closed.has(key)}
        onToggle={() => onToggle(key)}
      >
        {state === 'offline' && (
          <button
            type="button"
            className="ghost small wm-only"
            aria-label={`Try ${name} now`}
            onClick={() => {
              if (trying) return;
              setTrying(true);
              void unwrap(api.computers.refresh({ id: source.id }))
                .catch(() => undefined)
                .finally(() => setTrying(false));
            }}
          >
            {trying ? 'Trying...' : 'Try now'}
          </button>
        )}
        {(state === 'waiting' || state === 'removed') && (
          <button type="button" className="ghost small wm-only" onClick={onManage}>
            {state === 'waiting' && source.code ? 'Show the code' : 'Open Other computers'}
          </button>
        )}
      </PcHead>
      <div className="wm-there" id={`wm-pc-${source.id}`} hidden={closed.has(key)}>
        {there && (
          <Groups
            pc={there.map}
            prefix={`${key}-`}
            under
            then={!online}
            only={null}
            closed={closed}
            onToggle={onToggle}
            onFocus={null}
            teamName={(t) => `${t.name}${t.ledBy ? `, led by ${t.ledBy}` : ''}`}
            projectName={(p) => p}
            going={going}
            message={null}
            card={card}
          />
        )}
        {nothing && (
          <p className="wm-note">{online ? 'No teams there, and nothing is running.' : 'There were no teams.'}</p>
        )}
        {snapshot?.more && <p className="wm-note">Only its busiest chats are here: there are too many to show.</p>}
      </div>
    </section>
  );
}

/** A PC's teams, its project leads, and its other chats that do something. */
function Groups({
  pc,
  prefix = '',
  under,
  then = false,
  only,
  closed,
  onToggle,
  onFocus,
  teamName,
  projectName,
  going,
  message,
  card,
}: {
  pc: MapComputer;
  /** Before the keys of another PC's groups: its teams have numbers of their own. */
  prefix?: string;
  /** They stand under a PC's heading. */
  under: boolean;
  /** It is how that PC was, not how it is. */
  then?: boolean;
  /** The one team that is shown alone. */
  only: MapTeam | null;
  closed: ReadonlySet<string>;
  onToggle(key: string): void;
  onFocus: ((key: string) => void) | null;
  teamName(t: MapTeam): string;
  projectName(name: string): string;
  going(ids: readonly number[]): string;
  message: ChatMessage | null;
  card(n: MapNode): ReactNode;
}) {
  const H = under ? 'h3' : 'h2';
  const id = useId();
  const leadsKey = `${prefix}leads`;
  const open = !closed.has(leadsKey);
  const leadsGoing = open ? '' : going(pc.leads.map((n) => n.chat.id));
  return (
    <>
      {pc.teams
        .filter((t) => !only || t === only)
        .map((team) => (
          <TeamTree
            key={team.key}
            team={then && team.tally ? { ...team, tally: `then ${team.tally}` } : team}
            testId={`wm-${prefix}${team.key}`}
            heading={H}
            name={teamName(team)}
            project={team.project && projectName(team.project)}
            going={going(nodesOf(team).map((n) => n.chat.id))}
            open={only !== null || !closed.has(prefix + team.key)}
            onToggle={only ? null : () => onToggle(prefix + team.key)}
            onFocus={!only && onFocus ? () => onFocus(team.key) : null}
            message={message}
            card={card}
          />
        ))}
      {!only && pc.leads.length > 0 && (
        <section className="wm-team" aria-labelledby={`${id}-leads`} data-testid={`wm-${leadsKey}`}>
          <div className="wm-team-head">
            <H id={`${id}-leads`}>
              <Fold open={open} controls={`${id}-list`} onToggle={() => onToggle(leadsKey)}>
                Project leads
              </Fold>
            </H>
            {leadsGoing && <p>{leadsGoing}</p>}
          </div>
          <ul className="wm-members" id={`${id}-list`} hidden={!open}>
            {pc.leads.map((n) => (
              <li key={n.chat.id}>{card(n)}</li>
            ))}
          </ul>
        </section>
      )}
      {!only && pc.others.length > 0 && (
        <section className="wm-team" aria-labelledby={`${id}-others`} data-testid={`wm-${prefix}others`}>
          <div className="wm-team-head">
            <H id={`${id}-others`}>Not on a team</H>
          </div>
          <ul className="wm-members">
            {pc.others.map((n) => (
              <li key={n.chat.id}>{card(n)}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Fold({
  open,
  controls,
  onToggle,
  children,
}: {
  open: boolean;
  controls: string;
  onToggle(): void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={15} />
      <span>{children}</span>
    </button>
  );
}

function TeamTree({
  team,
  testId,
  heading: H,
  name,
  project,
  going,
  open,
  onToggle,
  onFocus,
  message,
  card,
}: {
  team: MapTeam;
  testId: string;
  heading: 'h2' | 'h3';
  name: string;
  project: string | null;
  going: string;
  open: boolean;
  onToggle: (() => void) | null;
  onFocus: (() => void) | null;
  message: ChatMessage | null;
  card(n: MapNode): ReactNode;
}) {
  const id = useId();
  const tree = useRef<HTMLDivElement>(null);
  const about = [project, team.tally, open ? '' : going].filter(Boolean).join(' · ');
  return (
    <section className="wm-team" aria-labelledby={`${id}-name`} data-testid={testId}>
      <div className="wm-team-head">
        {/* On its own, the page's heading says its name already. */}
        <H id={`${id}-name`} className={onToggle ? undefined : 'visually-hidden'}>
          {onToggle ? (
            <Fold open={open} controls={`${id}-tree`} onToggle={onToggle}>
              {name}
            </Fold>
          ) : (
            name
          )}
        </H>
        {team.paused && <span className="wm-paused">Paused</span>}
        {about && <p>{about}</p>}
        {onFocus && (
          <button
            type="button"
            className="ghost small wm-only"
            onClick={onFocus}
            aria-label={`Show only ${name}`}
            data-testid={`wm-only-${team.key}`}
          >
            Show only this
          </button>
        )}
      </div>
      <div className="wm-tree" id={`${id}-tree`} ref={tree} hidden={!open}>
        {open && (
          <>
            <TreeSvg tree={tree} team={team} message={message} />
            <ul>
              <li>
                {team.lead ? card(team.lead) : <p className="wm-note">Its lead is gone, so nobody hands out work.</p>}
                {team.members.length > 0 && (
                  <ul className="wm-members">
                    {team.members.map((n) => (
                      <li key={n.chat.id}>{card(n)}</li>
                    ))}
                  </ul>
                )}
              </li>
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/** The lines between the cards, drawn from where they came to stand. The list says the same to a screen reader. */
function TreeSvg({
  tree,
  team,
  message,
}: {
  tree: RefObject<HTMLDivElement | null>;
  team: MapTeam;
  message: ChatMessage | null;
}) {
  const [lines, setLines] = useState<ReturnType<typeof treeLines> | null>(null);
  const seen = useRef('');
  const arrow = useId();
  const leadId = team.lead?.chat.id ?? null;
  const measure = useCallback(() => {
    const root = tree.current;
    if (!root) return;
    let lead: Box | null = null;
    const members = new Map<number, Box>();
    for (const el of root.querySelectorAll<HTMLElement>('[data-chat]')) {
      // Whole pixels of the page itself: the window's zoom is no part of it.
      const box = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
      if (Number(el.dataset.chat) === leadId) lead = box;
      else members.set(Number(el.dataset.chat), box);
    }
    const now = JSON.stringify([lead, [...members]]);
    if (now === seen.current) return;
    seen.current = now;
    setLines(members.size ? treeLines(lead, members, leadId) : null);
  }, [tree, leadId]);
  // After every draw: a longer task can make a card taller. It only draws again when one moved.
  useLayoutEffect(measure);
  useEffect(() => {
    const watch = new ResizeObserver(measure);
    if (tree.current) watch.observe(tree.current);
    return () => watch.disconnect();
  }, [measure, tree]);

  const way = message && lines?.way(message.from, message.to);
  return (
    <svg className="wm-lines" aria-hidden="true">
      <defs>
        <marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M0 0L8 4L0 8Z" />
        </marker>
      </defs>
      {lines && <path className="wm-line" d={lines.tree} />}
      {way && (
        <path
          className={`wm-way ${message.waiting ? 'is-waiting' : ''}`}
          d={way}
          markerEnd={`url(#${arrow})`}
          data-testid="wm-way"
        />
      )}
    </svg>
  );
}
