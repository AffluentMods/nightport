// The teams that are going (electron/chat/teams.ts), read once and again whenever one changes, for the
// strip in a team's chats and its board on the Crew page. And who a new team starts with.
import { useSyncExternalStore } from 'react';
import type {
  Chat,
  ChatSnapshot,
  HivemindMemberSpec,
  ProviderId,
  Team,
  TeamPause,
  TeamSeat,
  TeamTask,
} from '../electron/shared/types';
import { STUDIO_ROLES } from '../electron/shared/game-studio';
import { api, unwrap } from './api';

import { MAX_BUILDERS } from '../electron/shared/team-limits';
export { MAX_BUILDERS };
/** One lead and four that build. */
const BUILDERS = 4;
/** Only these change files and have Nightport's tools; the others only answer (checkTeamAi in handlers.ts). */
const ON_TEAMS: readonly ProviderId[] = ['claude', 'codex', 'gemini'];
export const canJoin = (p: ProviderId) => ON_TEAMS.includes(p);

let teams: Team[] = [];
const listeners = new Set<() => void>();
let watching: (() => void) | null = null;
let asked = 0;

/** Reads them again. The phone has no teams: it stays an empty list there. */
export function loadTeams(): void {
  const mine = ++asked;
  void unwrap(api.teams.list())
    .then((next) => {
      // An older answer never lands on a newer one, and the same one redraws nothing.
      if (mine !== asked || JSON.stringify(next) === JSON.stringify(teams)) return;
      teams = next;
      for (const l of listeners) l();
    })
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!watching) {
    watching = api.chats.onEvent(({ event }) => {
      if (event.kind === 'team') loadTeams();
    });
    loadTeams();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    watching?.();
    watching = null;
  };
}

export const useTeams = (): Team[] => useSyncExternalStore(subscribe, () => teams);

/** A chat's team, when it is on one. */
export const teamOf = (all: readonly Team[], chatId: number) =>
  all.find((t) => t.leadChatId === chatId || t.builders.includes(chatId)) ?? null;

// ---------- Words ----------

export const isOpenTask = (t: TeamTask) => t.state !== 'done' && t.state !== 'dropped';

/** "2 being built, 1 to check, 4 waiting, 6 done". */
export function teamTally(tasks: readonly TeamTask[]): string {
  const words = { doing: 'being built', check: 'to check', stuck: 'stuck', waiting: 'waiting', done: 'done' } as const;
  return (Object.keys(words) as (keyof typeof words)[])
    .flatMap((s) => {
      const n = tasks.filter((t) => t.state === s).length;
      return n ? [`${n} ${words[s]}`] : [];
    })
    .join(', ');
}

/** Why the team stands still, and what gets it going. */
export const PAUSED: Record<Exclude<TeamPause, 'plan'>, string> = {
  me: 'You paused the team. What is being built now still finishes.',
  closed: 'Nightport was closed, so the team waits. Press Go on, or write to the lead.',
  limit: "The team waits for a word from you: the lead's chat says why. Press Go on, or write to the lead.",
  error: "A task couldn't be sent: the lead's chat says why. Press Go on once that is fixed.",
};

/** How far a lead is that has no work list yet. */
export type LeadState = 'unasked' | 'writing' | 'stopped' | 'answered';

/** Read from its chat, of which the newest items are enough. */
export function leadState(c: Pick<ChatSnapshot, 'busy' | 'items' | 'hasEarlier' | 'interrupted'>): LeadState {
  if (c.busy) return 'writing';
  const sent = c.items.filter((i) => i.type === 'tool' || (!i.held && (i.author !== 'app' || i.kind === 'error')));
  if (!sent.length && !c.hasEarlier) return 'unasked';
  const last = sent.at(-1);
  // Its own words end a turn that went well. An error, a step or my message at the end means it broke off, and
  // what it was saying when I pressed Stop is marked so (ChatManager, 'done').
  const own =
    last?.type === 'message' &&
    last.author !== 'app' &&
    last.author !== 'affluent' &&
    !last.text.endsWith('*(stopped)*');
  return own && !c.interrupted ? 'answered' : 'stopped';
}

