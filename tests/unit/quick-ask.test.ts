import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUICK_ASK_SHORTCUT,
  clampCropRect,
  getQuickAskSettings,
  setQuickAskSettings,
  validateQuickAskShortcut,
} from '../../electron/quick-ask/settings';
import { shortcutKeys, shortcutShown } from '../../electron/shared/shortcut-keys';

function memStore() {
  const data = new Map<string, unknown>();
  return {
    getSetting<T>(key: string, fallback: T): T {
      return (data.has(key) ? data.get(key) : fallback) as T;
    },
    setSetting(key: string, value: unknown): void {
      data.set(key, value);
    },
  };
}

describe('Quick-Ask shortcut validation', () => {
  it('normalizes valid accelerators and allows disabling with empty string', () => {
    expect(validateQuickAskShortcut('Ctrl+Alt+Space')).toEqual({ ok: true, value: 'CommandOrControl+Alt+Space' });
    expect(validateQuickAskShortcut('cmd + option + k')).toEqual({ ok: true, value: 'CommandOrControl+Alt+K' });
    expect(validateQuickAskShortcut('Alt+Shift+Q')).toEqual({ ok: true, value: 'Alt+Shift+Q' });
    expect(validateQuickAskShortcut('  ')).toEqual({ ok: true, value: '' });
  });

  it('rejects Ctrl+Shift+Space because dictation uses it', () => {
    const a = validateQuickAskShortcut('Ctrl+Shift+Space');
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.error.toLowerCase()).toContain('dictation');

    const b = validateQuickAskShortcut('CommandOrControl+Shift+Space');
    expect(b.ok).toBe(false);
  });

  it('rejects single keys, modifier-only combos, and multi-key combos', () => {
    expect(validateQuickAskShortcut('Space').ok).toBe(false);
    expect(validateQuickAskShortcut('A').ok).toBe(false);
    expect(validateQuickAskShortcut('Ctrl+Alt').ok).toBe(false);
    expect(validateQuickAskShortcut('Ctrl+A+B').ok).toBe(false);
    expect(validateQuickAskShortcut('Ctrl+NotAKey').ok).toBe(false);
  });

  it('shows the keys as they stand on the keyboard, never as they are kept', () => {
    expect(shortcutShown(DEFAULT_QUICK_ASK_SHORTCUT, false)).toBe('Ctrl+Alt+Space');
    expect(shortcutShown(DEFAULT_QUICK_ASK_SHORTCUT, true)).toBe('⌥⌘Space');
    expect(shortcutShown('CommandOrControl+Shift+Return', false)).toBe('Ctrl+Shift+Enter');
    expect(shortcutShown('CommandOrControl+Shift+K', true)).toBe('⇧⌘K');
    expect(shortcutShown('Alt+Super+F5', false)).toBe('Alt+Win+F5');
    expect(shortcutKeys('CommandOrControl+Plus', false)).toEqual(['Ctrl', '+']);
    expect(shortcutShown('', false)).toBe('');
  });
});

describe('Quick-Ask settings persistence', () => {
  it('defaults to Ctrl+Alt+Space and overlay mode', () => {
    const store = memStore();
    expect(getQuickAskSettings(store)).toEqual({
      shortcut: DEFAULT_QUICK_ASK_SHORTCUT,
      defaultMode: 'overlay',
      lastChatId: null,
    });
  });

  it('saves and updates settings incrementally', () => {
    const store = memStore();
    setQuickAskSettings(store, { shortcut: 'Alt+Q', defaultMode: 'chat', lastChatId: 42 });
    expect(getQuickAskSettings(store)).toEqual({
      shortcut: 'Alt+Q',
      defaultMode: 'chat',
      lastChatId: 42,
    });
    setQuickAskSettings(store, { defaultMode: 'overlay' });
    expect(getQuickAskSettings(store)).toEqual({
      shortcut: 'Alt+Q',
      defaultMode: 'overlay',
      lastChatId: 42,
    });
  });

  it('falls back to the default shortcut if stored value conflicts with dictation', () => {
    const store = memStore();
    store.setSetting('quickAsk', { shortcut: 'Ctrl+Shift+Space', defaultMode: 'overlay', lastChatId: null });
    expect(getQuickAskSettings(store).shortcut).toBe(DEFAULT_QUICK_ASK_SHORTCUT);
  });
});

describe('clampCropRect', () => {
  it('scales CSS display coordinates to image coordinates and clamps bounds', () => {
    expect(clampCropRect({ x: 10, y: 20, width: 100, height: 50 }, 1600, 1200, 2, 2)).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100,
    });
    expect(clampCropRect({ x: -10, y: 500, width: 500, height: 300 }, 800, 600, 1, 1)).toEqual({
      x: 0,
      y: 500,
      width: 490,
      height: 100,
    });
  });

  it('rejects empty or tiny selections', () => {
    expect(clampCropRect({ x: 10, y: 10, width: 2, height: 2 }, 800, 600, 1, 1)).toBeNull();
    expect(clampCropRect({ x: 10, y: 10, width: 0, height: 50 }, 800, 600, 1, 1)).toBeNull();
  });
});
