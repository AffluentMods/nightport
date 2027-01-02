import type { ReactNode } from 'react';
import { Card } from './Card';
import './Section.css';

export interface SectionProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Wrap children inside a standard raised Card (default false). */
  card?: boolean;
  id?: string;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/** A titled group of rows, cards or controls inside a 2.0 Page. */
export function Section({ title, description, actions, card = false, id, className, testId, children }: SectionProps) {
  return (
    <section className={`ui-section${className ? ` ${className}` : ''}`} data-testid={testId}>
      <div className="ui-section-head">
        <div className="ui-section-words">
          <h2 className="ui-section-title" id={id}>
            {title}
          </h2>
          {description && <p className="ui-section-desc">{description}</p>}
        </div>
        {actions && <div className="ui-section-actions">{actions}</div>}
      </div>
      {children !== undefined && children !== null && children !== false && (card ? <Card>{children}</Card> : children)}
    </section>
  );
}
