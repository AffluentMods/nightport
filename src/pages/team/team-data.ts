// What a team's page and the strip in its chats both read: names, what its lead is doing, and what its chats ask me.
import { useCallback, useEffect, useState } from 'react';
import type { Chat, PendingCards, Team } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { leadState, type LeadState } from '../../teams';

export type ChatsById = ReadonlyMap<number, Chat>;

/** What a chat on a team is called there: its job, else its title. */
export const useNames = (team: Team | null, chats: ChatsById) => {
  const r = useRedactor();
  return (id: number | null) => {
    if (id === null) return null;
    const c = chats.get(id);
    return c ? team?.jobs[id]?.name || c.teamRoleName?.trim() || r.name(c.title) : `Chat ${id}`;
  };
};

/** What a team's lead is doing, for its page, which doesn't have its chat open. Only asked until there is a plan. */
export function useLeadState(team: Team): LeadState {
  const [state, setState] = useState<LeadState>('writing');
  const id = team.paused === 'plan' ? team.leadChatId : null;
  useEffect(() => {
    if (id === null) return;
    let live = true;
    const load = () =>
      void unwrap(api.chats.snapshot({ chatId: id, tail: 20 }))
        .then((s) => live && setState(leadState(s)))
        .catch(() => undefined);
    const off = api.chats.onEvent(({ chatId, event }) => {
      if (chatId === id && event.kind === 'busy') load();
    });
    load();
    return () => {
      live = false;
      off();
    };
  }, [id]);
  return state;
}

/** What these chats of a project wait for my answer on, read again whenever one of them asks or is answered. */
export function useTeamAsks(projectId: number, chatIds: readonly number[], onError: (message: string) => void) {
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [revision, refresh] = useState(0);
  const ids = chatIds.join(',');
  useEffect(() => {
    const members = new Set(ids.split(',').filter(Boolean).map(Number));
    let serial = 0;
    const load = () => {
      const version = ++serial;
      void unwrap(api.deliverables.pendingCards())
        .then((rows) => {
          if (version === serial) setCards(rows.filter((row) => members.has(row.chatId)));
        })
        .catch((e: unknown) => {
          if (version === serial) onError(e instanceof Error ? e.message : String(e));
        });
    };
    const off = api.chats.onEvent(({ chatId, event }) => {
      if (
        members.has(chatId) &&
        (event.kind === 'permission' || event.kind === 'permission-resolved' || event.kind === 'busy')
      )
        load();
    });
    load();
    return () => {
      serial++;
      off();
    };
  }, [ids, revision, onError]);
  const pending = cards
    .filter((c) => chatIds.includes(c.chatId) && c.projectId === projectId)
    .flatMap((c) => c.pending.map((request) => ({ c, request })));
  return { pending, again: useCallback(() => refresh((n) => n + 1), []) };
}
