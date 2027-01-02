import { useRef, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import './SearchField.css';

export interface SearchFieldProps {
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  /** Accessible label for screen readers. */
  label: string;
  /** Optional shortcut hint shown on the right when the field is empty (for example "Ctrl K"). */
  shortcut?: string;
  compact?: boolean;
  autoFocus?: boolean;
  onSubmit?(): void;
  className?: string;
  testId?: string;
}

/** Search input with leading icon, Escape-to-clear, clear button, and optional shortcut hint. */
export function SearchField({
  value,
  onChange,
  placeholder = 'Search',
  label,
  shortcut,
  compact = false,
  autoFocus = false,
  onSubmit,
  className,
  testId,
}: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && value) {
      e.preventDefault();
      e.stopPropagation();
      onChange('');
    } else if (e.key === 'Enter' && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className={`ui-search${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}>
      <Icon name="search" size={16} className="ui-search-icon" />
      <input
        ref={inputRef}
        type="search"
        className="ui-search-input"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        data-testid={testId}
      />
      {value ? (
        <button
          type="button"
          className="ui-search-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          <Icon name="x" size={14} />
        </button>
      ) : (
        shortcut && (
          <span className="ui-search-key" aria-hidden="true">
            {shortcut}
          </span>
        )
      )}
    </div>
  );
}
