import { useEffect, useState } from 'react';
import type { Chat, FirstCopy } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { copyWords, isCopyOf } from '../firstCopy';
import './first-copy.css';

// While a folder's first copy for undo is made: how far it is, and a way not to wait for it. It names no file.

export function FirstCopyLine({ chat }: { chat: Chat }) {
  const [copies, setCopies] = useState<FirstCopy[]>([]);
  useEffect(() => {
    let live = true;
    let heard = false;
    const off = api.undo.onCopying((now) => {
      heard = true;
      setCopies(now);
    });
    // On a phone there is none of this.
    unwrap(api.undo.copying())
      .then((now) => live && !heard && setCopies(now))
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);
  const copy = copies.find((c) => isCopyOf(c, chat));
  if (!copy) return null;
  const waits = copy.waiting.includes(chat.id);
  const share = copy.all ? Math.min(100, Math.round((copy.done / copy.all) * 100)) : 0;
  return (
    <div className="first-copy" role="group" aria-label="Copying this folder for undo" data-testid="first-copy">
      <span className="first-copy-words">
        <strong>Copying this folder, so that changes can be undone.</strong>{' '}
        <span data-testid="first-copy-far">{copyWords(copy)}</span> {waits && 'Your message goes out when it is done.'}
      </span>
      <progress max={100} value={copy.all === null ? undefined : share} aria-label="Copied" />
      {waits && (
        <button
          type="button"
          className="secondary small"
          title="Sends the message now. What it changes can't be undone. Copying goes on."
          onClick={() => void unwrap(api.undo.startWithout({ id: copy.id })).catch(() => undefined)}
          data-testid="first-copy-skip"
        >
          Start without
        </button>
      )}
    </div>
  );
}