/** Until I say yes to the plan: whether there is one to read yet, and if not, why. */
export function planWords(tasks: readonly TeamTask[], lead: LeadState): string {
  const n = tasks.filter(isOpenTask).length;
  if (n) return `The plan is ready: ${n} ${n === 1 ? 'part' : 'parts'}. To change it, write to the lead.`;
  switch (lead) {
    case 'unasked':
      return 'Nothing is sent yet. Tell the lead what to build, and it writes the plan.';
    case 'writing':
      return 'The lead is writing the plan. No builder starts until you say yes.';
    case 'stopped':
      return 'The lead stopped, and there is no plan yet. Its chat says why. Try again there, or write to it.';
    case 'answered':
      return 'The lead answered, and there is no plan yet. Read what it says in its chat and write back.';
  }
}

/** Where a task stands, and what holds a waiting one. */
export function taskWords(t: TeamTask): string {
  switch (t.state) {
    case 'doing':
      return 'Being built';
    case 'check':
      return 'For the lead to check';
    case 'stuck':
      return 'Stuck';
    case 'done':
      return 'Done';
    case 'dropped':
      return 'Dropped';
    case 'waiting':
      return t.holds ? `Waits: ${t.holds}` : 'Next';
  }
}

/** The list as it is worth reading: what is stuck, going or to check, then what waits, then what is done. */
export function inOrder(tasks: readonly TeamTask[]): TeamTask[] {
  const rank = { stuck: 0, check: 1, doing: 2, waiting: 3, done: 4, dropped: 5 } as const;
  return tasks.filter((t) => t.state !== 'dropped').sort((a, b) => rank[a.state] - rank[b.state] || a.n - b.n);
}

// ---------- Setting one up ----------

/** What a builder can be from the start. The lead may give any of them another job later. */
export const TEAM_ROLES: readonly { id: string; name: string; about: string }[] = [
  { id: 'builder', name: 'Builder', about: '' },
  {
    id: 'tester',
    name: 'Tester',
    about: 'Runs what the others built and reports what breaks, and how to see it again.',
  },
  { id: 'designer', name: 'Designer', about: 'Draws the screens first, and keeps them looking like one app.' },
  {
    id: 'security',
    name: 'Security reviewer',
    about: 'Looks for ways to misuse it: what people type in, sign-in, secrets, and what can be reached from outside.',
  },
  { id: 'writer', name: 'Writer', about: 'Words in the app, help text and release notes.' },
];

const ORIGINAL_GAME_ROLE_IDS = new Set([
  'gameplay',
  'world',
  'artist-3d',
  'animator',
  'ui-ux',
  'vfx',
  'audio',
  'systems',
  'performance',
  'reviewer',
  'playtester',
]);

/** What a builder can be on a game as well, filtered to the original game specialist roles. */
export const GAME_ROLES: typeof TEAM_ROLES = STUDIO_ROLES.filter((r) => ORIGINAL_GAME_ROLE_IDS.has(r.id)).map(
  ({ id, name, about }) => ({ id, name, about }),
);

const ALL_ROLES = [...TEAM_ROLES, ...GAME_ROLES];
export const roleOf = (id: string) => ALL_ROLES.find((r) => r.id === id) ?? null;

/** The jobs of the builders as the team starts: none for one that just builds, and a second tester is "Tester 2". */
export function jobsOf(roles: readonly string[]): ({ name: string; about: string } | null)[] {
  const seen = new Map<string, number>();
  return roles.map((id) => {
    const role = roleOf(id);
    if (!role || role.id === 'builder') return null;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return { name: n === 1 ? role.name : `${role.name} ${n}`, about: role.about };
  });
}

/** A team as I saved it for the next one: places for new chats only, since a chat has one team. */
export interface SavedTeam {
  lead: SeatKey;
  builders: { seat: SeatKey; role: string }[];
  ideas: boolean;
  planFirst: boolean;
  stopAt: number | null;
}
const SAVED_TEAM = 'nightport.team-setup';
/** A game's team has jobs of its own, so it is kept apart from the others'. */
const savedKey = (game: boolean) => (game ? `${SAVED_TEAM}.game` : SAVED_TEAM);

