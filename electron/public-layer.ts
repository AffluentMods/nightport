// The public edition's layer (electron/edition-layer.ts): no subscription sign-ins and no homelab.
// Models run on the user's own API keys (connections and model profiles) and local Ollama.
import type { AccountsApi, EditionLayer } from './edition-layer';
import { UserError } from './store/repo';

const PRIVATE_ONLY = 'Claude accounts are not part of this edition. Add a connection with an API key instead.';

/** No Claude accounts: listing finds none, and changing one says why. */
function noAccounts(root: string): AccountsApi {
  return {
    root,
    list: () => [],
    get: () => {
      throw new UserError(PRIVATE_ONLY);
    },
    configDir: () => null,
    add: () => {
      throw new UserError(PRIVATE_ONLY);
    },
    remove: () => {
      throw new UserError(PRIVATE_ONLY);
    },
    helper: () => null,
    setHelper: () => {
      throw new UserError(PRIVATE_ONLY);
    },
  };
}

export const layer: EditionLayer = {
  edition: 'public',
  accounts: (_store, root) => noAccounts(root),
  providers: () => ({}),
  statuses: async () => [],
  accountStatus: async () => ({ signedIn: false, detail: 'Not part of this edition' }),
  claudeSignIn: async () => {
    throw new UserError(PRIVATE_ONLY);
  },
  lab: () => null,
  labPreamble: '',
  browser: () => null,
};
