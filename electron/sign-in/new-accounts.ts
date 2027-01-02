// An account that was added only to be signed in to. When that sign-in is cancelled or fails, the account goes again;
// one that was there before stays. No Electron imports.
import type { AccountsApi } from '../edition-layer';
import type { AccountProvider } from '../shared/types';
import type { SignInAi } from '../shared/sign-in';
import type { Store } from '../store/repo';

/** Which account new chats start on, for each AI that has several. */
export const FOR_NEW_CHATS = 'accountForNewChats';

export interface NewAccounts {
  /** It was added a moment ago, and nobody has signed in to it yet. */
  isNew(ai: SignInAi, account: string): boolean;
  /** Somebody signed in to it: it stays from now on. */
  settled(ai: SignInAi, account: string): void;
  /** Takes it back. False when it stays, since a chat runs on it. */
  takeBack(ai: SignInAi, account: string): boolean;
}

type Accounts = Pick<AccountsApi, 'isNew' | 'settled' | 'takeBack'>;

export function newAccounts(store: Store, claude: Accounts, codex: Accounts): NewAccounts {
  const of = (ai: SignInAi) => (ai === 'claude' ? claude : ai === 'codex' ? codex : null);
  return {
    isNew: (ai, id) => of(ai)?.isNew(id) ?? false,
    settled: (ai, id) => of(ai)?.settled(id),
    takeBack(ai, id) {
      const chats = ai === 'claude' ? store.chatsOnAccount(id) : store.chatsOnCodexAccount(id);
      if (chats > 0 || !of(ai)?.takeBack(id)) return false;
      const provider = ai as AccountProvider;
      const now = store.getSetting<Partial<Record<AccountProvider, string>>>(FOR_NEW_CHATS, {});
      if (now[provider] === id) store.setSetting(FOR_NEW_CHATS, { ...now, [provider]: undefined });
      return true;
    },
  };
}
