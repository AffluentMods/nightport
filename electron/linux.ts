// What only Linux needs of Nightport. Nothing here does anything on Windows or a Mac. No Electron imports.
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

/** The icon of a window. Windows and a Mac take the program's own; Linux shows none unless the window brings it. */
export function windowIcon(
  packaged: boolean,
  appPath: string,
  resources: string,
  platform: NodeJS.Platform = process.platform,
): { icon?: string } {
  if (platform !== 'linux') return {};
  const icon = packaged ? path.join(resources, 'icon.png') : path.join(appPath, 'assets', 'icon.png');
  return existsSync(icon) ? { icon } : {};
}

/** Whether the windows are on Wayland: Electron takes it wherever there is one. */
export function onWayland(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'linux' && Boolean(env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland');
}

/**
 * Chats are for the person who wrote them. New folders are open to everybody with an account on a Linux computer, and
 * on some so is the home folder. Windows and a Mac keep both places closed by themselves.
 */
export function closeToOthers(dir: string, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'linux') return;
  try {
    chmodSync(dir, 0o700);
  } catch {
    // On a disk without rights, or somebody else's folder: it stays as it is.
  }
}

/** The same for a folder people open themselves: only as it is made. What they set on it later stays. */
export function makeClosed(dir: string, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'linux' || existsSync(dir)) return;
  mkdirSync(dir, { recursive: true });
  closeToOthers(dir, platform);
}
