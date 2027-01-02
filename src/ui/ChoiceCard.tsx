import type { KeyboardEventHandler, ReactNode, Ref } from 'react';
import { Icon, type IconName } from '../components/Icon';
import './ChoiceCard.css';

export interface ChoiceCardProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Quiet extra line (for example "Was: Huddle"). */
  note?: ReactNode;
  /** Custom leading visual; omit to render the built-in radio/checkbox indicator. */
  leading?: ReactNode;
  /** Shorthand: renders a 34px rounded icon tile in the leading slot. */
  icon?: IconName;
  trailing?: ReactNode;
  chevron?: boolean;
  selected?: boolean;
  /** Renders as a real ARIA radio option (role="radio", aria-checked) inside a radiogroup. */
  role?: 'radio';
  tabIndex?: number;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  buttonRef?: Ref<HTMLButtonElement>;
  /** Renders a rounded-square check indicator instead of a round radio dot. */
  multi?: boolean;
  disabled?: boolean;
  onClick(): void;
  className?: string;
  testId?: string;
}

/** Selectable option card used for picking an AI, safety mode, multi-AI workflow or action. */
export function ChoiceCard({
  title,
  subtitle,
  note,
  leading,
  icon,
  trailing,
  chevron = false,
  selected,
  role,
  tabIndex,
  onKeyDown,
  buttonRef,
  multi = false,
  disabled = false,
  onClick,
  className,
  testId,
}: ChoiceCardProps) {
  const lead =
    leading ??
    (icon ? (
      <span className="ui-row-icon">
        <Icon name={icon} size={17} />
      </span>
    ) : selected !== undefined ? (
      <span className="ui-choice-dot" aria-hidden="true" />
    ) : null);

  return (
    <button
      ref={buttonRef}
      type="button"
      role={role}
      tabIndex={tabIndex}
      className={`ui-choice${multi ? ' is-multi' : ''}${className ? ` ${className}` : ''}`}
      aria-checked={role === 'radio' ? Boolean(selected) : undefined}
      aria-pressed={role === 'radio' ? undefined : selected}
      disabled={disabled}
      onClick={onClick}
      onKeyDown={onKeyDown}
      data-testid={testId}
    >
      {lead}
      <span className="ui-choice-text">
        <span className="ui-choice-title">{title}</span>
        {subtitle && <span className="ui-choice-sub">{subtitle}</span>}
        {note && <span className="ui-choice-note">{note}</span>}
      </span>
      {(trailing || chevron) && (
        <span className="ui-choice-trail">
          {trailing}
          {chevron && <Icon name="chevronRight" size={16} />}
        </span>
      )}
    </button>
  );
}
