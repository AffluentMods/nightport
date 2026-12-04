// My Claude accounts (names only), shared by the parts of the page that offer or show them.
import { useEffect, useState } from 'react';
import type { ClaudeAccount } from '../electron/shared/types';
import { reloadWorkAccount } from './workAccount';
import { api, unwrap } from './api';

const listeners = new Set<() => void>();

/** Tells everything showing the accounts that they changed. */
export function claudeAccountsChanged(): void {
  for (const l of listeners) l();
  reloadWorkAccount();
}

export function useClaudeAccounts(): ClaudeAccount[] {
  const [accounts, setAccounts] = useState<ClaudeAccount[]>([]);
  useEffect(() => {
    const load = () =>
      void unwrap(api.claudeAccounts.list({ status: false }))
        .then(setAccounts)
        .catch(() => {});
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, []);
  return accounts;
}

/** An account's name by id (null: the default one). */
export const accountName = (accounts: ClaudeAccount[], id: string | null) =>
  accounts.find((a) => (id ? a.id === id : a.isDefault))?.name ?? null;
