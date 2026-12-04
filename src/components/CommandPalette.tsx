import { useEffect, useMemo, useRef, useState } from 'react';
import { fuzzyScore } from './Composer';
import type { ProviderId } from '../../electron/shared/types';
import { Icon } from './Icon';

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
}

/** Ctrl+K: type to filter, arrows to move, Enter to run, Esc to close. */
export function CommandPalette({ commands, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const shown = useMemo(
    () =>
      query.trim()
        ? commands
            .map((c) => ({ c, s: fuzzyScore(query, `${c.label} ${c.hint ?? ''}`) }))
            .filter((x): x is { c: Command; s: number } => x.s !== null)
            .sort((a, b) => a.s - b.s)
            .slice(0, 12)
            .map((x) => x.c)
        : commands.slice(0, 12),
    [commands, query],
  );

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose} data-testid="palette">
      <div className="palette" role="dialog" aria-label="Commands" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-search">
          <Icon name="search" />
          <input
            ref={input}
            className="text-input"
            value={query}
            placeholder="Type a command or a chat name"
            aria-label="Command"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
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
        <ul role="listbox" aria-label="Results">
          {shown.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`row-main ${i === active ? 'selected' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(c)}
              >
                {/* A chat's model color; a command keeps the same place, empty. */}
                <span className="palette-mark" aria-hidden="true">
                  {c.provider && <span className={`model-dot m-${c.provider}`} />}
                </span>
                <span className="label">{c.label}</span>
                {c.hint && <span className="muted palette-hint">{c.hint}</span>}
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
