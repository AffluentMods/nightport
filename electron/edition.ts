// Which edition this build is (docs/PUBLIC-PLAN.md). The public build sets NIGHTPORT_EDITION=public
// when it is bundled (vite.main.config.mts), and contains no private code at all; anything else is
// the user's private edition. Tests pass the edition in explicitly.
import type { Edition } from './shared/profiles';

declare const __NIGHTPORT_EDITION__: string | undefined;

export const EDITION: Edition =
  typeof __NIGHTPORT_EDITION__ !== 'undefined' && __NIGHTPORT_EDITION__ === 'public' ? 'public' : 'private';
