import { useSyncExternalStore } from 'react';
import type { UpdateStatus } from '../electron/shared/types';
import { api, unwrap } from './api';
import { isRemote } from './remote/bridge';
import { hasDesktopBridge } from './public-ui/profilesStore';

// How the updater stands (electron/update/updater.ts), told by the main process: one copy for the
// title bar, the update's window and Settings.

let status: UpdateStatus | null = null;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

export function setUpdateStatus(next: UpdateStatus): void {
  status = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stop && hasDesktopBridge() && !isRemote) {
    let told = false;
    stop = api.update.onChanged((s) => {
      told = true;
      setUpdateStatus(s);
    });
    // Where it stands now, unless something newer was told meanwhile.
    unwrap(api.update.status())
      .then((s) => {
        if (!told) setUpdateStatus(s);
      })
      .catch(() => undefined);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || !stop) return;
    stop();
    stop = null;
  };
}

/** The updater's status, live; null until it is known, and on the phone's page, which has none. */
export const useUpdates = (): UpdateStatus | null =>
  useSyncExternalStore(
    subscribe,
    () => status,
    () => null,
  );

/** The manifest's notes, a line for each ("- " starts each: scripts/release/sign-manifest.mjs). */
export const noteLines = (notes: string): string[] =>
  notes
    .split('\n')
    .map((l) => l.replace(/^- /, '').trim())
    .filter(Boolean);

/** What installing does on this computer, in a sentence. */
export function howItInstalls({ way, platform }: Pick<UpdateStatus, 'way' | 'platform'>): string {
  if (way === 'restart') return 'Nightport closes, installs it and opens again.';
  if (way === 'open') return 'The disk image opens. Drag Nightport to Applications to replace this copy.';
  return platform === 'linux-deb'
    ? 'Nightport came from the .deb package here, so a terminal installs it:'
    : 'The new AppImage is shown in its folder, ready to run in place of this one.';
}

/** The button that does it. */
export const installLabel = (way: UpdateStatus['way'], stops = false): string =>
  way === 'restart'
    ? stops
      ? 'Stop and restart'
      : 'Restart to update'
    : way === 'open'
      ? 'Open the disk image'
      : 'Show the file';

/** What the title bar says about it, or null while there is nothing for me to do. */
export function updatePill(s: UpdateStatus | null): string | null {
  if (!s?.available || !s.offer || (s.state !== 'ready' && s.state !== 'installing')) return null;
  if (s.failed?.version === s.offer.version) return "Update didn't install";
  return s.offer.critical ? 'Important update' : 'Update ready';
}
