import type { UpdateStatus } from '../electron/shared/types';

/**
 * What stands under this version about a newer one, or null. The page names the newer version itself while
 * it downloads it and once it is ready; otherwise its notes would read as this version's.
 */
export function updateNote(status: Pick<UpdateStatus, 'state' | 'offer'>): string | null {
  const { state, offer } = status;
  if (!offer || state === 'up-to-date') return null;
  if (state === 'downloading' || state === 'ready') return offer.notes || null;
  return `Version ${offer.version} is out.\n${offer.notes}`.trim();
}
