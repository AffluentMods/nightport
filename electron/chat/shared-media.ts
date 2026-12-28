// Shared inside Assets: one folder of media (scans, textures, models, sounds, videos) for every project, at the top of
// the Nightport folder. It isn't in the library: Claude Code may not change anything there, and a rule on a folder also
// gets in the way of copying out of it. No Electron imports.
import path from 'node:path';
import type { ProviderId } from '../shared/types';
import type { Store } from '../store/repo';
import { VAULT } from '../vault/layout';

export const sharedMediaDir = (root: string): string => path.join(root, VAULT.assets);

/** What a chat is told about it. '' without a folder. */
export function sharedMediaNote(dir: string | undefined, canWrite: boolean): string {
  if (!dir) return '';
  return (
    `Media for every project (scans, textures, models, sounds, videos) is in one shared folder, ${dir}: look there before ` +
    'you make or download a generic one. Copy what you use into the project, with all the files that belong to it, and ' +
    'work on the copy. Its provenance.md says where a file is from and its licence: keep that with the copy.' +
    (canWrite
      ? ' Something generic that other projects could use can go there too, under a new name and with a line in ' +
        'provenance.md. Never change, rename or delete what is there.'
      : '')
  );
}

const KEY = 'shared_media_told';
interface Told {
  /** Chats up to this one were there before the folder was. */
  upTo: number;
  chats: number[];
}

/**
 * Codex and Gemini read their notes once, when a conversation begins. One that began before there was a shared folder
 * hears of it with its next message, once.
 */
export class SharedMediaNews {
  constructor(
    private readonly store: Pick<Store, 'getSetting' | 'setSetting'>,
    newestChat: () => number,
  ) {
    if (!store.getSetting<Told | null>(KEY, null)) store.setSetting(KEY, { upTo: newestChat(), chats: [] });
  }

  withMessage(chatId: number, provider: ProviderId, text: string, note: string): string {
    if ((provider !== 'codex' && provider !== 'gemini') || !note || /^\s*\//.test(text)) return text;
    const told = this.store.getSetting<Told>(KEY, { upTo: 0, chats: [] });
    if (chatId > told.upTo || told.chats.includes(chatId)) return text;
    this.store.setSetting(KEY, { ...told, chats: [...told.chats, chatId] });
    return `[From Nightport: new since this conversation began. ${note}]\n\n${text}`;
  }
}