export function saveTeam(team: SavedTeam | null, game = false): void {
  try {
    if (team) localStorage.setItem(savedKey(game), JSON.stringify(team));
    else localStorage.removeItem(savedKey(game));
  } catch {
    // Without storage it is only for this time.
  }
}

/** The saved one, unless a model on it is gone: then the usual team is the better start. */
export function savedTeam(models: ReadonlySet<string>, game = false): SavedTeam | null {
  try {
    const t = JSON.parse(localStorage.getItem(savedKey(game)) ?? 'null') as SavedTeam | null;
    if (!t || !Array.isArray(t.builders) || !t.builders.length || t.builders.length > MAX_BUILDERS) return null;
    const here = (seat: unknown) => typeof seat === 'string' && seat.startsWith('new:') && models.has(seat.slice(4));
    if (!here(t.lead) || !t.builders.every((b) => here(b?.seat) && roleOf(b.role) !== null)) return null;
    // One with a game's jobs, kept before there were two: not for a project that isn't a game.
    if (!game && t.builders.some((b) => GAME_ROLES.some((r) => r.id === b.role))) return null;
    return {
      lead: t.lead,
      builders: t.builders.map(({ seat, role }) => ({ seat, role })),
      ideas: t.ideas !== false,
      planFirst: t.planFirst === true,
      stopAt: typeof t.stopAt === 'number' && t.stopAt >= 10 && t.stopAt <= 100 ? Math.round(t.stopAt) : null,
    };
  } catch {
    return null;
  }
}

/** A place in the dialog: "new:claude:default" or "chat:12". */
export type SeatKey = string;
export const newSeat = (choice: string): SeatKey => `new:${choice}`;
export const chatSeat = (id: number): SeatKey => `chat:${id}`;

export function toSeat(key: SeatKey, specs: ReadonlyMap<string, HivemindMemberSpec>): TeamSeat | null {
  if (key.startsWith('chat:')) return { chatId: Number(key.slice(5)) };
  return specs.get(key.slice(4)) ?? null;
}

/** The choice (modelChoices.ts) that a chat I already have runs on, as far as a team can have one. */
const choiceOf = (c: Pick<Chat, 'provider' | 'claudeAccount' | 'codexAccount'>): string =>
  c.provider === 'claude'
    ? `claude:${c.claudeAccount ?? 'default'}`
    : c.provider === 'codex' && c.codexAccount
      ? `codex:${c.codexAccount}`
      : c.provider;

