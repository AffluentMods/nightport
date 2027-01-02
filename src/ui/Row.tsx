import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import './Row.css';

export interface RowProps {
  /** Custom leading visual (avatar, StateMark, icon tile). */
  leading?: ReactNode;
  /** Shorthand: renders a 34px rounded icon tile in the leading slot. */
  icon?: IconName;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Right-hand action, badge, switch or chevron. */
  trailing?: ReactNode;
  /** Appends a right chevron when the row opens another page. */
  chevron?: boolean;
  onClick?(): void;
  disabled?: boolean;
  className?: string;
  testId?: string;
}

/** Standard 60px list or settings row inside a Card. Renders as a button when `onClick` is provided. */
export function Row({
  leading,
  icon,
  title,
  subtitle,
  trailing,
  chevron = false,
  onClick,
  disabled = false,
  className,
  testId,
}: RowProps) {
  const lead =
    leading ??
    (icon ? (
      <span className="ui-row-icon">
        <Icon name={icon} size={17} />
      </span>
    ) : null);
  const content = (
    <>
      {lead && <span className="ui-row-lead">{lead}</span>}
      <span className="ui-row-text">
        <span className="ui-row-title">{title}</span>
        {subtitle && <span className="ui-row-sub">{subtitle}</span>}
      </span>
      {(trailing || chevron) && (
        <span className="ui-row-trail">
          {trailing}
          {chevron && <Icon name="chevronRight" size={16} />}
        </span>
      )}
    </>
  );

  const cls = `ui-row${className ? ` ${className}` : ''}`;
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} disabled={disabled} data-testid={testId}>
        {content}
      </button>
    );
  }
  return (
    <div className={cls} data-testid={testId}>
      {content}
    </div>
  );
}
