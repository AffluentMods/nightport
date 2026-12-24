import type { Deliverable } from '../../electron/shared/types';

export interface BeforeAfterPair {
  beforePath: string;
  afterPath: string;
  beforeLabel: string;
  afterLabel: string;
  /**
   * The two files say which is which (one is named "before", the other "after"). When they don't,
   * the pair is just two pictures side by side: calling one "Before" would make a phone shot and a
   * desktop shot of the same build read as a change.
   */
  ordered: boolean;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/**
 * Finds two pictures to compare in a deliverable's files and playtest screenshot.
 * Returns null when fewer than two distinct image files are attached.
 */
export function findBeforeAfterPair(d: Pick<Deliverable, 'files' | 'checks'>): BeforeAfterPair | null {
  const seen = new Set<string>();
  const images: string[] = [];
  for (const f of d.files) {
    if (IMAGE_EXT.test(f) && !seen.has(f)) {
      seen.add(f);
      images.push(f);
    }
  }
  const playShot = d.checks?.screenshot;
  if (playShot && IMAGE_EXT.test(playShot) && !seen.has(playShot)) {
    seen.add(playShot);
    images.push(playShot);
  }
  if (images.length < 2) return null;

  const beforeIdx = images.findIndex((p) => /(^|[^a-z])before([^a-z]|$)/i.test(baseName(p)));
  const afterIdx = images.findIndex((p, i) => i !== beforeIdx && /(^|[^a-z])after([^a-z]|$)/i.test(baseName(p)));

  // Before and After only when both names say so. Otherwise: the first two pictures, by their names.
  // A picture named "before" beside the playtest's own screenshot is an order too: the playtest is now.
  const beforeAndPlaytest = beforeIdx >= 0 && afterIdx < 0 && !!playShot && playShot !== images[beforeIdx];
  const ordered = (beforeIdx >= 0 && afterIdx >= 0) || beforeAndPlaytest;
  const beforePath = ordered ? images[beforeIdx]! : images[0]!;
  const afterPath = beforeAndPlaytest ? playShot! : ordered ? images[afterIdx]! : images[1]!;
  return {
    beforePath,
    afterPath,
    beforeLabel: ordered ? `Before (${baseName(beforePath)})` : baseName(beforePath),
    afterLabel: ordered ? `After (${baseName(afterPath)})` : baseName(afterPath),
    ordered,
  };
}
