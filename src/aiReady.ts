// Which AIs can answer on this PC right now, for every list where one is picked and for a chat whose AI can't
// answer. Asked of the AIs' own programs once for the whole window, and again when I come back to it.
import { useEffect, useSyncExternalStore } from 'react';
import type { ProviderAccountInfo, ProviderId, ProviderStatus } from '../electron/shared/types';
import { api, unwrap } from './api';
import { isRemote } from './remote/bridge';

/** The program an AI answers through, and its maker's own page to install it. */
export const PROGRAMS: Partial<Record<ProviderId, { name: string; page: string }>> = {
  claude: { name: 'Claude Code', page: 'https://claude.com/claude-code' },
  codex: { name: 'Codex', page: 'https://developers.openai.com/codex/cli' },
  gemini: { name: 'Antigravity CLI', page: 'https://antigravity.google/cli' },
};

/** Opens the install page in my own browser. */
export function openInstallPage(provider: ProviderId): void {
  const page = PROGRAMS[provider]?.page;
  if (page) window.open(page, '_blank');
}

const MISSING = /\bisn't installed\b/i;
const SIGNED_OUT = /\b(not|isn't) (signed|logged) in\b/i;

/** Whether the check found no program at all: then there is nothing to sign in to yet. */
export const programMissing = (s: Pick<ProviderStatus, 'ok' | 'detail'> | null | undefined): boolean =>
  !!s && !s.ok && MISSING.test(s.detail);

/** Who would answer: an AI, and the account when it isn't the first one. */
export interface Who {
  provider: ProviderId;
  claudeAccount?: string | null;
  codexAccount?: string | null;
}

export interface Readiness {
  providers: Partial<Record<ProviderId, ProviderStatus>>;
  /** Signed in or not, by `provider:account`. */
  accounts: Record<string, boolean>;
}

const accountOf = (who: Who) =>
  who.provider === 'claude' ? who.claudeAccount : who.provider === 'codex' ? who.codexAccount : null;

/** Whether this one can answer. Undefined: still being checked. An AI on a key or a server has no check here. */
export function isReady(r: Readiness, who: Who): boolean | undefined {
  if (who.provider === 'api') return true;
  const account = accountOf(who);
  return account ? r.accounts[`${who.provider}:${account}`] : r.providers[who.provider]?.ok;
}

/** Whether any of these can answer. Undefined while that is still being checked: not yet a no. */
export function anyReady(r: Readiness, all: readonly Who[]): boolean | undefined {
  if (all.some((who) => isReady(r, who) === true)) return true;
  // The AIs' answers come together, so an empty list is one that hasn't come yet.
  return Object.keys(r.providers).length ? false : undefined;
}

/** A name in a list, with what the New team window says of one that isn't ready. */
export const withReadiness = (name: string, ready: boolean | undefined): string =>
  ready === false ? `${name} (not connected)` : name;

/** Why a chat's AI can't answer until I do something about it. `sure` is false when only a message can tell. */
export type Blocked = { why: 'missing' | 'signed-out'; sure: boolean } | null;

export function blockedBy(r: Readiness, who: Who, failure: string): Blocked {
  if (!PROGRAMS[who.provider]) return null;
  const status = r.providers[who.provider];
  // Still being checked: the failure itself may say it.
  if (!status) {
    if (MISSING.test(failure)) return { why: 'missing', sure: true };
    return SIGNED_OUT.test(failure) ? { why: 'signed-out', sure: who.provider !== 'gemini' } : null;
  }
  if (programMissing(status)) return { why: 'missing', sure: true };
  const account = accountOf(who);
  if (account) return r.accounts[`${who.provider}:${account}`] === false ? { why: 'signed-out', sure: true } : null;
  if (!status.ok && SIGNED_OUT.test(status.detail)) return { why: 'signed-out', sure: true };
  // Antigravity checks its sign-in only with a message, so once I have signed in, trying again is how to know.
  if (who.provider === 'gemini' && SIGNED_OUT.test(failure)) return { why: 'signed-out', sure: false };
  return null;
}

/** How long an answer counts when I come back to the window or open another list. */
const KEEP_MS = 15_000;

let state: Readiness = { providers: {}, accounts: {} };
let askedAt = 0;
const listeners = new Set<() => void>();
const set = (more: Partial<Readiness>) => {
  state = { ...state, ...more };
  for (const l of listeners) l();
};

/** Asks the AIs' programs again, unless they were asked a moment ago. */
export function checkReadiness(now = false): void {
  if (!now && Date.now() - askedAt < KEEP_MS) return;
  askedAt = Date.now();
  void unwrap(api.providers.status({ again: now }))
    .then((all) => set({ providers: Object.fromEntries(all.map((s) => [s.id, s])) }))
    .catch(() => undefined);
  // Only the PC lists its accounts; a phone goes by the AI alone.
  if (isRemote) return;
  void unwrap(api.accounts.list({ status: true }))
    .then((all: ProviderAccountInfo[]) =>
      set({
        accounts: Object.fromEntries(
          all.filter((a) => a.signedIn !== undefined).map((a) => [`${a.provider}:${a.id}`, a.signedIn!]),
        ),
      }),
    )
    .catch(() => undefined);
}

const onFocus = () => checkReadiness();
const subscribe = (l: () => void) => {
  if (!listeners.size) window.addEventListener('focus', onFocus);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (!listeners.size) window.removeEventListener('focus', onFocus);
  };
};

export function useReadiness(): Readiness {
  const now = useSyncExternalStore(subscribe, () => state);
  useEffect(() => checkReadiness(), []);
  return now;
}
