import { compareReleaseVersions } from './release-notes';

export const SIMPLE_VIEW_SETTING_KEY = 'ui.simpleView';

export interface SimpleViewSeedState {
  /** Saved explicit value, or null when never stored yet. */
  stored: boolean | null;
  hasProjects: boolean;
  hasFolders: boolean;
  hasChats: boolean;
  lastSeenVersion: string | null;
  /** Currently running app version (defaults to 2.0.0). */
  currentVersion?: string;
}

/**
 * Decides the effective Simple view setting:
 * - Explicit stored boolean always wins.
 * - New install (no projects, folders, chats, or strictly older lastSeenVersion): true (Simple view).
 * - Upgrade from an earlier release (existing data or older lastSeenVersion): false (everything shown).
 */
export function resolveSimpleView(state: SimpleViewSeedState): boolean {
  if (typeof state.stored === 'boolean') return state.stored;
  const target = state.currentVersion ?? '2.0.0';
  const cmp = state.lastSeenVersion ? compareReleaseVersions(state.lastSeenVersion, target) : null;
  const upgradedFromOlder = cmp !== null && cmp < 0;
  const existingUser = state.hasProjects || state.hasFolders || state.hasChats || upgradedFromOlder;
  return !existingUser;
}
