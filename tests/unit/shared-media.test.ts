import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SharedMediaNews, sharedMediaDir, sharedMediaNote } from '../../electron/chat/shared-media';
import type { ProviderId } from '../../electron/shared/types';

const DIR = sharedMediaDir(path.join('C:', 'Nightport'));
const settings = () => {
  const kept = new Map<string, unknown>();
  return {
    getSetting: <T>(key: string, fallback: T) => (kept.has(key) ? (kept.get(key) as T) : fallback),
    setSetting: (key: string, value: unknown) => void kept.set(key, structuredClone(value)),
  };
};

describe('the folder of media every project shares', () => {
  it('is at the top of the Nightport folder, out of the library no chat may change', () => {
    expect(path.relative(path.join('C:', 'Nightport'), DIR)).toBe('assets');
  });

  it('keeps studio rules local and respects read-only chats', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'np-studio-'));
    try {
      expect(sharedMediaNote(dir, true)).not.toContain('premium_original');
      writeFileSync(path.join(dir, '.studio-library-v1'), '');
      expect(sharedMediaNote(dir, true)).toContain('free_cc0');
      expect(sharedMediaNote(dir, true)).toContain('premium_original');
      expect(sharedMediaNote(dir, false)).not.toContain('Stage candidates');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is named to a chat, with adding only where the chat may change files', () => {
    const may = sharedMediaNote(DIR, true);
    const mayNot = sharedMediaNote(DIR, false);
    for (const note of [may, mayNot]) {
      expect(note).toContain(DIR);
      expect(note).toContain('provenance.md');
    }
    expect(may).toContain('Never change, rename or delete what is there.');
    expect(mayNot).not.toContain('can go there too');
    expect(sharedMediaNote(undefined, true)).toBe('');
  });
});

describe('a conversation that began before the folder was there', () => {
  const note = sharedMediaNote(DIR, true);
  const say = (news: SharedMediaNews, chat: number, provider: ProviderId, text = 'Hello') =>
    news.withMessage(chat, provider, text, note);

  it('hears of it once, with its next message, also after a restart', () => {
    const store = settings();
    const news = new SharedMediaNews(store, () => 5);
    expect(say(news, 3, 'codex')).toBe(`[From Nightport: new since this conversation began. ${note}]\n\nHello`);
    expect(say(news, 3, 'codex')).toBe('Hello');
    expect(say(news, 4, 'gemini')).toContain(DIR);
    const later = new SharedMediaNews(store, () => 9);
    expect(say(later, 3, 'codex')).toBe('Hello');
    expect(say(later, 5, 'codex')).toContain(DIR);
    // Begun after the first start with the folder: its notes had it.
    expect(say(later, 8, 'codex')).toBe('Hello');
  });

  it('is left alone when its model gets the notes at every start, and a slash command stays one', () => {
    const news = new SharedMediaNews(settings(), () => 5);
    expect(say(news, 1, 'claude')).toBe('Hello');
    expect(say(news, 1, 'codex', '/compact')).toBe('/compact');
    // Not used up by the command.
    expect(say(news, 1, 'codex')).toContain(DIR);
  });
});
