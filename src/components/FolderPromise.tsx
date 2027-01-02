import { useEffect, useState } from 'react';
import type { FolderPromise } from '../../electron/shared/types';
import { api, unwrap } from '../api';

// What a new chat says about undo in its folder. Nothing, until the folder's first copy is done: a promise that
// doesn't hold yet is worse than none.

const WORDS: Record<Exclude<FolderPromise, 'not yet'>, string> = {
  ready:
    "You can undo changes to the files in this folder, and Nightport tells you about any it can't. What was sent or done online stays done.",
  big: 'This folder is too big to copy whole. Nightport copies only the files an AI opens to change, and only those can be undone.',
};

/** `of`: what the answer depends on besides the chat, as its folder and its AI. */
export function FolderPromiseLine({ chatId, of }: { chatId: number; of: string }) {
  const key = `${chatId} ${of}`;
  const [said, setSaid] = useState<{ key: string; promise: FolderPromise } | null>(null);
  useEffect(() => {
    let live = true;
    let asked = 0;
    const ask = () => {
      const n = ++asked;
      const say = (promise: FolderPromise) => live && n === asked && setSaid({ key, promise });
      // On a phone there is none of this.
      unwrap(api.undo.promise({ chatId })).then(say, () => say('not yet'));
    };
    ask();
    // Sent while a first copy is made and once more at its end.
    const off = api.undo.onCopying(ask);
    return () => {
      live = false;
      off();
    };
  }, [chatId, key]);
  // Said of another folder, or not at all.
  if (!said || said.key !== key || said.promise === 'not yet') return null;
  return (
    <p className="chat20-new-undo" data-testid="folder-promise" data-promise={said.promise}>
      {WORDS[said.promise]}
    </p>
  );
}
