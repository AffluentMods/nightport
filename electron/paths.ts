import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { adoptedOr } from './adopt-folder';
import { EDITION } from './edition';
import { editionFolderName, markEdition } from './edition-folders';

/** What the app was called before it was Nightport: its folders move over once (adopt-folder.ts). */
const OLD_NAME = 'Switchboard';

/** The data folder's and the vault's name for this edition (edition-folders.ts), set by configureUserData. */
let folderName = 'Nightport';

/**
 * Picks the data folder before anything touches it. Packaged builds use %APPDATA%\Nightport.
 * Dev builds never share it: they use %APPDATA%\Nightport-dev, or SWITCHBOARD_USER_DATA (tests).
 * The public edition uses "Nightport Public" instead where the plain name is the private edition's.
 * A data folder from when the app was Switchboard moves to the new name first (the private edition
 * only; the public one never had one); if it can't move yet, it's used where it is this time. The
 * folder is marked with its edition before anything else is written to it.
 */
export function configureUserData(): string {
  const override = !app.isPackaged ? process.env.SWITCHBOARD_USER_DATA : undefined;
  if (override) app.setPath('userData', path.resolve(override));
  else {
    const appData = app.getPath('appData');
    const base = app.isPackaged ? 'Nightport' : 'Nightport-dev';
    folderName = editionFolderName(EDITION, appData, base, 'switchboard.db');
    const old = app.isPackaged ? OLD_NAME : `${OLD_NAME}-dev`;
    app.setPath(
      'userData',
      EDITION === 'private'
        ? adoptedOr(path.join(appData, old), path.join(appData, folderName), 'switchboard.db')
        : path.join(appData, folderName),
    );
  }
  const dir = app.getPath('userData');
  mkdirSync(dir, { recursive: true });
  markEdition(dir, EDITION);
  return dir;
}

/**
 * The Nightport folder (chats, library): in the user folder, not Documents, which OneDrive often
 * syncs. Dev builds use Nightport-dev; test runs keep it inside their own data folder. The public
 * edition's follows its data folder's name. A vault from when the app was Switchboard moves to the
 * new name first (open in Obsidian, it stays where it is until the next start).
 */
export function switchboardFolder(userData: string): string {
  if (!app.isPackaged && process.env.SWITCHBOARD_USER_DATA) return path.join(userData, 'Nightport');
  const home = app.getPath('home');
  if (EDITION === 'public') return path.join(home, folderName);
  const old = app.isPackaged ? OLD_NAME : `${OLD_NAME}-dev`;
  return adoptedOr(path.join(home, old), path.join(home, folderName), 'Home.md');
}
