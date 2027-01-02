import './Segments.css';

export interface SegmentOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  disabled?: boolean;
  testId?: string;
}

export interface SegmentsProps<T extends string = string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange(value: T): void;
  /** Accessible group name (for example "Filter by kind"). */
  label: string;
  className?: string;
  testId?: string;
}

/** Segmented toggle group with visible active outline and aria-pressed state. */
export function Segments<T extends string = string>({
  options,
  value,
  onChange,
  label,
  className,
  testId,
}: SegmentsProps<T>) {
  return (
    <div className={`ui-seg${className ? ` ${className}` : ''}`} role="group" aria-label={label} data-testid={testId}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            className="ui-seg-btn"
            aria-pressed={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            data-testid={opt.testId}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && opt.count > 0 && <span className="ui-seg-count">{opt.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
