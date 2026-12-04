// Which Claude account is the work one, for drawing its chats' Claude mark in red. Loaded once for
// the whole page (every Claude icon asks, so not one load each) and again when the accounts change
// (claudeAccountsChanged). "Work" is Add Trio's rule (trio.ts workAccount): an account called work,
// else the first that isn't the default. It reaches Nightport only when first asked, not on import,
// so modules that draw icons still load where there is no page (unit tests on plain Node).
import { useSyncExternalStore } from 'react';
import { workAccount } from '../electron/chat/trio';

let workId: string | null = null;
let started = false;
const subs = new Set<() => void>();

/** Reads the accounts again and tells every icon if the work account changed. */
export function reloadWorkAccount(): void {
  if (typeof window === 'undefined' || !window.switchboard) return;
  void window.switchboard.claudeAccounts
    .list({ status: false })
    .then((r) => {
      if (!r.ok) return;
      const id = workAccount(r.data)?.id ?? null;
      if (id === workId) return;
      workId = id;
      for (const s of subs) s();
    })
    .catch(() => {});
}

function subscribe(fn: () => void): () => void {
  if (!started) {
    started = true;
    reloadWorkAccount();
  }
  subs.add(fn);
  return () => subs.delete(fn);
}

/** True when a chat on this model and account is Claude on the work account. */
export function useIsClaudeWork(provider: string, account: string | null | undefined): boolean {
  const id = useSyncExternalStore(subscribe, () => workId);
  return provider === 'claude' && !!account && account === id;
}
