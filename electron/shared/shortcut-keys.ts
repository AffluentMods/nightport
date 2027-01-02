// The keys of a shortcut that works in any program, as they stand on the keyboard: kept the way Electron names them
// ('CommandOrControl+Alt+Space'), and never shown that way. Pure.

const PC: Record<string, string> = {
  CommandOrControl: 'Ctrl',
  Super: 'Win',
  Return: 'Enter',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Plus: '+',
};

/** In the order a Mac writes them. */
const MAC_SIGNS = ['⌥', '⇧', '⌘'];
const MAC: Record<string, string> = {
  CommandOrControl: '⌘',
  Super: '⌘',
  Alt: '⌥',
  Shift: '⇧',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Plus: '+',
};

/** One entry for each key to press. */
export function shortcutKeys(accelerator: string, mac: boolean): string[] {
  if (!accelerator) return [];
  const keys = accelerator.split('+').map((k) => (mac ? MAC : PC)[k] ?? k);
  if (!mac) return keys;
  return [...MAC_SIGNS.filter((s) => keys.includes(s)), ...keys.filter((k) => !MAC_SIGNS.includes(k))];
}

/** Ctrl+Alt+Space on Windows and Linux, ⌥⌘Space on a Mac. */
export const shortcutShown = (accelerator: string, mac: boolean): string =>
  shortcutKeys(accelerator, mac).join(mac ? '' : '+');
