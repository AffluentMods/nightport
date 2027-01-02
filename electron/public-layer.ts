// The public edition's layer (electron/edition-layer.ts): the same subscription models as the
// private edition, run through the CLIs the person installed and signed in to themselves (this
// build ships none of them), and the browser extension (off until turned on in Settings, Extra tools).
// No homelab. Model profiles on API keys and local Ollama are in the core.
import type { EditionLayer } from './edition-layer';
import { BrowserService } from './browser/service';
import { INSTALLED_ONLY } from './subscriptions/exe';
import { subscriptionLayer } from './subscriptions/layer';

export const layer: EditionLayer = {
  edition: 'public',
  ...subscriptionLayer(INSTALLED_ONLY),
  lab: () => null,
  labPreamble: '',
  // The browser through the Nightport extension, for every chat once it's turned on.
  browser: (d) => new BrowserService(d),
};
