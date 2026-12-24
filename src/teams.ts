// The teams that are going (electron/chat/teams.ts), read once and again whenever one changes, for the
// strip in a team's chats and its board on the Crew page. And who a new team starts with.
import { useSyncExternalStore } from 'react';
import type {
  Chat,
  HivemindMemberSpec,
  ProviderId,
  Team,
  TeamPause,
  TeamSeat,
  TeamTask,
} from '../electron/shared/types';
import { api, unwrap } from './api';

export const MAX_BUILDERS = 8;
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
export const PAUSED: Record<TeamPause, string> = {
  me: 'You paused the team. What is being built now still finishes.',
  closed: 'Nightport was closed, so the team waits. Press Go on, or write to the lead.',
  limit: "The team waits for a word from you: the lead's chat says why. Press Go on, or write to the lead.",
  error: "A task couldn't be sent: the lead's chat says why. Press Go on once that is fixed.",
};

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

/** A place in the dialog: "new:claude:default" or "chat:12". */
export type SeatKey = string;
export const newSeat = (choice: string): SeatKey => `new:${choice}`;
export const chatSeat = (id: number): SeatKey => `chat:${id}`;

export function toSeat(key: SeatKey, specs: ReadonlyMap<string, HivemindMemberSpec>): TeamSeat | null {
  if (key.startsWith('chat:')) return { chatId: Number(key.slice(5)) };
  return specs.get(key.slice(4)) ?? null;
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
