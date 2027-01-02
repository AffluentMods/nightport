// How I appear in Nightport: a display name and a picture. Display only: my messages are stored
// under the fixed author id `affluent` whatever the name says, and the models' prompts don't change.
// The picture is a 256-pixel square PNG in the data folder (cropped, resized and re-encoded when
// chosen, so nothing of the original file, its metadata included, is kept). No Electron imports.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EDITION } from './edition';
import type { Profile } from './shared/types';
import type { Store } from './store/repo';

/** Until I set one in Settings: the public edition says "You"; the private one is the user's own. */
export const DEFAULT_NAME = EDITION === 'public' ? 'You' : 'affluent';
const NAME_KEY = 'profile.name';

export class ProfileStore {
  constructor(
    private readonly store: Store,
    private readonly dir: string,
  ) {}

  private get file(): string {
    return path.join(this.dir, 'picture.png');
  }

  get(): Profile {
    const saved = this.store.getSetting<string>(NAME_KEY, DEFAULT_NAME);
    let picture: string | null = null;
    try {
      picture = `data:image/png;base64,${readFileSync(this.file).toString('base64')}`;
    } catch {
      // No picture: the sidebar shows the name's first letter.
    }
    return { name: typeof saved === 'string' && saved.trim() ? saved : DEFAULT_NAME, picture };
  }

  setName(name: string): void {
    this.store.setSetting(NAME_KEY, name.trim());
  }

  /** The picture as it is kept, in base64, for a backup; null when there is none. */
  pictureForBackup(): string | null {
    try {
      return readFileSync(this.file).toString('base64');
    } catch {
      return null;
    }
  }

  /** Saves the picture, already a 256-pixel PNG. */
  setPicture(png: Buffer): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file, png);
  }

  removePicture(): void {
    rmSync(this.file, { force: true });
  }
}
