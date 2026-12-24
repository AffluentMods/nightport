// Which edition this build is. The public build sets NIGHTPORT_EDITION=public
// when it is bundled (vite.main.config.mts), and contains no private code at all; anything else is
// the user's private edition. Tests pass the edition in explicitly.
import type { Edition } from './shared/profiles';

declare const __NIGHTPORT_EDITION__: string | undefined;
declare const __NIGHTPORT_OFFICIAL__: boolean | undefined;

export const EDITION: Edition =
  typeof __NIGHTPORT_EDITION__ !== 'undefined' && __NIGHTPORT_EDITION__ === 'public' ? 'public' : 'private';

/**
 * True only in official release builds produced by scripts/release/build-*.{ps1,sh}
 * (NIGHTPORT_OFFICIAL=1). Source and community builds default to false and never contact
 * Affluent Labs servers.
 */
export const OFFICIAL_BUILD: boolean = typeof __NIGHTPORT_OFFICIAL__ !== 'undefined' && __NIGHTPORT_OFFICIAL__ === true;
