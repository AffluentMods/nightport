import './library.css';

export interface ChipItem<T extends string | number> {
  id: T;
  label: string;
  count?: number;
  /** A hint for the pointer: the whole of a name that may be cut. */
  title?: string;
  testId?: string;
}

/** A row of choices, one on at most. Pressing the one that is on turns it off where `onPick` allows null. */
export function Chips<T extends string | number>({
  label,
  items,
  value,
  onPick,
  testId,
}: {
  label: string;
  items: readonly ChipItem<T>[];
  value: T | null;
  onPick(id: T): void;
  testId?: string;
}) {
  return (
    <div className="lib-chips" role="group" aria-label={label} data-testid={testId}>
      {items.map((c) => (
        <button
          key={c.id}
          type="button"
          className="lib-chip"
          aria-pressed={c.id === value}
          title={c.title}
          onClick={() => onPick(c.id)}
          data-testid={c.testId}
        >
          <span className="lib-chip-name">{c.label}</span>
          {c.count !== undefined && <span className="lib-chip-count">{c.count}</span>}
        </button>
      ))}
    </div>
  );
}
