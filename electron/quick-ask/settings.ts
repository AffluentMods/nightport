// Global Quick-Ask settings and shortcut validation: pure Node (no Electron imports) so it can be
// unit tested directly.

export interface SettingStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export const QUICK_ASK_KEY = 'quickAsk';
export const DEFAULT_QUICK_ASK_SHORTCUT = 'CommandOrControl+Alt+Space';
export type QuickAskMode = 'overlay' | 'chat';

export interface QuickAskSettings {
  /** Electron accelerator string (e.g. 'CommandOrControl+Alt+Space'), or '' when disabled. */
  shortcut: string;
  /** 'overlay' streams the answer in the Quick-Ask window; 'chat' opens it in the main window. */
  defaultMode: QuickAskMode;
  /** Last chat id picked from Quick-Ask, if any. */
  lastChatId: number | null;
}

const MODIFIER_ALIASES: Record<string, string> = {
  ctrl: 'CommandOrControl',
  control: 'CommandOrControl',
  cmd: 'CommandOrControl',
  command: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  commandorcontrol: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
};

const MODIFIER_ORDER = ['CommandOrControl', 'Alt', 'Shift', 'Super'] as const;

const KEY_ALIASES: Record<string, string> = {
  space: 'Space',
  spacebar: 'Space',
  ' ': 'Space',
  tab: 'Tab',
  enter: 'Return',
  return: 'Return',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  plus: 'Plus',
  minus: '-',
  slash: '/',
  backslash: '\\',
  backquote: '`',
};

const VALID_SINGLE_KEY =
  /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Return|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|[-=[\]\\;',./`])$/;

/** Dictation (nightport/voice) owns Ctrl+Shift+Space. */
const DICTATION_SHORTCUT = 'CommandOrControl+Shift+Space';

/**
 * Validates and normalizes an Electron global shortcut accelerator string.
 * Empty string disables the global shortcut.
 */
export function validateQuickAskShortcut(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: '' };

  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    return { ok: false, error: 'Include at least one modifier key (such as Ctrl or Alt) plus a key.' };
  }

  const mods = new Set<string>();
  let key: string | null = null;

  for (const part of parts) {
    const lower = part.toLowerCase();
    const mod = MODIFIER_ALIASES[lower];
    if (mod) {
      mods.add(mod);
      continue;
    }
    if (key !== null) {
      return { ok: false, error: 'Use only one main key with your modifiers (for example, Ctrl+Alt+Space).' };
    }
    const mapped = KEY_ALIASES[lower] ?? (part.length === 1 ? part.toUpperCase() : part);
    if (!VALID_SINGLE_KEY.test(mapped)) {
      return { ok: false, error: `"${part}" is not a supported shortcut key.` };
    }
    key = mapped;
  }

  if (mods.size === 0 || !key) {
    return { ok: false, error: 'Include at least one modifier key (such as Ctrl or Alt) plus a key.' };
  }

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  const normalized = [...orderedMods, key].join('+');
  if (normalized === DICTATION_SHORTCUT) {
    return { ok: false, error: 'Ctrl+Shift+Space is used by voice dictation. Pick another shortcut.' };
  }
  return { ok: true, value: normalized };
}

/** Formats an Electron accelerator for display in UI labels. */
export function formatShortcutLabel(accelerator: string, isMac = false): string {
  if (!accelerator) return 'Off';
  return accelerator
    .split('+')
    .map((part) => {
      if (part === 'CommandOrControl') return isMac ? 'Cmd' : 'Ctrl';
      if (part === 'Alt') return isMac ? 'Option' : 'Alt';
      if (part === 'Super') return isMac ? 'Cmd' : 'Win';
      return part;
    })
    .join('+');
}

export function getQuickAskSettings(store: SettingStore): QuickAskSettings {
  const saved = store.getSetting<Partial<Record<string, unknown>>>(QUICK_ASK_KEY, {});
  const shortcut =
    typeof saved.shortcut === 'string'
      ? validateQuickAskShortcut(saved.shortcut).ok
        ? (validateQuickAskShortcut(saved.shortcut) as { ok: true; value: string }).value
        : DEFAULT_QUICK_ASK_SHORTCUT
      : DEFAULT_QUICK_ASK_SHORTCUT;
  const defaultMode: QuickAskMode = saved.defaultMode === 'chat' ? 'chat' : 'overlay';
  const lastChatId =
    typeof saved.lastChatId === 'number' && Number.isInteger(saved.lastChatId) && saved.lastChatId > 0
      ? saved.lastChatId
      : null;
  return { shortcut, defaultMode, lastChatId };
}

export function setQuickAskSettings(store: SettingStore, patch: Partial<QuickAskSettings>): QuickAskSettings {
  const cur = getQuickAskSettings(store);
  const next: QuickAskSettings = {
    shortcut: patch.shortcut !== undefined ? patch.shortcut : cur.shortcut,
    defaultMode: patch.defaultMode !== undefined ? patch.defaultMode : cur.defaultMode,
    lastChatId: patch.lastChatId !== undefined ? patch.lastChatId : cur.lastChatId,
  };
  store.setSetting(QUICK_ASK_KEY, next);
  return next;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Scales CSS display pixels to captured image pixels and clamps safely within image bounds. */
export function clampCropRect(
  rect: CropRect,
  imgWidth: number,
  imgHeight: number,
  scaleX: number,
  scaleY: number,
): CropRect | null {
  if (imgWidth <= 0 || imgHeight <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.max(0, Math.min(imgWidth - 1, Math.round(rect.x * scaleX)));
  const y = Math.max(0, Math.min(imgHeight - 1, Math.round(rect.y * scaleY)));
  const right = Math.max(x + 1, Math.min(imgWidth, Math.round((rect.x + rect.width) * scaleX)));
  const bottom = Math.max(y + 1, Math.min(imgHeight, Math.round((rect.y + rect.height) * scaleY)));
  const width = right - x;
  const height = bottom - y;
  if (width < 4 || height < 4) return null;
  return { x, y, width, height };
}
