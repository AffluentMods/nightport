// Reading a project's pictures, sounds and models for the Assets page: its cards, the details beside
// them and the large preview all use the same copies.
import { useEffect, useState } from 'react';
import type { ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { dataUrlBuffer } from './glbThumb';
import type { IconName } from './Icon';

export const KIND: Record<ProjectAssetEntry['kind'], { label: string; word: string; icon: IconName }> = {
  '3d': { label: '3D', word: '3D model', icon: 'city' },
  image: { label: 'Pictures', word: 'picture', icon: 'image' },
  video: { label: 'Videos', word: 'video', icon: 'folder' },
  audio: { label: 'Sounds', word: 'sound', icon: 'mic' },
};

/** "PNG picture", "GLB 3D model". */
export const kindWords = (a: ProjectAssetEntry): string =>
  `${a.ext.replace('.', '').toUpperCase()} ${KIND[a.kind].word}`;

export function fmtBytes(n: number): string {
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Pictures and sounds already read, so a card scrolled past and back doesn't read its file again. */
const mediaCache = new Map<string, string | null>();
/** A file that changed since is another one. */
const keyOf = (a: ProjectAssetEntry) => `${a.id}\n${a.mtimeMs}`;

/** A binary glTF model, the one 3D format drawn here. */
export const isGlb = (a: { ext: string }) => a.ext.toLowerCase() === '.glb';

/** A project's model file, read from its assets folder on this PC (up to 24 MB). */
export async function loadModel(a: ProjectAssetEntry): Promise<ArrayBuffer | null> {
  return dataUrlBuffer(await unwrap(api.artworkVault.projectMedia({ projectId: a.projectId, relPath: a.relPath })));
}

/** The file as a data URL: undefined while it is read, null when it can't be shown here. */
export function useMedia(a: ProjectAssetEntry, want: boolean): string | null | undefined {
  const key = keyOf(a);
  const [got, setGot] = useState<{ key: string; url: string | null } | null>(null);
  const { projectId, relPath } = a;
  useEffect(() => {
    if (!want || mediaCache.has(key)) return;
    let alive = true;
    void unwrap(api.artworkVault.projectMedia({ projectId, relPath }))
      .catch(() => null)
      .then((url) => {
        mediaCache.set(key, url);
        if (alive) setGot({ key, url });
      });
    return () => {
      alive = false;
    };
  }, [key, projectId, relPath, want]);
  return mediaCache.has(key) ? mediaCache.get(key) : got?.key === key ? got.url : undefined;
}