/** Each place ("the lead", "builder 2") whose AI isn't connected, by that AI's name. Empty when all are there. */
export function missingAis(
  seats: readonly SeatKey[],
  choices: readonly { key: string; label: string }[],
  connected: Readonly<Record<string, boolean>>,
  chats: readonly Pick<Chat, 'id' | 'provider' | 'claudeAccount' | 'codexAccount'>[],
  /** What the places are called, when they aren't a lead and its builders. */
  called?: readonly string[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  seats.forEach((seat, i) => {
    const chat = chats.find((c) => chatSeat(c.id) === seat);
    const key = chat ? choiceOf(chat) : seat.slice(4);
    if (connected[key] !== false) return;
    const name = choices.find((c) => c.key === key)?.label ?? key;
    out.set(name, [...(out.get(name) ?? []), called?.[i] ?? (i ? `builder ${i}` : 'the lead')]);
  });
  return out;
}

const listed = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** Why a team can't be made yet, and what to do about it; null when nothing is missing. */
export function missingWords(missing: ReadonlyMap<string, readonly string[]>): string | null {
  if (!missing.size) return null;
  const names = [...missing.keys()];
  const places = [...missing].map(([name, at]) => (names.length > 1 ? `${listed(at)} (${name})` : listed(at)));
  const one = names.length === 1;
  return (
    `${listed(names)} ${one ? "isn't" : "aren't"} connected. Connect ${one ? 'it' : 'them'} in Settings, ` +
    `Your AIs, or pick another AI for ${listed(places)}.`
  );
}

type SeatChat = Pick<Chat, 'id' | 'provider' | 'title' | 'teamRoleName'>;

/**
 * Who a team starts with: the folder's own chats when it has enough of them, the one called Lead leading.
 * Else a Claude lead and four Claude builders, placed in turn on the accounts I
 * connected; the other models join as ideas in the lead's huddles.
 */
export function defaultTeam(
  models: readonly { key: string; provider: ProviderId; off: boolean }[],
  here: readonly SeatChat[],
): { lead: SeatKey; builders: SeatKey[] } {
  const called = here.find((c) => canJoin(c.provider) && /\blead\b/i.test(`${c.teamRoleName ?? ''} ${c.title}`));
  const first = called ?? here.find((c) => canJoin(c.provider));
  const rest = here.filter((c) => c !== first && canJoin(c.provider));
  if (first && rest.length)
    return { lead: chatSeat(first.id), builders: rest.slice(0, MAX_BUILDERS).map((c) => chatSeat(c.id)) };
  const on = models.filter((m) => !m.off && canJoin(m.provider));
  const pool = on.some((m) => m.provider === 'claude')
    ? on.filter((m) => m.provider === 'claude')
    : on.length
      ? on
      : models.filter((m) => canJoin(m.provider)).slice(0, 1);
  if (!pool.length) return { lead: '', builders: [] };
  return {
    lead: newSeat(pool[0]!.key),
    builders: Array.from({ length: BUILDERS }, (_, i) => newSeat(pool[(i + 1) % pool.length]!.key)),
  };
}

/**
 * Who a job is split between: the folder's own chats when it has enough of them, else one that leads, one that
 * builds and one that tests, each on another AI as far as I have them, since a model overlooks its own mistakes.
 * Claude leads when it is there.
 */
export function startTeam(
  models: readonly { key: string; provider: ProviderId; off: boolean }[],
  here: readonly SeatChat[],
): { lead: SeatKey; builders: { seat: SeatKey; role: string }[] } {
  const own = defaultTeam(models, here);
  if (own.lead.startsWith('chat:'))
    return { lead: own.lead, builders: own.builders.map((seat) => ({ seat, role: 'builder' })) };
  const can = models.filter((m) => canJoin(m.provider));
  const on = can.some((m) => !m.off) ? can.filter((m) => !m.off) : can.slice(0, 1);
  const order: ProviderId[] = ['claude', 'codex', 'gemini'];
  const one = order.flatMap((p) => on.find((m) => m.provider === p) ?? []);
  if (!one.length) return { lead: '', builders: [] };
  const at = (i: number) => newSeat(one[i % one.length]!.key);
  return {
    lead: at(0),
    builders: [
      { seat: at(1), role: 'builder' },
      { seat: at(2), role: 'tester' },
    ],
  };
}

/**
 * The same team on a game: each of the four has a job, and the reviewer is on another AI when one is
 * connected, since a model overlooks its own kind of mistake. Chats I already have keep building.
 */
export function gameTeam(
  usual: { lead: SeatKey; builders: SeatKey[] },
  models: readonly { key: string; provider: ProviderId; off: boolean }[],
): { seat: SeatKey; role: string }[] {
  const jobs = ['gameplay', 'world', 'reviewer', 'playtester'];
  if (usual.builders.length !== jobs.length || usual.builders.some((b) => !b.startsWith('new:')))
    return usual.builders.map((seat) => ({ seat, role: 'builder' }));
  const kind = (seat: SeatKey) => models.find((m) => newSeat(m.key) === seat)?.provider;
  const other = models.find((m) => !m.off && canJoin(m.provider) && m.provider !== kind(usual.builders[0]!));
  return usual.builders.map((seat, i) => ({
    seat: jobs[i] === 'reviewer' && other ? newSeat(other.key) : seat,
    role: jobs[i]!,
  }));
}
