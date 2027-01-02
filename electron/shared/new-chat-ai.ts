// Which AI a new chat starts on when nobody says one. A key costs money with every message, so it is never picked
// by itself while an AI that is paid for anyway, or free, can answer: only when I chose it for new chats, or when
// there is nothing else. Used by the page and by everything in the main process that starts a chat.
import { KEY_REFUSED } from './check-reasons';
import type { Connection } from './profiles';
import type { ProviderId } from './types';

export interface NewChatAi {
  provider: ProviderId;
  /** The version it starts on: one on a key, or my own of an AI I am signed in to. */
  profileId: string | null;
}

/** Whether a key can answer, as far as is known: there, and not turned down the last time it was tried. */
export const keyUsable = (c: Pick<Connection, 'kind' | 'hasKey' | 'check'> | undefined): boolean =>
  c !== undefined &&
  (c.hasKey || c.kind === 'ollama' || c.kind === 'openai-compatible' || c.kind.endsWith('-subscription')) &&
  !(c.check?.ok === false && c.check.detail === KEY_REFUSED);

/** The AIs without a key, in the order they are tried. The free one on this computer is last. */
export const KEYLESS = ['claude', 'codex', 'gemini', 'ollama'] as const;

export function newChatAi(now: {
  /** What I chose for new chats, if it still is there and can answer. */
  chosen: NewChatAi | null;
  /** Whether each can answer. undefined: not known. */
  ready: Partial<Record<ProviderId, boolean | undefined>>;
  /** The versions on a key, in my order. */
  onKeys: readonly { id: string; usable: boolean; tested: boolean }[];
}): NewChatAi {
  if (now.chosen) return now.chosen;
  const provider = KEYLESS.find((p) => now.ready[p] === true);
  if (provider) return { provider, profileId: null };
  const good = now.onKeys.filter((k) => k.usable);
  const key = good.find((k) => k.tested) ?? good[0];
  // Nothing at all: Claude's own message says how to connect it.
  return key ? { provider: 'api', profileId: key.id } : { provider: 'claude', profileId: null };
}
