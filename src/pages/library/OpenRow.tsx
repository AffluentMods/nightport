import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../ui';
import './library.css';

/** A row that opens something and has controls of its own beside that: two things to press, never one in the other. */
export function OpenRow({
  icon,
  title,
  sub,
  onOpen,
  controls,
  dim = false,
  testId,
}: {
  icon?: IconName;
  title: ReactNode;
  sub?: ReactNode;
  onOpen(): void;
  controls?: ReactNode;
  /** It is switched off. */
  dim?: boolean;
  testId?: string;
}) {
  return (
    <li className={`lib-row${dim ? ' is-dim' : ''}`} data-testid={testId}>
      <button type="button" className="lib-row-open" onClick={onOpen}>
        {icon && (
          <span className="ui-row-icon" aria-hidden="true">
            <Icon name={icon} size={17} />
          </span>
        )}
        <span className="ui-row-text">
          <span className="ui-row-title">{title}</span>
          {sub && <span className="ui-row-sub">{sub}</span>}
        </span>
        {!controls && <Icon name="chevronRight" size={16} className="lib-row-go" />}
      </button>
      {controls && <div className="lib-row-ctl">{controls}</div>}
    </li>
  );
}
