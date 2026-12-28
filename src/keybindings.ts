// Keyboard shortcuts: defaults, localStorage overrides, event matching, and human formatting.
// Kept purely in the renderer so every keydown handler, every hint and the Ctrl+/ sheet share one truth.
import { useSyncExternalStore } from 'react';

export type ShortcutAction =
  | 'palette'
  | 'newChat'
  | 'toggleSidebar'
  | 'searchAll'
  | 'nextForMe'
  | 'settings'
  | 'shortcuts'
  | 'toggleSplit'
  | 'toggleTerminal'
  | 'closeTab'
  | 'reopenTab';

export interface ShortcutDef {
  action: ShortcutAction;
  label: string;
  group: 'Navigation' | 'Workspace' | 'Tabs';
  defaultCombo: string;
}

export const SHORTCUT_DEFS: readonly ShortcutDef[] = [
  { action: 'palette', label: 'Command palette and Ask Nightport', group: 'Navigation', defaultCombo: 'Ctrl+K' },
  { action: 'newChat', label: 'New chat', group: 'Navigation', defaultCombo: 'Ctrl+N' },
  { action: 'searchAll', label: 'Search all chats and notes', group: 'Navigation', defaultCombo: 'Ctrl+Shift+F' },
  { action: 'nextForMe', label: 'Next chat waiting for you', group: 'Navigation', defaultCombo: 'Ctrl+Shift+A' },
  { action: 'settings', label: 'Open Settings', group: 'Navigation', defaultCombo: 'Ctrl+,' },
  { action: 'shortcuts', label: 'Keyboard shortcuts', group: 'Navigation', defaultCombo: 'Ctrl+/' },
  { action: 'toggleSidebar', label: 'Show or hide the sidebar', group: 'Workspace', defaultCombo: 'Ctrl+B' },
  {
    action: 'toggleSplit',
    label: 'Two chats side by side, or one again',
    group: 'Workspace',
    defaultCombo: 'Ctrl+\\',
  },
  { action: 'toggleTerminal', label: 'Show or hide the terminal', group: 'Workspace', defaultCombo: 'Ctrl+`' },
  { action: 'closeTab', label: 'Close current chat tab', group: 'Tabs', defaultCombo: 'Ctrl+W' },
  { action: 'reopenTab', label: 'Reopen last closed chat tab', group: 'Tabs', defaultCombo: 'Ctrl+Shift+T' },
];

const STORAGE_KEY = 'nightport.keybindings.v1';
const VALID_COMBO = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9,./\\`[\];'=-])$/;

export function loadKeybindings(): Record<ShortcutAction, string> {
  const base = Object.fromEntries(SHORTCUT_DEFS.map((d) => [d.action, d.defaultCombo])) as Record<
    ShortcutAction,
    string
  >;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return base;
    for (const def of SHORTCUT_DEFS) {
      const v = raw[def.action];
      if (typeof v === 'string' && VALID_COMBO.test(v)) base[def.action] = v;
    }
  } catch {
    // Ignore malformed localStorage entries.
  }
  return base;
}

export function saveKeybindings(map: Record<ShortcutAction, string>): void {
  try {
    const diff: Record<string, string> = {};
    for (const def of SHORTCUT_DEFS) {
      if (map[def.action] && map[def.action] !== def.defaultCombo && VALID_COMBO.test(map[def.action])) {
        diff[def.action] = map[def.action];
      }
    }
    if (Object.keys(diff).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(diff));
  } catch {
    // Ignore storage quota issues.
  }
}

let current: Record<ShortcutAction, string> | null = null;
const listeners = new Set<() => void>();

/** The keys as they are now, for handlers outside React (the terminal's). */
export const keybindings = (): Record<ShortcutAction, string> => (current ??= loadKeybindings());

/** Keeps new keys: every handler and hint on the page follows. */
export function setKeybindings(next: Record<ShortcutAction, string>): void {
  saveKeybindings(next);
  current = next;
  for (const f of listeners) f();
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** The keys as they are now, for what is drawn with them. */
export const useKeybindings = (): Record<ShortcutAction, string> => useSyncExternalStore(subscribe, keybindings);

/** The keys a default combo has now: what the Help page and the tour name, as I set them. */
export const asBound = (combo: string, map: Record<ShortcutAction, string>): string => {
  const def = SHORTCUT_DEFS.find((d) => d.defaultCombo === combo);
  return def ? map[def.action] : combo;
};

/** A combo as `aria-keyshortcuts` wants it. */
export const ariaKeys = (combo: string): string => combo.replace('Ctrl', 'Control');

/** Keys that already do something fixed, so nothing else can take them. */
const TAKEN: Record<string, string> = {
  'Ctrl+A': 'selects all text',
  'Ctrl+C': 'copies',
  'Ctrl+F': 'finds words in the open chat',
  'Ctrl+G': 'goes to the next match while finding',
  'Ctrl+J': 'opens Ask Nightport',
  'Ctrl+S': 'saves a note or skill',
  'Ctrl+V': 'pastes',
  'Ctrl+X': 'cuts',
  'Ctrl+Y': 'redoes typing',
  'Ctrl+Z': 'undoes typing',
};

/** Why these keys can't be given to `action`, or null when they can. */
export function shortcutProblem(
  combo: string,
  action: ShortcutAction,
  map: Record<ShortcutAction, string>,
): string | null {
  if (/^Ctrl\+[1-9]$/.test(combo)) return 'Ctrl+1 to Ctrl+9 go to your open chat tabs.';
  if (TAKEN[combo]) return `${combo} already ${TAKEN[combo]}.`;
  const clash = SHORTCUT_DEFS.find((d) => d.action !== action && map[d.action] === combo);
  return clash ? `${combo} is already used by "${clash.label}".` : null;
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> &
  Partial<Pick<KeyboardEvent, 'getModifierState'>>;

/** AltGr types a character (it reads as Ctrl+Alt on Windows): never a shortcut. */
const typesCharacter = (e: KeyPress) => e.getModifierState?.('AltGraph') === true;

function normalizeKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string | null {
  if (e.code === 'Backquote') return '`';
  if (e.code === 'Backslash') return '\\';
  if (e.code === 'Slash') return '/';
  if (e.code === 'Comma') return ',';
  if (e.code === 'Period') return '.';
  if (e.key.length === 1) {
    const u = e.key.toUpperCase();
    if (/^[A-Z0-9,./\\`[\];'=-]$/.test(u)) return u;
  }
  return null;
}

/** Converts a KeyboardEvent into a storable combo like "Ctrl+Shift+K", or null if incomplete/disallowed. */
export function captureShortcut(e: KeyPress): string | null {
  if (e.metaKey || typesCharacter(e)) return null;
  if (!e.ctrlKey && !e.altKey) return null;
  const k = normalizeKey(e);
  if (!k) return null;
  const parts = [e.ctrlKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', k].filter(Boolean);
  const combo = parts.join('+');
  return VALID_COMBO.test(combo) ? combo : null;
}

/** True when a KeyboardEvent matches a stored combo string like "Ctrl+Shift+F". */
export function matchesShortcut(e: KeyPress, combo: string): boolean {
  if (e.metaKey || typesCharacter(e)) return false;
  const parts = combo.split('+');
  const key = parts[parts.length - 1];
  if (!key) return false;
  const wantCtrl = parts.includes('Ctrl');
  const wantAlt = parts.includes('Alt');
  const wantShift = parts.includes('Shift');
  if (e.ctrlKey !== wantCtrl || e.altKey !== wantAlt || e.shiftKey !== wantShift) return false;
  return normalizeKey(e) === key;
}
