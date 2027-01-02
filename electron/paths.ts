import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { adoptedOr } from './adopt-folder';
import { EDITION } from './edition';
import { adoptInPlace, chooseDataFolder, markEdition, type MoveResult } from './edition-folders';
import { closeToOthers } from './linux';

/** What the app was called before it was Nightport: its folders move over once (adopt-folder.ts). */
const OLD_NAME = 'Switchboard';

/** The data folder's and the vault's name for this edition (edition-folders.ts), set by configureUserData. */
let folderName = 'Nightport';

/** What this start did about the private edition's data, for the log: null when there was nothing to do. */
let lastMove: MoveResult | null = null;

export function moveFromPrivateThisStart(): MoveResult | null {
  return lastMove;
}

/** Why the app can't start: the private edition's data couldn't be brought over (nothing was changed). */
export class MoveRefused extends Error {}

/**
 * Picks the data folder before anything touches it. Packaged builds use %APPDATA%\Nightport.
 * Dev builds never share it: they use %APPDATA%\Nightport-dev, or SWITCHBOARD_USER_DATA (tests).
 * The public edition takes the private edition's folder over the first time it finds one, after
 * a backup beside it (edition-folders.ts); it uses "Nightport Public" only where it already has
 * data of its own there. If the move can't be made, this throws MoveRefused with the reason, and
 * the app must not start. A data folder from when the app was
 * Switchboard moves to the new name first (the private edition only; the public one never had
 * one); if it can't move yet, it's used where it is this time. The folder is marked with its
 * edition before anything else is written to it.
 */
export function configureUserData(): string {
  const override = !app.isPackaged ? process.env.SWITCHBOARD_USER_DATA : undefined;
  if (override) {
    const dir = path.resolve(override);
    app.setPath('userData', dir);
    lastMove = adoptInPlace(EDITION, dir, 'switchboard.db');
    if (lastMove && !lastMove.moved) throw new MoveRefused(lastMove.problem ?? 'The data could not be brought over.');
  } else {
    const appData = app.getPath('appData');
    const base = app.isPackaged ? 'Nightport' : 'Nightport-dev';
    const choice = chooseDataFolder(EDITION, appData, base, 'switchboard.db');
    folderName = choice.name;
    lastMove = choice.move;
    if (lastMove && !lastMove.moved) throw new MoveRefused(lastMove.problem ?? 'The data could not be brought over.');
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
  closeToOthers(dir);
  markEdition(dir, EDITION);
  return dir;
}

/**
 * The Nightport folder (chats, library): in the user folder, not Documents, which OneDrive often
 * syncs. Dev builds use Nightport-dev; test runs keep it inside their own data folder. The public
 * edition's follows its data folder's name, so after it takes the private edition's data over it
 * uses the private edition's vault too. A vault from when the app was Switchboard moves to the new
 * name first (open in Obsidian, it stays where it is until the next start).
 */
export function switchboardFolder(userData: string): string {
  if (!app.isPackaged && process.env.SWITCHBOARD_USER_DATA) return path.join(userData, 'Nightport');
  const home = app.getPath('home');
  if (EDITION === 'public') return path.join(home, folderName);
  const old = app.isPackaged ? OLD_NAME : `${OLD_NAME}-dev`;
  return adoptedOr(path.join(home, old), path.join(home, folderName), 'Home.md');
}
