// Where an official build's Nightport account lives. Community builds of the source have none
// (OFFICIAL_BUILD, electron/edition.ts), so they never call these servers.
import type { AccountEndpoints } from './account';

/**
 * Off until the service is set up and approved to go live (Firebase, the stores, RevenueCat and the
 * relay server): while false, official builds show no account and nothing connects out.
 */
export const ACCOUNT_LIVE = false;

export const ACCOUNT_ENDPOINTS: AccountEndpoints = {
  api: 'https://relay.affluentlabs.dev',
  site: 'https://nightport.affluentlabs.dev',
  // RevenueCat's Web Purchase Link for Nightport Pro (offering `default`, app Nightport (Web), Stripe
  // behind it), a one-time purchase with nothing to manage afterwards. The account's app user id is
  // added to the end when it opens.
  purchaseUrl: 'https://pay.rev.cat/leoivcnqvavrvxmj/',
};

/** The account an official build uses, or none: community builds and a service not yet live have none. */
export function officialAccountEndpoints(officialBuild: boolean, live = ACCOUNT_LIVE): AccountEndpoints | null {
  return officialBuild && live ? ACCOUNT_ENDPOINTS : null;
}

/** The relay's WebSocket address for a backend address. */
export function relayUrlFor(api: string): string {
  const u = new URL('/v1/link', api);
  u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
  return u.toString();
}
