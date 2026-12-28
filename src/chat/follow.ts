import type { ChatEventEnvelope, ChatSnapshot, UiEvent } from '../../electron/shared/types';
import { api, unwrap } from '../api';

/**
 * Follows a chat: its state as soon as it is read, then every event that isn't part of that state yet.
 * It listens before it asks, so nothing falls between the two. The main process numbers its events, and
 * a state says the last one that is in it: live text that came while the state was on its way stood
 * there twice before.
 */
export function followChat(
  ask: { chatId: number; tail?: number; reach?: number },
  on: { state(s: ChatSnapshot): void; event(e: UiEvent): void; failed?(e: unknown): void },
): () => void {
  let early: ChatEventEnvelope[] | null = [];
  let last = -1;
  let over = false;
  const pass = ({ event, seq }: ChatEventEnvelope) => {
    // A status line is no part of a state, so it always counts.
    if (event.kind === 'notice' || seq === undefined || seq > last) on.event(event);
  };
  const begin = () => {
    const waiting = early ?? [];
    early = null;
    // A new turn that is in the state already took the status line from before it away.
    const turn = waiting.findLastIndex((e) => e.event.kind === 'busy' && e.event.busy && (e.seq ?? Infinity) <= last);
    waiting.slice(turn + 1).forEach(pass);
  };
  const off = api.chats.onEvent((e) => {
    if (e.chatId !== ask.chatId) return;
    if (early) early.push(e);
    else pass(e);
  });
  unwrap(api.chats.snapshot(ask)).then(
    (s) => {
      if (over) return;
      last = s.seq ?? -1;
      on.state(s);
      begin();
    },
    (e: unknown) => {
      if (over) return;
      on.failed?.(e);
      begin();
    },
  );
  return () => {
    over = true;
    off();
  };
}
