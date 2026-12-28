import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { commandRank } from '../fuzzy';
import type { ProviderId } from '../../electron/shared/types';
import { Icon } from './Icon';
import { useRedactor } from '../recording';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  /** For a chat: its model, shown as the model's dot. */
  provider?: ProviderId;
  run(): void;
}

interface Props {
  commands: Command[];
  onClose(): void;
  /** Sends what I typed to Nightport's own helper: always the last row, so typing never leads nowhere. */
  onAsk?(text: string): void;
}

/** Ctrl+K: type to filter, arrows to move, Enter to run, Esc to close. */
export function CommandPalette({ commands, onClose, onAsk }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // Only what a row shows is masked: the filter below still reads the real words.
  const r = useRedactor();

  const listId = useId();
  // Focus goes into the palette when it opens and back where it was when it closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  const found = useMemo(
    () =>
      query.trim()
        ? commands
            .map((c) => ({ c, s: commandRank(query, c) }))
            .filter((x): x is { c: Command; s: number } => x.s !== null)
            .sort((a, b) => a.s - b.s)
            .slice(0, 12)
            .map((x) => x.c)
        : commands.slice(0, 12),
    [commands, query],
  );
  const shown = useMemo<Command[]>(() => {
    const q = query.trim();
    if (!onAsk) return found;
    return [
      ...found,
      q
        ? { id: 'ask', label: `Ask Nightport: ${q}`, hint: 'It does it, or tells you how', run: () => onAsk(q) }
        : { id: 'ask', label: 'Ask Nightport to do something', hint: 'Ctrl+J', run: () => onAsk('') },
    ];
  }, [found, query, onAsk]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose} data-testid="palette">
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Commands"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Icon name="search" />
          <input
            ref={input}
            className="text-input"
            value={query}
            placeholder="Find a chat, or say what you want done"
            aria-label="Command"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              // The input is the one stop: Tab stays in the palette.
              else if (e.key === 'Tab') e.preventDefault();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, shown.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(shown[active]);
              }
            }}
            data-testid="palette-input"
          />
        </div>
        <ul role="listbox" id={listId} aria-label="Results">
          {shown.map((c, i) => (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                className={`row-main ${i === active ? 'selected' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(c)}
              >
                {/* A chat's model color; a command keeps the same place, empty. */}
                <span className="palette-mark" aria-hidden="true">
                  {c.provider && <span className={`model-dot m-${c.provider}`} />}
                  {c.id === 'ask' && <Icon name="sparkle" size={14} />}
                </span>
                <span className="label">{r.text(c.label)}</span>
                {c.hint && <span className="muted palette-hint">{r.text(c.hint)}</span>}
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="hint">No matches</li>}
        </ul>
        <div className="palette-foot" aria-hidden="true">
          <span>
            <kbd>Enter</kbd> run
          </span>
          <span>
            <kbd>Up</kbd> <kbd>Down</kbd> move
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
