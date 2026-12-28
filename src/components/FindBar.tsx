// The bar over a chat for Ctrl+F: what to look for, which one I'm at, and older and newer (chat/find.ts does the work).
import { useLayoutEffect, useRef } from 'react';
import type { Find } from '../chat/find';
import { useKeybindings } from '../keybindings';
import { Icon } from './Icon';

const count = (n: number) => n.toLocaleString('en-US');

/** What it says beside the box: "3 of 12", "12 matches" before I went to one, or that there are none. */
export function findCount({ query, at, total, looking }: Pick<Find, 'query' | 'at' | 'total' | 'looking'>): string {
  if (!query.trim()) return '';
  if (total === 0) return looking ? 'Looking' : 'No matches';
  if (at === 0) return total === 1 ? '1 match' : `${count(total)} matches`;
  return `${count(at)} of ${count(total)}`;
}

export function FindBar({ find, where, onAllChats }: { find: Find; where: string; onAllChats?(): void }) {
  const keys = useKeybindings();
  const input = useRef<HTMLInputElement>(null);
  // Each Ctrl+F puts the caret here with the words marked, so typing replaces them.
  useLayoutEffect(() => {
    if (!find.open) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [find.open, find.asked]);
  if (!find.open) return null;
  const nothing = !find.query.trim() || find.total === 0;
  return (
    <div className="find-bar" role="search" aria-label={`Find in this ${where}`} data-testid="find-bar">
      <Icon name="search" size={15} />
      <input
        ref={input}
        className="text-input"
        value={find.query}
        maxLength={200}
        spellCheck={false}
        placeholder={`Find in this ${where}`}
        aria-label={`Find in this ${where}`}
        onChange={(e) => find.type(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') (e.shiftKey ? find.newer : find.older)();
          else if (e.key === 'ArrowUp') find.older();
          else if (e.key === 'ArrowDown') find.newer();
          else return;
          e.preventDefault();
        }}
        data-testid="find-input"
      />
      <span className="find-count" role="status" data-testid="find-count" data-looking={find.looking || undefined}>
        {findCount(find)}
      </span>
      <button
        type="button"
        className="ghost small icon-only"
        aria-label="Older match"
        title="Older match (Enter)"
        disabled={nothing}
        onClick={find.older}
        data-testid="find-older"
      >
        <Icon name="chevronUp" size={16} />
      </button>
      <button
        type="button"
        className="ghost small icon-only"
        aria-label="Newer match"
        title="Newer match (Shift+Enter)"
        disabled={nothing}
        onClick={find.newer}
        data-testid="find-newer"
      >
        <Icon name="chevronDown" size={16} />
      </button>
      {onAllChats && (
        <button
          type="button"
          className="ghost small find-all"
          title={`Look for this in every chat (${keys.searchAll})`}
          onClick={onAllChats}
          data-testid="find-all-chats"
        >
          All chats
        </button>
      )}
      <button
        type="button"
        className="ghost small icon-only"
        aria-label="Close"
        title="Close (Esc)"
        onClick={find.close}
        data-testid="find-close"
      >
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}
